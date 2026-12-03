import { describe, expect, it } from 'vitest';
import { emptyBlendshapes, Blendshapes } from '../src/core/blendshapes';
import { blendshapesToAU, pspi, applyBaseline } from '../src/core/au';
import { classifySmile, classifyGrimace } from '../src/core/classify';
import { DEFAULT_CONFIG, deepMerge } from '../src/core/config';
import { EventDetector, JawActivity } from '../src/core/events';
import { landmarkAsymmetry, estimateHouseBrackmann, moveResult, PALSY_MOVES, pbaFlag } from '../src/core/clinical';
import { Analyzer, FrameInput } from '../src/core/analyzer';
import { PRESETS, syntheticAt, DEMO_SCRIPT } from '../src/core/synthetic';

const cfg = DEFAULT_CONFIG;
const ctx = { pitchDeg: 0, talking: false, yawning: false };
const bs = (p: Partial<Blendshapes>) => ({ ...emptyBlendshapes(), ...p });

describe('AU & PSPI', () => {
  it('ánh xạ blendshape về thang 0–5 và PSPI 0–16', () => {
    const au = blendshapesToAU(bs({ browDownLeft: 0.6, browDownRight: 0.6, cheekSquintLeft: 0.5, cheekSquintRight: 0.5, noseSneerLeft: 0.5, noseSneerRight: 0.5, eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }));
    expect(au.v[4]).toBeCloseTo(5);
    expect(au.v[6]).toBeCloseTo(5);
    expect(au.v[43]).toBe(1);
    expect(pspi(au.v)).toBeCloseTo(16);
    expect(pspi(blendshapesToAU(emptyBlendshapes()).v)).toBe(0);
  });
  it('trừ baseline cá nhân', () => {
    const base = bs({ mouthFrownLeft: 0.2 });
    const out = applyBaseline(bs({ mouthFrownLeft: 0.2, mouthSmileLeft: 0.5 }), base);
    expect(out.mouthFrownLeft).toBe(0);
    expect(out.mouthSmileLeft).toBe(0.5);
  });
});

describe('Phân loại kiểu cười', () => {
  const cases: [string, string][] = [
    ['duchenne', 'duchenne'],
    ['social', 'social'],
    ['contempt', 'contempt'],
    ['laugh', 'laugh'],
    ['miserable', 'miserable'],
  ];
  for (const [preset, expected] of cases)
    it(`${preset} → ${expected}`, () => {
      const r = classifySmile(bs(PRESETS[preset].bs), ctx, cfg);
      expect(r.best).toBe(expected);
    });
  it('cười ngượng khi mím môi và cúi đầu', () => {
    const r = classifySmile(bs({ mouthSmileLeft: 0.5, mouthSmileRight: 0.5, mouthPressLeft: 0.3, mouthPressRight: 0.3 }), { ...ctx, pitchDeg: -15 }, cfg);
    expect(r.best).toBe('embarrassed');
  });
  it('không cười khi mặt trung tính', () => {
    expect(classifySmile(emptyBlendshapes(), ctx, cfg).best).toBeNull();
  });
});

describe('Phân loại kiểu mếu', () => {
  for (const p of ['preCry', 'sad', 'pain', 'pout', 'disgust'])
    it(p, () => {
      expect(classifyGrimace(bs(PRESETS[p].bs), ctx, cfg).best).toBe(p);
    });
  it('mếu nén khóc', () => {
    const r = classifyGrimace(bs({ mouthShrugLower: 0.6, mouthPressLeft: 0.4, mouthPressRight: 0.4, browInnerUp: 0.45 }), ctx, cfg);
    expect(r.best).toBe('suppressedCry');
  });
  it('bị chặn khi đang nói', () => {
    expect(classifyGrimace(bs(PRESETS.preCry.bs), { ...ctx, talking: true }, cfg).best).toBeNull();
  });
});

describe('Logic thời gian', () => {
  it('ngưỡng kép + thời lượng tối thiểu', () => {
    const d = new EventDetector<'a'>('smile', 0.4, 0.3, 300);
    const out = [];
    for (let t = 0; t <= 3000; t += 33) {
      const v = t > 500 && t < 1500 ? 0.6 : 0.1;
      const e = d.update(t, v, v > 0.3 ? 'a' : null, 0.8);
      if (e) out.push(e);
    }
    expect(out.length).toBe(1);
    expect(out[0].label).toBe('a');
    expect(out[0].end - out[0].start).toBeGreaterThan(900);
  });
  it('bỏ qua nháy quá ngắn', () => {
    const d = new EventDetector<'a'>('smile', 0.4, 0.3, 300);
    let n = 0;
    for (let t = 0; t <= 2000; t += 33) if (d.update(t, t > 500 && t < 650 ? 0.6 : 0.1, 'a', 1)) n++;
    expect(n).toBe(0);
  });
  it('phát hiện nói từ dao động hàm', () => {
    const j = new JawActivity();
    for (let t = 0; t < 2000; t += 33) j.update(t, 0.2 + 0.15 * Math.sin((2 * Math.PI * 4 * t) / 1000));
    expect(j.talking).toBe(true);
  });
});

