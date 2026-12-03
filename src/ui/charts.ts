import type { Sample } from '../core/analyzer';
import type { ExprEvent } from '../core/events';

const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888';

export interface Point {
  t: number;
  val: number | null;
  smile: number;
  grim: number;
  pspi: number;
}

function setup(cv: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 600;
  const h = cv.clientHeight || Number(cv.getAttribute('height')) || 150;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/** Biểu đồ chạy 60 s: valence (−1..1) và cười/mếu/PSPI (0..1) */
export function drawRolling(cv: HTMLCanvasElement, pts: Point[], windowMs = 60000) {
  const { ctx, w, h } = setup(cv);
  const padL = 28, padR = 6, padT = 6, padB = 16;
  const iw = w - padL - padR, ih = h - padT - padB;
  const tMax = pts.length ? pts[pts.length - 1].t : 0;
  const tMin = tMax - windowMs;
  const X = (t: number) => padL + ((t - tMin) / windowMs) * iw;
  const Y = (v: number) => padT + (1 - v) * ih; // v 0..1
  ctx.strokeStyle = '#e8ecef';
  ctx.fillStyle = '#7b8a93';
  ctx.font = '10px system-ui';
  ctx.lineWidth = 1;
  for (const v of [0, 0.5, 1]) {
    ctx.beginPath();
    ctx.moveTo(padL, Y(v));
    ctx.lineTo(w - padR, Y(v));
    ctx.stroke();
    ctx.fillText(v === 0.5 ? '0' : v === 1 ? '+1' : '−1', 4, Y(v) + 3);
  }
  for (let s = 0; s <= 60; s += 15) ctx.fillText(`-${60 - s}s`, X(tMin + s * 1000) - 10, h - 3);
  const line = (color: string, get: (p: Point) => number | null) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    let pen = false;
    for (const p of pts) {
      if (p.t < tMin) continue;
      const v = get(p);
      if (v === null) {
        pen = false;
        continue;
      }
      const x = X(p.t), y = Y(Math.max(0, Math.min(1, v)));
      if (!pen) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      pen = true;
    }
    ctx.stroke();
  };
  line(css('--c-val'), (p) => (p.val === null ? null : (p.val + 1) / 2));
  line(css('--c-smile'), (p) => p.smile);
  line(css('--c-grim'), (p) => p.grim);
  line(css('--c-pain'), (p) => p.pspi / 16);
}

/** Dòng thời gian cả phiên + đánh dấu sự kiện (xem lại phiên) */
export function drawTimeline(cv: HTMLCanvasElement, samples: Sample[], events: ExprEvent[], onPick?: (e: ExprEvent) => void) {
  const { ctx, w, h } = setup(cv);
  if (!samples.length) return;
  const padL = 28, padR = 8, padT = 22, padB = 18;
  const iw = w - padL - padR, ih = h - padT - padB;
  const t0 = samples[0].t, t1 = Math.max(t0 + 1, samples[samples.length - 1].t);
  const X = (t: number) => padL + ((t - t0) / (t1 - t0)) * iw;
  const Y = (v: number) => padT + (1 - v) * ih;
  ctx.font = '10px system-ui';
  ctx.fillStyle = '#7b8a93';
  ctx.strokeStyle = '#e8ecef';
  for (const v of [0, 0.5, 1]) {
    ctx.beginPath();
    ctx.moveTo(padL, Y(v));
    ctx.lineTo(w - padR, Y(v));
    ctx.stroke();
  }
  const dur = (t1 - t0) / 1000;
  const step = dur > 600 ? 120 : dur > 120 ? 30 : dur > 30 ? 10 : 5;
  for (let s = 0; s <= dur; s += step) ctx.fillText(`${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`, X(t0 + s * 1000) - 10, h - 4);
  // vùng khung không hợp lệ
  ctx.fillStyle = 'rgba(120,130,140,0.12)';
  for (let i = 0; i < samples.length - 1; i++) if (!samples[i].q) ctx.fillRect(X(samples[i].t), padT, Math.max(1, X(samples[i + 1].t) - X(samples[i].t)), ih);
  const line = (color: string, get: (s: Sample) => number | null) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let pen = false;
    for (const s of samples) {
      const v = get(s);
      if (v === null || !s.q) {
        pen = false;
        continue;
      }
      const x = X(s.t), y = Y(Math.max(0, Math.min(1, v)));
      if (!pen) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      pen = true;
    }
    ctx.stroke();
  };
  line(css('--c-val'), (s) => (s.va ? (s.va[0] + 1) / 2 : null));
  line(css('--c-smile'), (s) => s.smile);
  line(css('--c-grim'), (s) => s.grimace);
  line(css('--c-pain'), (s) => s.pspi / 16);
  // đánh dấu sự kiện
  const marks: { x0: number; x1: number; e: ExprEvent }[] = [];
  for (const e of events) {
    const x0 = X(e.start), x1 = Math.max(x0 + 2, X(e.end));
    ctx.fillStyle = e.kind === 'smile' ? css('--c-smile') : css('--c-grim');
    ctx.fillRect(x0, e.kind === 'smile' ? 4 : 12, x1 - x0, 6);
    marks.push({ x0, x1, e });
  }
  if (onPick)
    cv.onclick = (ev) => {
      const r = cv.getBoundingClientRect();
      const x = ev.clientX - r.left;
      const hit = marks.find((m) => x >= m.x0 - 3 && x <= m.x1 + 3);
      if (hit) onPick(hit.e);
    };
}

/** Lưới valence–arousal với chấm hiện tại */
export function drawVA(cv: HTMLCanvasElement, v: number | null, a: number | null) {
  const ctx = cv.getContext('2d')!;
  const s = cv.width;
  ctx.clearRect(0, 0, s, s);
  ctx.strokeStyle = '#d5dde2';
  ctx.strokeRect(0.5, 0.5, s - 1, s - 1);
  ctx.beginPath();
  ctx.moveTo(s / 2, 0);
  ctx.lineTo(s / 2, s);
  ctx.moveTo(0, s / 2);
  ctx.lineTo(s, s / 2);
  ctx.stroke();
  ctx.fillStyle = '#93a1a9';
  ctx.font = '9px system-ui';
  ctx.fillText('+A', s / 2 + 3, 10);
  ctx.fillText('+V', s - 16, s / 2 - 3);
  if (v === null || a === null) return;
  ctx.fillStyle = css('--c-val');
  ctx.beginPath();
  ctx.arc(((v + 1) / 2) * s, ((1 - a) / 2) * s, 6, 0, Math.PI * 2);
  ctx.fill();
}
