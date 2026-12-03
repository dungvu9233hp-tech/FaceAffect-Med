import { Blendshapes, avg2, ramp } from './blendshapes';
import { Config } from './config';

/** Thứ tự đầu ra của HSEmotion 8 lớp (AffectNet) */
export const EMOTIONS = ['anger', 'contempt', 'disgust', 'fear', 'happiness', 'neutral', 'sadness', 'surprise'] as const;
export type Emotion = (typeof EMOTIONS)[number];
export const EMOTION_VI: Record<Emotion, string> = {
  anger: 'Giận',
  contempt: 'Khinh',
  disgust: 'Ghê tởm',
  fear: 'Sợ',
  happiness: 'Vui',
  neutral: 'Trung tính',
  sadness: 'Buồn',
  surprise: 'Ngạc nhiên',
};
export type EmotionProbs = Record<Emotion, number>;

export const SMILE_TYPES = ['duchenne', 'social', 'miserable', 'contempt', 'embarrassed', 'laugh'] as const;
export type SmileType = (typeof SMILE_TYPES)[number];
export const SMILE_VI: Record<SmileType, string> = {
  duchenne: 'Cười thật (Duchenne)',
  social: 'Cười xã giao',
  miserable: 'Cười gượng / cười khổ',
  contempt: 'Cười khẩy',
  embarrassed: 'Cười ngượng',
  laugh: 'Cười lớn',
};

export const GRIMACE_TYPES = ['preCry', 'sad', 'suppressedCry', 'pain', 'pout', 'disgust'] as const;
export type GrimaceType = (typeof GRIMACE_TYPES)[number];
export const GRIMACE_VI: Record<GrimaceType, string> = {
  preCry: 'Mếu sắp khóc',
  sad: 'Mếu buồn',
  suppressedCry: 'Mếu nén khóc',
  pain: 'Mếu đau (nhăn nhó)',
  pout: 'Mếu bĩu môi / hờn dỗi',
  disgust: 'Mếu khó chịu (ghê tởm)',
};

export interface FrameContext {
  pitchDeg: number; // âm = cúi xuống
  talking: boolean;
  yawning: boolean;
}

export interface SmileResult {
  intensity: number; // 0–1, mouthSmile trung bình
  asymmetry: number; // |L-R|
  scores: Record<SmileType, number>;
  best: SmileType | null;
  confidence: number;
}

export interface GrimaceResult {
  intensity: number; // 0–1, điểm mếu tổng
  scores: Record<GrimaceType, number>;
  best: GrimaceType | null;
  confidence: number;
}

function argmax<K extends string>(s: Record<K, number>): [K, number, number] {
  let best: K | null = null;
  let bv = -1;
  let total = 0;
  for (const [k, v] of Object.entries(s) as [K, number][]) {
    total += v;
    if (v > bv) {
      bv = v;
      best = k;
    }
  }
  return [best as K, bv, total];
}

function fuse<K extends string>(scores: Record<K, number>, support: Record<K, number>, cfg: Config) {
  const { ruleWeight: r, modelWeight: w } = cfg.fusion;
  const norm = r + w * 0.5; // support trung tính 0.5 giữ nguyên điểm
  for (const k of Object.keys(scores) as K[]) scores[k] = (scores[k] * (r + w * support[k])) / norm;
}

