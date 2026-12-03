import { Blendshapes, BLENDSHAPE_NAMES, avg2 } from './blendshapes';
import { AU_LIST, AUFrame, BaselineCollector, applyBaseline, blendshapesToAU, pspi } from './au';
import {
  EMOTIONS,
  EmotionProbs,
  GRIMACE_TYPES,
  GrimaceResult,
  GrimaceType,
  SMILE_TYPES,
  SmileResult,
  SmileType,
  classifyGrimace,
  classifySmile,
} from './classify';
import { Config } from './config';
import { EventDetector, ExprEvent, JawActivity, OneEuro, SustainedCondition } from './events';
import { ChinQuiver, Expressivity, Pt, RegionAsym, landmarkAsymmetry, nfcs, pbaFlag } from './clinical';

export type Mode = 'monitor' | 'smileTest' | 'palsyTest' | 'neonatal' | 'video' | 'image';
export const MODE_VI: Record<Mode, string> = {
  monitor: 'Theo dõi liên tục',
  smileTest: 'Bài kiểm tra cười',
  palsyTest: 'Bài kiểm tra liệt mặt (5 động tác)',
  neonatal: 'Trẻ sơ sinh (NFCS)',
  video: 'Phân tích video',
  image: 'Phân tích ảnh',
};

export interface Pose {
  yaw: number;
  pitch: number;
  roll: number;
}
export interface Quality {
  ok: boolean;
  reasons: string[];
  brightness: number;
  sharpness: number;
}
export interface EmotionOut {
  probs: EmotionProbs;
  valence: number;
  arousal: number;
}

export interface FrameInput {
  t: number;
  blendshapes: Blendshapes | null;
  landmarks: Pt[] | null;
  width: number;
  height: number;
  pose: Pose | null;
  quality: Quality;
  emotion: EmotionOut | null;
}

export type AlertType = 'pain' | 'preCry' | 'faceLost' | 'quality' | 'pba';
export interface Alert {
  t: number;
  type: AlertType;
  message: string;
  level: 'warn' | 'critical' | 'info';
}

export interface FrameOutput {
  t: number;
  faceFound: boolean;
  quality: Quality;
  calibrating: boolean;
  baselineProgress: number;
  b: Blendshapes | null;
  au: AUFrame | null;
  pspi: number;
  smile: SmileResult | null;
  grimace: GrimaceResult | null;
  emotion: EmotionOut | null;
  asym: RegionAsym | null;
  talking: boolean;
  yawning: boolean;
  nfcs: { score: number; items: Record<string, boolean> } | null;
  newAlerts: Alert[];
  finished: ExprEvent[];
  smileActive: boolean;
  grimaceActive: boolean;
  preCryHoldMs: number;
  painHoldMs: number;
}

export interface Sample {
  t: number;
  q: 0 | 1;
  au: number[] | null; // theo AU_LIST
  emo: number[] | null; // theo EMOTIONS
  va: [number, number] | null;
  pspi: number;
  smile: number;
  grimace: number;
  st: number; // chỉ số SMILE_TYPES hoặc -1
  gt: number; // chỉ số GRIMACE_TYPES hoặc -1
  asym: number | null;
  nfcs?: number;
}

