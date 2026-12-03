import { Blendshapes, BLENDSHAPE_NAMES } from './blendshapes';
import { PALSY_MOVES, MoveResult, estimateHouseBrackmann, moveResult } from './clinical';

/** Bài kiểm tra liệt mặt có hướng dẫn: nghỉ → 5 động tác, mỗi bước giữ đỉnh biên độ (FR-CL-02/03) */
export class PalsyTest {
  static REST_MS = 4000;
  static MOVE_MS = 5000;
  private peaks: (Blendshapes | null)[] = PALSY_MOVES.map(() => null);
  private peakVal: number[] = PALSY_MOVES.map(() => -1);
  restAsym: number[] = [];
  private t0 = -1;

  /** step: -1 = nghỉ, 0..4 = động tác, 5 = xong */
  step(t: number): number {
    if (this.t0 < 0) this.t0 = t;
    const e = t - this.t0;
    if (e < PalsyTest.REST_MS) return -1;
    const i = Math.floor((e - PalsyTest.REST_MS) / PalsyTest.MOVE_MS);
    return Math.min(i, PALSY_MOVES.length);
  }
  progressInStep(t: number): number {
    const e = t - this.t0;
    if (e < PalsyTest.REST_MS) return e / PalsyTest.REST_MS;
    return ((e - PalsyTest.REST_MS) % PalsyTest.MOVE_MS) / PalsyTest.MOVE_MS;
  }
  update(t: number, b: Blendshapes | null, restAsymGlobal: number | null) {
    const s = this.step(t);
    if (s === -1 && restAsymGlobal !== null) this.restAsym.push(restAsymGlobal);
    if (s < 0 || s >= PALSY_MOVES.length || !b) return;
    const m = PALSY_MOVES[s];
    const v = m.left(b) + m.right(b);
    if (v > this.peakVal[s]) {
      this.peakVal[s] = v;
      this.peaks[s] = { ...b };
    }
  }
  get done() {
    return this.peaks.every((p) => p !== null) || false;
  }
  result() {
    const moves: MoveResult[] = PALSY_MOVES.map((m, i) =>
      this.peaks[i] ? moveResult(m, this.peaks[i]!) : { id: m.id, vi: m.vi, left: 0, right: 0, ratio: 0, weakSide: 'none' as const },
    );
    const restAsym = this.restAsym.length ? this.restAsym.reduce((a, b) => a + b, 0) / this.restAsym.length : null;
    const weakVotes = moves.reduce((acc, m) => (m.weakSide === 'none' ? acc : acc + (m.weakSide === 'left' ? -1 : 1)), 0);
    return {
      moves,
      restAsym,
      weakSide: weakVotes < 0 ? 'trái (của bệnh nhân)' : weakVotes > 0 ? 'phải (của bệnh nhân)' : 'không rõ',
      hb: estimateHouseBrackmann(moves),
    };
  }
}

/** Bài kiểm tra cười theo yêu cầu: 3 lần "cười tươi nhất", đo biên độ, đối xứng, tốc độ khởi phát (FR-SM-04) */
export class SmileTest {
  static TRIAL_MS = 4000;
  static REST_MS = 3000;
  static TRIALS = 3;
  private t0 = -1;
  trials: { peak: number; peakL: number; peakR: number; cheek: number; onsetMs: number; startT: number; reached: boolean }[] = [];
  phase(t: number): { trial: number; resting: boolean; done: boolean; progress: number } {
    if (this.t0 < 0) this.t0 = t;
    const e = t - this.t0;
    const cyc = SmileTest.TRIAL_MS + SmileTest.REST_MS;
    const trial = Math.floor(e / cyc);
    const inCyc = e % cyc;
    const resting = inCyc < SmileTest.REST_MS;
    return {
      trial,
      resting,
      done: trial >= SmileTest.TRIALS,
      progress: resting ? inCyc / SmileTest.REST_MS : (inCyc - SmileTest.REST_MS) / SmileTest.TRIAL_MS,
    };
  }
  update(t: number, b: Blendshapes | null) {
    const p = this.phase(t);
    if (p.done || p.resting || !b) return;
    let tr = this.trials[p.trial];
    if (!tr) tr = this.trials[p.trial] = { peak: 0, peakL: 0, peakR: 0, cheek: 0, onsetMs: 0, startT: t, reached: false };
    const s = (b.mouthSmileLeft + b.mouthSmileRight) / 2;
    if (s > tr.peak) {
      tr.peak = s;
      tr.peakL = b.mouthSmileLeft;
      tr.peakR = b.mouthSmileRight;
      tr.cheek = (b.cheekSquintLeft + b.cheekSquintRight) / 2;
    }
    if (!tr.reached && tr.peak > 0 && s >= 0.9 * tr.peak && s > 0.3) {
      tr.onsetMs = t - tr.startT;
      tr.reached = true;
    }
  }
  result() {
    const n = this.trials.length || 1;
    const m = (f: (x: (typeof this.trials)[number]) => number) => this.trials.reduce((a, x) => a + f(x), 0) / n;
    return {
      trials: this.trials,
      meanPeak: m((x) => x.peak),
      meanSymmetry: m((x) => (Math.max(x.peakL, x.peakR) > 0 ? Math.min(x.peakL, x.peakR) / Math.max(x.peakL, x.peakR) : 0)),
      meanCheek: m((x) => x.cheek),
      meanOnsetMs: m((x) => x.onsetMs),
    };
  }
}

export function snapshot(b: Blendshapes): number[] {
  return BLENDSHAPE_NAMES.map((n) => Math.round(b[n] * 1000) / 1000);
}
