import { Blendshapes, avg2, clamp01 } from './blendshapes';
import { AUId } from './au';

export interface Pt {
  x: number;
  y: number;
  z?: number;
}

/** Cặp điểm mốc đối xứng trái–phải (chỉ số lưới 478 điểm của MediaPipe) theo vùng */
export const SYM_PAIRS: Record<'brow' | 'eye' | 'cheek' | 'mouth', [number, number][]> = {
  brow: [[70, 300], [63, 293], [105, 334], [66, 296], [107, 336]],
  eye: [[33, 263], [133, 362], [159, 386], [145, 374], [160, 387], [144, 373]],
  cheek: [[50, 280], [117, 346], [123, 352], [205, 425]],
  mouth: [[61, 291], [40, 270], [91, 321], [37, 267], [84, 314], [146, 375], [78, 308]],
};
/** Điểm trên đường giữa mặt */
export const MIDLINE = [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 2, 164, 0, 17, 18, 200, 199, 175, 152];

export type Region = keyof typeof SYM_PAIRS;
export type RegionAsym = Record<Region, number> & { global: number };

/**
 * Chỉ số bất đối xứng theo vùng: phản chiếu điểm bên trái qua đường giữa (hồi quy bình phương tối thiểu),
 * đo khoảng cách tới điểm đối xứng bên phải, chuẩn hóa theo khoảng cách hai khóe mắt ngoài. Đơn vị: % IOD.
 */
export function landmarkAsymmetry(lm: Pt[], width = 1, height = 1): RegionAsym | null {
  if (!lm || lm.length < 468) return null;
  const P = (i: number) => ({ x: lm[i].x * width, y: lm[i].y * height });
  // đường giữa x = a*y + b
  const mids = MIDLINE.map(P);
  const n = mids.length;
  const my = mids.reduce((s, p) => s + p.y, 0) / n;
  const mx = mids.reduce((s, p) => s + p.x, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of mids) {
    num += (p.y - my) * (p.x - mx);
    den += (p.y - my) ** 2;
  }
  const a = den > 0 ? num / den : 0;
  const b = mx - a * my;
  // pháp tuyến của đường x - a y - b = 0
  const nx = 1 / Math.hypot(1, a);
  const ny = -a / Math.hypot(1, a);
  const reflect = (p: { x: number; y: number }) => {
    const dd = (p.x - a * p.y - b) / Math.hypot(1, a); // khoảng cách có dấu tới đường giữa
    return { x: p.x - 2 * dd * nx, y: p.y - 2 * dd * ny };
  };
  const iod = Math.hypot(P(33).x - P(263).x, P(33).y - P(263).y) || 1;
  const out = { global: 0 } as RegionAsym;
  let all = 0;
  let cnt = 0;
  for (const [region, pairs] of Object.entries(SYM_PAIRS) as [Region, [number, number][]][]) {
    let s = 0;
    for (const [l, r] of pairs) {
      const rl = reflect(P(l));
      const pr = P(r);
      s += Math.hypot(rl.x - pr.x, rl.y - pr.y) / iod;
    }
    out[region] = (100 * s) / pairs.length;
    all += s;
    cnt += pairs.length;
  }
  out.global = (100 * all) / cnt;
  return out;
}

/** Tỷ lệ vận động bên yếu / bên mạnh cho 5 động tác chuẩn (FR-CL-02) */
export const PALSY_MOVES = [
  { id: 'brow', vi: 'Nhướn mày', left: (b: Blendshapes) => b.browOuterUpLeft + b.browInnerUp * 0.3, right: (b: Blendshapes) => b.browOuterUpRight + b.browInnerUp * 0.3 },
  { id: 'eyes', vi: 'Nhắm chặt mắt', left: (b: Blendshapes) => b.eyeBlinkLeft, right: (b: Blendshapes) => b.eyeBlinkRight },
  { id: 'smile', vi: 'Cười nhe răng', left: (b: Blendshapes) => b.mouthSmileLeft + b.mouthStretchLeft * 0.5, right: (b: Blendshapes) => b.mouthSmileRight + b.mouthStretchRight * 0.5 },
  { id: 'pucker', vi: 'Chu môi', left: (b: Blendshapes) => b.mouthPucker + b.mouthLeft * 0.2, right: (b: Blendshapes) => b.mouthPucker + b.mouthRight * 0.2 },
  { id: 'teeth', vi: 'Nhe răng / kéo môi trên', left: (b: Blendshapes) => b.mouthUpperUpLeft + b.noseSneerLeft * 0.5, right: (b: Blendshapes) => b.mouthUpperUpRight + b.noseSneerRight * 0.5 },
] as const;

export interface MoveResult {
  id: string;
  vi: string;
  left: number;
  right: number;
  ratio: number; // yếu/mạnh 0–1
  weakSide: 'left' | 'right' | 'none';
}

export function moveResult(move: (typeof PALSY_MOVES)[number], peak: Blendshapes): MoveResult {
  const l = move.left(peak);
  const r = move.right(peak);
  const mx = Math.max(l, r);
  const ratio = mx < 0.05 ? 0 : Math.min(l, r) / mx;
  return { id: move.id, vi: move.vi, left: l, right: r, ratio, weakSide: ratio > 0.9 ? 'none' : l < r ? 'left' : 'right' };
}

/**
 * Ước lượng House-Brackmann (I–VI) THAM KHẢO từ tỷ lệ vận động bên yếu.
 * Ánh xạ heuristic cố định, không thay thế khám lâm sàng.
 */
