import { CATEGORIES, LEVEL_LABELS, SAMPLE_MS, GENTLE_MIN, HARD_MAX, VERSION, BASE_SECONDS, FLOOR_FACTOR, LOW_RATIO_MIN, FUNNEL_ON, FUNNEL_STEPS, SHARE_TEXT } from './config.js';
import FervelaFunnel from './funnel.js';
import { createConsentGate } from './consent.js';
import { ASSETS, formImage, levelPuff, LEVEL_SCALE } from './assets.js';
import { averageFloor, createBreathState, stepBreath, progress, gentleFrom } from './breath.js';
import { startBreathInput, startNativeMic, readVolume, micConstraints } from './mic.js';
import { selectTemplate, recentTemplateIds, fillTemplate, statementText, dateKey, displayDate, makeSerial, drawCertificate, inflatePercent } from './certificate.js';
import { read, write, sessions, collection, certificates, countFor, countForDay, saveCompletionLocked, setAfterLocked, resetAll, exportRecords, hasUnreadable, previewImport, importRecordsLocked } from './storage.js';
import { playSound, suspendSound } from './audio.js';
import { setupInstallRow } from './install.js';
import { afterNote, helpFor } from './after-note.js';
import { buildBackupText, parseBackupText } from './backup.js';
import { readPending, savePending, clearPending } from './pending.js';

let GAMES, spotlightAt, wheelAt, beatAt, SOCK_CATALOG, bestStars, unlocked, totalStars, record, saveResult, GAME_ASSETS, drawGameCard;
let nextNotice, gameMessage, gameClock, failHint, gameInstruction, countdownBeat;
let gamesPromise;
async function loadGames() {
  gamesPromise ??= import('./game-loader.js').then(game => {
    ({ GAMES, spotlightAt, wheelAt, beatAt, SOCK_CATALOG, bestStars, unlocked, totalStars, record, saveResult, GAME_ASSETS, drawGameCard,
      nextNotice, gameMessage, gameClock, failHint, gameInstruction, countdownBeat } = game);
  }).catch(error => { gamesPromise = null; throw error; });
  return gamesPromise;
}

const $ = id => document.getElementById(id);
const state = {
  tab: 'calm', step: 'pick', category: null, before: 3, mode: 'mic',
  breath: null, floor: 0, stream: null, audioContext: null, timer: null, micStop: null,
  token: 0, breathToken: 0, templates: [], templatesSource: null, templatesPromise: null, oldTemplatesPromise: null, png: null, certificateArgs: null, saveArgs: null, currentSession: null, startedAt: 0, pausedAt: 0,
  sound: read('sound', true), haptic: read('haptic', true), lastPuff: 0, finishing: false, pendingWrittenAt: 0, pendingSeconds: NaN,
  gameId: null, gameLevel: 1, game: null, gameMicStop: null, gameBreathMs: 0,
  gameLongestMs: 0, gamePng: null,
  gameCardToken: 0, gameArt: null, gameNotice: null, viewerToken: 0,
};

async function loadTemplates() {
  const fetchList = async path => {
    try {
      const response = await fetch(path);
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data) && data.length) return data;
      }
    } catch { /* 本地範本接手 */ }
    return [];
  };
  let settled = false, formalSettled = false, fallbackPromise;
  let startTimer, limitTimer;
  const formal = fetchList('./data/templates.json').then(data => {
    formalSettled = true;
    if (data.length) { state.templates = data; state.templatesSource = 'formal'; } // 備援先到時，正式檔後來成功仍留給下次用
    return data;
  });
  return new Promise(resolve => {
    const finish = data => {
      if (settled) return;
      settled = true;
      clearTimeout(startTimer);
      clearTimeout(limitTimer);
      resolve(data);
    };
    const startFallback = () => {
      fallbackPromise ??= fetchList('./data/templates.sample.json');
      fallbackPromise.then(data => {
        if (data.length || formalSettled) finish(data);
      });
    };
    formal.then(data => { if (data.length) finish(data); else startFallback(); });
    startTimer = setTimeout(startFallback, 4000);
    limitTimer = setTimeout(() => finish([]), 8000);
  });
}

async function ensureTemplates() {
  if (state.templates.length) return state.templates;
  state.templatesPromise ??= loadTemplates();
  const pending = state.templatesPromise;
  const templates = await state.templatesPromise;
  if (state.templatesPromise === pending) {
    if (templates.length && state.templatesSource !== 'formal') state.templates = templates;
    else state.templatesPromise = null;
  }
  return templates;
}

// 這次開啟只拿到備援 5 句時，看舊證明書再試一次正式檔；試不到就留著備援（11/22 L4）
async function retryFormalTemplates() {
  if (state.templatesSource === 'formal' || !state.templates.length) return state.templates;
  const fallback = state.templates;
  state.templates = [];
  state.templatesPromise = null;
  const templates = await ensureTemplates();
  if (!state.templates.length) state.templates = fallback;
  return templates.length ? templates : fallback;
}

function categoryInfo(id) { return CATEGORIES.find(item => item.id === id) ?? CATEGORIES.at(-1); }
function sound(name) { playSound(name, state.sound); }
// 匿名使用漏斗：總開關關著時什麼都不做（見 config.js FUNNEL_ON）
let consentGate;
function funnelStep(name) { if (FUNNEL_ON && !state.demo) consentGate?.step(name); }  // 示範畫面不送統計
function funnelPlatform() {
  if (location.protocol === 'app:' || window.qipupuNative?.ios) return 'ios';
  if (location.host === 'appassets.androidplatform.net') return 'android';
  return 'web';
}
function haptic(style) {
  if (!state.haptic) return;
  if (window.qipupuNative?.ios) window.qipupuNative.postMessage(JSON.stringify({ type: 'haptic', style }));
  else try { navigator.vibrate?.(30); } catch { /* 瀏覽器不支援震動 */ }
}

const preloadedImages = new Set();
function preloadImage(src) {
  if (preloadedImages.has(src)) return;
  preloadedImages.add(src);
  if (document.querySelector(`img[src="${src}"]`)) return;
  new Image().src = src;
}
function preloadBreathImages() {
  for (const src of Object.values(ASSETS.puff)) preloadImage(src);
}
function preloadFormImage(category) { preloadImage(formImage(category)); }

function focusActiveScreen() {
  if (!$('viewer').hidden || !$('reveal').hidden || !$('save-image-viewer').hidden || !$('backup-dialog').hidden) return;
  const screen = document.querySelector('.tab.active .step.active, .tab.active .game-screen.active, .tab.active');
  const heading = screen?.querySelector('h1');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

let dialogReturnFocus = null;
function openDialog(dialog, trigger = document.activeElement) {
  dialogReturnFocus = trigger;
  document.querySelector('.app').inert = true;
  dialog.hidden = false;
  (dialog.querySelector('button') ?? dialog).focus({ preventScroll: true });
}
function closeDialog(dialog) {
  dialog.hidden = true;
  document.querySelector('.app').inert = false;
  const target = dialogReturnFocus;
  dialogReturnFocus = null;
  if (target?.isConnected && !target.closest('[hidden], .step:not(.active), .tab:not(.active)')) target.focus({ preventScroll: true });
  else focusActiveScreen();
}
// iPhone 點整片畫面有時收不到點擊（11/24 老闆真機卡在登場畫面）：中間放真按鈕，5 秒沒點也自己進證明書
let revealTimer = null;
function closeReveal() {
  clearTimeout(revealTimer);
  if ($('reveal').hidden) return;
  closeDialog($('reveal'));
}
function closeViewer() { closeDialog($('viewer')); }
function closeSaveImage() { closeDialog($('save-image-viewer')); }
function trapDialogKey(event, dialog) {
  if (event.key !== 'Tab') return;
  const targets = [...dialog.querySelectorAll('button, textarea, [href], [tabindex]:not([tabindex="-1"])')].filter(item => !item.hidden);
  if (!targets.length) { event.preventDefault(); dialog.focus(); return; }
  const first = targets[0], last = targets.at(-1);
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault(); first.focus();
  }
}

let toastTimer;
window.qipupuNativeToast = message => {
  let toast = document.querySelector('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    document.body.append(toast);
  }
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2000);
};

function setStep(step) {
  if (state.step === 'breathe' && step !== 'breathe') {
    checkpointBreath(true);  // 誤觸返回也留得住進度，回挑選頁看得到「上次還沒吹完」（11/22 M7）
    state.breathToken++;
    state.finishing = false;
    stopBreathing();
  }
  state.step = step;
  $('tab-calm').dataset.step = step;
  for (const name of ['pick', 'breathe', 'result']) $('step-' + name).classList.toggle('active', name === step);
  if (step === 'pick') showResumePrompt();
  queueMicrotask(focusActiveScreen);
  syncBackStack();
}

