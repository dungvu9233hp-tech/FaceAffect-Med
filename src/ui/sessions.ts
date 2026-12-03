import { MODE_VI } from '../core/analyzer';
import { EMOTIONS, EMOTION_VI, GRIMACE_TYPES, GRIMACE_VI, SMILE_TYPES, SMILE_VI } from '../core/classify';
import { SessionRecord, audit, deleteSession, getSession, listSessions, saveSession } from '../storage';
import { anonymize, download, eventsCsv, fhirBundle, labelVi, reportHtml, samplesCsv } from '../export';
import { drawTimeline } from './charts';

const h = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmtS = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, '0')}`;

export async function renderSessionList(open: (id: string) => void) {
  const table = document.getElementById('session-table') as HTMLTableElement;
  const filter = document.getElementById('filter') as HTMLInputElement;
  const all = await listSessions();
  const draw = () => {
    const f = filter.value.trim().toLowerCase();
    const rows = all.filter((s) => !f || s.patientId.toLowerCase().includes(f));
    table.innerHTML =
      `<tr><th>Thời gian</th><th>Bệnh nhân</th><th>Chế độ</th><th>Thời lượng</th><th>PSPI max</th><th>Cười (Duchenne)</th><th>Mếu</th><th>Cảnh báo</th></tr>` +
      (rows.length
        ? rows
            .map(
              (s) =>
                `<tr class="click" data-id="${s.id}"><td>${new Date(s.startedAt).toLocaleString('vi-VN')}</td><td><b>${h(s.patientId)}</b></td><td>${MODE_VI[s.mode]}${s.source === 'demo' ? ' <span class="tag flag">demo</span>' : ''}</td><td>${s.durationSec} s</td><td>${s.summary.pspiMax}</td><td>${s.summary.smileCount} (${s.summary.duchenneRatio ?? '—'})</td><td>${s.summary.grimaceCount}</td><td>${Object.values(s.summary.alertCounts).reduce((a, b) => a + b, 0)}</td></tr>`,
            )
            .join('')
        : '<tr><td colspan="8" class="hint">Chưa có phiên nào. Hãy bắt đầu một phiên đo (có thể thử chế độ Demo).</td></tr>');
    table.querySelectorAll<HTMLTableRowElement>('tr.click').forEach((tr) => (tr.onclick = () => open(tr.dataset.id!)));
  };
  filter.oninput = draw;
  draw();
}

export async function renderReview(id: string, back: () => void) {
  const root = document.getElementById('review')!;
  const s = await getSession(id);
  if (!s) {
    root.innerHTML = '<div class="card">Không tìm thấy phiên.</div>';
    return;
  }
  audit(s, 'Xem phiên');
  await saveSession(s);
  const m = s.summary;
  const metric = (v: unknown, k: string, sub = '') => `<div class="metric"><div class="k">${k}</div><div class="v">${v ?? '—'}</div><div class="s">${sub}</div></div>`;
  const allLabels = (kind: string) => (kind === 'smile' ? SMILE_TYPES.map((k) => [k, SMILE_VI[k]]) : GRIMACE_TYPES.map((k) => [k, GRIMACE_VI[k]]));
  root.innerHTML = `
  <div class="live-head"><div><button class="ghost" id="rv-back">← Danh sách</button> <b>${h(s.patientId)}</b> · ${MODE_VI[s.mode]} · ${new Date(s.startedAt).toLocaleString('vi-VN')}</div>
  <div class="row"><button id="rv-pdf" class="primary">Báo cáo PDF</button><button id="rv-csv">CSV chuỗi thời gian</button><button id="rv-ev">CSV sự kiện</button><button id="rv-fhir">HL7 FHIR</button><button id="rv-json">JSON</button>${s.consent.research ? '<button id="rv-anon">Xuất ẩn danh (nghiên cứu)</button>' : ''}<button id="rv-del" class="ghost">Xóa (rút đồng ý)</button></div></div>
  ${s.source === 'demo' ? '<div class="alert info">Phiên demo: dữ liệu tổng hợp, không phải bệnh nhân thật.</div>' : ''}
  <div class="metrics">
    ${metric(m.durationSec + ' s', 'Thời lượng', `khung hợp lệ ${m.validFramePct}%`)}
    ${metric(m.pspiMax, 'PSPI tối đa', `TB ${m.pspiMean} · ${m.painSeconds} s vượt ngưỡng`)}
    ${metric(m.smileCount, 'Số lần cười', `${m.smilesPerMin}/phút · Duchenne ${m.duchenneRatio ?? '—'}`)}
    ${metric(m.grimaceCount, 'Số lần mếu', Object.entries(m.grimaceTypeCounts).filter(([, v]) => v).map(([k, v]) => `${GRIMACE_VI[k as keyof typeof GRIMACE_VI]} ${v}`).join(', '))}
    ${metric(m.meanValence, 'Valence TB', `arousal ${m.meanArousal ?? '—'} · ${m.emotionTransitions} lần chuyển`)}
    ${metric(m.asymMean !== null ? m.asymMean + '%' : null, 'Bất đối xứng', 'theo khoảng cách hai mắt')}
    ${metric(m.expressivity.expressivityIndex, 'Chỉ số biểu cảm', `chớp mắt ${m.expressivity.blinkRate.toFixed(1)}/phút`)}
    ${m.nfcsMax !== null ? metric(m.nfcsMax, 'NFCS tối đa', `TB ${m.nfcsMean}`) : ''}
    ${m.pbaSuspected ? metric('Có', 'Nghi PBA', 'cần bác sĩ xem') : ''}
  </div>
  <div class="card chart-card"><div class="chart-legend"><span><i style="background:var(--c-val)"></i>Valence</span><span><i style="background:var(--c-smile)"></i>Cười</span><span><i style="background:var(--c-grim)"></i>Mếu</span><span><i style="background:var(--c-pain)"></i>PSPI/16</span><small>Vạch trên cùng: sự kiện (bấm để chọn) · vùng xám: khung không hợp lệ</small></div><canvas id="rv-chart" style="height:220px"></canvas></div>
  <div class="review-grid">
    <div class="card"><h2>Sự kiện · xác nhận / sửa nhãn</h2><p class="hint">Nhãn sửa chỉ dùng để kiểm định và chỉnh ngưỡng, không huấn luyện lại model.</p>
      <table class="table" id="rv-events"><tr><th>Lúc</th><th>Hệ thống</th><th>Bác sĩ xác nhận</th><th>Dài</th><th>Đỉnh</th></tr>
      ${s.events
        .map(
          (e, i) => `<tr data-i="${i}"><td>${fmtS(e.start)}</td><td><span class="tag ${e.kind}">${e.kind === 'smile' ? 'cười' : 'mếu'}</span>${labelVi(e.kind, e.label)} <span class="hint">${Math.round(e.confidence * 100)}%</span>${e.flags.map((f) => `<br><span class="tag flag">${h(f)}</span>`).join('')}</td>
          <td><select data-i="${i}"><option value="">— chưa xác nhận —</option><option value="${e.label}" ${e.confirmed && e.clinicianLabel === e.label ? 'selected' : ''}>✓ Đúng</option>${allLabels(e.kind).filter(([k]) => k !== e.label).map(([k, v]) => `<option value="${k}" ${e.clinicianLabel === k ? 'selected' : ''}>${v}</option>`).join('')}<option value="none" ${e.clinicianLabel === 'none' ? 'selected' : ''}>Không phải biểu cảm</option></select></td>
          <td>${((e.end - e.start) / 1000).toFixed(1)} s</td><td>${e.peak.toFixed(2)}</td></tr>`,
        )
        .join('') || '<tr><td colspan="5" class="hint">Không có sự kiện</td></tr>'}
      </table></div>
    <div>
      <div class="card"><h2>Phân bố cảm xúc</h2><table class="table">${EMOTIONS.map((e) => `<tr><td>${EMOTION_VI[e]}</td><td>${m.emotionPct[e]}%</td></tr>`).join('')}</table></div>
      ${s.protocol ? `<div class="card"><h2>Kết quả bài kiểm tra</h2>${protocolHtml(s.protocol)}</div>` : ''}
      <div class="card"><h2>Cảnh báo</h2><ul>${s.alerts.map((a) => `<li>${fmtS(a.t)} · ${h(a.message)}</li>`).join('') || '<li class="hint">Không có</li>'}</ul></div>
      <div class="card"><h2>Ghi chú lâm sàng</h2><textarea id="rv-notes" rows="4">${h(s.notes)}</textarea><div class="row" style="margin-top:8px"><button id="rv-save" class="primary">Lưu ghi chú</button><span id="rv-msg" class="hint"></span></div>
      <p class="hint">Đồng ý: phân tích ${s.consent.analysis ? '✓' : '✗'}, nghiên cứu ${s.consent.research ? '✓' : '✗'}${s.consent.signedBy ? ` · ký bởi ${h(s.consent.signedBy)}` : ''}. Model: ${h(s.models.landmarker)}; ${h(s.models.emotion)}.</p>
      <details><summary class="hint">Nhật ký truy cập (${s.audit.length})</summary><ul class="hint">${s.audit.map((a) => `<li>${new Date(a.t).toLocaleString('vi-VN')} · ${h(a.action)}</li>`).join('')}</ul></details></div>
    </div>
  </div>`;
  const cv = document.getElementById('rv-chart') as HTMLCanvasElement;
  const highlight = (i: number) => {
    const tr = root.querySelector<HTMLTableRowElement>(`#rv-events tr[data-i="${i}"]`);
    tr?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (tr) {
      tr.style.background = '#fff6ed';
      setTimeout(() => (tr.style.background = ''), 1500);
    }
  };
  requestAnimationFrame(() => drawTimeline(cv, s.samples, s.events, (e) => highlight(s.events.indexOf(e))));
  const name = `${s.patientId}_${s.startedAt.slice(0, 19).replace(/[:T]/g, '-')}`;
  const log = async (a: string) => {
    audit(s, a);
    await saveSession(s);
  };
  document.getElementById('rv-back')!.onclick = back;
  document.getElementById('rv-csv')!.onclick = () => (download(`${name}_timeseries.csv`, samplesCsv(s), 'text/csv'), log('Xuất CSV chuỗi thời gian'));
  document.getElementById('rv-ev')!.onclick = () => (download(`${name}_events.csv`, eventsCsv(s), 'text/csv'), log('Xuất CSV sự kiện'));
  document.getElementById('rv-fhir')!.onclick = () => (download(`${name}_fhir.json`, JSON.stringify(fhirBundle(s), null, 2)), log('Xuất HL7 FHIR'));
  document.getElementById('rv-json')!.onclick = () => (download(`${name}.json`, JSON.stringify(s)), log('Xuất JSON'));
  const anon = document.getElementById('rv-anon');
  if (anon) anon.onclick = () => (download(`anon_${s.id}.json`, JSON.stringify(anonymize(s))), log('Xuất dữ liệu ẩn danh'));
  document.getElementById('rv-pdf')!.onclick = () => {
    const w = window.open('', '_blank');
    if (!w) return alert('Trình duyệt chặn cửa sổ mới – hãy cho phép pop-up.');
    w.document.write(reportHtml(s, cv.toDataURL('image/png')));
    w.document.close();
    void log('In báo cáo');
  };
  document.getElementById('rv-del')!.onclick = async () => {
    if (!confirm('Xóa vĩnh viễn phiên này (ví dụ khi bệnh nhân rút đồng ý)?')) return;
    await deleteSession(s.id);
    back();
  };
  document.getElementById('rv-save')!.onclick = async () => {
    s.notes = (document.getElementById('rv-notes') as HTMLTextAreaElement).value;
    await log('Sửa ghi chú');
    document.getElementById('rv-msg')!.textContent = 'Đã lưu';
  };
  root.querySelectorAll<HTMLSelectElement>('#rv-events select').forEach(
    (sel) =>
      (sel.onchange = async () => {
        const e = s.events[Number(sel.dataset.i)];
        e.clinicianLabel = sel.value || undefined;
        e.confirmed = !!sel.value;
        await log(`Gán nhãn sự kiện ${sel.dataset.i}: ${sel.value || 'bỏ'}`);
      }),
  );
}

