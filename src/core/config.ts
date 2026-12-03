/**
 * Cấu hình ngưỡng (SRS mục 4.3–4.5, 6.3).
 * Dự án KHÔNG huấn luyện model: mọi "học" chỉ là chỉnh các ngưỡng/trọng số trong tệp này.
 * Ngưỡng là giá trị khởi đầu, cần hiệu chỉnh trên dữ liệu lâm sàng có nhãn chuyên gia.
 */
export interface Config {
  version: string;
  baselineSeconds: number;
  /** Tần số ghi mẫu vào phiên (Hz) */
  recordHz: number;
  smoothing: { minCutoff: number; beta: number };
  smile: {
    onThreshold: number; // mouthSmile trung bình để bắt đầu sự kiện cười
    offThreshold: number;
    minDurationMs: number;
    duchenneCheek: number; // cheekSquint tối thiểu cho Duchenne (AU6)
    socialCheekMax: number; // cheekSquint tối đa cho cười xã giao
    laughJawOpen: number;
    contemptAsym: number; // |trái - phải|
    genuineMaxSec: number; // cười thật thường 0.5–4 s
    embarrassedPitchDeg: number;
  };
  grimace: {
    onThreshold: number; // điểm mếu tổng để bắt đầu sự kiện
    offThreshold: number;
    minDurationMs: number;
    preCryAlertSec: number;
  };
  pain: { pspiAlert: number; alertSec: number; eyeClosed: number };
  quality: {
    minBrightness: number;
    maxBrightness: number;
    minSharpness: number;
    maxYawDeg: number;
    maxPitchDeg: number;
    minFaceFraction: number;
  };
  alerts: { faceLostSec: number; sound: boolean; cooldownSec: number };
  /** Trọng số hợp nhất cố định giữa luật blendshape và model cảm xúc (không học) */
  fusion: { ruleWeight: number; modelWeight: number };
  emotionModel: 'enet_b0_8_va_mtl' | 'mbf_va_mtl';
  emotionIntervalMs: number;
  pba: { windowMin: number; minEvents: number; abruptOnsetMs: number };
}

export const DEFAULT_CONFIG: Config = {
  version: '1.0.0',
  baselineSeconds: 10,
  recordHz: 10,
  smoothing: { minCutoff: 1.5, beta: 0.4 },
  smile: {
    onThreshold: 0.4,
    offThreshold: 0.3,
    minDurationMs: 300,
    duchenneCheek: 0.3,
    socialCheekMax: 0.15,
    laughJawOpen: 0.35,
    contemptAsym: 0.3,
    genuineMaxSec: 4,
    embarrassedPitchDeg: 10,
  },
  grimace: { onThreshold: 0.35, offThreshold: 0.25, minDurationMs: 400, preCryAlertSec: 2 },
  pain: { pspiAlert: 4, alertSec: 3, eyeClosed: 0.6 },
  quality: {
    minBrightness: 50,
    maxBrightness: 220,
    minSharpness: 12,
    maxYawDeg: 30,
    maxPitchDeg: 30,
    minFaceFraction: 0.12,
  },
  alerts: { faceLostSec: 30, sound: true, cooldownSec: 20 },
  fusion: { ruleWeight: 0.75, modelWeight: 0.25 },
  emotionModel: 'enet_b0_8_va_mtl',
  emotionIntervalMs: 150,
  pba: { windowMin: 5, minEvents: 3, abruptOnsetMs: 200 },
};

const KEY = 'faceaffect.config';

export function deepMerge<T>(base: T, patch: unknown): T {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const b = (base as Record<string, unknown>)[k];
    if (b === undefined) continue; // bỏ khóa lạ
    if (typeof b === 'object' && b !== null && !Array.isArray(b)) out[k] = deepMerge(b, v);
    else if (typeof v === typeof b) out[k] = v;
  }
  return out as T;
}

/** Mặc định cho điện thoại: model cảm xúc nhẹ (8 MB) và suy luận thưa hơn */
export function mobileDefaults(): Config {
  return deepMerge(DEFAULT_CONFIG, { emotionModel: 'mbf_va_mtl', emotionIntervalMs: 250 });
}

export function loadConfig(mobile = false): Config {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return deepMerge(DEFAULT_CONFIG, JSON.parse(raw));
  } catch {
    /* bỏ qua */
  }
  return mobile ? mobileDefaults() : structuredClone(DEFAULT_CONFIG);
}

export function saveConfig(c: Config): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* bỏ qua */
  }
}
