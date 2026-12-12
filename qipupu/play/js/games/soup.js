import { HICCUP_MS } from '../config.js';
import { SOUP_LEVELS, levelAt } from './levels.js';

export function createLevel(levelNo) {
  const config = levelAt(SOUP_LEVELS, levelNo);
  return { levelNo, config, elapsedMs: 0, temperature: config.start, splashed: false, hardMs: 0,
    breathMs: 0, longestBreathMs: 0, event: 'idle', done: false, stars: 0, failed: false };
}

export function stepGame(state, { blowing = false, strength = 'none', dtMs = 50 }) {
  if (state.done || state.failed) return state;
  const config = state.config;
  const dt = Math.min(Math.max(0, dtMs), config.limitMs - state.elapsedMs);
  const active = blowing && (strength === 'ok' || strength === 'soft');
  const rate = active ? config.rate * (strength === 'soft' ? 0.5 : 1) : config.passiveRate;
  const temperature = Math.max(config.target, state.temperature - rate * dt / 1000);
  const breathMs = active ? state.breathMs + dt : 0;
  // 11/22 L7：跟主流程打嗝一樣要連續太猛 0.3 秒才濺出來，手指碰到麥克風一下不算
  const hardMs = strength === 'hard' ? (state.hardMs ?? 0) + dt : 0;
  const splash = hardMs >= HICCUP_MS;
  const next = { ...state, hardMs, temperature, breathMs, longestBreathMs: Math.max(state.longestBreathMs, breathMs),
    elapsedMs: Math.min(config.limitMs, state.elapsedMs + dt),
    splashed: state.splashed || splash, event: splash ? 'splash' : strength === 'hard' ? 'hard' : active ? 'cooling' : 'idle' };
  if (temperature <= config.target) {
    next.done = true;
    next.stars = next.splashed ? 1 : next.elapsedMs <= 30000 ? 3 : 2;
    next.event = 'complete';
  } else if (next.elapsedMs >= config.limitMs) {
    next.failed = true;
    next.event = 'timeout';
  }
  return next;
}
