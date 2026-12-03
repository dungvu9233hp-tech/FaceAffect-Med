/** Tải tệp lớn (model, WASM) có báo tiến độ; dùng chung một lần tải cho mọi nơi cần. */

export interface Progress {
  loaded: number;
  total: number;
  done: boolean;
  error: string | null;
}

const items = new Map<string, { loaded: number; total: number; done: boolean; error?: string }>();
const listeners = new Set<(p: Progress) => void>();
const cache = new Map<string, Promise<Uint8Array>>();

function snapshot(): Progress {
  let loaded = 0;
  let total = 0;
  let done = items.size > 0;
  let error: string | null = null;
  for (const v of items.values()) {
    loaded += v.done ? v.total : Math.min(v.loaded, v.total * 0.99);
    total += v.total;
    done &&= v.done;
    if (v.error) error = v.error;
  }
  return { loaded, total, done, error };
}

function emit() {
  const p = snapshot();
  for (const l of listeners) l(p);
}

export function onProgress(l: (p: Progress) => void) {
  listeners.add(l);
  l(snapshot());
  return () => listeners.delete(l);
}

/** expected: kích thước ước tính (byte) khi máy chủ không trả content-length chính xác */
export function fetchBytes(url: string, expected: number): Promise<Uint8Array> {
  const hit = cache.get(url);
  if (hit) return hit;
  const p = (async () => {
    items.set(url, { loaded: 0, total: expected, done: false });
    emit();
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      const len = Number(r.headers.get('content-length')) || 0;
      const enc = r.headers.get('content-encoding');
      const total = len && !enc ? len : expected;
      items.get(url)!.total = total;
      let out: Uint8Array;
      if (!r.body) out = new Uint8Array(await r.arrayBuffer());
      else {
        const reader = r.body.getReader();
        const chunks: Uint8Array[] = [];
        let n = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          n += value.length;
          items.get(url)!.loaded = n;
          emit();
        }
        out = new Uint8Array(n);
        let o = 0;
        for (const c of chunks) {
          out.set(c, o);
          o += c.length;
        }
      }
      const it = items.get(url)!;
      it.total = out.length;
      it.done = true;
      emit();
      return out;
    } catch (e) {
      cache.delete(url);
      const it = items.get(url);
      if (it) {
        it.error = (e as Error).message;
        it.done = true;
      }
      emit();
      throw e;
    }
  })();
  cache.set(url, p);
  return p;
}

export const isMobile = () =>
  typeof window !== 'undefined' && (matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent));

export const fmtMB = (b: number) => `${(b / 1048576).toFixed(b > 10485760 ? 0 : 1)} MB`;
