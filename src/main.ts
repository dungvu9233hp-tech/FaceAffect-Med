import './styles.css';
import { DEFAULT_CONFIG, deepMerge, loadConfig, mobileDefaults, saveConfig, Config } from './core/config';
import { fmtMB, isMobile, onProgress } from './engine/loader';
import { preloadLandmarker } from './engine/vision';
import { preloadEmotion } from './engine/emotion';
import { Mode } from './core/analyzer';
import { LiveSession } from './ui/live';
import { renderReview, renderSessionList } from './ui/sessions';
import { saveSession } from './storage';
import { aboutHtml } from './ui/about';
import { EmotionModel } from './engine/emotion';

const MOBILE = isMobile();
let cfg: Config = loadConfig(MOBILE);
let live: LiveSession | null = null;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function show(view: string) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === view || (view === 'review' && b.dataset.view === 'sessions') || (view === 'live' && b.dataset.view === 'start')));
  if (view === 'sessions') void renderSessionList(openReview);
  if (view === 'settings') fillSettings();
  window.scrollTo(0, 0);
}

function openReview(id: string) {
  show('review');
  void renderReview(id, () => show('sessions'));
}

document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach(
  (b) =>
    (b.onclick = () => {
      if (live && !confirm('Đang có phiên đo. Kết thúc và lưu phiên?')) return;
      live?.stop();
      show(b.dataset.view!);
    }),
);

// ---- Form bắt đầu
const form = $<HTMLFormElement>('start-form');
const fileRow = $('file-row');
form.addEventListener('change', () => {
  const src = (form.elements.namedItem('source') as RadioNodeList).value;
  fileRow.classList.toggle('hidden', src !== 'video' && src !== 'image');
  const fi = form.elements.namedItem('file') as HTMLInputElement;
  fi.accept = src === 'image' ? 'image/*' : 'video/*';
  fi.required = src === 'video' || src === 'image';
});
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const fd = new FormData(form);
  const source = fd.get('source') as 'camera' | 'video' | 'image' | 'demo';
  const file = (form.elements.namedItem('file') as HTMLInputElement).files?.[0] ?? null;
  show('live');
  live = new LiveSession(
    {
      patientId: String(fd.get('patientId')).trim(),
      mode: fd.get('mode') as Mode,
      source,
      file,
      consent: { analysis: fd.get('cAnalysis') === 'on', research: fd.get('cResearch') === 'on', signedBy: String(fd.get('signedBy') ?? '') },
      skipBaseline: fd.get('skipBaseline') === 'on',
    },
    cfg,
  );
  live.onFinish = async (rec) => {
    live = null;
    await saveSession(rec);
    openReview(rec.id);
  };
  await live.start();
});

// ---- Cấu hình
function fillSettings() {
  $<HTMLSelectElement>('set-model').value = cfg.emotionModel;
  $<HTMLInputElement>('set-sound').checked = cfg.alerts.sound;
  $<HTMLInputElement>('set-pspi').value = String(cfg.pain.pspiAlert);
  $<HTMLTextAreaElement>('set-json').value = JSON.stringify(cfg, null, 2);
  $('set-msg').textContent = '';
}
$('set-save').onclick = () => {
  try {
    let next = deepMerge(DEFAULT_CONFIG, JSON.parse($<HTMLTextAreaElement>('set-json').value));
    next = deepMerge(next, {
      emotionModel: $<HTMLSelectElement>('set-model').value,
      alerts: { sound: $<HTMLInputElement>('set-sound').checked },
      pain: { pspiAlert: Number($<HTMLInputElement>('set-pspi').value) || next.pain.pspiAlert },
    });
    cfg = next;
    saveConfig(cfg);
    fillSettings();
    $('set-msg').textContent = 'Đã lưu. Áp dụng cho phiên đo tiếp theo.';
  } catch (e) {
    $('set-msg').textContent = `JSON không hợp lệ: ${(e as Error).message}`;
  }
};
$('set-reset').onclick = () => {
  cfg = MOBILE ? mobileDefaults() : structuredClone(DEFAULT_CONFIG);
  saveConfig(cfg);
  fillSettings();
  $('set-msg').textContent = 'Đã khôi phục mặc định.';
};

$('about').innerHTML = aboutHtml();
show('start');

// ---- Tải trước model ngay khi mở trang (song song, có tiến độ); lần sau lấy từ bộ nhớ đệm
function preload() {
  preloadLandmarker();
  preloadEmotion(cfg.emotionModel);
}
onProgress((p) => {
  const bar = $('model-bar');
  const st = $('model-status');
  if (!p.total) return;
  const pct = Math.round((100 * p.loaded) / p.total);
  bar.style.width = `${p.done ? 100 : pct}%`;
  st.textContent = p.error
    ? `Lỗi tải model: ${p.error}. Kiểm tra mạng rồi tải lại trang.`
    : p.done
      ? `Model đã sẵn sàng ✓ (${fmtMB(p.total)}${MOBILE ? ', bản nhẹ cho điện thoại' : ''})`
      : `Đang tải trước model ${fmtMB(p.loaded)} / ${fmtMB(p.total)} (${pct}%) – có thể điền thông tin trong lúc chờ`;
});
const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
if (conn?.saveData) $('model-status').textContent = 'Chế độ tiết kiệm dữ liệu: model sẽ tải khi bấm Bắt đầu.';
else setTimeout(preload, 300);

if ('serviceWorker' in navigator && import.meta.env.PROD)
  navigator.serviceWorker.register(`./sw.js?v=${__APP_VERSION__}`).catch((e) => console.warn('SW', e));

// Kiểm tra nhanh cho CI/headless: window.__selfTest()
(window as unknown as Record<string, unknown>).__selfTest = async () => {
  const m = new EmotionModel('mbf_va_mtl');
  await m.load();
  const c = document.createElement('canvas');
  c.width = c.height = 200;
  const x = c.getContext('2d')!;
  x.fillStyle = '#c99';
  x.fillRect(0, 0, 200, 200);
  return m.predict(c, { x: 0, y: 0, size: 200 });
};
