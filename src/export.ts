import { AU_LIST, AU_NAMES } from './core/au';
import { EMOTIONS, EMOTION_VI, GRIMACE_VI, GRIMACE_TYPES, SMILE_TYPES, SMILE_VI, GrimaceType, SmileType } from './core/classify';
import { MODE_VI } from './core/analyzer';
import type { SessionRecord } from './storage';

export function download(name: string, data: string, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const esc = (s: unknown) => {
  const v = String(s ?? '');
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

export function samplesCsv(s: SessionRecord): string {
  const head = ['t_ms', 'valid', ...AU_LIST.map((a) => `AU${a}`), ...EMOTIONS.map((e) => `p_${e}`), 'valence', 'arousal', 'pspi', 'smile', 'grimace', 'smile_type', 'grimace_type', 'asym_pct_iod', 'nfcs'];
  const rows = s.samples.map((x) =>
    [
      x.t,
      x.q,
      ...(x.au ?? AU_LIST.map(() => '')),
      ...(x.emo ?? EMOTIONS.map(() => '')),
      x.va?.[0] ?? '',
      x.va?.[1] ?? '',
      x.pspi,
      x.smile,
      x.grimace,
      x.st >= 0 ? SMILE_TYPES[x.st] : '',
      x.gt >= 0 ? GRIMACE_TYPES[x.gt] : '',
      x.asym ?? '',
      x.nfcs ?? '',
    ].join(','),
  );
  return [head.join(','), ...rows].join('\n');
}

export function eventsCsv(s: SessionRecord): string {
  const head = ['kind', 'label', 'label_vi', 'clinician_label', 'confirmed', 'start_ms', 'end_ms', 'duration_ms', 'peak', 'onset_ms', 'offset_ms', 'confidence', 'flags'];
  const rows = s.events.map((e) =>
    [e.kind, e.label, labelVi(e.kind, e.label), e.clinicianLabel ?? '', e.confirmed ? 1 : 0, Math.round(e.start), Math.round(e.end), Math.round(e.end - e.start), e.peak.toFixed(3), Math.round(e.onsetMs), Math.round(e.offsetMs), e.confidence.toFixed(2), e.flags.join('; ')]
      .map(esc)
      .join(','),
  );
  return [head.join(','), ...rows].join('\n');
}

export function labelVi(kind: string, label: string) {
  return kind === 'smile' ? SMILE_VI[label as SmileType] ?? label : GRIMACE_VI[label as GrimaceType] ?? label;
}

/** Ẩn danh hóa cho nghiên cứu (FR-AD-05): bỏ mã bệnh nhân, ghi chú; chỉ giữ đặc trưng số */
export function anonymize(s: SessionRecord): Omit<SessionRecord, 'patientId' | 'notes' | 'consent' | 'audit'> & { patientHash: string } {
  const { patientId, notes: _n, consent: _c, audit: _a, ...rest } = s;
  let h = 2166136261;
  for (const ch of patientId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return { ...rest, patientHash: (h >>> 0).toString(16) };
}

/** HL7 FHIR R4 Bundle gồm các Observation tóm tắt phiên (FR-RP-04) */
export function fhirBundle(s: SessionRecord) {
  const subject = { reference: `Patient/${s.patientId}` };
  const eff = s.startedAt;
  const obs = (code: string, display: string, value: number | null, unit: string) =>
    value === null
      ? null
      : {
          resource: {
            resourceType: 'Observation',
            status: 'preliminary',
            category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'exam' }] }],
            code: { coding: [{ system: 'urn:faceaffect-med:metric', code, display }], text: display },
            subject,
            effectiveDateTime: eff,
            valueQuantity: { value, unit },
            device: { display: `FaceAffect-Med ${s.models.app}` },
            note: [{ text: 'Kết quả hỗ trợ, không thay thế đánh giá lâm sàng.' }],
          },
        };
  const m = s.summary;
  const entries = [
    obs('pspi-max', 'PSPI tối đa trong phiên', m.pspiMax, 'score'),
    obs('pspi-mean', 'PSPI trung bình', m.pspiMean, 'score'),
    obs('pain-seconds', 'Thời gian PSPI vượt ngưỡng', m.painSeconds, 's'),
    obs('smiles-per-min', 'Tần suất cười', m.smilesPerMin, '/min'),
    obs('duchenne-ratio', 'Tỷ lệ cười Duchenne', m.duchenneRatio, 'ratio'),
    obs('mean-valence', 'Valence trung bình', m.meanValence, '{score}'),
    obs('facial-asymmetry', 'Chỉ số bất đối xứng mặt', m.asymMean, '%IOD'),
    obs('expressivity-index', 'Chỉ số biểu cảm (hypomimia)', m.expressivity.expressivityIndex, '{score}'),
    obs('blink-rate', 'Tần suất chớp mắt', Math.round(m.expressivity.blinkRate * 10) / 10, '/min'),
    obs('nfcs-max', 'NFCS tối đa (sơ sinh)', m.nfcsMax, 'score'),
  ].filter(Boolean);
  return { resourceType: 'Bundle', type: 'collection', timestamp: new Date().toISOString(), entry: entries };
}