function setTab(tab) {
  if (state.tab === 'calm' && tab !== 'calm' && state.step === 'breathe') {
    pauseClock();
    state.breathToken++;
    state.finishing = false;
    stopBreathing();
    const done = Boolean(state.breath?.done);
    $('mode-note').textContent = done ? '已暫停。按下方按鈕重新產生證明書。' : '已暫停。按下方按鈕繼續吹。';
    $('mode-button').hidden = done;
    $('retry-certificate').hidden = !done;
  }
  if (state.tab === 'settings' && tab !== 'settings' && (state.stream || state.micStop)) stopMicrophone();
  if (state.tab === 'settings' && tab !== 'settings') cancelResetConfirm();
  if (state.tab === 'certificates' && tab !== 'certificates') state.viewerToken++;
  if (state.tab === 'games' && tab !== 'games') stopGameMic();
  state.tab = tab;
  for (const name of ['calm', 'games', 'collection', 'certificates', 'settings']) {
    $('tab-' + name).classList.toggle('active', name === tab);
  }
  document.querySelectorAll('.nav-button').forEach(button => {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (tab === 'collection') renderCollection();
  if (tab === 'certificates') { void ensureTemplates(); renderCertificates(); }
  if (tab === 'settings' && consentGate) $('funnel-switch').checked = consentGate.checked;
  if (tab === 'games') showGameHome();
  else queueMicrotask(focusActiveScreen);
  syncBackStack();
}

function renderCategories() {
  $('category-buttons').replaceChildren(...CATEGORIES.map(item => {
    const button = document.createElement('button');
    button.className = 'category-button' + (state.category === item.id ? ' selected' : '');
    button.type = 'button';
    const icon = document.createElement('img');
    icon.src = ASSETS.catIcon(item.id);
    icon.alt = '';
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = item.label;
    button.append(icon, label);
    button.setAttribute('aria-pressed', String(state.category === item.id));
    button.addEventListener('click', () => {
      state.category = item.id;
      funnelStep('選類別');
      $('start-button').disabled = false;
      for (const other of $('category-buttons').children) {
        const selected = other === button;
        other.classList.toggle('selected', selected);
        other.setAttribute('aria-pressed', String(selected));
      }
    });
    return button;
  }));
}

function renderLevel() {
  $('before-label').textContent = LEVEL_LABELS[state.before - 1];
  const puffer = $('pick-puffer');
  const src = levelPuff(state.before);
  if (!puffer.src.endsWith(src.slice(1))) puffer.src = src;
  puffer.style.setProperty('--scale', String(LEVEL_SCALE[state.before - 1]));
  puffer.classList.toggle('shaking', state.before >= 4);
  puffer.style.animationDuration = `${Math.max(.08, .25 - state.before * .03)}s`;
  const input = $('before-level');
  input.style.setProperty('--fill', `${(state.before - 1) * 25}%`);
  input.setAttribute('aria-valuetext', LEVEL_LABELS[state.before - 1]);
}

function showResumePrompt() {
  const pending = readPending();
  $('resume-prompt').hidden = !pending || !CATEGORIES.some(item => item.id === pending.category);
}

function checkpointBreath(force = false) {
  if (state.demo || state.step !== 'breathe' || !state.breath || state.breath.done) return;  // 示範畫面不寫暫存
  if (state.breath.seconds <= 0) return;  // 還沒吹出進度就不寫，免得把上次吹到一半的暫存蓋成 0（11/22 M7）
  const now = Date.now();
  if (!force && (state.breath.seconds === state.pendingSeconds || now - state.pendingWrittenAt < 500)) return;
  state.pendingWrittenAt = now;
  state.pendingSeconds = state.breath.seconds;
  savePending(state.category, state.before, state.breath.seconds, now);
}

function resumeBreathing() {
  const pending = readPending();
  if (!pending || !CATEGORIES.some(item => item.id === pending.category)) { showResumePrompt(); return; }
  state.category = pending.category;
  state.before = pending.before;
  $('before-level').value = String(state.before);
  renderCategories();
  renderLevel();
  $('start-button').disabled = false;
  beginBreathing();
  state.breath.seconds = Math.min(pending.seconds, state.breath.targetSeconds - 0.001);
  state.startedAt = Date.now() - Math.max(0, pending.seconds * 1000);
  updateProgress();
  checkpointBreath(true);
}

function stopMicrophone() {
  state.token++;
  state.micStop?.();
  state.micStop = null;
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  if (state.stream) state.stream.getTracks().forEach(track => track.stop());
  state.stream = null;
  if (state.audioContext) state.audioContext.close().catch(() => {});
  state.audioContext = null;
}

function stopBreathing() {
  stopMicrophone();
  glowLevel = 0;  // 亮光熄掉（0.9.9）
  $('ring').style.setProperty('--glow', '0');
  $('ring').classList.remove('glow-ok');
}

// 0.9.9 Miles：「某些角度吹沒反應，要完全正對孔才有」→ 圓環即時亮光：聽到在吹就淡藍微亮、越接近越亮；吹對了變陶土橘
let glowLevel = 0;
function showGlow(volume, lowRatio, calibration, options = {}) {
  const ring = options.ring ?? $('ring');
  const gentle = gentleFrom(calibration);
  const floor = options.floor ?? state.floor;
  const threshold = Math.max(floor * FLOOR_FACTOR, floor + gentle);
  const raw = Math.min(1, volume / threshold) * Math.min(1, lowRatio / LOW_RATIO_MIN);
  glowLevel = glowLevel * 0.6 + raw * 0.4;  // 平滑，不閃
  const ok = options.ok ?? ['gentle', 'full'].includes(state.breath.event);
  ring.style.setProperty('--glow', ok ? '1' : glowLevel.toFixed(2));
  ring.classList.toggle('glow-ok', ok);
  if (options.done ?? state.breath.done) return;
  (options.hint ?? $('ring-hint')).textContent = ok ? '對了！繼續吹' : glowLevel > 0.25 ? '再靠近一點' : options.idleText ?? '消氣中';
}

// 0.9.6：藏起來的測試數值——設定頁連點版本號 5 下開關（Miles 回報吹不動時截圖用）
function showDebug(volume, lowRatio, calibration) {
  const el = $('breath-debug');
  if (!read('debug', false)) { el.hidden = true; return; }
  el.hidden = false;
  const gentle = gentleFrom(calibration);
  const threshold = Math.max(state.floor * FLOOR_FACTOR, state.floor + gentle);
  const names = { idle: '等待', gentle: '吹氣中', hiccup: '打嗝', reinflate: '鼓回去', full: '換氣', done: '完成' };
  el.textContent = `音量 ${volume.toFixed(3)}｜門檻 ${threshold.toFixed(3)}｜低頻 ${Math.round(lowRatio * 100)}%｜${names[state.breath.event] ?? state.breath.event}｜降噪${read('nsOn', false) ? '開' : '關'}`;
}

// 麥克風打不開時講清楚原因（10/17 Miles 真機：只寫「無法使用」查不出來）
function micErrorText(error) {
  const name = error?.name || error?.message || '未知';
  // 0.18：畫面不給使用者看英文錯誤代碼；代碼只在測試數值打開時附上
  const code = read('debug', false) ? `（${name}）` : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    const inApp = /\bLine\/|FBAN|FBAV|FB_IAB|Instagram/i.test(globalThis.navigator?.userAgent ?? '');  // LINE／Facebook／Instagram 內建瀏覽器
    const nativeApp = Boolean(window.qipupuNative) || location.protocol === 'app:' || location.host === 'appassets.androidplatform.net';
    if (window.qipupuNative?.ios || location.protocol === 'app:') {
      return `還沒允許使用麥克風${code}：到 iPhone 的「設定」裡找到氣噗噗，把「麥克風」打開，再按下方按鈕。`;
    }
    if (inApp && !nativeApp) {
      return `麥克風打不開${code}：LINE、Facebook、Instagram 這類 App 內建的瀏覽器常常不給麥克風。請按右上角選單，選「用預設瀏覽器打開」，打開後再按下方按鈕。`;
    }
    return nativeApp
      ? `還沒允許使用麥克風${code}：到手機的 設定 → 應用程式 → 氣噗噗 → 權限 → 麥克風，改成「使用期間允許」，再按下方按鈕。`
      : `還沒允許使用麥克風${code}：到瀏覽器網址列旁的網站設定，允許使用麥克風，再按下方按鈕。`;
  }
  if (name === 'NotFoundError') return `找不到麥克風${code}，請確認手機的麥克風可以使用。`;
  if (name === 'TimeoutError') return '麥克風沒回應，請重試。';
  if (name === 'NotReadableError' || name === 'AbortError') return `麥克風正被別的 App 使用，或被系統關掉了${code}：關掉通話或錄音的 App，並檢查快速設定的「麥克風存取」，再按下方按鈕。`;
  return `麥克風暫時打不開${code}，請再按一次下方按鈕。`;
}

function setPuffImage(puffer, src) {
  if (!puffer.src.endsWith(src.slice(1))) puffer.src = src;
}

function updateProgress() {
  const ratio = progress(state.breath);
  const value = Math.round(ratio * 100);
  const ring = $('ring');
  ring.style.setProperty('--p', String(value));
  ring.setAttribute('aria-valuenow', String(value));
  $('progress-text').textContent = `${value}%`;
  const puffer = $('breath-puffer');
  // 0.9.4 Miles：選 1（小河豚）一進吹氣畫面卻變成最大最氣的那隻 → 起點照「有多氣」，再隨進度縮小
  const startScale = 0.7 + 0.3 * (state.before - 1) / 4;  // 1→0.7、5→1
  puffer.style.setProperty('--scale', String(startScale * (1 - ratio * .4)));
  const hiccuping = state.breath.event === 'hiccup' || state.breath.cooldownMs > 0;  // 打嗝圖停留整段冷卻（約 0.8 秒），不要只閃一格
  puffer.classList.toggle('hiccup', hiccuping);
  const finished = puffer.classList.contains('finished');
  setPuffImage(puffer, finished ? ASSETS.puff.relaxed : hiccuping ? ASSETS.puff.hiccup : ratio > 0.03 ? ASSETS.puff.deflating : levelPuff(state.before));
  if (state.breath.event === 'hiccup') {
    $('breath-message').textContent = '嗝！慢一點～';
    sound('hiccup');
  } else if (state.breath.event === 'idle' && state.breath.cooldownMs === 0 && $('breath-message').textContent.startsWith('嗝')) {
    $('breath-message').textContent = '';  // 0.8：打嗝完平靜下來就收掉提示
  } else if (state.breath.event === 'full') {
    $('breath-message').textContent = '這口夠了，換口氣～';
  } else if (state.breath.event === 'reinflate') {
    $('breath-message').textContent = '停下來了，河豚又慢慢鼓起來～';
  } else if (state.breath.event === 'gentle') {
    $('breath-message').textContent = '';
    if (Date.now() - state.lastPuff > 650) {
      sound('puff');
      haptic('medium');
      state.lastPuff = Date.now();
      addBubble();
    }
  }
  if (state.breath.done) finishBreathing();  // 暫存等證明書存好才清，中途被系統收掉還能續吹（11/22 L5）
  else checkpointBreath();
}

function addBubble() {
  const bubble = document.createElement('span');
  bubble.className = 'bubble';
  bubble.style.left = `${48 + Math.random() * 25}%`;
  $('bubbles').append(bubble);
  setTimeout(() => bubble.remove(), 950);
}

// 暫停或切走的時間不算進證明書秒數（11/22）
function pauseClock() { if (!state.pausedAt) state.pausedAt = Date.now(); }
function resumeClock() {
  if (state.pausedAt) state.startedAt += Date.now() - state.pausedAt;
  state.pausedAt = 0;
}

function startMic() {
  resumeClock();
  pauseClock();  // 等授權、聽周圍聲音的時間不算；onReady 才開始走
  stopBreathing();
  state.mode = 'mic';
  $('breath-instruction').textContent = '慢慢吹，讓河豚消氣——';
  $('ring-hint').textContent = '消氣中';
  $('mode-button').hidden = true;
  $('mode-note').textContent = '先別吹，聽 1 秒周圍聲音…';
  const calibration = read('calibration2', null);
  state.micStop = startBreathInput(({ volume, lowRatio, dtMs, floor, gentleMin, hardMax }) => {
      state.floor = floor;
      showDebug(volume, lowRatio, calibration);
      showGlow(volume, lowRatio, calibration);
      state.breath = stepBreath(state.breath, {
        volume, floor, dtMs, lowRatio, gentleMin, hardMax,
      });
      const event = state.breath.event;
      updateProgress();
      return event;
  }, { calibration,
    onReady: () => { resumeClock(); $('mode-note').textContent = '對著螢幕上的河豚，慢慢吹'; },
    onError: error => {
      $('mode-note').textContent = micErrorText(error);
      $('mode-button').hidden = false;
    },
  });
}

function beginBreathing() {
  if (!state.category) return;
  funnelStep('開始吹氣');
  state.finishing = false;
  state.breathToken++;
  state.certificateArgs = null;
  $('retry-certificate').hidden = true;
  state.pausedAt = 0;
  state.startedAt = Date.now();  // 證明書上的「吹氣 N 秒」＝從這裡到消完實際經過（含打嗝重來）
  state.breath = createBreathState(state.before);
  state.pendingWrittenAt = 0;
  state.pendingSeconds = NaN;
  $('resume-prompt').hidden = true;
  state.lastPuff = 0;
  void ensureTemplates();
  preloadBreathImages();
  preloadFormImage(state.category);
  $('breath-puffer').classList.remove('finished');
  $('breath-message').textContent = '';
  setStep('breathe');
  checkpointBreath(true);
  updateProgress();
  startMic();
}

async function finishBreathing() {
  if (state.finishing) return;
  state.finishing = true;
  pauseClock();  // 吹完就停錶，動畫、讀範本、等重試都不算進吹氣秒數（11/22）
  const token = ++state.breathToken;
  stopBreathing();
  $('breath-message').textContent = '噗——';
  $('breath-puffer').classList.add('finished');
  $('breath-puffer').style.setProperty('--scale', '0.6');
  setPuffImage($('breath-puffer'), ASSETS.puff.relaxed);
  sound('finish');
  await new Promise(resolve => setTimeout(resolve, 650));
  if (state.step !== 'breathe' || state.tab !== 'calm' || state.breathToken !== token) return;
  await generateCertificate(token);
}

async function generateCertificate(token = ++state.breathToken) {
  if (state.finishing && $('retry-certificate').hidden === false) return;
  state.finishing = true;
  $('retry-certificate').hidden = true;
  $('mode-note').textContent = '證明書範本讀取中…';
  const templatesReady = ensureTemplates();
  const pending = state.templatesPromise;
  let timeout;
  const loadedTemplates = await Promise.race([
    templatesReady,
    new Promise(resolve => { timeout = setTimeout(() => resolve([]), 8000); }),
  ]);
  if (state.templatesSource !== 'formal') state.templates = loadedTemplates;
  clearTimeout(timeout);
  if (!state.templates.length && state.templatesPromise === pending) state.templatesPromise = null;
  if (state.step !== 'breathe' || state.tab !== 'calm' || state.breathToken !== token) return;
  if (!state.templates.length) {
    $('mode-note').textContent = '證明書範本讀取失敗，請再試一次。';
    $('retry-certificate').hidden = false;
    state.finishing = false;
    return;
  }
  const now = new Date();
  const today = dateKey(now);
  const usedIds = recentTemplateIds(certificates(), now, 30, sessions());
  const template = selectTemplate(state.templates, { category: categoryInfo(state.category).label, level: state.before, date: now, usedIds });
  if (!template) {
    $('mode-note').textContent = '證明書範本讀取失敗，請再試一次。';
    $('retry-certificate').hidden = false;
    state.finishing = false;
    return;
  }
  pauseClock();
  const sec = Math.max(1, Math.round((state.pausedAt - state.startedAt) / 1000));
  const pct = inflatePercent(state.before);
  const n = countForDay(state.category, now) + 1;
  const serial = makeSerial(now, sessions().filter(item => item && new Date(item.ts).toDateString() === now.toDateString()).length + 1);
  const certificateArgs = { template, categoryLabel: categoryInfo(state.category).label, date: now, serial, n, pct, sec };
  let png;
  try { png = await drawCertificate(certificateArgs); }
  catch {
    if (state.step === 'breathe' && state.tab === 'calm' && state.breathToken === token) {
      $('mode-note').textContent = '證明書產生失敗，請再試一次。';
      $('retry-certificate').hidden = false;
      state.finishing = false;
    }
    return;
  }
  if (state.step !== 'breathe' || state.tab !== 'calm' || state.breathToken !== token) return;
  const saveArgs = { ts: now.toISOString(), category: state.category, before: state.before, templateId: template.id, text: { title: template.title, body: template.body, reward: template.reward }, date: today, serial, pct, sec, n };
  const saved = await saveCompletionLocked(saveArgs);
  if (saved.saved) clearPending();
  if (state.step !== 'breathe' || state.tab !== 'calm' || state.breathToken !== token) return;  // 等鎖的時候已離開：紀錄存了，畫面不動
  state.currentSession = saved.saved ? (saved.sessionId ?? saved.sessionIndex) : null;
  state.saveArgs = saved.saved ? null : saveArgs;  // 沒存成留著同一組參數（同一個 id），給「再存一次」用
  state.certificateArgs = certificateArgs;
  state.png = png;
  const content = fillTemplate(template, { n, date: now });
  $('result-image').alt = `${content.title}。${statementText({ categoryLabel: categoryInfo(state.category).label, pct, sec })}${content.body}。${content.reward}。${displayDate(now)}，第 ${serial} 號。`;
  showResult(saved.first);
  $('collect-button').textContent = saved.saved ? '收進圖鑑' : '再存一次';
  $('collect-button').disabled = false;
  if (!saved.saved) window.qipupuNativeToast('這次沒存成，但證明書還能存成圖。');
}

// 沒存成時「收進圖鑑」鈕變「再存一次」：同一組參數、同一個 id 重存，不會多一筆；存成了就回復成收進圖鑑
async function retrySave() {
  const button = $('collect-button');
  const args = state.saveArgs;
  if (!args) return;
  button.disabled = true;
  const saved = await saveCompletionLocked(args);
  if (state.saveArgs !== args) return;  // 等鎖時已經開始下一次：紀錄存了，不動新的畫面
  button.disabled = false;
  if (!saved.saved) { window.qipupuNativeToast('還是沒存成，可以先把證明書存成圖。'); return; }
  clearPending();
  state.currentSession = saved.sessionId ?? saved.sessionIndex;
  state.saveArgs = null;
  button.textContent = '收進圖鑑';
  window.qipupuNativeToast('存好了。');
}

function showResult(first) {
  funnelStep('消完氣');
  funnelStep('第一個成果');  // 拿到消氣證明書
  $('result-image').src = state.png;
  const art = first ? formImage(state.category) : ASSETS.puff.relaxed;  // 新拿到形態豚就讓牠站在證明書下面
  $('result-puffer').src = art;
  renderAfter(null);
  setStep('result');
  if (first) {
    $('reveal-name').textContent = `${categoryInfo(state.category).name}登場！`;
    $('reveal-puffer').src = formImage(state.category);
    $('reveal').hidden = false;
    openDialog($('reveal'));
    clearTimeout(revealTimer);
    revealTimer = setTimeout(closeReveal, 5000);
    sound('reveal');
  }
}

function renderAfter(selected) {
  $('after-note').textContent = '';
  $('after-help').hidden = true;
  $('after-buttons').replaceChildren(...[1, 2, 3, 4, 5].map(value => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = String(value);
    button.className = value === selected ? 'selected' : '';
    button.setAttribute('aria-pressed', String(value === selected));
    button.setAttribute('aria-label', `現在還有多氣：${value}`);
    button.addEventListener('click', async () => {
      const help = helpFor(value, state.category);   // 不管有沒有存成都要看得到
      $('after-help').hidden = !help.line1925;
      $('after-help-113').hidden = !help.line113;
      if (state.currentSession === null || !(await setAfterLocked(state.currentSession, value))) {
        window.qipupuNativeToast('這次沒存成。');
        return;
      }
      for (const other of $('after-buttons').children) {
        const active = other === button;
        other.classList.toggle('selected', active);
        other.setAttribute('aria-pressed', String(active));
      }
      $('after-note').textContent = afterNote(state.before, value);
      button.focus();
    });
    return button;
  }));
}

