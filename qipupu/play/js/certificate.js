import { ASSETS } from './assets.js';

const FONT = '"PingFang TC","Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif';
const PCT_BASE = [30, 48, 66, 82, 97];  // 用前「多氣」1～5 換算成鼓脹 %，再 ±3 隨機（產品長 10/17 驗收意見）

export function levelBand(level) {
  return level <= 2 ? 'low' : level === 3 ? 'mid' : 'high';
}

export function timeSlot(date) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14) return 'noon';
  if (hour >= 14 && hour < 19) return 'evening';
  return 'night';
}

export function dateKey(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

export function displayDate(date) {
  if (Number.isNaN(date.getTime())) return '日期不詳';   // 舊資料缺日期（11/8 二次審查）
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

// 近 N 天用過的範本編號，新到舊（日期有 20261122 與 2026-11-22 兩種舊格式）
// history＝消氣紀錄（不限張數，11/22 起記範本編號）；list＝證明書（只留 30 張，給更早、沒記編號的紀錄補上）。回傳新到舊
export function recentTemplateIds(list, now, days = 30, history = []) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  const done = history.filter(item => item?.templateId && Date.parse(item.ts) >= from.getTime())
    .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).map(item => item.templateId);
  const kept = list.filter(item => item && item.templateId && String(item.date ?? '').replaceAll('-', '') >= dateKey(from))
    .map(item => item.templateId);
  return [...new Set([...done, ...kept])];
}

// 寫明「週一」「月底」「尾牙」這類日子的句子（templates.json 的 on 欄）只在那種日子抽；沒有 on＝哪天都行（11/22）
const ON_DAY = {
  mon: d => d.getDay() === 1, fri: d => d.getDay() === 5, sun: d => d.getDay() === 0,
  weekend: d => [0, 6].includes(d.getDay()), monthend: d => d.getDate() >= 25,
  yearend: d => [11, 0, 1].includes(d.getMonth()), typhoon: d => d.getMonth() >= 6 && d.getMonth() <= 9,
  school: d => [1, 8].includes(d.getMonth()) || (d.getMonth() === 7 && d.getDate() >= 25),
};
export function fitsDay(template, date) {
  return !template.on || Boolean(ON_DAY[template.on]?.(date));
}

// 每一層隨機抽沒用過的；全用過就拿最久以前那句（usedIds 新到舊）。11/22 前是拿第一句，1200 句只看得到 96 句
export function selectTemplate(templates, { category, level, date, usedIds = [], rand = Math.random }) {
  const band = levelBand(level);
  const slot = timeSlot(date);
  const used = new Set(usedIds);
  const mine = templates.filter(template => template.category === category);
  const today = mine.filter(template => fitsDay(template, date));
  const own = today.length ? today : mine;
  const generic = templates.filter(template => template.category === 'any');
  const tiers = [
    own.filter(t => t.level === band && t.slot === slot),
    own.filter(t => t.level === band && t.slot === 'any'),
    own.filter(t => t.slot === slot),
    own.filter(t => t.slot === 'any'),
    generic.filter(t => t.level === band && t.slot === slot),
    generic.filter(t => t.level === band && t.slot === 'any'),
    generic,
  ];
  for (const tier of tiers) {
    const unused = tier.filter(template => !used.has(template.id));
    if (unused.length) return unused[Math.min(unused.length - 1, Math.floor(rand() * unused.length))];
  }
  // 都用過就拿最久以前那句；時段對不上的句子（早上看到晚上的句子）比重複更怪，只有真的沒別的才用
  const right = own.filter(t => t.slot === slot || t.slot === 'any');
  const first = [right, own, generic].find(tier => tier.length);
  return first ? first.reduce((old, t) => (usedIds.indexOf(t.id) > usedIds.indexOf(old.id) ? t : old)) : null;
}

export function fillTemplate(template, { n, date }) {
  const replace = text => text.replaceAll('{n}', String(n)).replaceAll('{date}', displayDate(date));
  return { ...template, title: replace(template.title), body: replace(template.body), reward: replace(template.reward) };
}

export function makeSerial(date, count) {
  return `${dateKey(date).slice(4)}${String(count).padStart(3, '0')}`;
}

export function inflatePercent(level, rand = Math.random) {
  const base = PCT_BASE[Math.max(1, Math.min(5, Math.round(level))) - 1];
  return Math.max(1, Math.min(100, base + Math.floor(rand() * 7) - 3));
}

export function durationText(sec) {
  const total = Math.max(1, Math.round(sec));
  return total < 60 ? `${total} 秒` : `${Math.floor(total / 60)} 分 ${String(total % 60).padStart(2, '0')} 秒`;
}

export function statementText({ categoryLabel, pct, sec }) {
  return `茲證明本河豚於本日因『${categoryLabel}』氣到鼓脹 ${pct}%，經慢慢吹氣 ${durationText(sec)}，河豚慢慢放鬆了。`;
}

// 分三行寫，避免折行把「『開會』」或數字拆開
export function statementLines({ categoryLabel, pct, sec }) {
  return [`茲證明本河豚於本日因『${categoryLabel}』`, `氣到鼓脹 ${pct}%，經慢慢吹氣 ${durationText(sec)}，`, '河豚慢慢放鬆了。'];
}

const NO_LINE_START = '，。、；：！？」』）,.;:!?)';

// 逐字折行；標點不放行首（寧可那行多擠一個字）
function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const char of paragraph) {
      if (line && ctx.measureText(line + char).width > maxWidth && !NO_LINE_START.includes(char)) {
        lines.push(line);
        line = char;
      } else line += char;
    }
    lines.push(line);
  }
  return lines;
}

