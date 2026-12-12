const KEY = 'qipupu.pendingBreath';
const MAX_AGE_MS = 30 * 60 * 1000;

export function readPending(now = Date.now()) {
  try {
    const value = JSON.parse(localStorage.getItem(KEY));
    if (value && Number.isFinite(value.ts) && now - value.ts > MAX_AGE_MS) { clearPending(); return null; }
    if (!value || typeof value.category !== 'string' || !Number.isInteger(value.before) ||
        value.before < 1 || value.before > 5 || !Number.isFinite(value.seconds) || value.seconds < 0 ||
        !Number.isFinite(value.ts) || value.ts > now || now - value.ts > MAX_AGE_MS) return null;
    return value;
  } catch { return null; }
}

export function savePending(category, before, seconds, now = Date.now()) {
  // 值不對就不寫，免得蓋掉上次沒吹完的進度（資安長 11/22）
  if (typeof category !== 'string' || !category || !Number.isInteger(before) || before < 1 || before > 5 ||
      !Number.isFinite(seconds) || seconds < 0) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ category, before, seconds, ts: now }));
  } catch { /* 儲存區不可用時仍可吹氣 */ }
}

export function clearPending() {
  try { localStorage.removeItem(KEY); } catch { /* 儲存區不可用時靜默略過 */ }
}
