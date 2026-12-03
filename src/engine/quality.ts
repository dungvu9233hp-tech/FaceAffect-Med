import { Pose, Quality } from '../core/analyzer';
import { Config } from '../core/config';

const N = 64;
let cv: HTMLCanvasElement | OffscreenCanvas | null = null;
let cx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;

/** Độ sáng trung bình và độ nét (phương sai Laplacian) trên vùng mặt thu nhỏ 64×64 */
export function measureCrop(src: CanvasImageSource, box: { x: number; y: number; size: number }): { brightness: number; sharpness: number } {
  if (!cv) {
    cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(N, N) : Object.assign(document.createElement('canvas'), { width: N, height: N });
    cx = cv.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  }
  cx!.drawImage(src, box.x, box.y, box.size, box.size, 0, 0, N, N);
  const d = cx!.getImageData(0, 0, N, N).data;
  const g = new Float32Array(N * N);
  let sum = 0;
  for (let i = 0; i < N * N; i++) {
    g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    sum += g[i];
  }
  let m = 0;
  let m2 = 0;
  let n = 0;
  for (let y = 1; y < N - 1; y++)
    for (let x = 1; x < N - 1; x++) {
      const i = y * N + x;
      const lap = g[i - 1] + g[i + 1] + g[i - N] + g[i + N] - 4 * g[i];
      m += lap;
      m2 += lap * lap;
      n++;
    }
  const mean = m / n;
  return { brightness: sum / (N * N), sharpness: Math.sqrt(Math.max(0, m2 / n - mean * mean)) };
}

export function assessQuality(meas: { brightness: number; sharpness: number } | null, pose: Pose | null, faceFraction: number, cfg: Config): Quality {
  const q = cfg.quality;
  const reasons: string[] = [];
  if (!meas) return { ok: false, reasons: ['Không thấy khuôn mặt'], brightness: 0, sharpness: 0 };
  if (meas.brightness < q.minBrightness) reasons.push('Quá tối');
  if (meas.brightness > q.maxBrightness) reasons.push('Quá sáng');
  if (meas.sharpness < q.minSharpness) reasons.push('Ảnh mờ');
  if (pose && Math.abs(pose.yaw) > q.maxYawDeg) reasons.push(`Quay đầu ${Math.round(pose.yaw)}°`);
  if (pose && Math.abs(pose.pitch) > q.maxPitchDeg) reasons.push(`Ngửa/cúi ${Math.round(pose.pitch)}°`);
  if (faceFraction < q.minFaceFraction) reasons.push('Mặt quá nhỏ/xa camera');
  return { ok: reasons.length === 0, reasons, brightness: meas.brightness, sharpness: meas.sharpness };
}
