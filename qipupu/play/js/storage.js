import { MAX_CERTIFICATES } from './config.js';

const PREFIX = 'qipupu.';
// 原始陣列裡可能混著畫不出來的項目（不刪，只是不顯示），鍵要容得下 null 與非物件
const isObj = item => item && typeof item === 'object' && !Array.isArray(item);
const completionKey = item => !isObj(item) ? JSON.stringify(item) : item.id || [item.ts, item.category, item.serial].join('|');
const certificateKey = item => !isObj(item) ? JSON.stringify(item) : item.id || [item.date, item.serial, item.templateId].join('|');
function mergeUnique(latest, incoming, keyOf) {
  const merged = [...latest];
  const seen = new Set(latest.map(keyOf));
  for (const item of incoming) if (!seen.has(keyOf(item))) {
    merged.push(item);
    seen.add(keyOf(item));
  }
  return merged;
}

export function read(key, fallback) {
  try {
    const value = localStorage.getItem(PREFIX + key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function write(key, value) {
  localStorage.setItem(PREFIX + key, JSON.stringify(value));
}

// 讀到非空卻讀不懂（解析失敗或型別不對）：回 bad:true，由寫入端先備份再寫，不能直接當空的蓋掉
const SHAPES = { sessions: 'array', certificates: 'array', collection: 'object' };
function rawState(key) {
  const text = localStorage.getItem(PREFIX + key);
  if (text === null || text === '') return { text, value: SHAPES[key] === 'array' ? [] : {}, bad: false };
  try {
    const value = JSON.parse(text);
    const good = SHAPES[key] === 'array' ? Array.isArray(value) : isObj(value);
    return good ? { text, value, bad: false } : { text, bad: true };
  } catch { return { text, bad: true }; }
}
const BAD_PREFIX = PREFIX + 'bad.';
const BAD_KEEP = 3;
// 把讀不懂的原字串原樣搬到 qipupu.bad.<鍵>.<時間戳>，每鍵最多留 3 份；搬不動回 false
export function backupBad(key, text) {
  try {
    const head = `${BAD_PREFIX}${key}.`;
    const stamp = item => Number(item.slice(head.length));
    const old = Object.keys(localStorage).filter(item => item.startsWith(head)).sort((a, b) => stamp(a) - stamp(b));
    if (old.some(item => localStorage.getItem(item) === text)) return true;   // 一模一樣的已經留過，不再存（否則連按重試會把別份擠掉）
    const at = Math.max(Date.now(), ...old.map(stamp).map(n => n + 1));   // 同一毫秒連存也要排得出先後
    localStorage.setItem(head + at, text);
    if (localStorage.getItem(head + at) !== text) return false;
    while (old.length > BAD_KEEP - 1) localStorage.removeItem(old.shift());   // 新的存好才丟最舊的
    return true;
  } catch { return false; }
}
// 寫入前拿原始陣列／物件：壞的先備份，備份不成就丟例外（呼叫端當沒存成）
function baseFor(key) {
  const state = rawState(key);
  if (!state.bad) return state.value;
  if (!backupBad(key, state.text)) throw new Error('壞檔搬不動，不寫入');
  return SHAPES[key] === 'array' ? [] : {};
}
function validSession(item) {
  return isObj(item) && typeof item.category === 'string' && item.category.length > 0 &&
    (item.ts === undefined || typeof item.ts === 'string' || typeof item.ts === 'number') &&
    (item.before === undefined || (Number.isInteger(Number(item.before)) && Number(item.before) >= 1 && Number(item.before) <= 5));
}

export function sessions() {
  const value = read('sessions', []);
  return Array.isArray(value) ? value.filter(validSession) : [];
}
export function collection() {
  const value = read('collection', {});
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([, date]) => typeof date === 'string' &&
      /^(?:\d{8}|\d{4}-\d{2}-\d{2})$/.test(date)).slice(-MAX_CERTIFICATES)) : {};
}
export function certificates() {
  const value = read('certificates', []);
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object' &&
    !Array.isArray(item) && typeof item.templateId === 'string' && item.templateId.length > 0)
    // 只丟「畫不出來」的單筆；舊資料缺日期、編號是數字都保留，畫的時候補預設（太守 11/8：別把使用者的舊證明書當壞資料丟掉）
    .map(item => ({ ...item,
      date: typeof item.date === 'string' && /^(?:\d{8}|\d{4}-\d{2}-\d{2})$/.test(item.date) ? item.date : '',
      serial: item.serial === undefined || item.serial === null ? '' : String(item.serial) }))
    .slice(0, MAX_CERTIFICATES) : [];
}

export function countFor(category) {
  return sessions().filter(item => item && item.category === category).length;
}

export function countForDay(category, date) {
  const day = date.toDateString();
  return sessions().filter(item => item && item.category === category && new Date(item.ts).toDateString() === day).length;
}

