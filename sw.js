/* 오늘도 심장 ON 서비스워커 — 앱 껍데기는 캐시해서 지하·음영에서도 열린다.
   지도 타일과 카카오 SDK는 캐시하지 않고 그대로 네트워크로 보낸다.
   기본 음악(audio/*.mp3)은 용량이 있어 설치 때 미리 받지 않고, 서비스워커를 거치지 않고
   브라우저가 직접 받는다(구간 요청·탐색이 매끄럽고 첫 로딩이 가볍다). */
const SHELL = 'runlog-shell-v59';
const FILES = [
  './', './index.html', './app.css?v=59', './app.js?v=59', './manifest.json',
  './fonts/DSEG7Classic-Bold.woff2', './logo-mark.png', './cover-runner.webp', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './favicon-32.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()).catch(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // 카카오 지도·타일은 손대지 않는다
  if (url.pathname.indexOf('/audio/') >= 0) return;   // 기본 러닝 음악은 브라우저가 직접 받는다

  e.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) {
      // 뒤에서 새 파일로 조용히 갱신해 둔다
      fetch(req).then((r) => { if (r && r.ok) caches.open(SHELL).then((c) => c.put(req, r)); }).catch(() => { });
      return hit;
    }
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok) (await caches.open(SHELL)).put(req, fresh.clone());
      return fresh;
    } catch (err) {
      return (await caches.match('./index.html')) || Response.error();
    }
  })());
});