const mean = (...xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function classifySmile(b: Blendshapes, ctx: FrameContext, cfg: Config, emo?: EmotionProbs | null): SmileResult {
  const c = cfg.smile;
  const sL = b.mouthSmileLeft;
  const sR = b.mouthSmileRight;
  // nụ cười một bên vẫn được tính cường độ (dùng 75% bên mạnh)
  const smile = Math.max(avg2(sL, sR), 0.75 * Math.max(sL, sR));
  const asym = Math.abs(sL - sR);
  const cheek = avg2(b.cheekSquintLeft, b.cheekSquintRight);
  const eyeSq = avg2(b.eyeSquintLeft, b.eyeSquintRight);
  const au6 = Math.max(cheek, eyeSq * 0.8);
  const jaw = b.jawOpen;
  const frown = avg2(b.mouthFrownLeft, b.mouthFrownRight);
  const browDown = avg2(b.browDownLeft, b.browDownRight);
  const press = avg2(b.mouthPressLeft, b.mouthPressRight);
  const dimple = avg2(b.mouthDimpleLeft, b.mouthDimpleRight);
  const lookDown = avg2(b.eyeLookDownLeft, b.eyeLookDownRight);

  const present = ramp(smile, c.offThreshold, c.onThreshold);
  const genuine = ramp(au6, c.socialCheekMax, c.duchenneCheek);
  const unilateral = ramp(asym, c.contemptAsym * 0.6, c.contemptAsym);
  const neg = Math.max(ramp(frown, 0.08, 0.2), ramp(b.mouthShrugLower, 0.15, 0.3), ramp(browDown, 0.15, 0.3));
  const headDown = Math.max(ramp(-ctx.pitchDeg, c.embarrassedPitchDeg * 0.5, c.embarrassedPitchDeg), ramp(lookDown, 0.25, 0.45));

  const scores: Record<SmileType, number> = {
    laugh: present * genuine * ramp(jaw, c.laughJawOpen * 0.7, c.laughJawOpen),
    duchenne: present * genuine * (1 - ramp(jaw, c.laughJawOpen * 0.7, c.laughJawOpen)) * (1 - unilateral) * (1 - neg * 0.7),
    social: present * (1 - genuine) * (1 - unilateral) * (1 - neg) * (1 - ramp(press, 0.12, 0.25) * headDown),
    contempt: present * unilateral * (1 - genuine * 0.7),
    miserable: present * Math.max(neg, ramp(dimple, 0.15, 0.3) * (1 - genuine)) * (1 - unilateral * 0.5),
    embarrassed: present * ramp(press, 0.12, 0.25) * headDown * (1 - unilateral * 0.5),
  };
  // Hợp nhất trọng số cố định với model cảm xúc (không học): score *= ruleW + modelW * support
  if (emo) {
    const sup: Record<SmileType, number> = {
      duchenne: emo.happiness,
      laugh: emo.happiness,
      social: 0.5,
      contempt: Math.min(1, (emo.contempt + emo.disgust) * 2),
      miserable: Math.min(1, (emo.sadness + emo.fear + emo.anger) * 1.5),
      embarrassed: 0.5,
    };
    fuse(scores, sup, cfg);
  }
  const [best, bv, total] = argmax(scores);
  const active = smile >= c.offThreshold && bv > 0.05 && !ctx.talking;
  return {
    intensity: smile,
    asymmetry: asym,
    scores,
    best: active ? best : null,
    confidence: total > 0 ? bv / total : 0,
  };
}

export function classifyGrimace(b: Blendshapes, ctx: FrameContext, cfg: Config, emo?: EmotionProbs | null): GrimaceResult {
  const browInner = b.browInnerUp;
  const browDown = avg2(b.browDownLeft, b.browDownRight);
  const frown = avg2(b.mouthFrownLeft, b.mouthFrownRight);
  const chin = b.mouthShrugLower; // ~AU17
  const stretch = avg2(b.mouthStretchLeft, b.mouthStretchRight);
  const press = avg2(b.mouthPressLeft, b.mouthPressRight);
  const pucker = Math.max(b.mouthPucker, b.mouthFunnel);
  const sneer = avg2(b.noseSneerLeft, b.noseSneerRight);
  const upperUp = avg2(b.mouthUpperUpLeft, b.mouthUpperUpRight);
  const eyeSq = avg2(b.eyeSquintLeft, b.eyeSquintRight);
  const cheek = avg2(b.cheekSquintLeft, b.cheekSquintRight);
  const blink = avg2(b.eyeBlinkLeft, b.eyeBlinkRight);
  const smile = avg2(b.mouthSmileLeft, b.mouthSmileRight);

  const brows = Math.max(ramp(browInner, 0.15, 0.4), ramp(browDown, 0.15, 0.4));
  const fr = ramp(frown, 0.08, 0.3);
  const ch = ramp(chin, 0.2, 0.45);
  const noSmile = 1 - ramp(smile, 0.25, 0.45);

  const scores: Record<GrimaceType, number> = {
    preCry: mean(brows, fr, ch) * Math.min(brows, fr, ch) ** 0.3 * (0.85 + 0.15 * ramp(stretch, 0.1, 0.3)),
    sad: ramp(browInner, 0.15, 0.4) * fr * (1 - ch * 0.8),
    suppressedCry: ch * ramp(press, 0.15, 0.35) * brows,
    pain:
      ramp(browDown, 0.15, 0.45) *
      Math.max(ramp(eyeSq, 0.2, 0.5), ramp(cheek, 0.2, 0.45), ramp(blink, 0.5, 0.8)) *
      Math.max(ramp(sneer, 0.08, 0.3), ramp(upperUp, 0.1, 0.3), ramp(stretch, 0.15, 0.4)),
    pout: ramp(pucker, 0.2, 0.5) * Math.max(fr, ch),
    disgust: ramp(sneer, 0.12, 0.35) * Math.max(ramp(upperUp, 0.08, 0.3), fr),
  };
  for (const k of Object.keys(scores) as GrimaceType[]) scores[k] *= noSmile;
  if (emo) {
    const sup: Record<GrimaceType, number> = {
      preCry: Math.min(1, (emo.sadness + emo.fear) * 1.5),
      sad: emo.sadness,
      suppressedCry: 0.5,
      pain: Math.min(1, emo.anger + emo.disgust + emo.fear + emo.sadness),
      pout: 0.5,
      disgust: Math.min(1, (emo.disgust + emo.anger) * 1.5),
    };
    fuse(scores, sup, cfg);
  }
  const [best, bv, total] = argmax(scores);
  const intensity = Math.min(1, bv);
  const suppressed = ctx.talking || ctx.yawning;
  return {
    intensity: suppressed ? 0 : intensity,
    scores,
    best: !suppressed && intensity >= cfg.grimace.offThreshold ? best : null,
    confidence: total > 0 ? bv / total : 0,
  };
}