export function saveCompletion({ ts, category, before, templateId, text, date, serial, pct, sec, n }) {
  const id = [ts, category, serial].join('|');
  const session = { id, ts, category, before, after: null, pct, sec, templateId };  // templateId 給「近 30 天不重複」用
  const certificate = { id, templateId, ...(text ? { text } : {}), date, serial, pct, sec, category, before, n };
  let sessionIndex = sessions().length;
  let first = false;
  const failed = [];
  const previous = {};
  try {
    for (const key of ['sessions', 'collection', 'certificates']) previous[key] = localStorage.getItem(PREFIX + key);
  } catch {
    return { first: false, sessionIndex, saved: false, failed: ['sessions', 'collection', 'certificates'] };
  }
  const written = [];
  const writtenValue = {};
  for (const key of ['sessions', 'collection', 'certificates']) {
    try {
      // 每個鍵寫入前再讀一次，避免把另一分頁剛存的整包資料蓋掉。
      previous[key] = localStorage.getItem(PREFIX + key);
      let value;
      if (key === 'sessions') {
        value = mergeUnique(baseFor('sessions'), [session], completionKey);
        sessionIndex = value.findIndex(item => completionKey(item) === id);
      } else if (key === 'collection') {
        const raw = baseFor('collection');
        first = !collection()[category];
        value = { ...raw };
        if (first) value[category] = date;
        value = Object.fromEntries(Object.entries(value).slice(-MAX_CERTIFICATES));
      } else {
        // 證明書顯示最新在前。
        value = mergeUnique([certificate], baseFor('certificates'), certificateKey).slice(0, MAX_CERTIFICATES);
      }
      writtenValue[key] = JSON.stringify(value);
      localStorage.setItem(PREFIX + key, writtenValue[key]);
      written.push(key);
    }
    catch { failed.push(key); }
  }
  if (failed.length) {
    for (const key of written.reverse()) {
      try {
        // 只還原自己的寫入；另一分頁若已改過這個鍵，不覆蓋它。
        if (localStorage.getItem(PREFIX + key) === writtenValue[key]) {
          if (previous[key] === null) localStorage.removeItem(PREFIX + key);
          else localStorage.setItem(PREFIX + key, previous[key]);
        }
      } catch { /* 儲存區完全不可寫時無法保證回滾，仍顯示未存成 */ }
    }
  }
  return { first: failed.length === 0 && first, sessionIndex, sessionId: id, saved: failed.length === 0, failed };
}

export function setAfter(sessionIndex, after) {
  try {
    // 畫面用過濾後的清單找人，寫回用原始陣列，不因過濾永久刪資料
    const state = rawState('sessions');
    if (state.bad) return false;
    const latest = state.value;
    const shown = latest.filter(validSession);
    const target = typeof sessionIndex === 'string' ? shown.find(item => item.id === sessionIndex) : shown[sessionIndex];
    if (!target) return false;
    target.after = after;
    write('sessions', latest);
    return true;
  } catch { return false; }
}

// 跨分頁鎖：兩個分頁同時存檔時排隊，不支援 navigator.locks 就照舊直接做（同步版 saveCompletion／setAfter 仍可用）
async function withLock(task) {
  const locks = globalThis.navigator?.locks;
  if (!locks || typeof locks.request !== 'function') return task();
  return locks.request('qipupu-storage', async () => task());
}
export const saveCompletionLocked = args => withLock(() => saveCompletion(args));
export const setAfterLocked = (sessionIndex, after) => withLock(() => setAfter(sessionIndex, after));

export function resetAll() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}

