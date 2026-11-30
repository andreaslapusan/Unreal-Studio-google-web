/**
 * Informe QC en HTML para PDF (lib/pdf.ts › downloadPdfFromHtml) e impresión (iframe oculto, patrón VacationCalendar).
 * - client: por estancia, fotos antes/después, plano con pins, firma. SIN datos del contratista.
 * - contractor: por asignado ("sin asignar" al final), solo lo pendiente (no verificado ni cerrado), por prioridad y fecha.
 */
import { esc } from './kwitansi';
import { defectFloor, groupByAssignee, groupByRoom, inspectionPlans, isOverdue, progressOf, qcDate, sortByPriority, QC_DONE, QC_STATUS_COLOR, type QcDefect, type QcInspection } from './qc';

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

  const plans = inspectionPlans(i);
  const plan = plans.filter((pl) => urls[pl.path]).map((pl) => `${plans.length > 1 ? `<h2>${esc(t(`empleados.qc.planFloor.${pl.floor}`))}</h2>` : ''}<div class="plan"><img src="${esc(urls[pl.path])}"/>${defects
    .filter((d) => d.pin_x != null && d.pin_y != null && defectFloor(d, plans) === pl.floor).map((d) =>
      `<span class="pin" style="left:${Number(d.pin_x) * 100}%;top:${Number(d.pin_y) * 100}%;background:${QC_STATUS_COLOR[d.status].pin}">${num.get(d.id)}</span>`).join('')}</div>`).join('');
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

/* ───────────── Hoja de obra (A4 horizontal, en funda en la fachada) + Excel con las mismas columnas ───────────── */

export const QC_SHEET_COLS = ['n', 'location', 'unit', 'description', 'photo', 'reported', 'due', 'finished', 'contractorSign', 'unrealOk'] as const;
export type QcSheetCol = typeof QC_SHEET_COLS[number];
/** late = vencido (la hoja marca la fecha límite en rojo). */
export type QcSheetRow = Record<QcSheetCol, string> & { late?: boolean };
/** Filas por página: 20 mm de alto para escribir a mano con letra legible a ~1 m. */
export const QC_SHEET_ROWS_PER_PAGE = 8;
// v4: columna 'due' (8.5 %) sacada de foto, ubicación, unidad y fechas; la descripción casi intacta.
const COL_W: Record<QcSheetCol, number> = { n: 3.5, location: 11, unit: 7.5, description: 21, photo: 8.5, reported: 8.5, due: 8.5, finished: 9.5, contractorSign: 11.5, unrealOk: 10.5 };

interface SheetData { inspection: QcInspection; defects: QcDefect[]; urls: Record<string, string>; t: T; lang?: string; num: Map<string, number> }

/** Filas de la hoja/Excel por número de defecto. pendingOnly (hoja): fuera lo ya confirmado por Unreal o cerrado.
 * photo = URL firmada de la 1ª foto "antes" (en Excel se sustituye por el nº de fotos: la URL caduca en 1 h). */
export function qcSheetRows({ inspection: i, defects, urls, t, lang = 'en', num }: SheetData, pendingOnly: boolean, today = ''): QcSheetRow[] {
  const plans = inspectionPlans(i);
  return defects.filter((d) => !pendingOnly || !QC_DONE.includes(d.status))
    .sort((a, b) => (num.get(a.id) ?? 0) - (num.get(b.id) ?? 0))
    .map((d) => {
      // a defect with no floor and no pin has no known floor: don't print the first floor as if it were its location (30-nov)
      const fl = plans.length > 1 && (d.floor || d.pin_x != null) ? t(`empleados.qc.planFloor.${defectFloor(d, plans)}`) : '';
      const before = (d.qc_photos ?? []).find((p) => p.kind === 'before');
      return {
        n: String(num.get(d.id) ?? ''),
        location: [fl, d.room].filter(Boolean).join(' · '),
        unit: i.unit_label,
        description: d.title,
        photo: before ? urls[before.path] ?? '' : '',
        reported: qcDate(d.created_at, lang),
        due: qcDate(d.due_date, lang),
        late: !!today && isOverdue(d, today),
        finished: qcDate(d.contractor_signed_at, lang),
        contractorSign: d.contractor_signed_name || '',
        unrealOk: d.verified_name ? `${d.verified_name} · ${qcDate(d.verified_at, lang)}` : '',
      };
    });
}

export interface QcSheetHeader { project: string; unit: string; contractor: string; date: string }

