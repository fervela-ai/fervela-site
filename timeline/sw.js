// 通鑑離線快取；建置時以正式包首頁 md5 填入版本。
const SCOPE = '/timeline/';
const PACKAGE_MD5 = '5c46a64cf9f3e92de35e60022e1710ba';
const CACHE = 'tongjian-pages-' + PACKAGE_MD5;
const META = 'tongjian-meta-' + PACKAGE_MD5;
const LIMIT = 60 * 1024 * 1024;
const SHELL = ['index.html', 'chip.html', 'photo.html', 'quantum.html', 'energy.html',
  'bio.html', 'space.html', 'robot.html', 'defense.html', 'more.html', 'offline.html',
  'app/app.js', 'app/app.css', 'app/offline.js', 'app/catalog.json'];
// 首頁的樣式、標誌、插圖放在官網共用夾，不在 /timeline/ 底下；不存的話斷網時頁首會沒排版（12/23 架構長實測）。
// 清單寫死：上線工具只准每日包改版號那一行。首頁要換共用圖或樣式，先走發佈流程上新的 sw.js，再跑每日新卡（測試會核對清單）。
const ASSETS = ['/assets/logo-a.svg', '/assets/v5/footer.webp', '/assets/v5/icons/timeline.webp', '/assets/v5/note1.webp',
  '/assets/v5/step1.webp', '/assets/v5/timeline/timeline-v5.css', '/assets/v5/v5.js'];

function inside(url) {
  return url.origin === self.location.origin && url.pathname.startsWith(SCOPE);
}

function detail(url) {
  return /^\/timeline\/d\/[a-zA-Z0-9_-]+\.html$/.test(url.pathname);
}

async function metadata() {
  const cache = await caches.open(META);
  const response = await cache.match(SCOPE + '__favorites');
  try { return response ? await response.json() : { ids: [], urls: {} }; }
  catch (error) { return { ids: [], urls: {} }; }
}

async function saveMetadata(data) {
  const cache = await caches.open(META);
  await cache.put(SCOPE + '__favorites', new Response(JSON.stringify(data),
    { headers: { 'Content-Type': 'application/json' } }));
}

const saving = new Map();   // 連按幾張收藏時，同一頁正在抓就等它，不重抓
function saveOnce(raw) {
  if (!saving.has(raw)) {
    saving.set(raw, fetch(raw, { cache: 'no-store' }).then(response => remember(raw, response))
      .finally(() => saving.delete(raw)));
  }
  return saving.get(raw);
}

async function trim(cache) {
  const keys = await cache.keys();
  let total = 0;
  const rows = [];
  for (const request of keys) {
    const response = await cache.match(request);
    if (!response) continue;
    const size = (await response.clone().arrayBuffer()).byteLength;
    total += size;
    rows.push({ request, size });
  }
  if (total <= LIMIT) return;
  const data = await metadata();
  const pinned = new Set(Object.values(data.urls));
  for (const row of rows) {
    if (total <= LIMIT) break;
    const url = new URL(row.request.url);
    if (!detail(url) || pinned.has(url.href)) continue;
    await cache.delete(row.request);
    total -= row.size;
  }
  // 收藏非常多時仍守住 60MB；非收藏頁已先刪完，才淘汰最早存的收藏頁。
  for (const row of rows) {
    if (total <= LIMIT) break;
    const url = new URL(row.request.url);
    if (!detail(url) || !pinned.has(url.href)) continue;
    await cache.delete(row.request);
    total -= row.size;
  }
}

async function remember(request, response) {
  if (!response || !response.ok || response.type === 'opaque') return response;
  try {
    const cache = await caches.open(CACHE);
    await cache.delete(request); // 重放到尾端，保留由舊到新的順序。
    await cache.put(request, response.clone());
    await trim(cache);
  } catch (error) { /* 快取額度不足時仍交付已下載的頁面。 */ }
  return response;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(path => SCOPE + path).concat(ASSETS).map(async path => {
      try {
        const response = await fetch(path, { cache: 'no-store' });
        if (response.ok) await cache.put(path, response);
      } catch (error) { /* 首裝時網路不穩，仍允許下一次重試。 */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if ((key.startsWith('tongjian-pages-') || key.startsWith('tongjian-meta-')) &&
          key !== CACHE && key !== META) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  const data = event.data;
  if (!data || data.type !== 'favorites' || !Array.isArray(data.ids)) return;
  event.waitUntil((async () => {
    const old = await metadata();
    const ids = data.ids.filter(id => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id));
    const urls = {};
    for (const id of ids) {
      const raw = (data.urls || {})[id] || old.urls[id];
      if (!raw) continue;
      const url = new URL(raw, self.location.origin);
      if (inside(url) && detail(url)) urls[id] = url.href;
    }
    await saveMetadata({ ids, urls });
    const cache = await caches.open(CACHE);
    await Promise.all(Object.values(urls).map(async raw => {
      if (await cache.match(raw)) return;
      try { await saveOnce(raw); }
      catch (error) { /* 離線時待下次開啟再存。 */ }
    }));
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const asset = url.origin === self.location.origin && ASSETS.includes(url.pathname);
  if (!inside(url) && !asset) return; // 統計與外部來源請求不排隊、不快取。
  if (url.pathname === SCOPE + 'latest.json') return; // 新卡清單必須讀網路。
  if (request.mode !== 'navigate' && !asset && !detail(url) && !url.pathname.startsWith(SCOPE + 'app/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await remember(request, response);
    } catch (error) {
      const saved = await cache.match(request, { ignoreSearch: true }) ||
        (url.pathname === SCOPE ? await cache.match(SCOPE + 'index.html') : null);
      if (saved) return saved;
      return request.mode === 'navigate'
        ? (await cache.match(SCOPE + 'offline.html') || Response.error())
        : Response.error();
    }
  })());
});
