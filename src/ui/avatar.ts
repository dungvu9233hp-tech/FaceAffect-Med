import { Blendshapes } from '../core/blendshapes';

/** Khuôn mặt minh họa vẽ từ blendshape (chỉ dùng cho chế độ Demo, không có camera) */
export function drawAvatar(cv: HTMLCanvasElement, b: Blendshapes, caption: string) {
  const ctx = cv.getContext('2d')!;
  const W = cv.width, H = cv.height;
  ctx.fillStyle = '#10191e';
  ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2 + 10, R = Math.min(W, H) * 0.34;
  ctx.fillStyle = '#f2d3b6';
  ctx.beginPath();
  ctx.ellipse(cx, cy, R * 0.82, R, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#3a2a22';
  ctx.lineCap = 'round';
  ctx.lineWidth = R * 0.045;
  const eyeY = cy - R * 0.22, ex = R * 0.32;
  for (const side of [-1, 1] as const) {
    const L = side < 0; // bên trái ảnh = bên phải bệnh nhân (ảnh không lật)
    const blink = L ? b.eyeBlinkRight : b.eyeBlinkLeft;
    const sq = L ? b.eyeSquintRight : b.eyeSquintLeft;
    const cheek = L ? b.cheekSquintRight : b.cheekSquintLeft;
    const open = Math.max(0.05, 1 - blink - sq * 0.5 - cheek * 0.3);
    const x = cx + side * ex;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(x, eyeY, R * 0.13, R * 0.08 * open, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b1d16';
    if (open > 0.2) {
      ctx.beginPath();
      ctx.arc(x, eyeY, R * 0.045, 0, Math.PI * 2);
      ctx.fill();
    }
    // lông mày
    const inner = b.browInnerUp;
    const down = L ? b.browDownRight : b.browDownLeft;
    const outer = L ? b.browOuterUpRight : b.browOuterUpLeft;
    const by = eyeY - R * 0.2;
    ctx.beginPath();
    ctx.moveTo(x - side * R * 0.14, by - inner * R * 0.12 + down * R * 0.08);
    ctx.lineTo(x + side * R * 0.16, by - outer * R * 0.1 - down * R * 0.02);
    ctx.stroke();
    if (cheek > 0.25) {
      ctx.fillStyle = 'rgba(220,110,100,0.35)';
      ctx.beginPath();
      ctx.arc(x + side * R * 0.05, cy + R * 0.12, R * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // mũi
  const sneer = (b.noseSneerLeft + b.noseSneerRight) / 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy - R * 0.08);
  ctx.lineTo(cx - R * 0.06, cy + R * 0.12 - sneer * R * 0.05);
  ctx.lineTo(cx + R * 0.06, cy + R * 0.12 - sneer * R * 0.05);
  ctx.stroke();
  // miệng
  const my = cy + R * 0.42 - b.mouthShrugLower * R * 0.04;
  const smR = b.mouthSmileLeft - b.mouthFrownLeft * 1.2; // bên phải ảnh = trái bệnh nhân
  const smL = b.mouthSmileRight - b.mouthFrownRight * 1.2;
  const width = R * (0.32 + ((b.mouthStretchLeft + b.mouthStretchRight) / 2) * 0.15 - b.mouthPucker * 0.14);
  const jaw = b.jawOpen;
  const lx = cx - width, rx = cx + width;
  const ly = my - smL * R * 0.22, ry = my - smR * R * 0.22;
  const mid = my + ((smL + smR) / 2) * R * 0.18;
  ctx.fillStyle = '#7a2a2a';
  ctx.beginPath();
  ctx.moveTo(lx, ly);
  ctx.quadraticCurveTo(cx, mid - jaw * R * 0.05 - ((b.mouthUpperUpLeft + b.mouthUpperUpRight) / 2) * R * 0.1, rx, ry);
  ctx.quadraticCurveTo(cx, mid + jaw * R * 0.5 + 2, lx, ly);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = `${Math.round(R * 0.11)}px system-ui`;
  ctx.textAlign = 'center';
  ctx.fillText(caption, cx, 32);
  ctx.textAlign = 'start';
}
