/** 52 blendshape của MediaPipe Face Landmarker (Left/Right theo khuôn mặt người được quay). */
export const BLENDSHAPE_NAMES = [
  '_neutral', 'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'eyeBlinkLeft', 'eyeBlinkRight',
  'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft',
  'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
  'eyeWideLeft', 'eyeWideRight', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight', 'mouthClose',
  'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel',
  'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight',
  'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower',
  'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight',
] as const;

export type BlendshapeName = (typeof BLENDSHAPE_NAMES)[number];
export type Blendshapes = Record<BlendshapeName, number>;

export function emptyBlendshapes(): Blendshapes {
  const o = {} as Blendshapes;
  for (const n of BLENDSHAPE_NAMES) o[n] = 0;
  return o;
}

export function fromCategories(cats: { categoryName: string; score: number }[]): Blendshapes {
  const o = emptyBlendshapes();
  for (const c of cats) if (c.categoryName in o) o[c.categoryName as BlendshapeName] = c.score;
  return o;
}

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Hàm dốc tuyến tính: 0 khi x<=lo, 1 khi x>=hi */
export const ramp = (x: number, lo: number, hi: number) => clamp01((x - lo) / (hi - lo));
export const avg2 = (a: number, b: number) => (a + b) / 2;