function renderCollection(preview = null) {
  const found = preview ?? collection();
  $('collection-grid').replaceChildren(...CATEGORIES.map(item => {
    const card = document.createElement('div');
    card.className = 'collection-card' + (found[item.id] ? '' : ' locked');
    const icon = document.createElement('img');
    icon.className = 'mini-puffer';
    icon.src = formImage(item.id);  // 沒拿到的用同一張圖的剪影（CSS filter）
    icon.alt = '';
    const words = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = found[item.id] ? item.name : '？？？';
    const detail = document.createElement('small');
    detail.textContent = found[item.id] ? `${found[item.id].replaceAll('-', '').slice(4, 6)}/${found[item.id].replaceAll('-', '').slice(6)} 初見 · ${countFor(item.id)} 次` : '還沒遇見';
    words.append(title, detail);
    card.append(icon, words);
    return card;
  }));
}

function parseDate(key) {
  if (!key) return new Date(NaN);   // 缺日期的舊證明書：顯示「日期不詳」，不顯示 1899 年
  const digits = key.replaceAll('-', '');
  return new Date(Number(digits.slice(0, 4)), Number(digits.slice(4, 6)) - 1, Number(digits.slice(6, 8)));
}

function certificateSession(item) {
  if (typeof item.category === 'string' && Number.isInteger(Number(item.before)) &&
      Number(item.before) >= 1 && Number(item.before) <= 5 &&
      Number.isInteger(Number(item.n)) && Number(item.n) >= 1) {
    return { category: item.category, before: Number(item.before), n: Number(item.n) };
  }
  const daily = sessions().filter(session => session?.ts && dateKey(new Date(session.ts)) === item.date.replaceAll('-', ''));
  const index = Number(item.serial?.slice(4)) - 1;
  const session = daily[index];
  return {
    category: session?.category ?? 'other',
    before: session?.before ?? 3,
    n: session ? daily.slice(0, index + 1).filter(row => row.category === session.category).length : 1,
  };
}

// 證明書存了當時的文字就用它；舊的照編號找，正式檔沒有（備援範本）再找備援檔（品質長 11/22）
async function certificateTemplate(item) {
  const text = item.text;
  if (text && ['title', 'body', 'reward'].every(key => typeof text[key] === 'string' && text[key])) {
    return { id: item.templateId, title: text.title, body: text.body, reward: text.reward };
  }
  // 沒存文字的舊證明書：0.31 之後改過的句子，先用當時的原句（只在真的遇到時才抓小檔）
  const before = await oldTemplate(item.templateId);
  if (before) return before;
  const templates = await ensureTemplates();
  let found = templates.find(t => t.id === item.templateId);
  if (!found && templates.length && state.templatesSource !== 'formal') {
    found = (await retryFormalTemplates()).find(t => t.id === item.templateId);
  }
  if (found || !templates.length) return found ?? null;  // 空的＝正式檔與備援都剛試過
  try {
    const response = await fetch('./data/templates.sample.json');
    const list = response.ok ? await response.json() : [];
    return (Array.isArray(list) && list.find(t => t?.id === item.templateId)) || null;
  } catch { return null; }
}

