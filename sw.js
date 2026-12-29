// EM CLASS 웹: 화면 파일만 저장해 두고(오프라인에서도 열림), GitHub 데이터는 항상 네트워크로 받는다.
// index.html 의 APP_VERSION 과 같게 올릴 것.
const APP_CACHE_VERSION = '1.21.0';
const CACHE = 'emclass-web-' + APP_CACHE_VERSION;
// 얼굴 인식 부품(face/ 아래, 약 8MB)은 버전이 바뀌어도 다시 받지 않게 따로 보관. 부품을 바꾸면 FACE_CACHE 이름을 올릴 것
const FACE_CACHE = 'emclass-face-1';
const FILES = ['./', 'index.html', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png', 'apple-touch-icon.png', 'logo.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== FACE_CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // GitHub API 는 건드리지 않음
  // 새 버전 확인(sw.js)·안드로이드 APK·버전 정보는 저장해 두지 않고 늘 네트워크로
  if (/(^|\/)(sw\.js|app-version\.json|[^/]*\.apk)$/.test(url.pathname)) return;
  // 얼굴 인식 부품(모델·라이브러리): 저장본 먼저. face.js 는 화면과 같이 바뀌므로 아래 '네트워크 먼저'로
  if (/\/face\/(models\/|face-api\.js$)/.test(url.pathname)) {
    e.respondWith(caches.open(FACE_CACHE).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  // 화면 파일: 네트워크 먼저, 안 되면 저장본
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
