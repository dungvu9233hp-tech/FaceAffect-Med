// Sao chép WASM của MediaPipe (ONNX Runtime WASM do Vite tự đóng gói) vào public/vendor để ứng dụng tự phục vụ (không phụ thuộc CDN)
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
const jobs = [
  ['node_modules/@mediapipe/tasks-vision/wasm', 'public/vendor/mediapipe', () => true],
];
for (const [src, dst, keep] of jobs) {
  mkdirSync(dst, { recursive: true });
  for (const f of readdirSync(src)) if (keep(f)) cpSync(`${src}/${f}`, `${dst}/${f}`);
}
console.log('vendor copied');