export function estimateHouseBrackmann(moves: MoveResult[]): { grade: number; roman: string; meanRatio: number; note: string } {
  const valid = moves.filter((m) => Math.max(m.left, m.right) >= 0.05);
  const meanRatio = valid.length ? valid.reduce((s, m) => s + m.ratio, 0) / valid.length : 0;
  const eye = moves.find((m) => m.id === 'eyes');
  const eyeWeak = eye ? Math.min(eye.left, eye.right) : 1;
  let grade = meanRatio >= 0.9 ? 1 : meanRatio >= 0.75 ? 2 : meanRatio >= 0.5 ? 3 : meanRatio >= 0.25 ? 4 : meanRatio >= 0.1 ? 5 : 6;
  let note = '';
  // Độ III trở xuống phải nhắm kín mắt được; nhắm mắt không kín → tối thiểu độ IV
  if (eye && eyeWeak < 0.6 && grade < 4) {
    grade = 4;
    note = 'Bên yếu nhắm mắt không kín → tối thiểu độ IV.';
  }
  const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'][grade - 1];
  return { grade, roman, meanRatio, note };
}

/**
 * Neonatal Facial Coding System (rút gọn, 8/9 tiêu chí đo được từ camera; "lưỡi căng" không đo được).
 * Mỗi tiêu chí 0/1, tổng 0–8. Ngưỡng cố định.
 */
export function nfcs(au: Record<AUId, number>, chinQuiver: boolean): { score: number; items: Record<string, boolean> } {
  const items = {
    'Phồng lông mày': au[4] >= 1.5,
    'Nhắm chặt mắt': au[7] >= 1.5 || au[6] >= 1.5 || au[43] >= 1,
    'Sâu rãnh mũi–má': au[9] >= 1.2 || au[10] >= 1.2,
    'Hé môi': au[25] >= 1.5,
    'Căng miệng dọc': au[26] >= 2,
    'Căng miệng ngang': au[20] >= 1.5,
    'Chu môi': au[18] >= 1.5,
    'Run cằm': chinQuiver,
  };
  return { score: Object.values(items).filter(Boolean).length, items };
}

/** Phát hiện run cằm: mouthShrugLower dao động biên độ > 0.08, tần số 3–12 Hz */
export class ChinQuiver {
  private h: { t: number; v: number }[] = [];
  update(t: number, v: number): boolean {
    this.h.push({ t, v });
    while (this.h.length && t - this.h[0].t > 1000) this.h.shift();
    if (this.h.length < 10) return false;
    const m = this.h.reduce((s, x) => s + x.v, 0) / this.h.length;
    let cross = 0;
    for (let i = 1; i < this.h.length; i++) if ((this.h[i - 1].v - m) * (this.h[i].v - m) < 0) cross++;
    const amp = Math.max(...this.h.map((x) => x.v)) - Math.min(...this.h.map((x) => x.v));
    const span = (this.h[this.h.length - 1].t - this.h[0].t) / 1000;
    const f = span > 0 ? cross / 2 / span : 0;
    return m > 0.1 && amp > 0.08 && f >= 3 && f <= 12;
  }
}

/** Chỉ số hypomimia (FR-CL-04): tần suất chớp mắt và độ biến thiên biểu cảm */
export class Expressivity {
  private blinks: number[] = [];
  private closed = false;
  private window: number[][] = [];
  private stdSum = 0;
  private stdN = 0;
  private t0 = -1;
  private lastT = 0;
  static KEYS: (keyof Blendshapes)[] = [
    'browInnerUp', 'browDownLeft', 'browDownRight', 'browOuterUpLeft', 'browOuterUpRight', 'cheekSquintLeft',
    'cheekSquintRight', 'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'jawOpen',
    'mouthPucker', 'noseSneerLeft', 'noseSneerRight', 'mouthShrugLower', 'eyeSquintLeft', 'eyeSquintRight',
  ];
  update(t: number, b: Blendshapes) {
    if (this.t0 < 0) this.t0 = t;
    this.lastT = t;
    const blink = avg2(b.eyeBlinkLeft, b.eyeBlinkRight);
    if (!this.closed && blink > 0.5) {
      this.closed = true;
      this.blinks.push(t);
    } else if (this.closed && blink < 0.3) this.closed = false;
    this.window.push(Expressivity.KEYS.map((k) => b[k]));
    if (this.window.length >= 50) {
      // độ lệch chuẩn trung bình trên cửa sổ ~5 s ở 10 Hz
      const m = Expressivity.KEYS.map((_, j) => this.window.reduce((s, r) => s + r[j], 0) / this.window.length);
      const sd = Expressivity.KEYS.map((_, j) => Math.sqrt(this.window.reduce((s, r) => s + (r[j] - m[j]) ** 2, 0) / this.window.length));
      this.stdSum += sd.reduce((a, c) => a + c, 0) / sd.length;
      this.stdN++;
      this.window = [];
    }
  }
  summary() {
    const minutes = Math.max(1e-6, (this.lastT - this.t0) / 60000);
    const blinkRate = this.blinks.length / minutes;
    const variability = this.stdN ? this.stdSum / this.stdN : 0;
    // chỉ số 0–100: cao = biểu cảm phong phú; < 30 gợi ý giảm biểu cảm
    const expressivityIndex = Math.round(100 * clamp01(variability / 0.08));
    return { blinkRate, variability, expressivityIndex, minutes };
  }
}

/** Gắn cờ nghi Pseudobulbar Affect: nhiều sự kiện cười lớn/sắp khóc khởi phát đột ngột trong cửa sổ thời gian */
export function pbaFlag(events: { label: string; start: number; onsetMs: number; peak: number }[], windowMin: number, minEvents: number, abruptMs: number, nowMs: number): boolean {
  const recent = events.filter(
    (e) => nowMs - e.start <= windowMin * 60000 && (e.label === 'laugh' || e.label === 'preCry') && e.onsetMs <= abruptMs && e.peak >= 0.5,
  );
  return recent.length >= minEvents;
}
