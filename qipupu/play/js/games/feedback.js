// 挑戰的提示文字與停留時間（11/22 M8）：遊戲每 50 毫秒把 event 重設，畫面另外記住「最後一個重要事件＋顯示到何時」。
// 只影響文字、音效與震動，不影響任何判定，所以不會擋住操作。
// 1000 毫秒：一句 4～10 字看得完，又短於多數關卡兩次操作的間隔；有新事件就立刻換掉，不排隊。
export const NOTICE_MS = 1000;

const KINDS = {
  hit: 'good', match: 'good', perfect: 'good', freeze: 'good',
  wrong: 'bad', miss: 'bad', extra: 'bad', hard: 'bad', splash: 'bad', relight: 'bad',
  noteReset: 'info',
};

// fresh＝這一格才剛發生，用來觸發一次音效與震動。
export function nextNotice(previous, game) {
  const kind = KINDS[game.event];
  const showing = Boolean(previous?.event) && game.elapsedMs < previous.untilMs;
  if (kind) {
    // 「太猛」會連續好幾格、也會斷斷續續：同一句還在畫面上就不再響一次
    const repeated = ['hard', 'splash'].includes(game.event) && showing && previous.event === game.event;
    return { event: game.event, kind, untilMs: game.elapsedMs + NOTICE_MS, fresh: !repeated };
  }
  return { event: showing ? previous.event : null, kind: showing ? previous.kind : null,
    untilMs: showing ? previous.untilMs : 0, fresh: false };
}

export function gameMessage(id, game, notice) {
  const event = notice?.event ?? null;
  if (id === 'candles') return event === 'hard' ? '太猛了，慢慢吹～'
    : event === 'relight' ? '魔術蠟燭又亮了！'
    : `已熄 ${game.config.count - game.lit.filter(Boolean).length} / ${game.config.count} 根`;
  if (id === 'soup') return event === 'splash' ? '濺出來了！慢一點～'
    : event === 'hard' ? '太大聲了，慢一點～'
    : game.splashed ? '慢慢吹，別再濺出來～' : '慢慢吹涼';
  if (id === 'socks') return event === 'wrong' ? '哎呀，戴到河豚頭上了！'
    : event === 'hard' ? '太猛了，短吹一下' : event === 'match' ? '配對成功！'
    : '找到同款，短吹選中';
  if (id === 'truck') return event === 'hard' ? '太猛了，短吹才算'
    : event === 'extra' ? '搶拍了！' : event === 'miss' ? '漏了一拍' : event === 'hit' ? '命中！'
    : `命中 ${game.hits}　漏拍 ${game.misses}　搶拍 ${game.extra}`;
  if (id === 'meeting') return event === 'hard' ? '太猛了，短吹一下'
    : event === 'wrong' ? `選錯！${game.filter ?? ''}` : event === 'perfect' ? '完美定格！'
    : event === 'freeze' ? '定格成功！'
    : `已用 ${game.puffs}/${game.config.maxPuffs} 口，${game.config.stages.length - game.stageIndex} 階段待選`;
  return event === 'hard' ? '太猛了，慢慢吹～' : event === 'noteReset' ? '停太久，這張急件重吹'
    : game.config.urgentEvery && (game.gone + 1) % game.config.urgentEvery === 0
      ? '急件比較黏，要連續吹久一點' : '慢慢吹走待辦';
}

// 垃圾車一局只有 4～7 秒，倒數 60 秒會像突然中斷，改顯示剩幾拍（11/22 L8）
export function gameClock(id, game) {
  if (id === 'truck') return `剩 ${game.times.filter(time => game.elapsedMs <= time + game.config.windowMs).length} 拍`;
  return `${Math.max(0, Math.ceil((game.config.limitMs - game.elapsedMs) / 1000))} 秒`;
}

// 失敗畫面的下一步：長吹的三款不能寫「短吹」（11/22 L1）
export function failHint(id) {
  return { candles: '再試一次，慢慢吹，喘口氣再吹也可以。', soup: '再試一次，慢慢吹，分幾口吹涼。',
    notes: '再試一次，慢慢吹，每張都要吹夠久。' }[id] ?? '再試一次，短吹抓準時機。';
}

// 開場說明：蠟燭把三星要幾口寫清楚，不用憋氣（11/22 M14）
export function gameInstruction(id, game, fallback) {
  if (id !== 'candles') return fallback;
  return game.config.star3Breaths === 1 ? fallback
    : `慢慢吹，${game.config.star3Breaths} 口內吹完三星，不用憋氣`;
}

// 垃圾車倒數三拍的第幾拍（0、1、2）；倒數結束回 -1
export function countdownBeat(game) {
  const beat = Math.floor(game.elapsedMs / game.config.beatMs);
  return beat < 3 ? beat : -1;
}
