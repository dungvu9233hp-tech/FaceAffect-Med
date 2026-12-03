import { Blendshapes, BLENDSHAPE_NAMES, avg2, clamp01 } from './blendshapes';

/**
 * Ánh xạ blendshape MediaPipe → cường độ Action Unit (FACS) thang 0–5.
 * Đây là ánh xạ xấp xỉ cố định (không học). gain = giá trị blendshape tương ứng AU mức 5.
 */
export const AU_LIST = [1, 2, 4, 5, 6, 7, 9, 10, 12, 14, 15, 17, 18, 20, 22, 23, 24, 25, 26, 43] as const;
export type AUId = (typeof AU_LIST)[number];

export const AU_NAMES: Record<AUId, string> = {
  1: 'Nâng lông mày trong',
  2: 'Nâng lông mày ngoài',
  4: 'Cau mày',
  5: 'Mở to mắt',
  6: 'Nâng má (cơ vòng mắt)',
  7: 'Siết mí mắt',
  9: 'Nhăn mũi',
  10: 'Nâng môi trên',
  12: 'Kéo khóe môi lên',
  14: 'Lúm khóe môi',
  15: 'Kéo khóe môi xuống',
  17: 'Đẩy cằm lên',
  18: 'Chu môi',
  20: 'Kéo căng môi ngang',
  22: 'Môi hình phễu',
  23: 'Siết môi',
  24: 'Mím môi',
  25: 'Hé môi',
  26: 'Hạ hàm',
  43: 'Nhắm mắt',
};

export interface AUFrame {
  /** cường độ hai bên 0–5 */
  v: Record<AUId, number>;
  /** cường độ trái/phải cho AU có hai bên */
  left: Partial<Record<AUId, number>>;
  right: Partial<Record<AUId, number>>;
}

const s5 = (x: number, gain: number) => 5 * clamp01(x / gain);

export function blendshapesToAU(b: Blendshapes, eyeClosedThreshold = 0.6): AUFrame {
  const L: Partial<Record<AUId, number>> = {
    2: s5(b.browOuterUpLeft, 0.8),
    4: s5(b.browDownLeft, 0.6),
    5: s5(b.eyeWideLeft, 0.6),
    6: s5(b.cheekSquintLeft, 0.5),
    7: s5(b.eyeSquintLeft, 0.6),
    9: s5(b.noseSneerLeft, 0.5),
    10: s5(b.mouthUpperUpLeft, 0.6),
    12: s5(b.mouthSmileLeft, 0.8),
    14: s5(b.mouthDimpleLeft, 0.4),
    15: s5(b.mouthFrownLeft, 0.4),
    20: s5(b.mouthStretchLeft, 0.5),
    24: s5(b.mouthPressLeft, 0.5),
  };
  const R: Partial<Record<AUId, number>> = {
    2: s5(b.browOuterUpRight, 0.8),
    4: s5(b.browDownRight, 0.6),
    5: s5(b.eyeWideRight, 0.6),
    6: s5(b.cheekSquintRight, 0.5),
    7: s5(b.eyeSquintRight, 0.6),
    9: s5(b.noseSneerRight, 0.5),
    10: s5(b.mouthUpperUpRight, 0.6),
    12: s5(b.mouthSmileRight, 0.8),
    14: s5(b.mouthDimpleRight, 0.4),
    15: s5(b.mouthFrownRight, 0.4),
    20: s5(b.mouthStretchRight, 0.5),
    24: s5(b.mouthPressRight, 0.5),
  };
  const v = {} as Record<AUId, number>;
  for (const k of Object.keys(L)) {
    const id = Number(k) as AUId;
    v[id] = avg2(L[id]!, R[id]!);
  }
  v[1] = s5(b.browInnerUp, 0.8);
  v[17] = s5(b.mouthShrugLower, 0.5);
  v[18] = s5(b.mouthPucker, 0.8);
  v[22] = s5(b.mouthFunnel, 0.5);
  v[23] = s5(avg2(b.mouthRollLower, b.mouthRollUpper), 0.5);
  v[25] = s5(avg2(b.mouthLowerDownLeft, b.mouthLowerDownRight) + b.jawOpen * 0.5, 0.4);
  v[26] = s5(b.jawOpen, 0.6);
  // AU43 trong PSPI là nhị phân 0/1 (mắt nhắm)
  v[43] = avg2(b.eyeBlinkLeft, b.eyeBlinkRight) >= eyeClosedThreshold ? 1 : 0;
  return { v, left: L, right: R };
}

/** PSPI = AU4 + max(AU6, AU7) + max(AU9, AU10) + AU43 (0–16) */
export function pspi(au: Record<AUId, number>): number {
  return au[4] + Math.max(au[6], au[7]) + Math.max(au[9], au[10]) + au[43];
}

/** Trừ baseline cá nhân (mặt trung tính) rồi co giãn lại về 0–1 */
export function applyBaseline(b: Blendshapes, base: Blendshapes | null): Blendshapes {
  if (!base) return b;
  const o = { ...b };
  for (const n of BLENDSHAPE_NAMES) {
    if (n === '_neutral' || n.startsWith('eyeLook') || n.startsWith('eyeBlink')) continue;
    const m = Math.min(base[n], 0.9);
    o[n] = clamp01((b[n] - m) / (1 - m));
  }
  return o;
}

export class BaselineCollector {
  private sums: Record<string, number> = {};
  private n = 0;
  add(b: Blendshapes) {
    for (const k of BLENDSHAPE_NAMES) this.sums[k] = (this.sums[k] ?? 0) + b[k];
    this.n++;
  }
  get count() {
    return this.n;
  }
  result(): Blendshapes | null {
    if (this.n < 5) return null;
    const o = {} as Blendshapes;
    for (const k of BLENDSHAPE_NAMES) o[k] = this.sums[k] / this.n;
    return o;
  }
}