// 0.31 → 現行被改過的句子：{編號: [標題, 內文, 獎勵]}；改句一律換新編號，不再改這份
async function oldTemplate(id) {
  let list = {};
  try {
    state.oldTemplatesPromise ??= fetch('./data/old_templates_0.31.json').then(response => response.ok ? response.json() : {});
    list = await state.oldTemplatesPromise;
  } catch { state.oldTemplatesPromise = null; }
  const row = list && Object.hasOwn(list, id) ? list[id] : null;
  return Array.isArray(row) && row.length === 3 && row.every(part => typeof part === 'string' && part)
    ? { id, title: row[0], body: row[1], reward: row[2] } : null;
}

function renderCertificates() {
  const list = certificates();
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = '還沒有證明書，先消一口氣吧。';
    $('certificate-list').replaceChildren(empty);
    return;
  }
  $('certificate-list').replaceChildren(...list.map(item => {
    const { category, n, before } = certificateSession(item);
    const row = document.createElement('button');
    row.className = 'certificate-row';
    row.type = 'button';
    const info = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = `${categoryInfo(category).label}的消氣證明書`;
    const detail = document.createElement('small');
    detail.textContent = item.date ? `${displayDate(parseDate(item.date))}${item.serial ? ` · 第 ${item.serial} 號` : ''}` : '舊證明書';
    info.append(title, detail);
    const arrow = document.createElement('span');
    arrow.textContent = '›';
    row.append(info, arrow);
    row.addEventListener('click', async () => {
      const token = state.viewerToken = (state.viewerToken ?? 0) + 1;  // 連點兩列或離開這頁後，較慢的那張不再蓋上來（11/22 L2）
      const stale = () => state.tab !== 'certificates' || token !== state.viewerToken;
      const template = await certificateTemplate(item);
      if (stale()) return;
      if (!template) { window.qipupuNativeToast('證明書範本讀取失敗，請再試一次。'); return; }
      // 0.1 版存的證明書沒有鼓脹%與秒數，用當時的「多氣」補一個合理值
      const pct = item.pct ?? inflatePercent(before, () => .5);
      const sec = item.sec ?? BASE_SECONDS[before - 1];
      let png;
      try { png = await drawCertificate({ template, categoryLabel: categoryInfo(category).label, date: parseDate(item.date), serial: item.serial, n, pct, sec }); }
      catch {
        if (!stale()) window.qipupuNativeToast('證明書產生失敗，請再試一次。');
        return;
      }
      if (stale()) return;
      $('viewer-image').src = png;
      const date = parseDate(item.date);
      const content = fillTemplate(template, { n, date });
      $('viewer-image').alt = `${content.title}。${statementText({ categoryLabel: categoryInfo(category).label, pct, sec })}${content.body}。${content.reward}。${displayDate(date)}，第 ${item.serial} 號。`;
      openDialog($('viewer'), row);
      syncBackStack();
    });
    return row;
  }));
}

function downloadPng(png = state.png) {
  const now = new Date();
  const pad = value => String(value).padStart(2, '0');
  const name = `qipupu-${dateKey(now)}-${pad(now.getHours())}${pad(now.getMinutes())}.png`;
  const link = document.createElement('a');
  if (!('download' in link)) return false;
  link.download = name;
  link.href = png;
  link.click();
  return true;
}

function showSaveImage(png) {
  $('save-image').src = png;
  openDialog($('save-image-viewer'));
  syncBackStack();
}

function isSafariIOS() {
  return /(?:iPhone|iPad|iPod)/.test(navigator.userAgent || '') &&
    /Safari/.test(navigator.userAgent || '') && !/(?:CriOS|FxiOS|EdgiOS)/.test(navigator.userAgent || '');
}

async function saveOrShare(type, png = null) {
  try {
    if (png === null && state.certificateArgs) png = await drawCertificate({ ...state.certificateArgs, share: true });
    if (!png) throw new Error('missing png');
    if (window.qipupuNative?.postMessage) {
      // 現有殼的分享／存圖不回覆，加逾時會誤報失敗；殼支援 replyTo 後再接 request（WO-39 回報「尚未確定」）
      window.qipupuNative.postMessage(JSON.stringify({ type, png }));
      return;
    }
    // 存圖：非 iPhone Safari 照舊直接下載；只有 iPhone Safari 才先試分享面板、最後退到長按存圖
    if (type === 'save' && !isSafariIOS()) {
      if (!downloadPng(png)) showSaveImage(png);
      return;
    }
    try {
      const blob = await (await fetch(png)).blob();
      const file = new File([blob], 'qipupu.png', { type: 'image/png' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: SHARE_TEXT });
        return;
      }
    } catch (error) {
      if (error?.name === 'AbortError') return;
    }
    if (isSafariIOS() || !downloadPng(png)) showSaveImage(png);
  } catch (error) {
    if (error?.name === 'AbortError') return;
    window.qipupuNativeToast(error?.name === 'TimeoutError'
      ? (type === 'share' ? '分享沒回應，請再試一次。' : '存圖沒回應，請再試一次。')
      : '分享失敗，再試一次');
  }
}

