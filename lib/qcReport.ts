/**
 * Informe QC en HTML para PDF (lib/pdf.ts › downloadPdfFromHtml) e impresión (iframe oculto, patrón VacationCalendar).
 * - client: por estancia, fotos antes/después, plano con pins, firma. SIN datos del contratista.
 * - contractor: por asignado ("sin asignar" al final), solo lo pendiente (no verificado ni cerrado), por prioridad y fecha.
 */
import { esc } from './kwitansi';
import { groupByAssignee, groupByRoom, progressOf, qcDate, sortByPriority, QC_DONE, QC_STATUS_COLOR, type QcDefect, type QcInspection } from './qc';

type T = (key: string, opts?: Record<string, unknown>) => string;

export interface QcReportInput {
  inspection: QcInspection;
  defects: QcDefect[];
  projectName: string;
  urls: Record<string, string>; // ruta → URL firmada
  mode: 'client' | 'contractor';
  t: T;
  /** Idioma de las fechas ("29 Nov 2026"); por defecto en. */
  lang?: string;
}

const CSS = `<style>
.qc{font-family:Arial,Helvetica,sans-serif;color:#3F2305;font-size:12px}
.qc h1{font-family:Georgia,serif;font-size:22px;margin:0 0 4px}
.qc h2{font-size:15px;margin:18px 0 8px;padding-bottom:4px;border-bottom:2px solid #3F2305}
.qc .meta{color:#7a6650;margin-bottom:10px}
.qc .sum span{display:inline-block;margin-right:14px;font-weight:700}
.qc .d{border:1px solid #e8dfd3;border-radius:8px;padding:8px 10px;margin:0 0 8px;page-break-inside:avoid;break-inside:avoid}
.qc .d b{font-size:13px}
.qc .tag{display:inline-block;padding:1px 6px;border-radius:10px;font-size:10px;font-weight:700;margin-left:6px;color:#fff}
.qc .ph{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
.qc .ph figure{margin:0;width:150px}
.qc .ph img{width:150px;height:112px;object-fit:cover;border-radius:4px;border:1px solid #ddd}
.qc .ph figcaption{font-size:9px;color:#7a6650;text-transform:uppercase}
.qc .plan{position:relative;display:inline-block;max-width:100%;page-break-inside:avoid}
.qc .plan img{max-width:100%;max-height:520px;display:block}
.qc .pin{position:absolute;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;color:#fff;font-size:10px;font-weight:700;text-align:center;line-height:18px;border:1.5px solid #fff}
.qc .sign img{max-height:90px}
</style>`;

const fmtDate = (s?: string | null) => (s ? s.slice(0, 10) : '');

function defectHtml(d: QcDefect, n: number, inp: QcReportInput, showRoom: boolean): string {
  const { t, urls } = inp;
  const photos = (d.qc_photos ?? []).filter((p) => urls[p.path]);
  const meta = [
    d.room && showRoom ? esc(d.room) : '',
    esc(t(`empleados.qc.cat.${d.category}`)),
    esc(t(`empleados.qc.priority.${d.priority}`)),
    d.due_date ? `${esc(t('empleados.qc.due'))}: ${esc(qcDate(d.due_date, inp.lang || 'en'))}` : '',
  ].filter(Boolean).join(' · ');
  return `<div class="d"><b>#${n} ${esc(d.title)}</b><span class="tag" style="background:${QC_STATUS_COLOR[d.status].pin}">${esc(t(`empleados.qc.status.${d.status}`))}</span>
<div class="meta">${meta}</div>${d.description ? `<div>${esc(d.description)}</div>` : ''}
${photos.length ? `<div class="ph">${photos.map((p) => `<figure><img src="${esc(urls[p.path])}"/><figcaption>${esc(t(`empleados.qc.photo.${p.kind}`))}</figcaption></figure>`).join('')}</div>` : ''}</div>`;
}

export function buildQcReportHtml(inp: QcReportInput): string {
  const { inspection: i, defects, projectName, urls, mode, t } = inp;
  const num = new Map(defects.map((d, k) => [d.id, k + 1])); // misma numeración que los pins
  const p = progressOf(defects);
  const head = `<h1>${esc(t(mode === 'client' ? 'admin.qc.pdfClientTitle' : 'admin.qc.pdfContractorTitle'))}</h1>
<div class="meta">${esc(projectName)} · ${esc(i.unit_label)} · ${esc(t(`empleados.qc.type.${i.type}`))} · ${esc(qcDate(i.inspection_date, inp.lang || 'en'))}</div>
<div class="sum"><span>${esc(t('empleados.qc.bar.open'))}: ${p.open}</span><span>${esc(t('empleados.qc.bar.fixed'))}: ${p.fixed}</span><span>${esc(t('empleados.qc.bar.verified'))}: ${p.verified}</span></div>`;

  if (mode === 'contractor') {
    const pending = defects.filter((d) => !QC_DONE.includes(d.status));
    const groups = groupByAssignee(pending).map(([who, list]) =>
      `<h2>${esc(who || t('admin.qc.unassigned'))}</h2>${sortByPriority(list).map((d) => defectHtml(d, num.get(d.id)!, inp, true)).join('')}`);
    return `${CSS}<div class="qc">${head}${groups.join('') || `<p>${esc(t('admin.qc.nothingPending'))}</p>`}</div>`;
  }

  const plan = i.floor_plan && urls[i.floor_plan]
    ? `<div class="plan"><img src="${esc(urls[i.floor_plan])}"/>${defects.filter((d) => d.pin_x != null && d.pin_y != null).map((d) =>
      `<span class="pin" style="left:${Number(d.pin_x) * 100}%;top:${Number(d.pin_y) * 100}%;background:${QC_STATUS_COLOR[d.status].pin}">${num.get(d.id)}</span>`).join('')}</div>`
    : '';
  const rooms = groupByRoom(defects, i.rooms).map(([room, list]) =>
    `<h2>${esc(room || t('empleados.qc.noRoom'))}</h2>${list.map((d) => defectHtml(d, num.get(d.id)!, inp, false)).join('')}`);
  const sign = i.client_signature_path && urls[i.client_signature_path]
    ? `<h2>${esc(t('empleados.qc.signature'))}</h2><div class="sign"><img src="${esc(urls[i.client_signature_path])}"/><div>${esc(i.client_name || '')} · ${esc(qcDate(i.signed_at, inp.lang || 'en'))}</div></div>`
    : '';
  return `${CSS}<div class="qc">${head}${plan}${rooms.join('')}${sign}</div>`;
}

export function qcPdfName(i: QcInspection, mode: 'client' | 'contractor', t: T): string {
  const safe = (s: string) => s.replace(/[^\w.-]+/g, '-');
  return `QC-${safe(i.unit_label)}-${fmtDate(i.inspection_date)}-${safe(t(`admin.qc.file.${mode}`))}.pdf`;
}

/** Imprime el HTML en un iframe oculto (mismo patrón que VacationCalendar). */
export function printHtml(html: string, title: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) { document.body.removeChild(iframe); return; }
  doc.open();
  doc.write(`<html><head><title>${esc(title)}</title></head><body style="padding:16px">${html}</body></html>`);
  doc.close();
  // espera a que carguen las fotos antes de imprimir
  const imgs = Array.from(doc.images);
  void Promise.all(imgs.map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; })))).then(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => { try { document.body.removeChild(iframe); } catch { /* ignore */ } }, 1500);
  });
}
