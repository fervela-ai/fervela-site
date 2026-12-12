const CACHE_VERSION = 'qipupu-offline-0.33';

const CORE_FILES = [
  './',
  './index.html',
  './privacy.html',
  './style.css',
  './manifest.webmanifest',
  './data/templates.json',
  './data/old_templates_0.31.json',
  './js/after-note.js',
  './js/app.js',
  './js/assets.js',
  './js/audio.js',
  './js/backup.js',
  './js/breath.js',
  './js/certificate.js',
  './js/config.js',
  './js/consent.js',
  './js/funnel.js',
  './js/game-loader.js',
  './js/install.js',
  './js/mic.js',
  './js/native-bridge.js',
  './js/pending.js',
  './js/storage.js',
  './js/sw-register.js',
  './js/games/assets.js',
  './js/games/candles.js',
  './js/games/feedback.js',
  './js/games/levels.js',
  './js/games/meeting.js',
  './js/games/notes.js',
  './js/games/prefetch.js',
  './js/games/progress.js',
  './js/games/puff.js',
  './js/games/share.js',
  './js/games/socks.js',
  './js/games/soup.js',
  './js/games/truck.js',
  './assets/bg-ocean.webp',
  './assets/thumb-puff.png',
  './assets/icon-mic.png',
  './assets/puff-normal.webp',
  './assets/puff-medium.webp',
  './assets/puff-angry.webp',
  './assets/puff-deflating.webp',
  './assets/puff-hiccup.webp',
  './assets/puff-relaxed.webp',
  './assets/form-meeting.webp',
  './assets/form-traffic.webp',
  './assets/form-chores.webp',
  './assets/form-boss.webp',
  './assets/form-child.webp',
  './assets/form-partner.webp',
  './assets/form-customer.webp',
  './assets/form-other.webp',
  './assets/cat-boss.png',
  './assets/cat-child.png',
  './assets/cat-chores.png',
  './assets/cat-customer.png',
  './assets/cat-meeting.png',
  './assets/cat-other.png',
  './assets/cat-partner.png',
  './assets/cat-traffic.png',
  './assets/frame.jpg',
  './assets/stamp.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_VERSION).then(cache =>
    // 略過瀏覽器自己的快取，免得把舊檔存進新版那一包（11/22 M4）
    cache.addAll(CORE_FILES.map(path => new Request(path, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(
    names.filter(name => name.startsWith('qipupu-offline-') && name !== CACHE_VERSION)
      .map(name => caches.delete(name)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // 匿名統計永遠直連；其他站的請求也不由本站快取處理。
  if (url.hostname === 't.fervela.ai' || url.origin !== self.location.origin) return;
  const scopePath = new URL('./', self.location.href).pathname;
  if (!url.pathname.startsWith(scopePath)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const cached = await cache.match(request)
      || (request.mode === 'navigate' && (url.pathname === scopePath || url.pathname === `${scopePath}index.html`) ? await cache.match(new URL('./index.html', self.location.href)) : undefined);
    if (cached) {
      // 程式、樣式、頁面、範本整包只隨新 CACHE_VERSION 換，不逐檔覆寫，避免新舊模組混用（11/22 M4）；
      // 只有圖片這類素材在背景更新。
      if (url.pathname.startsWith(`${scopePath}assets/`)) {
        event.waitUntil(fetch(request).then(response => {
          if (response.ok) return cache.put(request, response.clone());
        }).catch(() => {}));
      }
      return cached;
    }
    const response = await fetch(request);
    if (response.ok) event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
    return response;
  })());
});
