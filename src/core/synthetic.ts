import { Blendshapes, emptyBlendshapes } from './blendshapes';
import { EmotionOut } from './analyzer';
import { EMOTIONS, EmotionProbs } from './classify';

/**
 * Bộ sinh biểu cảm tổng hợp cho CHẾ ĐỘ DEMO và kiểm thử (không phải dữ liệu bệnh nhân).
 * Mỗi "kịch bản" là các blendshape mục tiêu; giữa các kịch bản nội suy mượt.
 */
export type Preset = { name: string; bs: Partial<Blendshapes>; emo: Partial<EmotionProbs>; va: [number, number] };

export const PRESETS: Record<string, Preset> = {
  neutral: { name: 'Trung tính', bs: {}, emo: { neutral: 0.9 }, va: [0, -0.1] },
  duchenne: {
    name: 'Cười thật',
    bs: { mouthSmileLeft: 0.75, mouthSmileRight: 0.72, cheekSquintLeft: 0.45, cheekSquintRight: 0.42, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 },
    emo: { happiness: 0.85, neutral: 0.1 },
    va: [0.7, 0.3],
  },
  social: { name: 'Cười xã giao', bs: { mouthSmileLeft: 0.55, mouthSmileRight: 0.55, cheekSquintLeft: 0.05, cheekSquintRight: 0.05 }, emo: { happiness: 0.5, neutral: 0.45 }, va: [0.3, 0] },
  contempt: { name: 'Cười khẩy', bs: { mouthSmileLeft: 0.6, mouthSmileRight: 0.1, mouthDimpleLeft: 0.3 }, emo: { contempt: 0.5, neutral: 0.3, happiness: 0.1 }, va: [-0.2, 0.1] },
  laugh: {
    name: 'Cười lớn',
    bs: { mouthSmileLeft: 0.85, mouthSmileRight: 0.85, cheekSquintLeft: 0.55, cheekSquintRight: 0.55, jawOpen: 0.5, mouthLowerDownLeft: 0.3, mouthLowerDownRight: 0.3 },
    emo: { happiness: 0.95 },
    va: [0.85, 0.7],
  },
  miserable: { name: 'Cười gượng', bs: { mouthSmileLeft: 0.5, mouthSmileRight: 0.5, mouthFrownLeft: 0.25, mouthFrownRight: 0.25, browDownLeft: 0.3, browDownRight: 0.3 }, emo: { sadness: 0.4, happiness: 0.3, neutral: 0.2 }, va: [-0.2, 0.1] },
  preCry: {
    name: 'Mếu sắp khóc',
    bs: { browInnerUp: 0.55, browDownLeft: 0.3, browDownRight: 0.3, mouthFrownLeft: 0.4, mouthFrownRight: 0.4, mouthShrugLower: 0.6, mouthStretchLeft: 0.25, mouthStretchRight: 0.25 },
    emo: { sadness: 0.7, fear: 0.15 },
    va: [-0.7, 0.4],
  },
  sad: { name: 'Mếu buồn', bs: { browInnerUp: 0.5, mouthFrownLeft: 0.35, mouthFrownRight: 0.35 }, emo: { sadness: 0.75, neutral: 0.2 }, va: [-0.6, -0.2] },
  pain: {
    name: 'Mếu đau',
    bs: { browDownLeft: 0.6, browDownRight: 0.6, eyeSquintLeft: 0.6, eyeSquintRight: 0.6, cheekSquintLeft: 0.45, cheekSquintRight: 0.45, noseSneerLeft: 0.35, noseSneerRight: 0.35, mouthUpperUpLeft: 0.35, mouthUpperUpRight: 0.35, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
    emo: { anger: 0.3, disgust: 0.3, fear: 0.2, sadness: 0.15 },
    va: [-0.75, 0.6],
  },
  pout: { name: 'Bĩu môi', bs: { mouthPucker: 0.6, mouthFrownLeft: 0.3, mouthFrownRight: 0.3, mouthShrugLower: 0.35 }, emo: { sadness: 0.3, neutral: 0.4, anger: 0.2 }, va: [-0.3, 0.1] },
  disgust: { name: 'Khó chịu', bs: { noseSneerLeft: 0.45, noseSneerRight: 0.45, mouthUpperUpLeft: 0.35, mouthUpperUpRight: 0.35, mouthFrownLeft: 0.2, mouthFrownRight: 0.2 }, emo: { disgust: 0.7, anger: 0.15 }, va: [-0.6, 0.3] },
};

export const DEMO_SCRIPT: [string, number][] = [
  ['neutral', 11000], ['duchenne', 2500], ['neutral', 2500], ['social', 3000], ['neutral', 2000], ['laugh', 2200], ['neutral', 2000],
  ['contempt', 1500], ['neutral', 2000], ['preCry', 4000], ['neutral', 2000], ['pain', 5000], ['neutral', 2000], ['sad', 3000],
  ['neutral', 2000], ['pout', 2500], ['neutral', 2000], ['disgust', 2500], ['neutral', 2000], ['miserable', 2500], ['neutral', 3000],
];

function mix(a: Preset, bP: Preset, k: number): { bs: Blendshapes; emo: EmotionProbs; va: [number, number] } {
  const bs = emptyBlendshapes();
  for (const key of Object.keys(bs) as (keyof Blendshapes)[]) bs[key] = (a.bs[key] ?? 0) * (1 - k) + (bP.bs[key] ?? 0) * k;
  bs._neutral = 1 - Math.max(...Object.values(bs).slice(1));
  const emo = {} as EmotionProbs;
  let s = 0;
  for (const e of EMOTIONS) {
    emo[e] = (a.emo[e] ?? 0.01) * (1 - k) + (bP.emo[e] ?? 0.01) * k;
    s += emo[e];
  }
  for (const e of EMOTIONS) emo[e] /= s;
  return { bs, emo, va: [a.va[0] * (1 - k) + bP.va[0] * k, a.va[1] * (1 - k) + bP.va[1] * k] };
}

/** Giá trị tại thời điểm t (ms) theo kịch bản, có nhiễu nhỏ và chớp mắt định kỳ */
export function syntheticAt(t: number, script = DEMO_SCRIPT, noise = 0.02, seed = 1): { bs: Blendshapes; emotion: EmotionOut; label: string } {
  const total = script.reduce((s, x) => s + x[1], 0);
  let tt = t % total;
  let i = 0;
  while (tt > script[i][1]) {
    tt -= script[i][1];
    i++;
  }
  const [name, dur] = script[i];
  const prev = PRESETS[script[(i - 1 + script.length) % script.length][0]];
  const cur = PRESETS[name];
  const ramp = Math.min(1, tt / Math.min(400, dur / 3));
  const fall = Math.min(1, (dur - tt) / Math.min(400, dur / 3));
  const k = name === 'neutral' ? 1 : Math.min(ramp, fall);
  const m = name === 'neutral' ? mix(prev, cur, ramp) : mix(PRESETS.neutral, cur, k);
  // nhiễu giả ngẫu nhiên xác định
  let x = Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453;
  for (const key of Object.keys(m.bs) as (keyof Blendshapes)[]) {
    x = (x * 9301 + 49297) % 233280;
    m.bs[key] = Math.max(0, Math.min(1, m.bs[key] + (x / 233280 - 0.5) * noise));
  }
  const blink = t % 3500 < 150 ? 0.9 : 0.05;
  m.bs.eyeBlinkLeft = blink;
  m.bs.eyeBlinkRight = blink;
  return { bs: m.bs, emotion: { probs: m.emo, valence: m.va[0], arousal: m.va[1] }, label: name };
}
