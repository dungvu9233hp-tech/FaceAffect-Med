import { FaceLandmarker, FilesetResolver, FaceLandmarkerResult } from '@mediapipe/tasks-vision';
import { Pose } from '../core/analyzer';
import { fetchBytes } from './loader';

const BASE = import.meta.env.BASE_URL;
/** Model chính thức của Google (tải trực tiếp trong trình duyệt người dùng) */
export const LANDMARKER_URLS = [
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
];
const MP_WASM = `${BASE}vendor/mediapipe/vision_wasm_internal.wasm`;
export const LANDMARKER_VERSION = 'face_landmarker float16/1 (MediaPipe Tasks Vision 0.10.x)';

let fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;

async function fetchModel(): Promise<Uint8Array> {
  let lastErr: unknown = null;
  for (const url of LANDMARKER_URLS) {
    try {
      const buf = await fetchBytes(url, 3_760_000);
      // .task có thể là FlatBuffer TFLite kèm ZIP ở cuối, nên không kiểm tra chữ ký đầu tệp; chỉ loại trang HTML/lỗi
      if (buf.length < 100000 || buf[0] === 0x3c) throw new Error(`Không phải tệp model hợp lệ: ${url}`);
      return buf;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`Không tải được model MediaPipe: ${String(lastErr)}`);
}

let modelBytes: Promise<Uint8Array> | null = null;

/** Tải trước (song song) WASM MediaPipe và model Face Landmarker, có báo tiến độ */
export function preloadLandmarker() {
  void fetchBytes(MP_WASM, 10_000_000).catch(() => {});
  modelBytes ??= fetchModel().catch((e) => {
    modelBytes = null;
    throw e;
  });
  modelBytes.catch(() => {});
}

export async function createLandmarker(mode: 'VIDEO' | 'IMAGE', onStatus?: (s: string) => void, mobile = false): Promise<FaceLandmarker> {
  onStatus?.('Đang chuẩn bị MediaPipe…');
  preloadLandmarker();
  await fetchBytes(MP_WASM, 10_000_000).catch(() => {});
  fileset ??= await FilesetResolver.forVisionTasks(`${BASE}vendor/mediapipe`);
  onStatus?.('Đang nạp model Face Landmarker…');
  let bytes: Uint8Array | null = null;
  try {
    bytes = await modelBytes;
  } catch (e) {
    console.warn(e);
  }
  const base = (delegate: 'GPU' | 'CPU', useBuffer: boolean) =>
    useBuffer && bytes ? { modelAssetBuffer: bytes, delegate } : { modelAssetPath: LANDMARKER_URLS[LANDMARKER_URLS.length - 1], delegate };
  const make = async (delegate: 'GPU' | 'CPU') => {
    try {
      return await create(delegate, true);
    } catch (e) {
      if (!bytes) throw e;
      console.warn('Nạp model từ bộ nhớ lỗi, thử tải trực tiếp từ URL', e);
      return await create(delegate, false);
    }
  };
  const create = (delegate: 'GPU' | 'CPU', useBuffer: boolean) =>
    FaceLandmarker.createFromOptions(fileset!, {
      baseOptions: base(delegate, useBuffer),
      runningMode: mode,
      numFaces: mobile ? 1 : 3,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  try {
    return await make('GPU');
  } catch {
    onStatus?.('GPU không khả dụng, dùng CPU…');
    return await make('CPU');
  }
}

/** Ma trận 4×4 column-major → góc Euler (độ). pitch âm = cúi xuống. */
export function poseFromMatrix(data: ArrayLike<number>): Pose {
  const R = (r: number, c: number) => data[c * 4 + r];
  const pitch = -Math.atan2(R(2, 1), R(2, 2));
  const yaw = Math.asin(Math.max(-1, Math.min(1, -R(2, 0))));
  const roll = Math.atan2(R(1, 0), R(0, 0));
  const d = 180 / Math.PI;
  return { yaw: yaw * d, pitch: pitch * d, roll: roll * d };
}

/**
 * Chọn khuôn mặt bệnh nhân (FR-IN-02): ưu tiên khuôn mặt gần vị trí track trước đó, nếu không thì mặt lớn nhất.
 */
export class FaceSelector {
  private last: { cx: number; cy: number } | null = null;
  pick(res: FaceLandmarkerResult): number {
    const faces = res.faceLandmarks;
    if (!faces.length) return -1;
    const boxes = faces.map((lm) => {
      let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
      for (const p of lm) {
        if (p.x < x0) x0 = p.x;
        if (p.y < y0) y0 = p.y;
        if (p.x > x1) x1 = p.x;
        if (p.y > y1) y1 = p.y;
      }
      return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, area: (x1 - x0) * (y1 - y0) };
    });
    let idx = 0;
    if (this.last) {
      let best = Infinity;
      boxes.forEach((b, i) => {
        const d = Math.hypot(b.cx - this.last!.cx, b.cy - this.last!.cy) - b.area;
        if (d < best) {
          best = d;
          idx = i;
        }
      });
    } else boxes.forEach((b, i) => b.area > boxes[idx].area && (idx = i));
    this.last = { cx: boxes[idx].cx, cy: boxes[idx].cy };
    return idx;
  }
  reset() {
    this.last = null;
  }
}

export function faceBox(lm: { x: number; y: number }[], w: number, h: number, margin = 0.15) {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const p of lm) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const cx = ((x0 + x1) / 2) * w;
  const cy = ((y0 + y1) / 2) * h;
  const size = Math.max((x1 - x0) * w, (y1 - y0) * h) * (1 + margin * 2);
  return { x: cx - size / 2, y: cy - size / 2, size, fraction: ((x1 - x0) * w) / w };
}
