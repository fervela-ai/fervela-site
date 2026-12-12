const PREFIX = 'qipupu.game.';
const BAD = 'qipupu.bad.game.';
export const GAME_IDS = ['candles', 'soup', 'notes', 'socks', 'truck', 'meeting'];

// 沒值（null）與讀不懂（unreadable）分開：讀不懂的不能當 0 分去寫，會把原本的星數蓋掉
const UNREADABLE = Symbol('unreadable');
function readState(key, storage) {
  try {
    const text = storage.getItem(PREFIX + key);
    if (text === null || text === undefined) return null;
    const value = JSON.parse(text);
    return Number.isFinite(value) && value >= 0 ? value : value === null ? null : UNREADABLE;
  } catch (error) { if (error instanceof SyntaxError) return UNREADABLE; throw error; }  // 儲存區打不開不是「讀不懂」
}
// 讀不懂的要寫新值前，先把原字串原樣搬到 qipupu.bad.game.<鍵>.<時間戳>；搬不動就丟例外（當沒存成）
function readForWrite(key, storage) {
  const value = readState(key, storage);
  if (value !== UNREADABLE) return value ?? 0;
  const text = storage.getItem(PREFIX + key);
  const head = `${BAD}${key}.`, stamp = item => Number(item.slice(head.length));
  const old = Object.keys(storage).filter(item => item.startsWith(head)).sort((x, y) => stamp(x) - stamp(y));
  if (old.some(item => storage.getItem(item) === text)) return 0;   // 一模一樣的已經留過，不再存
  const at = head + Math.max(Date.now(), ...old.map(item => stamp(item) + 1));   // 同一毫秒連存也要排得出先後
  storage.setItem(at, text);
  if (storage.getItem(at) !== text) throw new Error('壞檔搬不動，不寫入');
  while (old.length > 2) storage.removeItem(old.shift());   // 每個鍵最多留 3 份（隱私說明寫的），新的存好才丟最舊的
  return 0;
}
const peek = (key, storage) => { try { return readState(key, storage); } catch { return null; } };
const read = (key, storage) => { const value = peek(key, storage); return value === UNREADABLE ? null : value; };

export function bestStars(game, levelNo, storage = localStorage) {
  if (!GAME_IDS.includes(game) || levelNo < 1 || levelNo > 10) return 0;
  return read(`${game}.level.${levelNo}`, storage) ?? 0;
}

export function unlocked(game, levelNo, storage = localStorage) {
  // 前一關有星、前一關有值但讀不懂（＝玩過），或這關以後任一關有星，都不鎖回去
  if (levelNo === 1 || bestStars(game, levelNo - 1, storage) >= 1) return true;
  if (peek(`${game}.level.${levelNo - 1}`, storage) === UNREADABLE) return true;
  for (let next = levelNo; next <= 10; next++) if (bestStars(game, next, storage) >= 1) return true;
  return false;
}

export function totalStars(game, storage = localStorage) {
  return Array.from({ length: 10 }, (_, index) => bestStars(game, index + 1, storage)).reduce((a, b) => a + b, 0);
}

export function record(key, storage = localStorage) {
  return read(`record.${key}`, storage) ?? 0;
}

export function saveResult(game, levelNo, stars, records = {}, storage = localStorage) {
  if (!GAME_IDS.includes(game) || !Number.isInteger(levelNo) || levelNo < 1 || levelNo > 10) throw new RangeError('遊戲或關卡錯誤');
  if (!unlocked(game, levelNo, storage)) throw new Error('關卡尚未解鎖');
  const earned = Math.max(0, Math.min(3, Math.floor(stars)));
  let best = earned;
  let saved = true;
  try {
    // 真正寫入前重讀；別用另一分頁已經超越的舊星數覆蓋它。
    best = Math.max(readForWrite(`${game}.level.${levelNo}`, storage), earned);
    storage.setItem(PREFIX + `${game}.level.${levelNo}`, JSON.stringify(best));
  }
  catch { saved = false; }
  for (const [key, value] of Object.entries(records)) {
    if (!['candlesMax', 'notesMax', 'longestBreathMs', 'socksFound', 'truckStreak', 'meetingPerfect'].includes(key)) continue;
    try {
      const current = readForWrite(`record.${key}`, storage);
      const updated = ['socksFound', 'meetingPerfect'].includes(key)
        ? current + Math.max(0, value) : Math.max(current, value);
      storage.setItem(PREFIX + `record.${key}`, JSON.stringify(updated));
    }
    catch { saved = false; }
  }
  return saved ? best : { best, saved: false };
}