// ── 帶走紀錄／放回紀錄（備份）：只碰消氣紀錄、圖鑑、證明書、挑戰星數與最佳紀錄；不含統計、暫存、壞檔備份 ──
const GAME_KEY = /^(?:candles|soup|notes|socks|truck|meeting)\.level\.(?:[1-9]|10)$|^record\.(?:candlesMax|notesMax|longestBreathMs|socksFound|truckStreak|meetingPerfect)$/;
export const isGameBackupKey = key => GAME_KEY.test(key);
export function exportRecords() {
  const game = {};
  for (const full of Object.keys(localStorage)) {
    if (!full.startsWith(PREFIX + 'game.')) continue;
    const key = full.slice((PREFIX + 'game.').length);
    if (!GAME_KEY.test(key)) continue;
    try { const value = JSON.parse(localStorage.getItem(full)); if (Number.isFinite(value) && value >= 0) game[key] = key.includes('.level.') ? Math.min(3, Math.floor(value)) : value; } catch { /* 讀不懂的不帶走 */ }
  }
  return { sessions: sessions(), collection: collection(), certificates: certificates(), game };
}
const readableNumber = text => { try { const value = JSON.parse(text); return value === null || (Number.isFinite(value) && value >= 0); } catch { return false; } };
const dayOf = day => String(day ?? '').replaceAll('-', '');   // 8 碼、10 碼混著存，比之前先統一
const dayKey = item => dayOf(item?.date);
// 有沒有讀不懂、所以帶不走的紀錄
export function hasUnreadable() {
  try {
    // 合法 JSON 裡混了讀不懂的單筆也算（12/10 GPT 抓錯；逐筆判斷，不跟有上限的讀取結果比長度）
    return Object.keys(SHAPES).some(key => {
      const state = rawState(key);
      if (state.bad) return true;
      if (key === 'sessions') return state.value.some(item => !validSession(item));
      if (key === 'certificates') return state.value.some(item => !(item && typeof item === 'object' &&
        !Array.isArray(item) && typeof item.templateId === 'string' && item.templateId.length > 0));
      return Object.values(state.value).some(date => !(typeof date === 'string' && /^(?:\d{8}|\d{4}-\d{2}-\d{2})$/.test(date)));
    }) || Object.keys(localStorage).some(full =>
      full.startsWith(PREFIX + 'game.') && GAME_KEY.test(full.slice((PREFIX + 'game.').length)) && !readableNumber(localStorage.getItem(full)));
  } catch { return true; }
}
// base：預覽只看不寫（讀不懂當空的），真的要寫才用會先備份壞檔的 baseFor
const peek = key => { const state = rawState(key); return state.bad ? (SHAPES[key] === 'array' ? [] : {}) : state.value; };
function mergedFor(incoming, base) {
  const sessionsNow = base('sessions');
  const certificatesNow = base('certificates');
  const collectionNow = base('collection');
  const sessionsAll = mergeUnique(sessionsNow, incoming.sessions, completionKey);
  const certificatesAll = mergeUnique(certificatesNow, incoming.certificates, certificateKey)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => dayKey(b.item).localeCompare(dayKey(a.item)) || a.index - b.index)  // 新日期在前，同日維持原順序
    .map(({ item }) => item).slice(0, MAX_CERTIFICATES);
  const collectionAll = { ...collectionNow };
  for (const [category, day] of Object.entries(incoming.collection)) {
    if (!Object.hasOwn(collectionAll, category) || dayOf(day) < dayOf(collectionAll[category])) collectionAll[category] = day;
  }
  const game = {};
  for (const [key, value] of Object.entries(incoming.game)) {
    let current = 0;
    try { const found = JSON.parse(localStorage.getItem(PREFIX + 'game.' + key)); if (Number.isFinite(found) && found >= 0) current = found; } catch { /* 沒值或讀不懂都當 0，取高 */ }
    if (value > current) game[key] = value;
  }
  return { sessionsNow, certificatesNow, collectionNow, sessionsAll, certificatesAll, collectionAll, game };
}
// 預覽：會加入幾筆（不寫入）
export function previewImport(incoming) {
  try {
    const merged = mergedFor(incoming, peek);
    return { sessions: merged.sessionsAll.length - merged.sessionsNow.length,
      certificates: Math.max(0, merged.certificatesAll.filter(item => !merged.certificatesNow.some(old => certificateKey(old) === certificateKey(item))).length),
      // 較早的首次取得日也算待放回（12/10 GPT 抓錯）
      collection: Object.entries(merged.collectionAll).filter(([category, day]) => merged.collectionNow[category] !== day).length,
      game: Object.keys(merged.game).length,
      // 超過上限會擠掉幾張現有的舊證明書
      dropped: merged.certificatesNow.filter(old => isObj(old) && !merged.certificatesAll.some(item => certificateKey(item) === certificateKey(old))).length };
  } catch { return null; }
}
// 合併寫入：不覆蓋、去重、依既有上限、星數取高；任一鍵寫失敗就還原
export function importRecords(incoming) {
  let merged;
  try { merged = mergedFor(incoming, baseFor); } catch { return { saved: false, restored: true }; }
  const plan = [['sessions', merged.sessionsAll], ['collection', merged.collectionAll], ['certificates', merged.certificatesAll],
    ...Object.entries(merged.game).map(([key, value]) => ['game.' + key, value])];
  const before = new Map(), done = [];
  try {
    for (const [key, value] of plan) {
      const old = localStorage.getItem(PREFIX + key);
      before.set(key, old);
      if (key.startsWith('game.') && old !== null && !readableNumber(old) && !backupBad(key, old)) throw new Error('壞檔搬不動，不寫入');
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
      done.push(key);
    }
    return { saved: true };
  } catch {
    let restored = true;
    for (const key of done.reverse()) {
      try { if (before.get(key) === null) localStorage.removeItem(PREFIX + key); else localStorage.setItem(PREFIX + key, before.get(key)); } catch { restored = false; }   // 還原不了就照實說
    }
    return { saved: false, restored };
  }
}
export const importRecordsLocked = incoming => withLock(() => importRecords(incoming));