async function calibrate() {
  $('calibrate-status').textContent = '先安靜 1 秒，再慢慢吹 2 秒…';
  stopMicrophone();
  const quiet = [], blowing = [];
  let ticks = 0;
  const sample = value => {
    (ticks < 20 ? quiet : blowing).push(value);
    ticks++;
    if (ticks === 20) $('calibrate-status').textContent = '現在慢慢吹 2 秒～';
    if (ticks < 60) return;
    const floor = averageFloor(quiet);
    const heard = averageFloor(blowing) - floor;
    if (heard < .004) {
      $('calibrate-status').textContent = '沒聽到吹氣，再試一次，靠近一點慢慢吹。';
      stopMicrophone();
      return;
    }
    const gentle = Math.max(.012, heard);
    try {
      write('calibration2', { floor, gentleMin: gentleFrom({ gentleMin: Math.max(.008, gentle * .45) }), hardMax: Math.max(HARD_MAX, gentle * 2.2) });
      $('calibrate-status').textContent = '試吹完成，下次吹氣會使用這次的設定。';
    } catch {
      $('calibrate-status').textContent = '校準沒存成，這次先用預設值。';
    } finally { stopMicrophone(); }
  };
  if (window.qipupuNative?.ios) {
    state.micStop = startNativeMic(sample, error => {
      stopMicrophone();
      $('calibrate-status').textContent = micErrorText(error);
    });
    return;
  }
  try {
    const token = ++state.token;
    const stream = await navigator.mediaDevices.getUserMedia(micConstraints());
    if (token !== state.token || document.hidden || state.tab !== 'settings') {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    state.stream = stream;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const audioContext = new AudioContextClass();
    state.audioContext = audioContext;
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    audioContext.createMediaStreamSource(stream).connect(analyser);
    const buffer = new Uint8Array(analyser.fftSize);
    state.timer = setInterval(() => {
      if (token !== state.token) return;
      sample(readVolume(analyser, buffer));
    }, SAMPLE_MS);
  } catch (error) {
    stopMicrophone();
    $('calibrate-status').textContent = micErrorText(error);
  }
}

function stopGameMic() {
  state.gameMicStop?.();
  state.gameMicStop = null;
  glowLevel = 0;
  $('game-ring').style.setProperty('--glow', '0');
  $('game-ring').classList.remove('glow-ok');
}

function setGameScreen(name) {
  state.gameScreen = name;
  if (name !== 'play') stopGameMic();
  for (const screen of ['home', 'levels', 'play', 'result']) {
    $('game-' + screen).classList.toggle('active', name === screen);
  }
  queueMicrotask(focusActiveScreen);
  syncBackStack();
}

// 0.18：手機返回鍵／右滑回上一層，不要直接跳出 App（陌生人最常因此給一星；Miles 10/21 在溫故也要求同樣行為）
// 做法：不在首頁時，網頁歷史裡留一格；按返回＝吃掉那一格，我們自己退一層，還沒回到首頁就再留一格。
function atRoot() { return state.tab === 'calm' && state.step === 'pick' && $('viewer').hidden && $('reveal').hidden && $('save-image-viewer').hidden && $('funnel-consent').hidden && $('backup-dialog').hidden; }
let returningToRoot = false;
function syncBackStack() {
  if (atRoot() && history.state?.qipupuInner && !returningToRoot) {
    returningToRoot = true;
    history.back();
  } else if (!atRoot() && !history.state?.qipupuInner) history.pushState({ qipupuInner: true }, '');
}
function goBackOneLevel() {
  if (!$('funnel-consent').hidden) { history.pushState({ qipupuInner: true }, ''); return; }
  if (!$('backup-dialog').hidden) { closeBackup(); return; }
  if (!$('viewer').hidden) { closeViewer(); return; }
  if (!$('save-image-viewer').hidden) { closeSaveImage(); return; }
  if (!$('reveal').hidden) { closeReveal(); return; }
  if (state.tab === 'games') {
    const screen = state.gameScreen ?? 'home';
    if (screen === 'play' || screen === 'result') showGameLevels();
    else if (screen === 'levels') showGameHome();
    else setTab('calm');
  } else if (state.tab !== 'calm') setTab('calm');
  else if (state.step !== 'pick') setStep('pick');
}

function gameImage(src, fallback, className) {
  const host = document.createElement('span');
  host.className = className;
  const img = document.createElement('img');
  img.alt = '';
  img.setAttribute('aria-hidden', 'true');
  img.draggable = false;
  const backup = document.createElement('span');
  backup.className = 'game-art-fallback';
  backup.textContent = fallback;
  backup.hidden = true;
  img.addEventListener('error', () => { img.hidden = true; backup.hidden = false; });
  img.addEventListener('load', () => { img.hidden = false; backup.hidden = true; });
  host.append(img, backup);
  const art = { host, img, backup };
  setGameImage(art, src);
  return art;
}

function setGameImage(art, src) {
  if (art.img.getAttribute('src') === src) return;
  art.img.hidden = false;
  art.backup.hidden = true;
  art.img.src = src;
}

function gameStars(container, earned) {
  container.replaceChildren(...Array.from({ length: 3 }, (_, index) => {
    const on = index < earned;
    return gameImage(on ? GAME_ASSETS.starOn : GAME_ASSETS.starOff,
      on ? '★' : '☆', 'game-star').host;
  }));
  container.setAttribute('aria-label', `${earned} 顆星，共 3 顆`);
}

async function showGameHome() {
  setGameScreen('home');
  if (!GAMES) {
    try { await loadGames(); }
    catch { $('game-home-record').textContent = '挑戰暫時無法載入，切換分頁後可重試。'; return; }
  }
  if (state.tab !== 'games') return;
  import('./games/prefetch.js').then(module => module.prefetchGameArt()).catch(() => {});  // 78 張美術不在首次安裝裡：第一次進挑戰才在閒置時背景取（動態載入，不拖慢首頁）
  $('game-cards').replaceChildren(...Object.entries(GAMES).map(([id, game]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'game-card';
    const icon = gameImage(GAME_ASSETS[id].puff, GAME_ASSETS[id].icon, 'game-card-icon').host;
    const copy = document.createElement('span');
    const title = document.createElement('strong'); title.textContent = game.name;
    const about = document.createElement('small'); about.textContent = game.about;
    copy.append(title, about);
    const stars = document.createElement('b'); stars.textContent = `★ ${totalStars(id)}/30`;
    button.append(icon, copy, stars);
    button.addEventListener('click', () => showGameLevels(id));
    return button;
  }));
  $('game-home-record').textContent = `最長連續一口氣 ${(record('longestBreathMs') / 1000).toFixed(1)} 秒`;
}

function showGameLevels(id = state.gameId) {
  state.gameId = id;
  setGameScreen('levels');
  $('game-levels-title').textContent = GAMES[id].name;
  const recordKey = { candles: 'candlesMax', notes: 'notesMax', soup: 'longestBreathMs',
    socks: 'socksFound', truck: 'truckStreak', meeting: 'meetingPerfect' }[id];
  const value = record(recordKey);
  $('game-levels-record').textContent = id === 'soup' ? `最長連續一口氣 ${(value / 1000).toFixed(1)} 秒`
    : id === 'socks' ? `累計找回 ${value} 隻襪子`
    : id === 'truck' ? `最高連續命中 ${value} 拍`
    : id === 'meeting' ? `完美定格 ${value} 次`
    : `一口氣最多 ${value} ${id === 'candles' ? '根' : '張'}`;
  $('game-level-grid').replaceChildren(...Array.from({ length: 10 }, (_, index) => {
    const levelNo = index + 1;
    const button = document.createElement('button');
    button.type = 'button';
    const open = unlocked(id, levelNo);
    button.className = 'game-level' + (open ? '' : ' locked');
    button.disabled = !open;
    const number = document.createElement('strong'); number.textContent = open ? String(levelNo) : '🔒';
    const stars = document.createElement('small');
    const earned = bestStars(id, levelNo);
    if (open && earned) { stars.className = 'game-level-stars'; gameStars(stars, earned); }
    else stars.textContent = open ? '第 ' + levelNo + ' 關' : '尚未解鎖';
    button.append(number, stars);
    button.addEventListener('click', () => startGame(id, levelNo));
    return button;
  }));
}

function gameProgress() {
  const game = state.game;
  if (state.gameId === 'candles') return game.lit.filter(lit => !lit).length / game.config.count;
  if (state.gameId === 'notes') return game.gone / game.config.count;
  if (state.gameId === 'socks') return game.pairs / game.config.pairs;
  if (state.gameId === 'truck') return game.hits / game.config.pattern.filter(beat => beat.hit).length;
  if (state.gameId === 'meeting') return game.stageIndex / game.config.stages.length;
  return (game.config.start - game.temperature) / (game.config.start - game.config.target);
}

function buildCandlesStage(stage, game) {
  stage.className = 'game-stage candles-stage';
  const puff = gameImage(GAME_ASSETS.candles.puff, '🐡', 'game-puff candles-puff');
  const cake = gameImage(GAME_ASSETS.candles.cake, '🎂', 'game-cake');
  const row = document.createElement('div');
  row.className = 'game-candle-row';
  row.style.setProperty('--cols', String(Math.min(15, game.config.count)));
  row.classList.toggle('two-rows', game.config.count > 15);
  const candles = game.lit.map((_, index) => {
    const candle = gameImage(GAME_ASSETS.candles.lit, '🕯️', 'game-candle');
    candle.host.title = `${index + 1} 號蠟燭`;
    row.append(candle.host);
    return candle;
  });
  stage.replaceChildren(puff.host, cake.host, row);
  return { id: 'candles', puff, candles };
}

function buildSoupStage(stage, game) {
  stage.className = 'game-stage soup-stage';
  const scene = GAME_ASSETS.soup.scene[game.config.food];
  const puff = gameImage(GAME_ASSETS.soup.puff, '🐡', 'game-puff soup-puff');
  const bowl = gameImage(scene.hot, scene.emoji, 'game-bowl');
  const thermometer = gameImage(GAME_ASSETS.soup.thermometer, '🌡️', 'game-thermometer');
  const pointer = document.createElement('span');
  pointer.className = 'game-thermometer-pointer';
  thermometer.host.append(pointer);
  const temp = document.createElement('strong'); temp.className = 'game-temperature';
  const food = document.createElement('small'); food.className = 'game-food-label';
  food.textContent = `${game.config.food}・目標 ${game.config.target}°C`;
  stage.replaceChildren(puff.host, bowl.host, thermometer.host, temp, food);
  bowl.host.addEventListener('animationend', () => stage.classList.remove('splashed'));
  return { id: 'soup', puff, bowl, pointer, temp, scene };
}

function buildNotesStage(stage, game) {
  stage.className = 'game-stage notes-stage';
  const desk = gameImage(GAME_ASSETS.notes.desk, '🗒️', 'game-desk');
  const puff = gameImage(GAME_ASSETS.notes.puff, '🐡', 'game-puff notes-puff');
  const remain = document.createElement('strong'); remain.className = 'notes-count';
  const notes = game.phrases.map((phrase, index) => {
    const urgent = Boolean(game.config.urgentEvery && (index + 1) % game.config.urgentEvery === 0);
    const note = gameImage(urgent ? GAME_ASSETS.notes.red : GAME_ASSETS.notes.yellow, '📝', 'game-note');
    note.host.classList.add(`note-place-${index % 4}`);
    if (urgent) note.host.classList.add('urgent');
    const words = document.createElement('span');
    words.className = 'game-note-words';
    words.textContent = phrase;
    note.host.append(words);
    note.host.hidden = index >= 4;
    note.host.addEventListener('animationend', () => {
      note.host.classList.remove('flying');
      note.host.hidden = true;
    });
    return note.host;
  });
  stage.replaceChildren(desk.host, ...notes, puff.host, remain);
  return { id: 'notes', puff, remain, notes, visibleGone: 0 };
}

function gameLabel(className, value = '') {
  const node = document.createElement('div');
  node.className = className;
  node.textContent = value;
  return node;
}

function sockLabel(sock) {
  return `${sock.color}・${sock.pattern}・${sock.size}・${sock.cuff}`;
}

function buildSocksStage(stage) {
  stage.className = 'game-stage socks-stage';
  const background = gameImage(GAME_ASSETS.socks.background, '🧺', 'socks-background');
  const board = gameImage(GAME_ASSETS.socks.board, '失物招領', 'socks-board');
  const target = gameImage(GAME_ASSETS.socks.sock.red, '🧦', 'socks-target');
  const targetText = gameLabel('socks-target-text');
  board.host.append(target.host, targetText);
  const basket = gameImage(GAME_ASSETS.socks.basket, '🧺', 'socks-basket');
  const light = gameImage(GAME_ASSETS.socks.spotlight, '✦', 'socks-light');
  const current = gameImage(GAME_ASSETS.socks.sock.red, '🧦', 'socks-current');
  const detail = gameLabel('socks-detail');
  const puff = gameImage(GAME_ASSETS.socks.puff, '🐡', 'socks-puff');
  const tally = gameLabel('socks-tally');
  stage.replaceChildren(background.host, board.host, basket.host, light.host, current.host,
    detail, puff.host, tally);
  return { id: 'socks', target, targetText, light, current, detail, puff, tally };
}

function buildTruckStage(stage, game) {
  stage.className = 'game-stage truck-stage';
  const background = gameImage(GAME_ASSETS.truck.background, '🏘️', 'truck-background');
  const truck = gameImage(GAME_ASSETS.truck.truck, '🚛', 'truck-vehicle');
  const family = ['dad','mom','kid','grandma'].map((id, index) => {
    const member = gameImage(GAME_ASSETS.truck.family[id].normal, ['🐡','🐡','🐡','🐡'][index], 'truck-family');
    member.host.title = id;
    return { ...member, id };
  });
  const countdown = gameLabel('truck-countdown');
  const lights = game.config.pattern.map((beat, index) => {
    const item = gameImage(GAME_ASSETS.truck.beatOff, '○', 'truck-light');
    item.host.title = `第 ${index + 1} 拍${beat.hit ? '吹' : '空拍'}`;
    // 倒數時就看得出哪拍要吹、哪拍是空拍：圖載入後也留著的文字標記（11/22 M12）
    const mark = document.createElement('span');
    mark.className = beat.hit ? 'truck-mark' : 'truck-mark rest';
    mark.textContent = beat.hit ? '吹' : '空';
    mark.setAttribute('aria-hidden', 'true');
    item.host.append(mark);
    return item;
  });
  const row = gameLabel('truck-lights');
  row.replaceChildren(...lights.map(item => item.host));
  const extras = [gameImage(GAME_ASSETS.truck.umbrella, '☂️', 'truck-extra'),
    gameImage(GAME_ASSETS.truck.cart, '🛒', 'truck-extra')];
  stage.replaceChildren(background.host, truck.host, ...family.map(item => item.host),
    row, countdown, ...extras.map(item => item.host));
  return { id: 'truck', family, lights, countdown, extras };
}

function buildMeetingStage(stage, game) {
  stage.className = 'game-stage meeting-stage';
  const frame = gameImage(GAME_ASSETS.meeting.frame, '💻', 'meeting-frame');
  const prompt = gameLabel('meeting-prompt');
  const background = gameImage(GAME_ASSETS.meeting.background['乾淨書櫃'], '📚', 'meeting-background');
  const face = gameImage(GAME_ASSETS.meeting.face['專心'], '🐡', 'meeting-face');
  const choice = gameLabel('meeting-choice');
  const filter = gameImage(GAME_ASSETS.meeting.filter['河豚董事長'], '👑', 'meeting-filter');
  const boss = gameImage(GAME_ASSETS.meeting.boss, '主管：你覺得呢？', 'meeting-boss');
  const coworkers = Array.from({ length: game.config.coworkers }, (_, index) => gameLabel('meeting-coworker', `同事 ${index + 1} 🐡`));
  stage.replaceChildren(frame.host, prompt, background.host, face.host, choice,
    filter.host, boss.host, ...coworkers);
  return { id: 'meeting', prompt, background, face, choice, filter, boss };
}

function renderGamePlay(tick) {
  const game = state.game;
  const id = state.gameId;
  const stage = $('game-stage');
  const percent = Math.max(0, Math.min(100, Math.round(gameProgress() * 100)));
  $('game-clock').textContent = gameClock(id, game);
  $('game-message').textContent = gameMessage(id, game, state.gameNotice);
  $('game-ring').style.setProperty('--p', String(percent));
  $('game-ring').setAttribute('aria-valuenow', String(percent));
  $('game-progress').textContent = `${percent}%`;
  if (id === 'candles') {
    if (!state.gameArt) state.gameArt = buildCandlesStage(stage, game);
    const art = state.gameArt;
    setGameImage(art.puff, tick?.blowing ? GAME_ASSETS.candles.puffBlow : GAME_ASSETS.candles.puff);
    game.lit.forEach((lit, index) => {
      setGameImage(art.candles[index], lit ? GAME_ASSETS.candles.lit : GAME_ASSETS.candles.out);
      art.candles[index].backup.textContent = lit ? '🕯️' : '•';
      art.candles[index].host.classList.toggle('out', !lit);
    });
  } else if (id === 'soup') {
    if (!state.gameArt) state.gameArt = buildSoupStage(stage, game);
    const art = state.gameArt;
    setGameImage(art.puff, tick?.blowing ? GAME_ASSETS.soup.puffBlow : GAME_ASSETS.soup.puff);
    setGameImage(art.bowl, game.temperature > game.config.target + 5 ? art.scene.hot : art.scene.ok);
    const heat = Math.max(0, Math.min(1, (game.temperature - game.config.target) / (game.config.start - game.config.target)));
    art.pointer.style.top = `${77 - heat * 54}%`;
    art.temp.textContent = `${game.temperature.toFixed(1)}°C`;
    if (game.event === 'splash') stage.classList.add('splashed');
  } else if (id === 'socks') {
    if (!state.gameArt) state.gameArt = buildSocksStage(stage);
    const art = state.gameArt;
    const target = SOCK_CATALOG[game.config.targets[game.pairs] ?? game.config.targets.at(-1)];
    const spot = spotlightAt(game.config, game.elapsedMs);
    setGameImage(art.target, GAME_ASSETS.socks.sock[target.id]);
    setGameImage(art.current, GAME_ASSETS.socks.sock[spot.sock.id]);
    setGameImage(art.puff, tick?.blowing ? GAME_ASSETS.socks.puffBlow : game.wrong ? GAME_ASSETS.socks.sockHat : GAME_ASSETS.socks.puff);  // 錯選過＝頭上戴著襪子
    art.targetText.textContent = sockLabel(target);
    art.current.backup.textContent = '🧦';
    art.current.host.style.background = art.current.img.hidden ? ({ 紅: '#e88b83', 藍: '#86b8e1', 黃: '#f2d27a',
      天藍: '#a0d8ed', 淺藍: '#c6e4ee', 白: '#f5f5f1', 綠: '#9fd39a', 灰: '#b9bcc0', 粉: '#f3b8c8', 米: '#efe2c4' })[spot.sock.color] : '';
    // 小孩尺寸用同一張圖縮小（10/19：素材沒有另畫小孩款）
    art.current.img.style.transform = spot.sock.size === '小孩' ? 'scale(.68)' : '';
    art.target.img.style.transform = target.size === '小孩' ? 'scale(.68)' : '';
    art.current.host.classList.toggle('lit', spot.lit);
    art.light.host.classList.toggle('lit', spot.lit);
    art.detail.textContent = spot.lit ? sockLabel(spot.sock) : '等襪子進聚光燈';
    art.tally.textContent = `配對 ${game.pairs}/${game.config.pairs}　錯選 ${game.wrong}/${game.config.maxWrong}`;
  } else if (id === 'truck') {
    if (!state.gameArt) state.gameArt = buildTruckStage(stage, game);
    const art = state.gameArt;
    const now = game.elapsedMs;
    const current = beatAt(game, now);
    const count = now < game.config.beatMs * 3 ? 3 - Math.floor(now / game.config.beatMs) : 0;
    art.countdown.textContent = count ? `預備 ${count}` : current < 0 ? '等下一拍' : game.config.pattern[current].hit ? '吹！' : '噓，空拍';
    game.config.pattern.forEach((beat, index) => {
      const light = art.lights[index];
      const active = index === current;
      const name = active ? beat.hit ? 'beatOn' : 'beatRest' : 'beatOff';
      setGameImage(light, GAME_ASSETS.truck[name]);
      light.backup.textContent = game.hit[index] ? '✓' : active ? beat.hit ? '🟠' : '噓' : beat.hit ? '○' : '·';
      light.host.classList.toggle('active', active);
      light.host.classList.toggle('rest', active && !beat.hit);
      light.host.classList.toggle('hit', game.hit[index]);
    });
    art.family.forEach((member, index) => setGameImage(member,
      GAME_ASSETS.truck.family[member.id][current >= 0 && game.config.pattern[current].hit ? 'bag' : 'normal']));
    art.extras[0].host.hidden = game.levelNo < 5;
    art.extras[1].host.hidden = game.levelNo < 6;
  } else if (id === 'meeting') {
    if (!state.gameArt) state.gameArt = buildMeetingStage(stage, game);
    const art = state.gameArt;
    const wheel = game.done ? null : wheelAt(game);
    const face = game.expression ?? (wheel?.kind === 'expression' ? wheel.value : game.config.expression ?? '專心');
    const background = game.background ?? (wheel?.kind === 'background' ? wheel.value : '乾淨書櫃');
    setGameImage(art.face, GAME_ASSETS.meeting.face[face]);
    setGameImage(art.background, GAME_ASSETS.meeting.background[background]);
    art.face.backup.textContent = `🐡 ${face}`;
    art.background.backup.textContent = `💻 ${background}`;
    art.prompt.textContent = game.config.prompts[Math.min(game.stageIndex, game.config.prompts.length - 1)];
    art.choice.textContent = wheel ? `${wheel.kind === 'expression' ? '表情' : '背景'}：${wheel.value}${wheel.fake ? ' ⏸' : ''}` : '定格完成';
    art.choice.classList.toggle('best', Boolean(wheel?.best));
    art.filter.host.hidden = !game.filter;
    if (game.filter) { setGameImage(art.filter, GAME_ASSETS.meeting.filter[game.filter]); art.filter.backup.textContent = game.filter; }
    art.boss.host.hidden = game.levelNo !== 8 || game.elapsedMs < 5000;
  } else {
    if (!state.gameArt) state.gameArt = buildNotesStage(stage, game);
    const art = state.gameArt;
    setGameImage(art.puff, tick?.blowing ? GAME_ASSETS.notes.puffBlow : GAME_ASSETS.notes.puff);
    art.remain.textContent = `${game.config.count - game.gone} 張待辦`;
    if (game.gone > art.visibleGone) {
      for (let i = art.visibleGone; i < game.gone; i++) {
        art.notes[i].classList.add('flying');
        art.notes[i].hidden = false;
      }
      art.visibleGone = game.gone;
    }
    for (let i = game.gone; i < Math.min(game.config.count, game.gone + 4); i++) art.notes[i].hidden = false;
  }
}

// 命中與失誤的音效、震動（11/22 M9）：沿用既有開關。長吹的兩款命中只震不響，免得聲音打斷正在吹的辨識。
function gameFeedback(id, game) {
  const notice = state.gameNotice;
  if (notice.fresh && notice.kind === 'good') { sound('hit'); haptic('medium'); }
  if (notice.fresh && notice.kind === 'bad') { sound('miss'); haptic('medium'); }
  if (['extinguish', 'fly'].includes(game.event) && Date.now() - state.lastPuff > 650) {  // 與主流程吹氣震動同一個間隔
    haptic('medium');
    state.lastPuff = Date.now();
  }
  if (id === 'truck') {
    const beat = countdownBeat(game);
    if (beat >= 0 && beat !== state.gameBeat) sound('beat');
    state.gameBeat = beat;
  }
}

function startGame(id, levelNo) {
  stopGameMic();
  state.gameCardToken++;
  state.gameId = id;
  state.gameLevel = levelNo;
  state.game = id === 'notes' ? GAMES[id].create(levelNo, Math.random()) : GAMES[id].create(levelNo);
  state.gameBreathMs = 0;
  state.gameLongestMs = 0;
  state.gamePng = null;
  state.gameArt = null;
  state.gameNotice = null;
  state.gameBeat = -1;
  $('game-play-title').textContent = `${GAMES[id].name}・第 ${levelNo} 關`;
  $('game-instruction').textContent = gameInstruction(id, state.game, GAMES[id].instruction);
  $('game-mic-note').textContent = '先別吹，聽 1 秒周圍聲音…';
  $('game-retry-mic').hidden = true;
  $('game-ring-hint').textContent = ['socks', 'truck', 'meeting'].includes(id) ? '短吹一下' : '慢慢吹';
  setGameScreen('play');
  renderGamePlay();
  startGameMic();
}

function startGameMic() {
  stopGameMic();
  const calibration = read('calibration2', null);
  $('game-mic-note').textContent = '先別吹，聽 1 秒周圍聲音…';
  $('game-retry-mic').hidden = true;
  state.gameMicStop = startBreathInput(tick => {
    showGlow(tick.volume, tick.lowRatio, calibration, {
      ring: $('game-ring'), floor: tick.floor, ok: tick.blowing && tick.strength !== 'hard',
      done: false, hint: $('game-ring-hint'), idleText: ['socks', 'truck', 'meeting'].includes(state.gameId) ? '短吹一下' : '慢慢吹',
    });
    state.gameBreathMs = tick.blowing && tick.strength !== 'hard' ? state.gameBreathMs + tick.dtMs : 0;
    state.gameLongestMs = Math.max(state.gameLongestMs, state.gameBreathMs);
    state.game = GAMES[state.gameId].step(state.game, tick);
    state.gameNotice = nextNotice(state.gameNotice, state.game);
    gameFeedback(state.gameId, state.game);
    renderGamePlay(tick);
    if (state.game.done || state.game.failed) {
      if (state.gameId === 'notes' && state.game.done) {
        const completed = state.game;
        stopGameMic();
        window.setTimeout(() => {
          if (state.game === completed && $('game-play').classList.contains('active')) finishGame();
        }, 460);
      } else finishGame();
    }
    return state.game.event;
  }, { calibration,
    onReady: () => { $('game-mic-note').textContent = ['socks', 'truck', 'meeting'].includes(state.gameId) ? '看準時機，對著螢幕短吹' : '對著螢幕慢慢吹'; },
    onError: error => {
      $('game-mic-note').textContent = micErrorText(error);
      $('game-retry-mic').hidden = false;
    },
  });
}

async function finishGame() {
  stopGameMic();
  const game = state.game;
  const id = state.gameId;
  const levelNo = state.gameLevel;
  let savedGame = null;
  if (!game.done) { sound('miss'); haptic('medium'); }
  if (game.done) {
    sound('reveal');
    haptic('success');
    const records = { longestBreathMs: state.gameLongestMs };
    if (id === 'candles') records.candlesMax = game.maxOneBreath;
    if (id === 'notes') records.notesMax = game.maxOneBreath;
    if (id === 'socks') records.socksFound = game.pairs;
    if (id === 'truck') records.truckStreak = game.maxStreak;
    if (id === 'meeting') records.meetingPerfect = game.perfect;
    // 另一分頁剛重設等會丟例外：當沒存成，結果頁照出來
    try { savedGame = saveResult(id, levelNo, game.stars, records); }
    catch { savedGame = { best: game.stars, saved: false }; }
  }
  setGameScreen('result');
  $('game-result-title').textContent = game.done ? '過關！' : id === 'socks' && game.event === 'tooManyWrong' ? '洗衣機贏了'
    : id === 'truck' ? '垃圾車開走了' : id === 'meeting' && game.event === 'bossSaw' ? '被主管看到了' : '時間到了';
  gameStars($('game-result-stars'), game.done ? game.stars : 0);
  $('game-result-copy').textContent = id === 'candles' ? `一口氣吹熄 ${game.maxOneBreath} 根！`
    : id === 'notes' ? `一口氣吹走 ${game.maxOneBreath} 張！`
    : id === 'socks' ? `找回 ${game.pairs} 雙，錯選 ${game.wrong} 次`
    : id === 'truck' ? `命中 ${game.hits} 拍，搶拍 ${game.extra} 次`
    : id === 'meeting' ? `${game.expression ?? '🐡'}＋${game.background ?? '💻'}，完美定格 ${game.perfect} 次`
    : `最長一口氣 ${(state.gameLongestMs / 1000).toFixed(1)} 秒，${game.config.food} ${game.temperature.toFixed(1)}°C`;
  $('game-result-record').textContent = game.done ? `個人紀錄：${id === 'soup' ? `${(record('longestBreathMs') / 1000).toFixed(1)} 秒`
    : id === 'socks' ? `累計找回 ${record('socksFound')} 隻襪子`
    : id === 'truck' ? `最高連續命中 ${record('truckStreak')} 拍`
    : id === 'meeting' ? `完美定格 ${record('meetingPerfect')} 次`
    : `${record(id === 'candles' ? 'candlesMax' : 'notesMax')} ${id === 'candles' ? '根' : '張'}`}`
    : failHint(id);
  if (game.done && savedGame?.saved === false) $('game-result-record').textContent = '這次沒存成，但過關結果還能存成圖。';
  $('game-next').hidden = !game.done || levelNo === 10 || savedGame?.saved === false;
  $('game-share').hidden = !game.done;
  $('game-save').hidden = !game.done;
  $('game-share').disabled = game.done;
  $('game-save').disabled = game.done;
  if (game.done) {
    const token = ++state.gameCardToken;
    let png;
    try {
      png = await drawGameCard(id, levelNo, { ...game, foundTotal: record('socksFound'),
        longestBreathMs: state.gameLongestMs });
    } catch {
      if (token === state.gameCardToken) window.qipupuNativeToast('紀錄圖沒做成，這次先不能分享。');
      return;
    }
    if (token === state.gameCardToken) {
      state.gamePng = png;
      $('game-share').disabled = false;
      $('game-save').disabled = false;
    }
  }
}

// 帶走紀錄／放回紀錄：一段純文字，複製出去、貼回來；全程不連網、文字一律用 textContent／value 顯示
let backupMode = null, backupParsed = null;
function openBackup(mode) {
  backupMode = mode;
  backupParsed = null;
  $('backup-status').textContent = '';
  if (mode === 'export') {
    $('backup-title').textContent = '帶走紀錄';
    $('backup-note').textContent = '把下面這段文字複製起來，貼到你找得回來的地方（例如備忘錄）。要放回來時，到「放回紀錄」貼上就好。';
    $('backup-text').value = buildBackupText(exportRecords());
    if (hasUnreadable()) $('backup-status').textContent = '有些紀錄讀不出來，沒有帶進這段文字。';
    $('backup-text').readOnly = true;
    $('backup-main').textContent = '複製';
    $('backup-warn').hidden = false;
  } else {
    $('backup-title').textContent = '放回紀錄';
    $('backup-warn').hidden = true;
    $('backup-note').textContent = '貼上之前帶走的文字，先按「檢查」，會先告訴你會加入幾筆，確定才放回。';
    $('backup-text').value = '';
    $('backup-text').readOnly = false;
    $('backup-main').textContent = '檢查';
  }
  openDialog($('backup-dialog'), mode === 'export' ? $('backup-export') : $('backup-import'));
  syncBackStack();
}
function closeBackup() {
  $('backup-text').value = '';
  backupParsed = null;
  closeDialog($('backup-dialog'));
  syncBackStack();
}
async function copyBackupText() {
  const box = $('backup-text');
  try {
    await navigator.clipboard.writeText(box.value);
    $('backup-status').textContent = '已複製。';
    return;
  } catch { /* 沒有剪貼簿權限就改用選取 */ }
  try {
    box.focus();
    box.select();
    $('backup-status').textContent = document.execCommand('copy') ? '已複製。' : '沒複製成，請長按文字全選再複製。';
  } catch { $('backup-status').textContent = '沒複製成，請長按文字全選再複製。'; }
}
async function runBackupMain() {
  if (backupMode === 'export') { await copyBackupText(); return; }
  if (!backupParsed) {
    const result = parseBackupText($('backup-text').value);
    if (!result.ok) { $('backup-status').textContent = result.error; return; }
    const plan = previewImport(result.records);
    if (!plan) { $('backup-status').textContent = '現在讀不到手機裡的紀錄，這次先不放回。'; return; }
    const parts = [plan.sessions > 0 && `${plan.sessions} 筆消氣紀錄`, plan.certificates > 0 && `${plan.certificates} 張證明書`,
      plan.collection > 0 && `${plan.collection} 隻河豚`, plan.game > 0 && `${plan.game} 項挑戰紀錄`].filter(Boolean);
    if (!parts.length) { $('backup-status').textContent = '裡面的紀錄你手機裡都已經有了，不用放回。'; return; }
    backupParsed = result.records;
    $('backup-status').textContent = `會加入 ${parts.join('、')}${plan.dropped > 0 ? `；證明書最多留 30 張，會少掉最舊的 ${plan.dropped} 張` : ''}。確定的話按「放回」。`;
    $('backup-main').textContent = '放回';
    return;
  }
  $('backup-main').disabled = true;
  const saved = await importRecordsLocked(backupParsed);
  $('backup-main').disabled = false;
  if (!saved.saved) { $('backup-status').textContent = saved.restored ? '這次沒放回成功，手機裡原本的紀錄沒有動。' : '這次沒放回成功，有些紀錄可能已經加進去了，請看一下圖鑑和證明書。'; return; }
  backupParsed = null;
  $('backup-text').value = '';
  $('backup-status').textContent = '放回來了。';
  $('backup-main').textContent = '檢查';
  renderCollection();
  renderCertificates();
}

let resetConfirmTimer;
function cancelResetConfirm() {
  clearTimeout(resetConfirmTimer);
  $('reset-button').dataset.confirm = '';
  $('reset-button').textContent = '重設所有紀錄';
}

function bindEvents() {
  window.addEventListener('storage', event => {
    if (!event.key?.startsWith('qipupu.') && event.key !== null) return;
    if (event.key === 'qipupu.pendingBreath') return;  // 另一頁吹氣每半秒寫一次，與這些畫面無關（11/22 L9）
    // 讀取函式每次都直接讀儲存區；事件只需重畫目前可見的資料。
    if (state.tab === 'collection') renderCollection();
    if (state.tab === 'certificates') renderCertificates();
    if (state.tab === 'games' && $('game-home').classList.contains('active')) void showGameHome();
    if (state.tab === 'games' && $('game-levels').classList.contains('active')) showGameLevels();
  });
  document.querySelectorAll('.nav-button').forEach(button => button.addEventListener('click', () => setTab(button.dataset.tab)));
  $('before-level').addEventListener('input', event => { state.before = Number(event.target.value); renderLevel(); });
  $('start-button').addEventListener('click', beginBreathing);
  $('resume-yes').addEventListener('click', resumeBreathing);
  $('resume-no').addEventListener('click', () => { clearPending(); $('resume-prompt').hidden = true; });
  $('back-pick').addEventListener('click', () => setStep('pick'));
  // 0.18：暫停或麥克風出錯後按「繼續」，進度不歸零（同 0.14 切降噪的做法）
  $('mode-button').addEventListener('click', () => startMic());
  $('retry-certificate').addEventListener('click', () => { if (!state.finishing) void generateCertificate(); });
  // 0.9.1：設定頁「檢查更新」——App 裡交給殼去查更新站。
  // 網頁版有離線快取，重新整理不會換版；新版在背景下載，全部分頁關掉再開才整包換上（11/22 M4）
  $('update-button').addEventListener('click', () => {
    if (window.qipupuNative?.postMessage) window.qipupuNative.postMessage(JSON.stringify({ type: 'checkUpdate' }));
    else {
      $('calibrate-status').textContent = '分頁全部關掉再打開，就是最新版。';
      try { navigator.serviceWorker?.getRegistration?.().then(item => item?.update()).catch(() => {}); }
      catch { /* 私密瀏覽可能直接拒絕存取 */ }
    }
  });
  $('save-button').addEventListener('click', () => saveOrShare('save'));
  $('share-button').addEventListener('click', () => { saveOrShare('share'); });
  $('game-levels-back').addEventListener('click', showGameHome);
  $('game-play-back').addEventListener('click', () => showGameLevels());
  $('game-result-back').addEventListener('click', () => showGameLevels());
  $('game-next').addEventListener('click', () => startGame(state.gameId, state.gameLevel + 1));
  $('game-replay').addEventListener('click', () => startGame(state.gameId, state.gameLevel));
  $('game-retry-mic').addEventListener('click', startGameMic);
  $('game-share').addEventListener('click', () => { saveOrShare('share', state.gamePng); });
  $('game-save').addEventListener('click', () => saveOrShare('save', state.gamePng));
  $('collect-button').addEventListener('click', () => state.saveArgs ? retrySave() : setTab('collection'));
  $('again-button').addEventListener('click', () => { state.category = null; $('start-button').disabled = true; renderCategories(); setStep('pick'); });
  $('reveal').addEventListener('click', closeReveal);
  $('reveal').addEventListener('keydown', event => {
    trapDialogKey(event, $('reveal'));
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape') { event.preventDefault(); closeReveal(); }
  });
  $('viewer-close').addEventListener('click', closeViewer);
  $('viewer').addEventListener('keydown', event => {
    trapDialogKey(event, $('viewer'));
    if (event.key === 'Escape') { event.preventDefault(); closeViewer(); }
  });
  $('save-image-close').addEventListener('click', closeSaveImage);
  $('save-image-viewer').addEventListener('keydown', event => {
    trapDialogKey(event, $('save-image-viewer'));
    if (event.key === 'Escape') { event.preventDefault(); closeSaveImage(); }
  });
  for (const [id, key] of [['sound-switch', 'sound'], ['haptic-switch', 'haptic']]) {
    $(id).addEventListener('change', event => {
      const previous = state[key];
      try { write(key, event.target.checked); state[key] = event.target.checked; $('settings-save-status').textContent = ''; }
      catch { event.target.checked = previous; $('settings-save-status').textContent = '設定沒存成'; }
    });
  }
  // 匿名使用統計開關（法遵 10/21：同一版要有；預設開，關掉＝不再送、清掉還沒送出的）
  $('funnel-switch').addEventListener('change', async event => {
    const requested = event.target.checked;
    const previous = !requested;
    try {
      await consentGate.setEnabled(requested);
      event.target.checked = consentGate.checked;
      if (requested !== event.target.checked) throw new Error('not enabled');
      $('settings-save-status').textContent = '';
    } catch {
      // 寫到一半失敗時以實際生效的狀態為準（11/8 二次審查：不能顯示開、實際已關）
      event.target.checked = consentGate.checked ?? previous;
      $('settings-save-status').textContent = '設定沒存成';
    }
  });
  if (funnelPlatform() === 'ios') {
    $('consent-yes').addEventListener('click', () => {
      consentGate.respond(true);
      closeDialog($('funnel-consent'));
      syncBackStack();
      $('funnel-switch').checked = consentGate.checked;
    });
    $('consent-no').addEventListener('click', () => {
      consentGate.respond(false);
      closeDialog($('funnel-consent'));
      syncBackStack();
      $('funnel-switch').checked = false;
    });
    $('funnel-consent').addEventListener('keydown', event => trapDialogKey(event, $('funnel-consent')));
  }
  $('backup-export').addEventListener('click', () => openBackup('export'));
  $('backup-import').addEventListener('click', () => openBackup('import'));
  $('backup-main').addEventListener('click', runBackupMain);
  $('backup-close').addEventListener('click', closeBackup);
  $('backup-text').addEventListener('input', () => { backupParsed = null; if (backupMode === 'import') $('backup-main').textContent = '檢查'; });
  $('backup-dialog').addEventListener('keydown', event => trapDialogKey(event, $('backup-dialog')));
  $('calibrate-button').addEventListener('click', calibrate);
  $('reset-button').addEventListener('click', event => {
    if (event.target.dataset.confirm !== 'yes') {
      event.target.dataset.confirm = 'yes';
      $('reset-status').textContent = '';
      event.target.textContent = '再按一次，確定重設';
      resetConfirmTimer = setTimeout(cancelResetConfirm, 5000);  // 沒按第二次就還原，免得之後一碰全清（11/22 L6）
      return;
    }
    clearTimeout(resetConfirmTimer);
    if (!resetAll()) {
      $('reset-status').textContent = '這次沒重設成功，請再試一次。';
      resetConfirmTimer = setTimeout(cancelResetConfirm, 5000);
      return;
    }
    state.sound = true;
    $('sound-switch').checked = true;
    state.haptic = true;
    $('haptic-switch').checked = true;
    event.target.dataset.confirm = '';
    event.target.textContent = '重設所有紀錄';
    $('reset-status').textContent = '紀錄已重設。';
    if (state.step === 'breathe') {  // 吹到一半來重設：進度也丟，免得按返回又寫回暫存（11/22）
      state.breath = null;
      state.finishing = false;
      setStep('pick');
    }
    showResumePrompt();
    renderCollection();
    renderCertificates();
  });
  window.addEventListener('popstate', () => {
    if (returningToRoot) { returningToRoot = false; syncBackStack(); return; }
    goBackOneLevel();
    syncBackStack();
  });
  window.addEventListener('qipupu-pause', pauseInputs);  // 殼切背景時送來（資安長 10/17 建議②）
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseInputs();
  });
}

