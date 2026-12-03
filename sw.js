// 배포에 포함되는 앱 파일을 수정할 때마다 버전을 올린다.
const VERSION = '14';
const PREFIX = `bottle:${self.registration.scope}:`;
const CACHE = PREFIX + VERSION;
const appPaths = [
  'index.html', 'style.css',
  'js/app.js', 'js/config.js', 'js/camera.js', 'js/detector.js',
  'js/camera-view.js', 'js/storage.js', 'js/attempt-csv.js',
  'js/game-screen.js', 'js/ranking.js', 'js/games/bottle.js',
  'js/online/online-screen.js', 'js/online/mock-service.js', 'js/home.js', 'js/tiers.js',
  'js/online/service.js', 'js/online/supabase-service.js', 'js/online/friends-screen.js', 'js/online/video-link.js',
  'js/university.js', 'js/online/university-screen.js',
  'js/detect/adapt.js', 'js/detect/angle.js', 'js/detect/calibration.js', 'js/detect/geometry.js',
  'js/detect/orientation.js', 'js/detect/perf.js', 'js/detect/pipeline.js', 'js/detect/roi.js',
  'js/detect/smoothing.js', 'js/detect/trace.js', 'js/detect/tracker.js',
];
const libraries = [
  'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
  'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js',
];
const scopedUrl = (path) => new URL(path, self.registration.scope).href;
const home = scopedUrl('index.html');

async function precache() {
  const cache = await caches.open(CACHE);
  const model = new Request(scopedUrl('model/model.json'), { cache: 'reload' });
  const response = await fetch(model);
  if (!response.ok) throw new Error('모델 목록을 불러오지 못했습니다.');
  const { weightsManifest } = await response.clone().json();
  const weights = weightsManifest.flatMap(({ paths }) =>
    paths.map((path) => new Request(new URL(path, model.url), { cache: 'reload' })));
  await cache.addAll([
    ...appPaths.map((path) => new Request(scopedUrl(path), { cache: 'reload' })),
    ...libraries,
    ...weights,
  ]);
  await cache.put(model, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

// 현재 열린 앱은 같은 버전을 계속 사용하고, 새 버전은 기존 탭이 닫힌 뒤 활성화된다.
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const appEntry = request.mode === 'navigate'
    && [self.registration.scope, home].includes(url.origin + url.pathname);
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(appEntry ? home : request)) || fetch(request);
  })());
});
