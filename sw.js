// ESCAPE LOG: オフライン対応
// ・自分のファイル: ネット優先（3秒で応答がなければ保存済みを表示。裏で更新は続行）
// ・Googleフォント: 保存済み優先
// ・正常な応答(200)だけを保存する（404/500などは保存しない）
const CACHE = 'escape-log-v3';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon.png'];
const OPTIONAL = ['./icon-192.png', './icon-512.png', './icon-maskable-512.png'];
const NET_TIMEOUT_MS = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (c) => {
      // 必須ファイルは HTTPキャッシュを使わず取得する（1つでも失敗したら導入を中止）
      await c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })));
      // アイコンは取れなくても導入は続ける
      await Promise.all(OPTIONAL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function store(req, res) {
  if (res && res.status === 200 && res.type === 'basic') {
    const copy = res.clone();
    return caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
  }
  return Promise.resolve();
}

function fromCache(req) {
  return caches.match(req, { ignoreSearch: true }).then(
    (m) => m || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)
  );
}

// ネット優先。ただし遅い・失敗・異常応答のときは保存済みを返す
function networkFirst(e) {
  const req = e.request;
  const job = new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled && r) { settled = true; resolve(r); } };
    const timer = setTimeout(() => { fromCache(req).then(done); }, NET_TIMEOUT_MS);

    Promise.resolve()
      .then(() => fetch(req, { cache: 'no-cache' }))
      .then((res) => {
        clearTimeout(timer);
        if (res.ok) {
          done(res);
          return store(req, res);
        }
        // 404/500など: 保存済みがあればそちらを優先
        return fromCache(req).then((m) => { done(m || res); });
      })
      .catch(() => {
        clearTimeout(timer);
        return fromCache(req).then((m) => { if (!settled) { settled = true; resolve(m || Response.error()); } });
      });
  });
  // 応答後の保存・更新が終わるまでSWを生かしておく
  e.waitUntil(job.catch(() => {}));
  return job;
}

// Googleフォント: 保存済み優先（CSSは裏で更新）
function fontStrategy(e) {
  const req = e.request;
  const isCss = new URL(req.url).hostname === 'fonts.googleapis.com';
  return caches.match(req).then((m) => {
    const net = fetch(req).then((res) => {
      if (res && (res.status === 200 || res.type === 'opaque')) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    });
    if (m) {
      if (isCss) e.waitUntil(net.catch(() => {}));
      return m;
    }
    return net;
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith(networkFirst(e));
  } else if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(fontStrategy(e));
  }
});
