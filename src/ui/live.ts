import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { Analyzer, FrameOutput, MODE_VI, Mode, Pose, EmotionOut, Alert } from '../core/analyzer';
import { AU_LIST, AU_NAMES } from '../core/au';
import { fromCategories } from '../core/blendshapes';
import { EMOTIONS, EMOTION_VI, GRIMACE_TYPES, GRIMACE_VI, SMILE_TYPES, SMILE_VI } from '../core/classify';
import { Config } from '../core/config';
import { ExprEvent } from '../core/events';
import { PALSY_MOVES } from '../core/clinical';
import { PalsyTest, SmileTest } from '../core/protocols';
import { syntheticAt } from '../core/synthetic';
import { EmotionModel, EMOTION_MODELS } from '../engine/emotion';
import { assessQuality, measureCrop } from '../engine/quality';
import { FaceSelector, LANDMARKER_VERSION, createLandmarker, faceBox, poseFromMatrix } from '../engine/vision';
import { fmtMB, isMobile, onProgress } from '../engine/loader';
import { SessionRecord, newId } from '../storage';
import { labelVi } from '../export';
import { Point, drawRolling, drawVA } from './charts';
import { drawAvatar } from './avatar';

export interface StartOptions {
  patientId: string;
  mode: Mode;
  source: 'camera' | 'video' | 'image' | 'demo';
  file?: File | null;
  consent: SessionRecord['consent'];
  skipBaseline: boolean;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor((ms / 1000) % 60)).padStart(2, '0')}`;

let landmarkerVideo: FaceLandmarker | null = null;
let landmarkerImage: FaceLandmarker | null = null;
const emotionModels = new Map<string, EmotionModel>();

async function getEmotion(cfg: Config, status: (s: string) => void) {
  let m = emotionModels.get(cfg.emotionModel);
  if (!m) {
    status(`Đang tải model cảm xúc (${EMOTION_MODELS[cfg.emotionModel].label})…`);
    m = new EmotionModel(cfg.emotionModel);
    await m.load();
    emotionModels.set(cfg.emotionModel, m);
  }
  return m;
}

function bars(el: HTMLElement, items: { key: string; label: string }[]) {
  el.innerHTML = items
    .map((i) => `<div class="bar" data-k="${i.key}"><span class="lbl" title="${i.label}">${i.label}</span><span class="track"><span class="fill"></span></span><span class="num">0</span></div>`)
    .join('');
  const map = new Map<string, { row: HTMLElement; fill: HTMLElement; num: HTMLElement }>();
  el.querySelectorAll<HTMLElement>('.bar').forEach((row) => map.set(row.dataset.k!, { row, fill: row.querySelector('.fill')!, num: row.querySelector('.num')! }));
  return (vals: Record<string, number>, max = 1, digits = 2, color?: (k: string) => string) => {
    let topK = '';
    let topV = -1;
    for (const [k, v] of Object.entries(vals)) if (v > topV) ((topV = v), (topK = k));
    for (const [k, r] of map) {
      const v = vals[k] ?? 0;
      r.fill.style.width = `${Math.min(100, (100 * v) / max)}%`;
      if (color) r.fill.style.background = color(k);
      r.num.textContent = v.toFixed(digits);
      r.row.classList.toggle('top', k === topK && topV > 0.05 * max);
    }
  };
}

export class LiveSession {
  private analyzer: Analyzer;
  private running = false;
  private t0 = 0;
  private stream: MediaStream | null = null;
  private video = $<HTMLVideoElement>('video');
  private overlay = $<HTMLCanvasElement>('overlay');
  private chart = $<HTMLCanvasElement>('live-chart');
  private points: Point[] = [];
  private showMesh = true;
  private selector = new FaceSelector();
  private emotion: EmotionModel | null = null;
  private lastEmoT = -1e9;
  private pendingEmotion: EmotionOut | null = null;
  private lastUi = 0;
  private lastTs = -1;
  private palsy: PalsyTest | null = null;
  private smileTest: SmileTest | null = null;
  private protocolResult: unknown = null;
  private audio: AudioContext | null = null;
  private setEmo!: ReturnType<typeof bars>;
  private setTypes!: ReturnType<typeof bars>;
  private setAU!: ReturnType<typeof bars>;
  private startedAt = new Date().toISOString();
  private stopped = false;
  onFinish: (rec: SessionRecord) => void = () => {};

  constructor(private opts: StartOptions, private cfg: Config) {
    const mode = opts.source === 'image' ? 'image' : opts.source === 'video' && opts.mode === 'monitor' ? 'video' : opts.mode;
    this.analyzer = new Analyzer(cfg, mode, { skipBaseline: opts.skipBaseline || opts.source === 'image' });
    if (opts.mode === 'palsyTest') this.palsy = new PalsyTest();
    if (opts.mode === 'smileTest') this.smileTest = new SmileTest();
  }

  private status(s: string) {
    $('stage-status').textContent = s;
  }

  private initPanels() {
    $('live-patient').textContent = this.opts.patientId;
    $('live-mode').textContent = `${MODE_VI[this.opts.mode]} · ${{ camera: 'Camera', video: 'Video', image: 'Ảnh', demo: 'Demo tổng hợp' }[this.opts.source]}`;
    $('event-log').innerHTML = '';
    $('alert-bar').innerHTML = '';
    $('nfcs-row').classList.toggle('hidden', this.opts.mode !== 'neonatal');
    this.setEmo = bars($('emo-bars'), EMOTIONS.map((e) => ({ key: e, label: EMOTION_VI[e] })));
    this.setTypes = bars($('type-bars'), [...SMILE_TYPES.map((k) => ({ key: k, label: SMILE_VI[k] })), ...GRIMACE_TYPES.map((k) => ({ key: k, label: GRIMACE_VI[k] }))]);
    this.setAU = bars($('au-bars'), AU_LIST.map((a) => ({ key: String(a), label: `AU${a} ${AU_NAMES[a]}` })));
    $('btn-overlay').onclick = () => {
      this.showMesh = !this.showMesh;
      $('btn-overlay').textContent = this.showMesh ? 'Ẩn lưới mặt' : 'Hiện lưới mặt';
    };
    $('btn-stop').onclick = () => this.stop();
    $('protocol').classList.toggle('hidden', !this.palsy && !this.smileTest);
  }

  async start() {
    this.initPanels();
    this.status('Đang khởi động…');
    const mobile = isMobile();
    const off = onProgress((p) => {
      if (!p.done && p.total > 0) this.status(`Đang tải model ${fmtMB(p.loaded)} / ${fmtMB(p.total)} (${Math.round((100 * p.loaded) / p.total)}%)`);
    });
    try {
      // tải MediaPipe và model cảm xúc song song
      const vision =
        this.opts.source === 'demo'
          ? Promise.resolve()
          : this.opts.source === 'image'
            ? (async () => void (landmarkerImage ??= await createLandmarker('IMAGE', (s) => this.status(s), mobile)))()
            : (async () => void (landmarkerVideo ??= await createLandmarker('VIDEO', (s) => this.status(s), mobile)))();
      const emo =
        this.opts.source === 'demo'
          ? Promise.resolve(null)
          : getEmotion(this.cfg, () => {}).catch((e) => {
              console.warn('Emotion model', e);
              return null;
            });
      const [, em] = await Promise.all([vision, emo]);
      this.emotion = em;
      if (!em && this.opts.source !== 'demo') this.status('Không tải được model cảm xúc – tiếp tục chỉ với blendshape');
    } catch (e) {
      off();
      this.status(`Lỗi tải model: ${(e as Error).message}`);
      return;
    }
    off();
    this.running = true;
    if (this.opts.source === 'camera') await this.startCamera();
    else if (this.opts.source === 'video') await this.startVideo();
    else if (this.opts.source === 'image') await this.runImage();
    else this.startDemo();
  }

  private async startCamera() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: isMobile() ? { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } : { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false });
    } catch (e) {
      this.status(`Không mở được camera: ${(e as Error).message}`);
      this.running = false;
      return;
    }
    this.video.srcObject = this.stream;
    this.video.classList.remove('hidden');
    await this.video.play();
    this.t0 = performance.now();
    this.loopVideo();
  }

  private async startVideo() {
    if (!this.opts.file) return this.status('Chưa chọn tệp video');
    this.video.srcObject = null;
    this.video.src = URL.createObjectURL(this.opts.file);
    this.video.classList.remove('hidden');
    this.video.controls = false;
    await this.video.play();
    this.video.onended = () => this.stop();
    this.loopVideo(true);
  }

  private loopVideo(file = false) {
    const tick = () => {
      if (!this.running) return;
      const v = this.video;
      if (v.readyState >= 2 && v.videoWidth) {
        const t = file ? v.currentTime * 1000 : performance.now() - this.t0;
        let ts = file ? v.currentTime * 1000 : performance.now();
        if (ts <= this.lastTs) ts = this.lastTs + 1;
        if (t !== this.lastTs || !file) {
          this.lastTs = ts;
          this.processFrame(v, v.videoWidth, v.videoHeight, t, ts);
        }
      }
      if ('requestVideoFrameCallback' in v) (v as HTMLVideoElement & { requestVideoFrameCallback: (cb: () => void) => void }).requestVideoFrameCallback(tick);
      else requestAnimationFrame(tick);
    };
    tick();
  }

  private processFrame(src: HTMLVideoElement | HTMLImageElement, w: number, h: number, t: number, ts: number, image = false) {
    const lmk = image ? landmarkerImage! : landmarkerVideo!;
    const res = image ? lmk.detect(src) : lmk.detectForVideo(src, ts);
    const i = this.selector.pick(res);
    let out: FrameOutput;
    if (i < 0) {
      out = this.analyzer.process({ t, blendshapes: null, landmarks: null, width: w, height: h, pose: null, quality: assessQuality(null, null, 0, this.cfg), emotion: null });
      this.render(out, null, w, h);
      return;
    }
    const lm = res.faceLandmarks[i];
    const bsCats = res.faceBlendshapes?.[i]?.categories ?? [];
    const pose: Pose | null = res.facialTransformationMatrixes?.[i] ? poseFromMatrix(res.facialTransformationMatrixes[i].data) : null;
    const box = faceBox(lm, w, h);
    const meas = measureCrop(src, box);
    const quality = assessQuality(meas, pose, box.fraction, this.cfg);
    // suy luận cảm xúc bất đồng bộ, giới hạn tần suất
    let emotion: EmotionOut | null = null;
    if (this.pendingEmotion) {
      emotion = this.pendingEmotion;
      this.pendingEmotion = null;
    }
    if (this.emotion && !this.emotion.isBusy && t - this.lastEmoT >= this.cfg.emotionIntervalMs) {
      this.lastEmoT = t;
      const p = this.emotion.predict(src, box).then((e) => {
        if (e) this.pendingEmotion = e;
        return e;
      });
      if (image) {
        void p.then((e) => {
          if (e) {
            const o2 = this.analyzer.process({ t: t + 1, blendshapes: fromCategories(bsCats), landmarks: lm, width: w, height: h, pose, quality, emotion: e });
            this.render(o2, lm, w, h, true);
            this.finishImage();
          }
        });
      }
    }
    out = this.analyzer.process({ t, blendshapes: fromCategories(bsCats), landmarks: lm, width: w, height: h, pose, quality, emotion });
    this.render(out, lm, w, h);
  }

  private async runImage() {
    if (!this.opts.file) return this.status('Chưa chọn ảnh');
    const img = new Image();
    img.src = URL.createObjectURL(this.opts.file);
    await img.decode();
    this.video.classList.add('hidden');
    this.overlay.width = img.naturalWidth;
    this.overlay.height = img.naturalHeight;
    const ctx = this.overlay.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    this.imageEl = img;
    this.processFrame(img, img.naturalWidth, img.naturalHeight, 0, 0, true);
    if (!this.emotion) this.finishImage();
  }
  private imageEl: HTMLImageElement | null = null;
  private finishImage() {
    this.status('Đã phân tích ảnh. Bấm "Kết thúc & lưu" để lưu kết quả.');
  }

  private startDemo() {
    this.video.classList.add('hidden');
    this.overlay.width = 640;
    this.overlay.height = 480;
    this.t0 = performance.now();
    const tick = () => {
      if (!this.running) return;
      const t = performance.now() - this.t0;
      const s = syntheticAt(t);
      const emo = t - this.lastEmoT >= this.cfg.emotionIntervalMs ? ((this.lastEmoT = t), s.emotion) : null;
      const out = this.analyzer.process({ t, blendshapes: s.bs, landmarks: null, width: 640, height: 480, pose: { yaw: 0, pitch: 0, roll: 0 }, quality: { ok: true, reasons: [], brightness: 128, sharpness: 30 }, emotion: emo });
      drawAvatar(this.overlay, s.bs, `Kịch bản demo: ${s.label === 'neutral' ? 'trung tính' : s.label}`);
      this.render(out, null, 640, 480, false, true);
      requestAnimationFrame(tick);
    };
    tick();
  }

  private beep(level: Alert['level']) {
    if (!this.cfg.alerts.sound) return;
    try {
      this.audio ??= new AudioContext();
      const o = this.audio.createOscillator();
      const g = this.audio.createGain();
      o.frequency.value = level === 'critical' ? 880 : 660;
      g.gain.value = 0.08;
      o.connect(g).connect(this.audio.destination);
      o.start();
      o.stop(this.audio.currentTime + (level === 'critical' ? 0.35 : 0.18));
    } catch {
      /* bỏ qua */
    }
  }

  private pushAlert(a: Alert) {
    const el = document.createElement('div');
    el.className = `alert ${a.level}`;
    el.innerHTML = `<span>${fmt(a.t)} · ${a.message}</span><button aria-label="Đóng">×</button>`;
    el.querySelector('button')!.onclick = () => el.remove();
    $('alert-bar').prepend(el);
    while ($('alert-bar').children.length > 3) $('alert-bar').lastElementChild!.remove();
    if (a.level !== 'info') setTimeout(() => el.remove(), 15000);
    this.beep(a.level);
  }

  private logEvent(e: ExprEvent) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="t">${fmt(e.start)}</span><span><span class="tag ${e.kind}">${e.kind === 'smile' ? 'cười' : 'mếu'}</span>${labelVi(e.kind, e.label)}${e.flags.map((f) => ` <span class="tag flag">${f}</span>`).join('')}</span><span class="t">${((e.end - e.start) / 1000).toFixed(1)} s</span>`;
    $('event-log').prepend(li);
  }

  private render(o: FrameOutput, lm: { x: number; y: number }[] | null, w: number, h: number, force = false, demo = false) {
    for (const a of o.newAlerts) this.pushAlert(a);
    for (const e of o.finished) this.logEvent(e);
    this.points.push({ t: o.t, val: o.emotion?.valence ?? null, smile: o.smile?.intensity ?? 0, grim: o.grimace?.intensity ?? 0, pspi: o.pspi });
    while (this.points.length && o.t - this.points[0].t > 61000) this.points.shift();
    this.updateProtocol(o);

    // lớp phủ lưới mặt
    if (!demo && !this.imageEl) {
      if (this.overlay.width !== w || this.overlay.height !== h) {
        this.overlay.width = w;
        this.overlay.height = h;
      }
      const ctx = this.overlay.getContext('2d')!;
      ctx.clearRect(0, 0, w, h);
      if (lm && this.showMesh) {
        ctx.fillStyle = o.quality.ok ? 'rgba(45,212,191,0.75)' : 'rgba(248,113,113,0.8)';
        const r = Math.max(1, w / 500);
        for (let k = 0; k < lm.length; k += 2) ctx.fillRect(lm[k].x * w - r / 2, lm[k].y * h - r / 2, r, r);
        const b = faceBox(lm, w, h, 0.05);
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = Math.max(2, w / 400);
        ctx.strokeRect(b.x, b.y, b.size, b.size);
      }
    } else if (this.imageEl && lm && this.showMesh) {
      const ctx = this.overlay.getContext('2d')!;
      ctx.fillStyle = 'rgba(45,212,191,0.9)';
      const r = Math.max(1.5, w / 400);
      for (let k = 0; k < lm.length; k += 2) ctx.fillRect(lm[k].x * w - r / 2, lm[k].y * h - r / 2, r, r);
    }

    const now = performance.now();
    if (!force && now - this.lastUi < 100) return;
    this.lastUi = now;
    $('live-clock').textContent = fmt(o.t);

    // trạng thái
    if (!o.faceFound) this.status('Không thấy khuôn mặt');
    else if (o.calibrating) this.status(`Hiệu chuẩn mặt trung tính… ${Math.round(o.baselineProgress * 100)}% (giữ mặt thư giãn)`);
    else if (!demo && !this.imageEl) this.status(o.talking ? 'Đang nói – tạm không tính mếu' : o.yawning ? 'Đang ngáp' : 'Đang phân tích');
    else if (demo) this.status('Chế độ demo: dữ liệu tổng hợp, không phải bệnh nhân thật');

    const q = $('quality');
    q.innerHTML = o.faceFound
      ? o.quality.ok
        ? `<span class="good">Khung hình tốt</span><span>Sáng ${Math.round(o.quality.brightness)}</span><span>Nét ${o.quality.sharpness.toFixed(0)}</span>`
        : o.quality.reasons.map((r) => `<span class="bad">${r}</span>`).join('')
      : '<span class="bad">Không thấy khuôn mặt</span>';

    // cảm xúc
    if (o.emotion) {
      this.setEmo(o.emotion.probs as unknown as Record<string, number>);
      const top = EMOTIONS.reduce((a, b) => (o.emotion!.probs[a] > o.emotion!.probs[b] ? a : b));
      $('now-emotion').textContent = `${EMOTION_VI[top]} ${Math.round(o.emotion.probs[top] * 100)}%`;
      $('val').textContent = o.emotion.valence.toFixed(2);
      $('aro').textContent = o.emotion.arousal.toFixed(2);
      drawVA($<HTMLCanvasElement>('va-canvas'), o.emotion.valence, o.emotion.arousal);
    }
    // biểu cảm hiện tại
    const ex = $('now-expr');
    if (o.smile?.best && (o.smileActive || o.smile.intensity >= this.cfg.smile.onThreshold)) {
      ex.textContent = SMILE_VI[o.smile.best];
      ex.className = 'v smile';
    } else if (o.grimace?.best && (o.grimaceActive || o.grimace.intensity >= this.cfg.grimace.onThreshold)) {
      ex.textContent = GRIMACE_VI[o.grimace.best];
      ex.className = 'v grimace';
    } else {
      ex.textContent = o.calibrating ? 'Đang hiệu chuẩn' : 'Không';
      ex.className = 'v';
    }
    $('now-pspi').textContent = o.pspi.toFixed(1);
    $('pspi-bar').style.width = `${(100 * o.pspi) / 16}%`;
    $('asym').textContent = o.asym ? `${o.asym.global.toFixed(1)} %IOD` : '—';
    if (o.nfcs) $('nfcs').textContent = String(o.nfcs.score);
    if (o.smile && o.grimace)
      this.setTypes({ ...o.smile.scores, ...o.grimace.scores }, 1, 2, (k) => ((SMILE_TYPES as readonly string[]).includes(k) ? 'var(--c-smile)' : 'var(--c-grim)'));
    if (o.au) this.setAU(Object.fromEntries(AU_LIST.map((a) => [String(a), o.au!.v[a]])), 5, 1);
    drawRolling(this.chart, this.points);
  }

  private updateProtocol(o: FrameOutput) {
    const box = $('protocol');
    if (this.palsy) {
      this.palsy.update(o.t, o.b, o.asym?.global ?? null);
      if (o.calibrating) {
        box.innerHTML = '<div>Hiệu chuẩn trước khi bắt đầu bài kiểm tra…</div>';
        return;
      }
      const s = this.palsy.step(o.t);
      const p = this.palsy.progressInStep(o.t);
      if (s >= PALSY_MOVES.length) {
        if (!this.protocolResult) {
          this.protocolResult = this.palsy.result();
          const r = this.palsy.result();
          box.innerHTML = `<div class="big">House-Brackmann ~ ${r.hb.roman}</div><div>Bên yếu: ${r.weakSide} · tỷ lệ vận động ${(r.hb.meanRatio * 100).toFixed(0)}%</div><div class="hint">Tham khảo – bấm "Kết thúc & lưu"</div>`;
        }
        return;
      }
      const label = s < 0 ? 'Giữ mặt thư giãn' : PALSY_MOVES[s].vi;
      box.innerHTML = `<div class="hint">Bước ${s + 2}/6</div><div class="big">${label}</div><div class="prog"><span style="width:${p * 100}%"></span></div>`;
    } else if (this.smileTest) {
      if (o.calibrating) {
        box.innerHTML = '<div>Hiệu chuẩn trước khi bắt đầu bài kiểm tra…</div>';
        return;
      }
      this.smileTest.update(o.t, o.b);
      const ph = this.smileTest.phase(o.t);
      if (ph.done) {
        if (!this.protocolResult) {
          const r = this.smileTest.result();
          this.protocolResult = r;
          box.innerHTML = `<div class="big">Biên độ cười ${(r.meanPeak * 100).toFixed(0)}%</div><div>Đối xứng ${(r.meanSymmetry * 100).toFixed(0)}% · AU6 ${(r.meanCheek * 100).toFixed(0)}% · đạt đỉnh ${Math.round(r.meanOnsetMs)} ms</div>`;
        }
        return;
      }
      box.innerHTML = `<div class="hint">Lần ${ph.trial + 1}/${SmileTest.TRIALS}</div><div class="big">${ph.resting ? 'Thư giãn' : 'Hãy cười tươi nhất!'}</div><div class="prog"><span style="width:${ph.progress * 100}%"></span></div>`;
    }
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.running = false;
    for (const e of this.analyzer.finish()) this.logEvent(e);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.video.pause();
    this.video.srcObject = null;
    if (this.video.src.startsWith('blob:')) URL.revokeObjectURL(this.video.src);
    this.video.removeAttribute('src');
    const summary = this.analyzer.summary();
    const rec: SessionRecord = {
      id: newId(),
      patientId: this.opts.patientId,
      mode: this.analyzer.mode,
      source: this.opts.source,
      consent: this.opts.consent,
      startedAt: this.startedAt,
      durationSec: summary.durationSec,
      models: { landmarker: this.opts.source === 'demo' ? 'không dùng (demo tổng hợp)' : LANDMARKER_VERSION, emotion: this.opts.source === 'demo' ? 'không dùng (cảm xúc tổng hợp)' : this.emotion ? `${EMOTION_MODELS[this.cfg.emotionModel].label}` : 'không dùng', app: __APP_VERSION__ },
      config: this.cfg,
      summary,
      samples: this.analyzer.samples,
      events: this.analyzer.events,
      alerts: this.analyzer.alerts,
      protocol: this.protocolResult ?? (this.palsy ? this.palsy.result() : this.smileTest ? this.smileTest.result() : undefined),
      notes: '',
      audit: [{ t: new Date().toISOString(), action: 'Tạo phiên' }],
    };
    this.onFinish(rec);
  }
}