describe('Chỉ số y sinh', () => {
  it('mặt đối xứng hoàn hảo có bất đối xứng ≈ 0', () => {
    const lm = Array.from({ length: 478 }, (_, i) => ({ x: 0.5 + ((i * 37) % 100) / 1000, y: ((i * 53) % 100) / 100 }));
    // dựng mặt đối xứng: điểm giữa x=0.5, các cặp phản chiếu
    const pairs = [[70, 300], [63, 293], [105, 334], [66, 296], [107, 336], [33, 263], [133, 362], [159, 386], [145, 374], [160, 387], [144, 373], [50, 280], [117, 346], [123, 352], [205, 425], [61, 291], [40, 270], [91, 321], [37, 267], [84, 314], [146, 375], [78, 308]];
    for (const i of [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 2, 164, 0, 17, 18, 200, 199, 175, 152]) lm[i] = { x: 0.5, y: lm[i].y };
    for (const [l, r] of pairs) lm[r] = { x: 1 - lm[l].x, y: lm[l].y };
    lm[33] = { x: 0.4, y: 0.4 };
    lm[263] = { x: 0.6, y: 0.4 };
    const a = landmarkAsymmetry(lm)!;
    expect(a.global).toBeLessThan(0.5);
    // làm lệch khóe miệng phải
    lm[291] = { x: lm[291].x, y: lm[291].y + 0.03 };
    expect(landmarkAsymmetry(lm)!.mouth).toBeGreaterThan(a.mouth + 1);
  });
  it('ước lượng House-Brackmann', () => {
    const sym = PALSY_MOVES.map((m) => moveResult(m, bs({ browOuterUpLeft: 0.6, browOuterUpRight: 0.6, eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9, mouthSmileLeft: 0.7, mouthSmileRight: 0.7, mouthPucker: 0.6, mouthUpperUpLeft: 0.4, mouthUpperUpRight: 0.4 })));
    expect(estimateHouseBrackmann(sym).grade).toBe(1);
    const weak = PALSY_MOVES.map((m) => moveResult(m, bs({ browOuterUpLeft: 0.05, browOuterUpRight: 0.6, eyeBlinkLeft: 0.3, eyeBlinkRight: 0.9, mouthSmileLeft: 0.1, mouthSmileRight: 0.7, mouthPucker: 0.6, mouthUpperUpLeft: 0.05, mouthUpperUpRight: 0.4 })));
    const hb = estimateHouseBrackmann(weak);
    expect(hb.grade).toBeGreaterThanOrEqual(4);
  });
  it('cờ PBA', () => {
    const ev = [0, 1, 2].map((i) => ({ label: 'laugh', start: i * 10000, onsetMs: 100, peak: 0.8 }));
    expect(pbaFlag(ev, 5, 3, 200, 30000)).toBe(true);
    expect(pbaFlag(ev.slice(0, 2), 5, 3, 200, 30000)).toBe(false);
  });
});

describe('Analyzer end-to-end trên kịch bản tổng hợp', () => {
  it('phát hiện đúng chuỗi sự kiện cười/mếu và cảnh báo', () => {
    const a = new Analyzer(cfg, 'monitor');
    const total = DEMO_SCRIPT.reduce((s, x) => s + x[1], 0);
    for (let t = 0; t < total; t += 33) {
      const s = syntheticAt(t);
      const f: FrameInput = { t, blendshapes: s.bs, landmarks: null, width: 640, height: 480, pose: { yaw: 0, pitch: 0, roll: 0 }, quality: { ok: true, reasons: [], brightness: 120, sharpness: 30 }, emotion: s.emotion };
      a.process(f);
    }
    a.finish();
    const labels = a.events.map((e) => e.label);
    const smiles = a.events.filter((e) => e.kind === 'smile').map((e) => e.label);
    const grims = a.events.filter((e) => e.kind === 'grimace').map((e) => e.label);
    expect(smiles).toEqual(['duchenne', 'social', 'laugh', 'contempt', 'miserable']);
    expect(grims).toEqual(['preCry', 'pain', 'sad', 'pout', 'disgust']);
    expect(a.alerts.some((x) => x.type === 'pain')).toBe(true);
    expect(a.alerts.some((x) => x.type === 'preCry')).toBe(true);
    const sum = a.summary();
    expect(sum.smileCount).toBe(5);
    expect(sum.duchenneRatio).toBeCloseTo(0.4);
    expect(sum.pspiMax).toBeGreaterThan(cfg.pain.pspiAlert);
    expect(labels.length).toBe(10);
  });
});

describe('Cấu hình', () => {
  it('deepMerge bỏ khóa lạ và sai kiểu', () => {
    const c = deepMerge(DEFAULT_CONFIG, { smile: { onThreshold: 0.5, bogus: 1 }, pain: { pspiAlert: 'x' } });
    expect(c.smile.onThreshold).toBe(0.5);
    expect((c.smile as unknown as Record<string, unknown>).bogus).toBeUndefined();
    expect(c.pain.pspiAlert).toBe(4);
  });
});
