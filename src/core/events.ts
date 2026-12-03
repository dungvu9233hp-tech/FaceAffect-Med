/** Logic thời gian không học: lọc One-Euro, ngưỡng kép, thời lượng tối thiểu, onset–apex–offset. */

export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private t: number | null = null;
  constructor(private minCutoff = 1.5, private beta = 0.4, private dCutoff = 1) {}
  private alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(v: number, tMs: number): number {
    if (this.x === null || this.t === null) {
      this.x = v;
      this.t = tMs;
      return v;
    }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000);
    this.t = tMs;
    const dv = (v - this.x) / dt;
    const ad = this.alpha(this.dCutoff, dt);
    this.dx = ad * dv + (1 - ad) * this.dx;
    const a = this.alpha(this.minCutoff + this.beta * Math.abs(this.dx), dt);
    this.x = a * v + (1 - a) * this.x;
    return this.x;
  }
  reset() {
    this.x = null;
    this.t = null;
    this.dx = 0;
  }
}

export interface ExprEvent<T extends string = string> {
  kind: 'smile' | 'grimace';
  label: T;
  start: number; // ms từ đầu phiên
  end: number;
  peakTime: number;
  peak: number;
  onsetMs: number;
  offsetMs: number;
  confidence: number;
  votes: Record<string, number>;
  flags: string[];
}

/** Phát hiện sự kiện với ngưỡng kép + thời lượng tối thiểu; nhãn = bỏ phiếu theo trọng số cường độ. */
export class EventDetector<T extends string> {
  private active = false;
  private candStart = -1;
  private belowSince = -1;
  private cur: ExprEvent<T> | null = null;
  constructor(
    private kind: 'smile' | 'grimace',
    private on: number,
    private off: number,
    private minDurationMs: number,
    private minOffMs = 250,
  ) {}

  setThresholds(on: number, off: number, minDurationMs: number) {
    this.on = on;
    this.off = off;
    this.minDurationMs = minDurationMs;
  }

  get isActive() {
    return this.active;
  }

  /** Trả về sự kiện vừa kết thúc (nếu có) */
  update(t: number, intensity: number, label: T | null, confidence: number): ExprEvent<T> | null {
    if (!this.active) {
      if (intensity >= this.on) {
        if (this.candStart < 0) this.candStart = t;
        if (!this.cur) {
          this.cur = {
            kind: this.kind,
            label: (label ?? '') as T,
            start: t,
            end: t,
            peakTime: t,
            peak: intensity,
            onsetMs: 0,
            offsetMs: 0,
            confidence: 0,
            votes: {},
            flags: [],
          };
        }
        this.accumulate(t, intensity, label, confidence);
        if (t - this.candStart >= this.minDurationMs) this.active = true;
      } else if (intensity < this.off) {
        this.candStart = -1;
        this.cur = null;
      } else if (this.cur) {
        this.accumulate(t, intensity, label, confidence);
      }
      return null;
    }
    // đang hoạt động
    this.accumulate(t, intensity, label, confidence);
    if (intensity < this.off) {
      if (this.belowSince < 0) this.belowSince = t;
      if (t - this.belowSince >= this.minOffMs) return this.finish(this.belowSince);
    } else this.belowSince = -1;
    return null;
  }

  private accumulate(t: number, intensity: number, label: T | null, confidence: number) {
    const e = this.cur!;
    e.end = t;
    if (intensity > e.peak) {
      e.peak = intensity;
      e.peakTime = t;
    }
    if (label) e.votes[label] = (e.votes[label] ?? 0) + intensity * (0.5 + confidence);
  }

  private finish(endT: number): ExprEvent<T> {
    const e = this.cur!;
    e.end = endT;
    let best = '';
    let bv = 0;
    let tot = 0;
    for (const [k, v] of Object.entries(e.votes)) {
      tot += v;
      if (v > bv) {
        bv = v;
        best = k;
      }
    }
    e.label = best as T;
    e.confidence = tot > 0 ? bv / tot : 0;
    e.onsetMs = e.peakTime - e.start;
    e.offsetMs = e.end - e.peakTime;
    this.active = false;
    this.cur = null;
    this.candStart = -1;
    this.belowSince = -1;
    return e;
  }

  /** Kết thúc cưỡng bức (khi dừng phiên) */
  flush(t: number): ExprEvent<T> | null {
    if (this.active && this.cur) return this.finish(t);
    this.cur = null;
    this.candStart = -1;
    return null;
  }
}

/** Phát hiện nói/nhai (jawOpen dao động 2.5–8 Hz) và ngáp (há rộng kéo dài) — FR-GR-04 */
export class JawActivity {
  private hist: { t: number; v: number }[] = [];
  private wideSince = -1;
  talking = false;
  yawning = false;
  update(t: number, jaw: number) {
    this.hist.push({ t, v: jaw });
    while (this.hist.length && t - this.hist[0].t > 1500) this.hist.shift();
    // đếm số lần cắt qua giá trị trung bình
    if (this.hist.length > 8) {
      const m = this.hist.reduce((a, b) => a + b.v, 0) / this.hist.length;
      const amp = Math.max(...this.hist.map((h) => h.v)) - Math.min(...this.hist.map((h) => h.v));
      let cross = 0;
      for (let i = 1; i < this.hist.length; i++) if ((this.hist[i - 1].v - m) * (this.hist[i].v - m) < 0) cross++;
      const span = (this.hist[this.hist.length - 1].t - this.hist[0].t) / 1000;
      const freq = span > 0 ? cross / 2 / span : 0;
      this.talking = amp > 0.08 && freq >= 2.5 && freq <= 8;
    } else this.talking = false;
    if (jaw > 0.6) {
      if (this.wideSince < 0) this.wideSince = t;
    } else this.wideSince = -1;
    this.yawning = this.wideSince >= 0 && t - this.wideSince > 1500;
  }
}

/** Theo dõi điều kiện kéo dài (vd PSPI ≥ 4 trong ≥ 3 s) */
export class SustainedCondition {
  private since = -1;
  update(t: number, cond: boolean, holdMs: number): boolean {
    if (!cond) {
      this.since = -1;
      return false;
    }
    if (this.since < 0) this.since = t;
    return t - this.since >= holdMs;
  }
  duration(t: number) {
    return this.since < 0 ? 0 : t - this.since;
  }
}
