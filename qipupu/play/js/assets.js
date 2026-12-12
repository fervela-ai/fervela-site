// 素材路徑集中在這裡。素材由 web/assets/build_assets.py 從 art/（行銷長 GPT 生圖）縮圖與裁切產生；換正式素材重跑即可。
export const ASSETS = {
  certificateFrame: './assets/frame.jpg',
  stamp: './assets/stamp.png',
  puff: {
    normal: './assets/puff-normal.webp',
    medium: './assets/puff-medium.webp',
    angry: './assets/puff-angry.webp',
    deflating: './assets/puff-deflating.webp',
    hiccup: './assets/puff-hiccup.webp',
    relaxed: './assets/puff-relaxed.webp',
  },
  // 形態豚：8 隻各一張（老闆 11/22 21:18 選「5 隻都直接用」）
  forms: {
    meeting: './assets/form-meeting.webp',
    traffic: './assets/form-traffic.webp',
    chores: './assets/form-chores.webp',
    boss: './assets/form-boss.webp',
    child: './assets/form-child.webp',
    partner: './assets/form-partner.webp',
    customer: './assets/form-customer.webp',
    other: './assets/form-other.webp',
  },
  catIcon: id => `./assets/cat-${id}.png`,
  mic: './assets/icon-mic.png',
};

export function formImage(categoryId) {
  return ASSETS.forms[categoryId] ?? ASSETS.puff.relaxed;
}

// 「有多氣」1～5 對應的河豚圖與大小：1～2 正常、3 中氣、4～5 氣到爆
export function levelPuff(level) {
  return level <= 2 ? ASSETS.puff.normal : level === 3 ? ASSETS.puff.medium : ASSETS.puff.angry;
}
export const LEVEL_SCALE = [0.8, 0.88, 0.95, 1.02, 1.1];