const h = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Báo cáo in được (lưu PDF bằng hộp thoại in của trình duyệt) */
export function reportHtml(s: SessionRecord, chartPng: string | null): string {
  const m = s.summary;
  const emo = EMOTIONS.map((e) => `<tr><td>${EMOTION_VI[e]}</td><td>${m.emotionPct[e] ?? 0}%</td></tr>`).join('');
  const st = SMILE_TYPES.map((k) => `<tr><td>${SMILE_VI[k]}</td><td>${m.smileTypeCounts[k]}</td></tr>`).join('');
  const gt = GRIMACE_TYPES.map((k) => `<tr><td>${GRIMACE_VI[k]}</td><td>${m.grimaceTypeCounts[k]}</td></tr>`).join('');
  const ev = s.events
    .map((e) => `<tr><td>${(e.start / 1000).toFixed(1)} s</td><td>${h(labelVi(e.kind, e.label))}${e.clinicianLabel ? ` → <b>${h(labelVi(e.kind, e.clinicianLabel))}</b>` : ''}</td><td>${((e.end - e.start) / 1000).toFixed(1)} s</td><td>${e.peak.toFixed(2)}</td><td>${h(e.flags.join('; '))}</td></tr>`)
    .join('');
  const proto = s.protocol ? `<h2>Kết quả bài kiểm tra</h2><pre>${h(JSON.stringify(s.protocol, null, 2))}</pre>` : '';
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Báo cáo ${h(s.patientId)}</title>
<style>body{font:13px/1.5 system-ui,sans-serif;margin:32px;color:#111}h1{font-size:20px;margin:0}h2{font-size:15px;margin:20px 0 6px;border-bottom:1px solid #ccc}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:4px 6px;text-align:left}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.warn{background:#fff4e5;border:1px solid #f0b429;padding:8px;margin:12px 0}img{max-width:100%}pre{white-space:pre-wrap;font-size:11px}</style></head><body>
<h1>Báo cáo phân tích biểu cảm khuôn mặt</h1>
<p>Mã bệnh nhân: <b>${h(s.patientId)}</b> · Chế độ: ${MODE_VI[s.mode]} · Bắt đầu: ${new Date(s.startedAt).toLocaleString('vi-VN')} · Thời lượng: ${m.durationSec} s · Khung hợp lệ: ${m.validFramePct}%</p>
<div class="warn">Kết quả hỗ trợ, không thay thế đánh giá lâm sàng. Biểu cảm quan sát được không đồng nghĩa với trạng thái cảm xúc bên trong.</div>
${chartPng ? `<img src="${chartPng}" alt="Diễn biến theo thời gian">` : ''}
<h2>Chỉ số chính</h2>
<table><tr><td>PSPI trung bình / tối đa</td><td>${m.pspiMean} / ${m.pspiMax}</td></tr><tr><td>Thời gian nghi đau (PSPI ≥ ngưỡng)</td><td>${m.painSeconds} s</td></tr>
<tr><td>Số lần cười · tần suất</td><td>${m.smileCount} · ${m.smilesPerMin}/phút</td></tr><tr><td>Tỷ lệ cười Duchenne</td><td>${m.duchenneRatio ?? '—'}</td></tr>
<tr><td>Valence / arousal trung bình</td><td>${m.meanValence ?? '—'} / ${m.meanArousal ?? '—'}</td></tr><tr><td>Bất đối xứng mặt trung bình</td><td>${m.asymMean ?? '—'} %IOD</td></tr>
<tr><td>Chớp mắt · chỉ số biểu cảm</td><td>${m.expressivity.blinkRate.toFixed(1)}/phút · ${m.expressivity.expressivityIndex}/100</td></tr>
${m.nfcsMax !== null ? `<tr><td>NFCS trung bình / tối đa</td><td>${m.nfcsMean} / ${m.nfcsMax}</td></tr>` : ''}
<tr><td>Cảnh báo</td><td>đau ${m.alertCounts.pain}, sắp khóc ${m.alertCounts.preCry}, mất mặt ${m.alertCounts.faceLost}${m.pbaSuspected ? ', <b>nghi PBA</b>' : ''}</td></tr></table>
<div class="grid"><div><h2>Phân bố cảm xúc (% thời gian)</h2><table>${emo}</table></div><div><h2>Kiểu cười</h2><table>${st}</table><h2>Kiểu mếu</h2><table>${gt}</table></div></div>
<h2>Sự kiện</h2><table><tr><th>Thời điểm</th><th>Loại</th><th>Thời lượng</th><th>Đỉnh</th><th>Ghi chú</th></tr>${ev || '<tr><td colspan=5>Không có</td></tr>'}</table>
${proto}
${s.notes ? `<h2>Ghi chú lâm sàng</h2><p>${h(s.notes)}</p>` : ''}
<p style="color:#666;font-size:11px;margin-top:24px">Model: ${h(s.models.landmarker)}; ${h(s.models.emotion)}. Cấu hình ngưỡng v${h(s.config.version)}. AU tham chiếu: ${AU_LIST.map((a) => `AU${a} ${AU_NAMES[a]}`).join(', ')}.</p>
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
}