function pauseInputs() {
  suspendSound();
  if (state.tab === 'calm' && state.step === 'breathe') {
    checkpointBreath(true);
    pauseClock();
    state.breathToken++;
    state.finishing = false;
    const done = Boolean(state.breath?.done);
    $('mode-note').textContent = done ? '已暫停。按下方按鈕重新產生證明書。' : '已暫停。按下方按鈕繼續吹。';
    $('mode-button').hidden = done;
    $('retry-certificate').hidden = !done;
  }
  if (state.tab === 'games' && $('game-play').classList.contains('active')) {
    $('game-mic-note').textContent = '已暫停。按下方按鈕繼續。';
    $('game-retry-mic').hidden = false;
  }
  stopBreathing();
  stopGameMic();
  stopMicrophone();
}

// 除錯／驗收用：網址帶 ?demo=blow|hiccup|result（可加 &p=40 進度、&first=1 看新河豚登場）或 ?tab=collection 直接跳到畫面。
// 沒帶參數時完全不影響正常流程。示範畫面只在本機開發時有效，免得正式站送出假的「消完氣」統計（11/22 L12）。
async function applyDemo() {
  const params = new URLSearchParams(location.search);
  const demo = params.get('demo');
  const tab = params.get('tab');
  if (['calm', 'games', 'collection', 'certificates', 'settings'].includes(tab)) setTab(tab);
  if (!['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname)) return;
  if (params.get('unlock')) renderCollection({ meeting: '20261017', traffic: '20261016', partner: '20261015', other: '20261014' });  // 只畫畫面看，不寫入紀錄
  if (!demo) return;
  state.demo = true;  // 之後整個工作階段都不寫暫存、不送統計
  if (demo === 'result' || demo === 'stress') {
    state.templatesPromise ??= loadTemplates();
    state.templates = await state.templatesPromise;
  }
  state.category = params.get('cat') || 'meeting';
  state.before = Number(params.get('lv') || 4);
  $('before-level').value = String(state.before);
  $('start-button').disabled = false;
  renderCategories();
  renderLevel();
  if (demo === 'blow' || demo === 'hiccup') {
    state.breath = createBreathState(state.before);
    state.breath.seconds = state.breath.targetSeconds * Number(params.get('p') || 40) / 100;
    setStep('breathe');
    {
      state.mode = 'mic';
      $('mode-note').textContent = '吹得剛剛好，河豚就會慢慢變小。';
      if (demo === 'hiccup') state.breath = { ...state.breath, event: 'hiccup', cooldownMs: 800 };
      updateProgress();
    }
  }
  if (demo === 'stress') {  // 驗收用：100 句範本 × 3 種長度的數字，量最後一行有沒有超出（見 certificate.js 的 LAST_BASELINE）
    globalThis.__certLast = [];
    const now = new Date();
    for (const template of state.templates) {
      for (const [pct, sec] of [[87, 42], [100, 125]]) await drawCertificate({ template, categoryLabel: '另一半', date: now, serial: '1017127', n: 3, pct, sec });
    }
    document.title = `max=${Math.max(...globalThis.__certLast)} count=${globalThis.__certLast.length}`;
  }
  if (demo === 'result') {
    const now = new Date();
    const template = selectTemplate(state.templates, { category: categoryInfo(state.category).label, level: state.before, date: now });
    const serial = makeSerial(now, 127);
    state.certificateArgs = { template, categoryLabel: categoryInfo(state.category).label, date: now, serial, n: 1, pct: 87, sec: 42 };
    state.png = await drawCertificate(state.certificateArgs);
    showResult(params.get('first') === '1');
  }
}

async function init() {
  if (new URLSearchParams(location.search).has('demo')) state.demo = true;  // 示範網址一律不送統計（連「首次打開」也不送）
  // iPhone 殼沒有更新站（交給 App Store），設定頁的「檢查更新」按了沒有反應，直接拿掉
  if (funnelPlatform() === 'ios') $('update-button')?.remove();
  setupInstallRow(window, navigator, $('install-button'), $('install-hint'));
  if (FUNNEL_ON) {
    const platform = funnelPlatform();
    let storage = null;
    try { localStorage.getItem('ffunnel:qipupu:off'); storage = localStorage; }
    catch { /* 禁止儲存時仍顯示核心畫面，不問同意也不送統計 */ }
    consentGate = createConsentGate({ platform, storage, funnel: FervelaFunnel,
      initFunnel: () => FervelaFunnel.init({ product: 'qipupu', version: VERSION, platform,
        endpoint: 'https://t.fervela.ai/e', allow: FUNNEL_STEPS }),
      showPrompt: () => { openDialog($('funnel-consent')); syncBackStack(); } });
    if (platform !== 'ios' && !state.demo) consentGate.start();
  }
  renderCategories();
  renderLevel();
  showResumePrompt();
  $('sound-switch').checked = state.sound;
  $('haptic-switch').checked = state.haptic;
  // off=1 代表收集端永久停送；設定狀態也要反映實際能否傳送。
  try { $('funnel-switch').checked = Boolean(consentGate?.checked) && localStorage.getItem('ffunnel:qipupu:off') !== '1'; }
  catch (e) { $('funnel-switch').checked = false; }
  $('version').textContent = `版本 ${VERSION}`;
  let taps = 0, tapTimer = null;
  $('version').addEventListener('click', () => {
    taps++; clearTimeout(tapTimer); tapTimer = setTimeout(() => { taps = 0; }, 1500);
    if (taps < 5) return;
    taps = 0;
    const on = !read('debug', false);
    write('debug', on);
    $('debug-status').textContent = on ? '已開啟吹氣測試數值（再連點 5 下關掉）。' : '已關閉吹氣測試數值。';
  });
  // 測試數值那行點一下＝切換降噪，當場重開麥克風（10/19 Miles 真機：0.13 切完麥克風被關掉、沒重開，怎麼吹都不動）
  $('breath-debug').addEventListener('click', () => {
    try {
      write('nsOn', !read('nsOn', false));
      if (state.mode === 'mic' && state.micStop) startMic();  // 進度不歸零，只換麥克風設定
    } catch { $('settings-save-status').textContent = '設定沒存成'; }
  });
  bindEvents();
  await applyDemo();
  if (FUNNEL_ON && funnelPlatform() === 'ios' && !state.demo) requestAnimationFrame(() => consentGate.start());
}

init();
