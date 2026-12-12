// 用後再點「現在還有多氣」：顯示一句中性的前後對照（只描述，不給建議、不評好壞）
import { LEVEL_LABELS } from './config.js';

// 法遵 11/22 21:34：只在用後 4、5 出現；另一半、小孩多一行 113。看了沒、撥了沒都不記不送。
export function helpFor(after, category) {
  const high = after >= 4;
  return { line1925: high, line113: high && (category === 'partner' || category === 'child') };
}

export function afterNote(before, after, labels = LEVEL_LABELS) {
  const from = labels[before - 1], to = labels[after - 1];
  if (!from || !to) return '';
  if (after < before) return `從「${from}」到「${to}」。`;
  if (after === before) return `還是「${to}」，跟剛開始差不多。`;
  return `從「${from}」到「${to}」，比剛開始高了一點。`;
}
