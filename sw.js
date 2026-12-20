// EM CLASS 웹: 화면 파일만 저장해 두고(오프라인에서도 열림), GitHub 데이터는 항상 네트워크로 받는다.
// index.html 의 APP_VERSION 과 같게 올릴 것.
const APP_CACHE_VERSION = '1.10.0';
const CACHE = 'emclass-web-' + APP_CACHE_VERSION;
const FILES = ['./', 'index.html', 'manifest.json', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // GitHub API 는 건드리지 않음
  // 새 버전 확인(sw.js)·안드로이드 APK·버전 정보는 저장해 두지 않고 늘 네트워크로
  if (/(^|\/)(sw\.js|app-version\.json|[^/]*\.apk)$/.test(url.pathname)) return;
  // 화면 파일: 네트워크 먼저, 안 되면 저장본
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
