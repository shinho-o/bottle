// 배포에 포함되는 앱 파일을 수정할 때마다 버전을 올린다.
const VERSION = '16';
const PREFIX = `bottle:${self.registration.scope}:`;
const CACHE = PREFIX + VERSION;
// 글꼴은 버전이 올라가도 지우지 않는다 (CDN 주소가 버전별로 고정이라 내용이 바뀌지 않는다)
const FONT_CACHE = PREFIX + 'fonts';
const appPaths = [
  'index.html', 'style.css', 'manifest.webmanifest',
  'js/app.js', 'js/config.js', 'js/camera.js', 'js/detector.js',
  'js/camera-view.js', 'js/storage.js', 'js/attempt-csv.js',
  'js/game-screen.js', 'js/ranking.js', 'js/games/bottle.js',
  'js/online/online-screen.js', 'js/online/mock-service.js', 'js/home.js', 'js/tiers.js',
  'js/online/service.js', 'js/online/supabase-service.js', 'js/online/friends-screen.js', 'js/online/video-link.js',
  'js/university.js', 'js/online/university-screen.js',
  'js/detect/adapt.js', 'js/detect/angle.js', 'js/detect/calibration.js', 'js/detect/geometry.js',
  'js/detect/orientation.js', 'js/detect/perf.js', 'js/detect/pipeline.js', 'js/detect/roi.js',
  'js/detect/smoothing.js', 'js/detect/trace.js', 'js/detect/tracker.js',
  'js/ui.js', 'js/turn-ui.js',
  'assets/brand/favicon.svg', 'assets/brand/favicon-32.png',
  'assets/brand/app-icon-192.png', 'assets/brand/app-icon-512.png', 'assets/brand/app-icon-maskable-512.png',
  'assets/mascot/bottle-default.svg', 'assets/mascot/bottle-waiting.svg', 'assets/mascot/bottle-surprised.svg',
  'assets/mascot/bottle-cheer.svg', 'assets/mascot/bottle-fallen.svg', 'assets/mascot/bottle-celebrate.svg',
  'assets/tiers/tier-bronze.svg', 'assets/tiers/tier-silver.svg', 'assets/tiers/tier-gold.svg',
  'assets/tiers/tier-platinum.svg', 'assets/tiers/tier-diamond.svg', 'assets/tiers/tier-master.svg',
];
const libraries = [
  'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
  'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js',
];
// 글꼴 스타일시트 (index.html의 link와 같은 주소). 안에 적힌 글꼴 파일도 함께 받아 둔다.
const fontSheets = [
  'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css',
  'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&display=swap',
];
const fontHosts = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const isFont = (url) => fontHosts.includes(url.hostname)
  || (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('/pretendard'));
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

// 글꼴은 못 받아도 설치를 막지 않는다 (시스템 글꼴로 보인다). 받은 만큼만 캐시에 둔다.
async function precacheFonts() {
  const cache = await caches.open(FONT_CACHE);
  await Promise.allSettled(fontSheets.map(async (sheet) => {
    const response = await fetch(sheet);
    if (!response.ok) return;
    const css = await response.clone().text();
    await cache.put(sheet, response);
    const files = [...css.matchAll(/url\(([^)]+)\)/g)]
      .map((m) => new URL(m[1].replace(/["']/g, ''), sheet).href);
    await Promise.allSettled([...new Set(files)].map(async (file) => {
      if (await cache.match(file)) return;
      const res = await fetch(file);
      if (res.ok) await cache.put(file, res);
    }));
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(precacheFonts));
});

// 현재 열린 앱은 같은 버전을 계속 사용하고, 새 버전은 기존 탭이 닫힌 뒤 활성화된다.
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE && name !== FONT_CACHE)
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
    if (isFont(url)) {
      // 글꼴: 캐시에 있으면 그걸 쓰고, 없으면 받아서 넣어 둔다
      const fonts = await caches.open(FONT_CACHE);
      const hit = await fonts.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok) fonts.put(request, response.clone());
      return response;
    }
    const cache = await caches.open(CACHE);
    return (await cache.match(appEntry ? home : request)) || fetch(request);
  })());
});