function protocolHtml(p: unknown): string {
  const r = p as Record<string, unknown>;
  if (r && 'hb' in r) {
    const x = r as { hb: { roman: string; meanRatio: number; note: string }; weakSide: string; restAsym: number | null; moves: { vi: string; left: number; right: number; ratio: number }[] };
    return `<p><b>House-Brackmann ước lượng: ${x.hb.roman}</b> (tham khảo) · bên yếu: ${h(x.weakSide)} · bất đối xứng khi nghỉ ${x.restAsym?.toFixed(1) ?? '—'} %IOD</p>${x.hb.note ? `<p class="hint">${h(x.hb.note)}</p>` : ''}
    <table class="table"><tr><th>Động tác</th><th>Trái BN</th><th>Phải BN</th><th>Tỷ lệ</th></tr>${x.moves.map((m) => `<tr><td>${m.vi}</td><td>${m.left.toFixed(2)}</td><td>${m.right.toFixed(2)}</td><td>${Math.round(m.ratio * 100)}%</td></tr>`).join('')}</table>`;
  }
  if (r && 'meanPeak' in r) {
    const x = r as { meanPeak: number; meanSymmetry: number; meanCheek: number; meanOnsetMs: number };
    return `<table class="table"><tr><td>Biên độ cười trung bình</td><td>${(x.meanPeak * 100).toFixed(0)}%</td></tr><tr><td>Đối xứng</td><td>${(x.meanSymmetry * 100).toFixed(0)}%</td></tr><tr><td>Co cơ vòng mắt (AU6)</td><td>${(x.meanCheek * 100).toFixed(0)}%</td></tr><tr><td>Thời gian đạt đỉnh</td><td>${Math.round(x.meanOnsetMs)} ms</td></tr></table>`;
  }
  return `<pre>${h(JSON.stringify(p, null, 2))}</pre>`;
}