const SHEET_CSS = `<style>
@page{size:A4 landscape;margin:7mm}
html,body{margin:0!important;padding:0!important;background:#fff}
.qs{font-family:Arial,Helvetica,sans-serif;color:#111;font-size:12pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.qs .pg{height:194mm;display:flex;flex-direction:column;box-sizing:border-box;break-after:page;page-break-after:always}
.qs .pg:last-child{break-after:auto;page-break-after:auto}
.qs .hd{display:flex;align-items:flex-end;gap:6mm;border-bottom:2.5px solid #3F2305;padding-bottom:2mm;margin-bottom:2.5mm}
.qs h1{font-family:Georgia,serif;font-size:18pt;margin:0;color:#3F2305;white-space:nowrap}
.qs .f{font-size:12pt;flex:1;min-width:0}
.qs .f small{display:block;font-size:8.5pt;color:#555;text-transform:uppercase;letter-spacing:.04em}
.qs .f b{display:block;min-height:6mm;border-bottom:1px dotted #999;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qs table{width:100%;border-collapse:collapse;table-layout:fixed}
.qs th{font-size:10pt;line-height:1.15;text-align:left;background:#efe9e1;border:1px solid #333;padding:1.5mm;vertical-align:bottom}
.qs td{border:1px solid #333;padding:1.2mm 1.5mm;font-size:12pt;line-height:1.2;vertical-align:middle;overflow:hidden;word-wrap:break-word}
.qs tr.r{height:20mm}
.qs td.n{text-align:center;font-weight:700;font-size:13pt}
.qs td.d{font-weight:700;font-size:13pt}
.qs td.ph{padding:0.8mm}
.qs td.ph img{display:block;width:100%;height:17.5mm;object-fit:cover}
.qs td.s{font-size:10.5pt;color:#14532d}
.qs td.late{color:#b91c1c;font-weight:700}
.qs td>div{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.qs td.s>div{-webkit-line-clamp:4}
.qs .ft{margin-top:auto;padding-top:1.5mm;display:flex;justify-content:space-between;font-size:9.5pt;color:#444}
</style>`;

/** Hoja de obra imprimible: A4 horizontal, cabecera y nº de página en cada hoja, filas vacías hasta completar la última
 * (para apuntar a mano). Sin columna de notas. rows = [] → hoja en blanco de minPages páginas. */
export function buildQcSiteSheetHtml(rows: QcSheetRow[], head: QcSheetHeader, t: T, minPages = 1): string {
  const empty = Object.fromEntries(QC_SHEET_COLS.map((c) => [c, ''])) as Record<QcSheetCol, string>;
  const n = Math.max(1, minPages, Math.ceil(rows.length / QC_SHEET_ROWS_PER_PAGE)) * QC_SHEET_ROWS_PER_PAGE;
  const all = [...rows, ...Array<QcSheetRow>(n - rows.length).fill(empty)];
  const pages = Array.from({ length: n / QC_SHEET_ROWS_PER_PAGE }, (_, k) => all.slice(k * QC_SHEET_ROWS_PER_PAGE, (k + 1) * QC_SHEET_ROWS_PER_PAGE));
  const field = (k: keyof QcSheetHeader) => `<div class="f"><small>${esc(t(`admin.qc.sheet.${k}`))}</small><b>${esc(head[k])}</b></div>`;
  const cols = `<colgroup>${QC_SHEET_COLS.map((c) => `<col style="width:${COL_W[c]}%"/>`).join('')}</colgroup>`;
  const th = `<thead><tr>${QC_SHEET_COLS.map((c) => `<th>${esc(t(`admin.qc.sheet.col.${c}`))}</th>`).join('')}</tr></thead>`;
  // texto recortado a 3-4 líneas: una fila que crece descuadra la paginación (8 filas fijas por hoja)
  const c = (v: string) => `<div>${esc(v)}</div>`;
  const td = (r: QcSheetRow) => `<tr class="r"><td class="n">${esc(r.n)}</td><td>${c(r.location)}</td><td>${c(r.unit)}</td><td class="d">${c(r.description)}</td>`
    + `<td class="ph">${r.photo ? `<img src="${esc(r.photo)}"/>` : ''}</td><td>${esc(r.reported)}</td><td${r.late ? ' class="late"' : ''}>${esc(r.due)}</td><td>${esc(r.finished)}</td>`
    + `<td class="s">${c(r.contractorSign)}</td><td class="s">${c(r.unrealOk)}</td></tr>`;
  const body = pages.map((pg, k) => `<section class="pg"><div class="hd"><h1>${esc(t('admin.qc.sheet.title'))}</h1>${field('project')}${field('unit')}${field('contractor')}${field('date')}</div>`
    + `<table>${cols}${th}<tbody>${pg.map(td).join('')}</tbody></table>`
    + `<div class="ft"><span>${esc(t('admin.qc.sheet.footer'))}</span><span>${esc(t('admin.qc.sheet.page', { n: k + 1, total: pages.length }))}</span></div></section>`).join('');
  return `${SHEET_CSS}<div class="qs">${body}</div>`;
}

/** Excel con las mismas columnas que la hoja (la foto como nº de fotos: las URL firmadas caducan). */
export function qcSheetXlsxRows(rows: QcSheetRow[], defects: QcDefect[], num: Map<string, number>, t: T): string[][] {
  const photos = new Map(defects.map((d) => [String(num.get(d.id) ?? ''), (d.qc_photos ?? []).filter((p) => p.kind === 'before').length]));
  return [QC_SHEET_COLS.map((c) => t(`admin.qc.sheet.col.${c}`)),
    ...rows.map((r) => QC_SHEET_COLS.map((c) => (c === 'photo' ? String(photos.get(r.n) || '') : r[c])))];
}

export const qcSheetFileName = (unit: string, date: string) => `QC-${unit.replace(/[^\w.-]+/g, '-')}-${date.slice(0, 10)}.xlsx`;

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
