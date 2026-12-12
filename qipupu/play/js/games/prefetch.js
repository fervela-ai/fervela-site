// 挑戰的 78 張美術不放進首次安裝預載（省流量）：第一次進挑戰首頁、且 service worker 已接管頁面時，
// 閒置時逐張背景取；已存過的跳過；省流量模式（saveData）或離線就不取。取來的檔由 sw.js 的 fetch 處理器存進快取。
// 新增或刪掉 assets/games 的檔，這份清單要一起改（tests/wo1122_night.mjs 比對整個資料夾）。
export const GAME_ART = [
  'alley-bg.webp', 'basket.webp', 'beat-off.webp', 'beat-on.webp', 'beat-rest.webp', 'bg-beach.webp',
  'bg-bookshelf.webp', 'bg-breakfast.webp', 'bg-cat.webp', 'bg-coworker.webp', 'bg-messy.webp',
  'boba-hot.webp', 'boba-ok.webp', 'boss-popup.webp', 'cake-long.webp', 'call-frame.webp', 'candle-lit.webp',
  'candle-out.webp', 'desk-bg.webp', 'filter-chairman.webp', 'filter-shopkeeper.webp',
  'filter-sleepwalk.webp', 'laundry-bg.webp', 'lost-found-board.webp', 'neighbor-cart.webp',
  'noodle-hot.webp', 'noodle-ok.webp', 'note-red.webp', 'note-yellow.webp', 'press-conference.webp',
  'puff-bib-blow.webp', 'puff-bib.webp', 'puff-dad-bag.webp', 'puff-dad.webp', 'puff-detective-blow.webp',
  'puff-detective.webp', 'puff-face-blank.webp', 'puff-face-breakfast.webp', 'puff-face-eyeroll.webp',
  'puff-face-focus.webp', 'puff-face-nod.webp', 'puff-face-sleepy.webp', 'puff-grandma-bag.webp',
  'puff-grandma.webp', 'puff-kid-bag.webp', 'puff-kid.webp', 'puff-mom-bag.webp', 'puff-mom.webp',
  'puff-party-blow.webp', 'puff-party.webp', 'puff-sock-hat.webp', 'puff-tie-blow.webp', 'puff-tie.webp',
  'sock-blue.webp', 'sock-dad-gray.webp', 'sock-dot-blue.webp', 'sock-dot-yellow.webp',
  'sock-grandma-knit.webp', 'sock-green.webp', 'sock-kid-dino.webp', 'sock-lightblue.webp',
  'sock-mom-pink.webp', 'sock-red.webp', 'sock-skyblue.webp', 'sock-stripe-blue.webp',
  'sock-stripe-red.webp', 'sock-white-lace.webp', 'sock-white-rib.webp', 'soup-hot.webp', 'soup-ok.webp',
  'spotlight.webp', 'star-off.webp', 'star-on.webp', 'tangyuan-hot.webp', 'tangyuan-ok.webp',
  'thermometer.webp', 'truck.webp', 'umbrella.webp',
];

let started = false;
export async function prefetchGameArt({ nav = globalThis.navigator, cacheApi = globalThis.caches, fetcher = globalThis.fetch?.bind(globalThis),
  idle = callback => (globalThis.requestIdleCallback ? globalThis.requestIdleCallback(callback, { timeout: 4000 }) : setTimeout(callback, 400)) } = {}) {
  if (started) return 0;
  if (!nav?.serviceWorker?.controller || nav.connection?.saveData || !cacheApi || !fetcher) return 0;
  started = true;
  let fetched = 0;
  for (const name of GAME_ART) {
    const url = `./assets/games/${name}`;
    try {
      if (await cacheApi.match(url)) continue;
      await new Promise(resolve => idle(resolve));
      const response = await fetcher(url);
      if (response?.ok) fetched++;
    } catch { break; }   // 離線或被中斷：這次停，下次進挑戰首頁再補
  }
  started = false;
  return fetched;
}