export interface SessionSummary {
  durationSec: number;
  validFramePct: number;
  emotionPct: Record<string, number>;
  meanValence: number | null;
  meanArousal: number | null;
  emotionTransitions: number;
  smileCount: number;
  smilesPerMin: number;
  smileTypeCounts: Record<SmileType, number>;
  duchenneRatio: number | null;
  meanSmilePeak: number | null;
  meanSmileAsym: number | null;
  meanSmileOnsetMs: number | null;
  grimaceCount: number;
  grimaceTypeCounts: Record<GrimaceType, number>;
  pspiMean: number;
  pspiMax: number;
  painSeconds: number;
  asymMean: number | null;
  expressivity: { blinkRate: number; variability: number; expressivityIndex: number; minutes: number };
  nfcsMax: number | null;
  nfcsMean: number | null;
  alertCounts: Record<AlertType, number>;
  pbaSuspected: boolean;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export class Analyzer {
  private baseline: Blendshapes | null = null;
  private collector = new BaselineCollector();
  private calibStart = -1;
  private filters = new Map<string, OneEuro>();
  private smileDet: EventDetector<SmileType>;
  private grimDet: EventDetector<GrimaceType>;
  private jaw = new JawActivity();
  private painCond = new SustainedCondition();
  private preCryCond = new SustainedCondition();
  private qualityHist: { t: number; ok: boolean }[] = [];
  private lastFaceT = 0;
  private lastAlertT: Partial<Record<AlertType, number>> = {};
  private chin = new ChinQuiver();
  readonly expressivity = new Expressivity();
  private lastSampleT = -1e9;
  readonly samples: Sample[] = [];
  readonly events: ExprEvent[] = [];
  readonly alerts: Alert[] = [];
  private lastEmotion: EmotionOut | null = null;
  private frames = 0;
  private validFrames = 0;
  private lastT = 0;

  constructor(public cfg: Config, public mode: Mode, opts: { skipBaseline?: boolean; baseline?: Blendshapes | null } = {}) {
    this.smileDet = new EventDetector('smile', cfg.smile.onThreshold, cfg.smile.offThreshold, cfg.smile.minDurationMs);
    this.grimDet = new EventDetector('grimace', cfg.grimace.onThreshold, cfg.grimace.offThreshold, cfg.grimace.minDurationMs);
    if (opts.baseline) this.baseline = opts.baseline;
    if (opts.skipBaseline) this.calibStart = -2;
  }

  get baselineBlendshapes() {
    return this.baseline;
  }

  get isCalibrating() {
    return this.calibStart !== -2 && !this.baseline;
  }

  private smooth(b: Blendshapes, t: number): Blendshapes {
    if (this.mode === 'image') return b;
    const o = {} as Blendshapes;
    for (const n of BLENDSHAPE_NAMES) {
      let f = this.filters.get(n);
      if (!f) {
        f = new OneEuro(this.cfg.smoothing.minCutoff, this.cfg.smoothing.beta);
        this.filters.set(n, f);
      }
      o[n] = n.startsWith('eyeBlink') ? b[n] : f.filter(b[n], t);
    }
    return o;
  }

  private alert(t: number, type: AlertType, message: string, level: Alert['level'], out: Alert[]) {
    const last = this.lastAlertT[type];
    if (last !== undefined && t - last < this.cfg.alerts.cooldownSec * 1000) return;
    this.lastAlertT[type] = t;
    const a = { t, type, message, level };
    this.alerts.push(a);
    out.push(a);
  }

  process(f: FrameInput): FrameOutput {
    const t = f.t;
    this.lastT = t;
    this.frames++;
    const newAlerts: Alert[] = [];
    const finished: ExprEvent[] = [];
    if (f.emotion) this.lastEmotion = f.emotion;
    const faceFound = !!f.blendshapes;
    if (faceFound) this.lastFaceT = t;

    // chất lượng khung hình trong 60 s gần nhất
    this.qualityHist.push({ t, ok: faceFound && f.quality.ok });
    while (this.qualityHist.length && t - this.qualityHist[0].t > 60000) this.qualityHist.shift();

    const base: FrameOutput = {
      t,
      faceFound,
      quality: f.quality,
      calibrating: this.isCalibrating,
      baselineProgress: 0,
      b: null,
      au: null,
      pspi: 0,
      smile: null,
      grimace: null,
      emotion: faceFound ? this.lastEmotion : null,
      asym: null,
      talking: false,
      yawning: false,
      nfcs: null,
      newAlerts,
      finished,
      smileActive: false,
      grimaceActive: false,
      preCryHoldMs: 0,
      painHoldMs: 0,
    };

    if (this.mode !== 'image') {
      if (t - this.lastFaceT > this.cfg.alerts.faceLostSec * 1000)
        this.alert(t, 'faceLost', `Mất khuôn mặt hơn ${this.cfg.alerts.faceLostSec} giây`, 'warn', newAlerts);
      const span = this.qualityHist.length ? t - this.qualityHist[0].t : 0;
      const bad = this.qualityHist.filter((q) => !q.ok).length / Math.max(1, this.qualityHist.length);
      if (span > 20000 && bad > 0.5)
        this.alert(t, 'quality', 'Hơn 50% khung hình kém chất lượng: chỉnh camera, ánh sáng, tư thế đầu', 'info', newAlerts);
    }

    if (!faceFound || !f.quality.ok) {
      this.record(t, base, false);
      return base;
    }
    this.validFrames++;

    const raw = this.smooth(f.blendshapes!, t);
    // hiệu chuẩn baseline
    if (this.isCalibrating) {
      if (this.calibStart < 0) this.calibStart = t;
      this.collector.add(raw);
      base.baselineProgress = Math.min(1, (t - this.calibStart) / (this.cfg.baselineSeconds * 1000));
      if (base.baselineProgress >= 1) this.baseline = this.collector.result();
    }
    const b = applyBaseline(raw, this.baseline);
    const au = blendshapesToAU(b, this.cfg.pain.eyeClosed);
    this.jaw.update(t, b.jawOpen);
    const pitch = f.pose?.pitch ?? 0;
    const ctx = { pitchDeg: pitch, talking: this.jaw.talking, yawning: this.jaw.yawning };
    const emo = this.lastEmotion?.probs ?? null;
    const smile = classifySmile(b, ctx, this.cfg, emo);
    const grimace = classifyGrimace(b, ctx, this.cfg, emo);
    const p = pspi(au.v);
    const asym = f.landmarks ? landmarkAsymmetry(f.landmarks, f.width, f.height) : null;
    this.expressivity.update(t, b);
    let nf = null;
    if (this.mode === 'neonatal') nf = nfcs(au.v, this.chin.update(t, b.mouthShrugLower));

    Object.assign(base, { b, au, pspi: p, smile, grimace, asym, talking: ctx.talking, yawning: ctx.yawning, nfcs: nf });

    if (!base.calibrating && this.mode !== 'image') {
      const sIntensity = smile.best ? smile.intensity : Math.min(smile.intensity, this.cfg.smile.offThreshold * 0.99);
      const se = this.smileDet.update(t, sIntensity, smile.best, smile.confidence);
      if (se) finished.push(this.finalizeSmile(se, b));
      const ge = this.grimDet.update(t, grimace.intensity, grimace.best, grimace.confidence);
      if (ge) finished.push(ge);
      base.smileActive = this.smileDet.isActive;
      base.grimaceActive = this.grimDet.isActive;

      // cảnh báo đau: PSPI ≥ ngưỡng kéo dài
      if (this.painCond.update(t, p >= this.cfg.pain.pspiAlert, this.cfg.pain.alertSec * 1000))
        this.alert(t, 'pain', `Nghi đau: PSPI ${p.toFixed(1)} ≥ ${this.cfg.pain.pspiAlert} trong ≥ ${this.cfg.pain.alertSec} s`, 'critical', newAlerts);
      base.painHoldMs = this.painCond.duration(t);
      // cảnh báo sắp khóc
      const pre = grimace.scores.preCry >= this.cfg.grimace.onThreshold && grimace.best === 'preCry';
      if (this.preCryCond.update(t, pre, this.cfg.grimace.preCryAlertSec * 1000))
        this.alert(t, 'preCry', 'Cảnh báo sớm: biểu cảm sắp khóc', 'warn', newAlerts);
      base.preCryHoldMs = this.preCryCond.duration(t);

      for (const e of finished) this.events.push(e);
      if (finished.length && pbaFlag(this.events, this.cfg.pba.windowMin, this.cfg.pba.minEvents, this.cfg.pba.abruptOnsetMs, t))
        this.alert(t, 'pba', 'Nhiều cơn cười/khóc khởi phát đột ngột – cần bác sĩ xem xét (nghi PBA)', 'info', newAlerts);
    }
    this.record(t, base, true);
    return base;
  }

  private finalizeSmile(e: ExprEvent<SmileType>, b: Blendshapes): ExprEvent<SmileType> {
    const durS = (e.end - e.start) / 1000;
    if ((e.label === 'duchenne' || e.label === 'laugh') && durS > this.cfg.smile.genuineMaxSec * 2)
      e.flags.push('Kéo dài bất thường so với cười tự nhiên (0,5–4 s)');
    if (e.onsetMs < this.cfg.pba.abruptOnsetMs) e.flags.push('Khởi phát đột ngột');
    if (Math.abs(b.mouthSmileLeft - b.mouthSmileRight) > this.cfg.smile.contemptAsym && e.label !== 'contempt')
      e.flags.push('Bất đối xứng – xem bài kiểm tra liệt mặt');
    return e;
  }

  private record(t: number, o: FrameOutput, valid: boolean) {
    if (t - this.lastSampleT < 1000 / this.cfg.recordHz && this.mode !== 'image') return;
    this.lastSampleT = t;
    this.samples.push({
      t: Math.round(t),
      q: valid ? 1 : 0,
      au: o.au ? AU_LIST.map((id) => r2(o.au!.v[id])) : null,
      emo: o.emotion ? EMOTIONS.map((e) => Math.round(o.emotion!.probs[e] * 1000) / 1000) : null,
      va: o.emotion ? [r2(o.emotion.valence), r2(o.emotion.arousal)] : null,
      pspi: r2(o.pspi),
      smile: r2(o.smile?.intensity ?? 0),
      grimace: r2(o.grimace?.intensity ?? 0),
      st: o.smile?.best ? SMILE_TYPES.indexOf(o.smile.best) : -1,
      gt: o.grimace?.best ? GRIMACE_TYPES.indexOf(o.grimace.best) : -1,
      asym: o.asym ? r2(o.asym.global) : null,
      ...(o.nfcs ? { nfcs: o.nfcs.score } : {}),
    });
  }

  /** Dừng phiên: đóng các sự kiện đang mở */
  finish(): ExprEvent[] {
    const out: ExprEvent[] = [];
    const s = this.smileDet.flush(this.lastT);
    if (s) out.push(s);
    const g = this.grimDet.flush(this.lastT);
    if (g) out.push(g);
    this.events.push(...out);
    return out;
  }

  summary(): SessionSummary {
    return summarize(this.samples, this.events, this.alerts, this.expressivity.summary(), this.frames ? this.validFrames / this.frames : 0, this.cfg);
  }
}

export function summarize(
  samples: Sample[],
  events: ExprEvent[],
  alerts: Alert[],
  expressivity: SessionSummary['expressivity'],
  validRatio: number,
  cfg: Config,
): SessionSummary {
  const dur = samples.length ? (samples[samples.length - 1].t - samples[0].t) / 1000 : 0;
  const valid = samples.filter((s) => s.q);
  const emoCount: Record<string, number> = {};
  let vSum = 0;
  let aSum = 0;
  let nEmo = 0;
  let trans = 0;
  let prev = -1;
  for (const s of valid) {
    if (!s.emo) continue;
    let bi = 0;
    for (let i = 1; i < s.emo.length; i++) if (s.emo[i] > s.emo[bi]) bi = i;
    emoCount[EMOTIONS[bi]] = (emoCount[EMOTIONS[bi]] ?? 0) + 1;
    if (prev >= 0 && prev !== bi) trans++;
    prev = bi;
    vSum += s.va![0];
    aSum += s.va![1];
    nEmo++;
  }
  const emotionPct: Record<string, number> = {};
  for (const e of EMOTIONS) emotionPct[e] = nEmo ? Math.round((1000 * (emoCount[e] ?? 0)) / nEmo) / 10 : 0;

  const smiles = events.filter((e) => e.kind === 'smile');
  const grims = events.filter((e) => e.kind === 'grimace');
  const smileTypeCounts = Object.fromEntries(SMILE_TYPES.map((k) => [k, smiles.filter((e) => e.label === k).length])) as Record<SmileType, number>;
  const grimaceTypeCounts = Object.fromEntries(GRIMACE_TYPES.map((k) => [k, grims.filter((e) => e.label === k).length])) as Record<GrimaceType, number>;
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const pspis = valid.map((s) => s.pspi);
  const step = valid.length > 1 ? dur / Math.max(1, samples.length - 1) : 0;
  const asyms = valid.map((s) => s.asym).filter((x): x is number => x !== null);
  const nf = valid.map((s) => s.nfcs).filter((x): x is number => x !== undefined);
  const alertCounts = { pain: 0, preCry: 0, faceLost: 0, quality: 0, pba: 0 } as Record<AlertType, number>;
  for (const a of alerts) alertCounts[a.type]++;
  return {
    durationSec: Math.round(dur),
    validFramePct: Math.round(validRatio * 1000) / 10,
    emotionPct,
    meanValence: nEmo ? r2(vSum / nEmo) : null,
    meanArousal: nEmo ? r2(aSum / nEmo) : null,
    emotionTransitions: trans,
    smileCount: smiles.length,
    smilesPerMin: dur > 0 ? r2(smiles.length / (dur / 60)) : 0,
    smileTypeCounts,
    duchenneRatio: smiles.length ? r2((smileTypeCounts.duchenne + smileTypeCounts.laugh) / smiles.length) : null,
    meanSmilePeak: mean(smiles.map((e) => e.peak)),
    meanSmileAsym: mean(valid.filter((s) => s.st >= 0).map((s) => s.asym ?? 0)),
    meanSmileOnsetMs: mean(smiles.map((e) => e.onsetMs)),
    grimaceCount: grims.length,
    grimaceTypeCounts,
    pspiMean: r2(mean(pspis) ?? 0),
    pspiMax: r2(pspis.length ? Math.max(...pspis) : 0),
    painSeconds: Math.round(pspis.filter((p) => p >= cfg.pain.pspiAlert).length * step),
    asymMean: asyms.length ? r2(mean(asyms)!) : null,
    expressivity,
    nfcsMax: nf.length ? Math.max(...nf) : null,
    nfcsMean: nf.length ? r2(mean(nf)!) : null,
    alertCounts,
    pbaSuspected: alerts.some((a) => a.type === 'pba'),
  };
}

export { avg2 };