// 均衡折行：行數不變下盡量縮窄，避免最後一行只剩一兩個字
function balancedLines(ctx, text, maxWidth) {
  let best = wrapLines(ctx, text, maxWidth);
  for (let w = maxWidth - 20; w >= maxWidth * 0.62; w -= 20) {
    const lines = wrapLines(ctx, text, w);
    if (lines.length > best.length) break;
    best = lines;
  }
  return best;
}

function drawLines(ctx, lines, x, y, lineHeight, maxWidth, maxLines = lines.length) {
  const shown = lines.slice(0, maxLines);
  shown.forEach((line, i) => {
    if (i === maxLines - 1 && lines.length > maxLines) {
      while (line && ctx.measureText(line + '…').width > maxWidth) line = line.slice(0, -1);
      line += '…';
    }
    ctx.fillText(line, x, y + i * lineHeight);
  });
  return y + (shown.length - 1) * lineHeight;  // 最後一行的基線
}

function loadFrame(path) {
  return new Promise(resolve => {
    const image = new Image();
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      image.onload = image.onerror = null;
      resolve(value);
    };
    const timeout = setTimeout(() => finish(null), 4000);
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    try { image.src = path; } catch { finish(null); }
  });
}

const INK = '#4a3526';
const BROWN = '#6b3f26';
const TERRA = '#c45f3b';
const LAST_BASELINE = 1085;  // 正文最後一行不能碰到右下角印章

// 證明書 1080×1350。內文在框內自動縮字（正文不低於 44px）、縮行距；標題 104px、正文 44～48px，
// 手機上看（卡片寬約 340px）正文約 14px，比視覺稿的 12.5px 還大。
export async function drawCertificate({ template, categoryLabel, date, serial, n, pct, sec, share = false }) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fbf3df';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const frame = await loadFrame(ASSETS.certificateFrame);
  if (frame) ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);

  const copy = share
    ? { title: '消氣完成', body: '河豚慢慢放鬆了。', reward: '給自己一點時間' }
    : fillTemplate(template, { n, date });
  const set = (size, bold = false) => { ctx.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`; };
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // 類別小標籤（保留在標題上方）
  set(32, true);
  const tag = share ? '#氣噗噗' : `#${categoryLabel}`;
  const tagW = ctx.measureText(tag).width + 56;
  ctx.fillStyle = '#f9dccb';
  ctx.beginPath();
  ctx.roundRect(540 - tagW / 2, 108, tagW, 54, 27);
  ctx.fill();
  ctx.fillStyle = '#a8492d';
  ctx.fillText(tag, 540, 147);

  ctx.fillStyle = BROWN;
  set(106, true);
  ctx.fillText('消氣證明書', 540, 282);
  ctx.fillStyle = '#6f5b49';
  set(36);
  ctx.fillText(`氣噗噗字第 ${serial} 號`, 540, 345);
  ctx.strokeStyle = '#d9b99a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(300, 378);
  ctx.lineTo(780, 378);
  ctx.stroke();

  // 這次的真實數字（鼓脹 %、吹氣秒數）
  ctx.fillStyle = INK;
  set(44, true);
  const statement = (share ? ['河豚慢慢放鬆了。'] : statementLines({ categoryLabel, pct, sec }))
    .flatMap(line => wrapLines(ctx, line, 860));
  let y = drawLines(ctx, statement, 540, 458, 66, 860);

  // 範本標題（14 字內，一行放得下；放不下就縮字）
  ctx.fillStyle = TERRA;
  let titleSize = 58;
  set(titleSize, true);
  while (titleSize > 40 && ctx.measureText(copy.title).width > 840) { titleSize -= 2; set(titleSize, true); }
  const titleBase = y + 92;
  ctx.fillText(copy.title, 540, titleBase);

  // 範本內文＋獎賞：由大到小試，直到最後一行不超過 LAST_BASELINE
  let layout = null;
  for (const size of [48, 46, 44]) {
    for (const lh of [68, 64, 60, 56]) {
      set(size);
      const bodyLines = balancedLines(ctx, copy.body, 820);
      set(40, true);
      const rewardLines = wrapLines(ctx, `今日獎賞：${copy.reward}`, 800);
      const bodyTop = titleBase + 78;
      const bodyLast = bodyTop + (bodyLines.length - 1) * lh;
      const rewardTop = bodyLast + 74;
      const last = rewardTop + (rewardLines.length - 1) * 54;
      globalThis.__certLast?.push(last);
      layout = { size, lh, bodyLines, rewardLines, bodyTop, rewardTop, last };
      if (last <= LAST_BASELINE) break;
    }
    if (layout.last <= LAST_BASELINE) break;
  }
  ctx.fillStyle = INK;
  set(layout.size);
  drawLines(ctx, layout.bodyLines, 540, layout.bodyTop, layout.lh, 820, 7);
  ctx.fillStyle = '#287d9c';
  set(40, true);
  drawLines(ctx, layout.rewardLines, 540, layout.rewardTop, 54, 800, 2);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#5b4a3c';
  set(38);
  ctx.fillText(Number.isNaN(date.getTime()) ? '日期不詳' : `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`, 250, 1236);
  ctx.strokeStyle = '#d9b99a';
  ctx.beginPath();
  ctx.moveTo(250, 1252);
  ctx.lineTo(610, 1252);
  ctx.stroke();

  const stamp = await loadFrame(ASSETS.stamp);
  ctx.save();
  ctx.translate(820, 1190);
  ctx.rotate(-0.12);
  ctx.globalAlpha = 0.93;
  if (stamp) ctx.drawImage(stamp, -100, -100, 200, 200);
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9a8a7a';
  set(28);
  ctx.fillText('用 Fervela 氣噗噗 做的・fervela.ai/qipupu', 540, 1292);  // 0.18 推廣：朋友看到圖知道去哪裡（決策 1047）
  return canvas.toDataURL('image/png');
}
