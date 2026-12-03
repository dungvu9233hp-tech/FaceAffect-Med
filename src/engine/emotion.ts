import * as ort from 'onnxruntime-web/wasm';
import { EMOTIONS, EmotionProbs } from '../core/classify';
import { EmotionOut } from '../core/analyzer';
import { fetchBytes } from './loader';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

const BASE = import.meta.env.BASE_URL;

export const EMOTION_MODELS = {
  enet_b0_8_va_mtl: { file: 'enet_b0_8_va_mtl.onnx', bytes: 16_049_834, size: 224, label: 'HSEmotion EfficientNet-B0 (8 cảm xúc + valence/arousal)' },
  mbf_va_mtl: { file: 'mbf_va_mtl.onnx', bytes: 8_251_681, size: 112, label: 'HSEmotion MobileFaceNet (nhanh, 8 cảm xúc + V/A)' },
} as const;
export type EmotionModelId = keyof typeof EMOTION_MODELS;

/** Tải trước (song song) runtime ONNX WASM và trọng số model cảm xúc */
export function preloadEmotion(id: EmotionModelId) {
  const runtime = fetchBytes(ortWasmUrl, 14_850_000);
  const model = fetchBytes(`${BASE}models/${EMOTION_MODELS[id].file}`, EMOTION_MODELS[id].bytes);
  runtime.catch(() => {});
  model.catch(() => {});
  return { runtime, model };
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** Mô hình cảm xúc HSEmotion/EmotiEffLib (Apache-2.0), trọng số gốc, không tinh chỉnh. */
export class EmotionModel {
  private session: ort.InferenceSession | null = null;
  private canvas: OffscreenCanvas | HTMLCanvasElement;
  private ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  private busy = false;
  readonly size: number;
  constructor(readonly id: EmotionModelId) {
    this.size = EMOTION_MODELS[id].size;
    this.canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(this.size, this.size) : Object.assign(document.createElement('canvas'), { width: this.size, height: this.size });
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  }

  async load() {
    const { runtime, model } = preloadEmotion(this.id);
    ort.env.wasm.numThreads = 1; // GitHub Pages không có COOP/COEP → không dùng đa luồng
    const rt = await runtime;
    if (!ort.env.wasm.wasmBinary) ort.env.wasm.wasmBinary = rt.slice().buffer as ArrayBuffer;
    this.session = await ort.InferenceSession.create(await model, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
  }

  get ready() {
    return !!this.session;
  }
  get isBusy() {
    return this.busy;
  }

  /** Cắt khuôn mặt vuông (x,y,size theo pixel nguồn) và suy luận. */
  async predict(src: CanvasImageSource, box: { x: number; y: number; size: number }): Promise<EmotionOut | null> {
    if (!this.session || this.busy) return null;
    this.busy = true;
    try {
      const s = this.size;
      this.ctx.fillStyle = '#000';
      this.ctx.fillRect(0, 0, s, s);
      this.ctx.drawImage(src, box.x, box.y, box.size, box.size, 0, 0, s, s);
      const img = this.ctx.getImageData(0, 0, s, s).data;
      const n = s * s;
      const x = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) {
        x[i] = (img[i * 4] / 255 - MEAN[0]) / STD[0];
        x[n + i] = (img[i * 4 + 1] / 255 - MEAN[1]) / STD[1];
        x[2 * n + i] = (img[i * 4 + 2] / 255 - MEAN[2]) / STD[2];
      }
      const input = new ort.Tensor('float32', x, [1, 3, s, s]);
      const out = await this.session.run({ [this.session.inputNames[0]]: input });
      return decodeOutput(out[this.session.outputNames[0]].data as Float32Array);
    } finally {
      this.busy = false;
    }
  }
}

/** 10 giá trị: 8 logit cảm xúc + valence + arousal */
export function decodeOutput(d: ArrayLike<number>): EmotionOut {
  const logits = Array.from({ length: 8 }, (_, i) => d[i]);
  const m = Math.max(...logits);
  const ex = logits.map((v) => Math.exp(v - m));
  const s = ex.reduce((a, b) => a + b, 0);
  const probs = {} as EmotionProbs;
  EMOTIONS.forEach((e, i) => (probs[e] = ex[i] / s));
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  return { probs, valence: clamp(d[8]), arousal: clamp(d[9]) };
}
