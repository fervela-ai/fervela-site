// 帶走紀錄／放回紀錄：純文字代碼（JSON ＋ 產品名 ＋ 格式版號 ＋ 簡單校驗）。不連網、不碰原生橋。
import { isGameBackupKey } from './storage.js';

export const BACKUP_APP = 'qipupu';
export const BACKUP_FORMAT = 1;
export const MAX_BACKUP_CHARS = 1_000_000;   // 超過 1MB 一律不收
const MAX_SESSIONS = 5000;
const MAX_CERTS = 200;      // 輸入端寬鬆些，實際留幾張由儲存端的上限（MAX_CERTIFICATES）決定
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DATE = /^(?:\d{8}|\d{4}-\d{2}-\d{2})$/;

// 簡單校驗（不是加密，只擋貼壞、貼一半）：FNV-1a 32 位元
export function checksum(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function buildBackupText(records) {
  const data = { sessions: records.sessions, collection: records.collection, certificates: records.certificates, game: records.game };
  return JSON.stringify({ app: BACKUP_APP, format: BACKUP_FORMAT, check: checksum(JSON.stringify(data)), data });
}

function hasBadKey(value, depth = 0) {
  if (depth > 6) return true;
  if (Array.isArray(value)) return value.some(item => hasBadKey(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.keys(value).some(key => BAD_KEYS.has(key)) || Object.values(value).some(item => hasBadKey(item, depth + 1));
  }
  return false;
}
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 200) => typeof value === 'string' && value.length <= max;
const num = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e9;
// 類別編號：舊版有存中文名稱，所以只擋控制字元與過長
const ident = value => typeof value === 'string' && /^[^\u0000-\u001f]{1,40}$/.test(value) && !BAD_KEYS.has(value);

// 舊版存的紀錄可能沒有編號、時間或「用前多氣」，這些欄位缺了也照樣帶走
function cleanSession(item) {
  if (!plain(item) || !ident(item.category)) return null;
  const out = { category: item.category };
  if (item.id !== undefined) { if (!text(item.id, 120)) return null; out.id = item.id; }
  if (item.ts !== undefined) { if (!(typeof item.ts === 'string' && item.ts.length <= 40) && !num(item.ts)) return null; out.ts = item.ts; }
  if (item.before !== undefined) {
    const before = Number(item.before);
    if (!Number.isInteger(before) || before < 1 || before > 5) return null;
    out.before = before;
  }
  if (item.after !== null && item.after !== undefined) {
    if (!Number.isInteger(item.after) || item.after < 1 || item.after > 5) return null;
    out.after = item.after;
  } else out.after = null;
  if (num(item.pct)) out.pct = item.pct;
  if (num(item.sec)) out.sec = item.sec;
  if (text(item.templateId, 80)) out.templateId = item.templateId;
  return out;
}
function cleanCertificate(item) {
  if (!plain(item) || !text(item.templateId, 80) || !item.templateId) return null;
  if (item.id !== undefined && !text(item.id, 120)) return null;
  const out = { ...(item.id !== undefined ? { id: item.id } : {}), templateId: item.templateId, date: DATE.test(item.date ?? '') ? item.date : '',
    serial: text(String(item.serial ?? ''), 40) ? String(item.serial ?? '') : '' };
  if (num(item.pct)) out.pct = item.pct;
  if (num(item.sec)) out.sec = item.sec;
  if (num(item.n)) out.n = item.n;
  if (ident(item.category)) out.category = item.category;
  if (Number.isInteger(item.before) && item.before >= 1 && item.before <= 5) out.before = item.before;
  if (item.text !== undefined) {
    const t = item.text;
    if (!plain(t) || !['title', 'body', 'reward'].every(key => text(t[key], 600) && t[key])) return null;
    out.text = { title: t.title, body: t.body, reward: t.reward };
  }
  return out;
}

// 嚴格驗證：任何一處不合格式整份拒收；回傳 { ok, error } 或 { ok:true, records }
export function parseBackupText(input) {
  if (typeof input !== 'string' || !input.trim()) return { ok: false, error: '還沒貼上文字。' };
  if (input.length > MAX_BACKUP_CHARS) return { ok: false, error: '文字太長，這不像是氣噗噗帶走的紀錄。' };
  let root;
  try { root = JSON.parse(input.trim()); } catch { return { ok: false, error: '看不懂這段文字，請整段重新複製。' }; }
  if (!plain(root) || hasBadKey(root)) return { ok: false, error: '格式不對，這段文字不能放回。' };
  if (root.app !== BACKUP_APP || root.format !== BACKUP_FORMAT || !plain(root.data)) return { ok: false, error: '這不是氣噗噗帶走的紀錄，或是版本不同。' };
  const data = root.data;
  if (root.check !== checksum(JSON.stringify(data))) return { ok: false, error: '文字好像少了一段，請整段重新複製。' };
  if (!Array.isArray(data.sessions) || !Array.isArray(data.certificates) || !plain(data.collection) || !plain(data.game)) return { ok: false, error: '格式不對，這段文字不能放回。' };
  if (data.sessions.length > MAX_SESSIONS || data.certificates.length > MAX_CERTS) return { ok: false, error: '筆數太多，這段文字不能放回。' };
  const sessions = data.sessions.map(cleanSession);
  const certificates = data.certificates.map(cleanCertificate);
  if (sessions.includes(null) || certificates.includes(null)) return { ok: false, error: '裡面有格式不對的紀錄，這段文字不能放回。' };
  const collection = {};
  for (const [category, day] of Object.entries(data.collection)) {
    if (!ident(category) || typeof day !== 'string' || !DATE.test(day)) return { ok: false, error: '裡面有格式不對的圖鑑，這段文字不能放回。' };
    collection[category] = day;
  }
  const game = {};
  for (const [key, value] of Object.entries(data.game)) {
    if (!isGameBackupKey(key) || !num(value) || (key.includes('.level.') && !(Number.isInteger(value) && value <= 3))) return { ok: false, error: '裡面有格式不對的挑戰紀錄，這段文字不能放回。' };
    game[key] = value;
  }
  return { ok: true, records: { sessions, collection, certificates, game } };
}
