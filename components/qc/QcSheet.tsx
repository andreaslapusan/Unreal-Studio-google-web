/** Hoja de obra A4 horizontal (imprimir) + Excel con las mismas columnas, y hoja EN BLANCO sin inspección.
 * La usan la página de inspección del empleado, el modal admin, la lista QC del empleado y el panel admin. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { groupByAssignee, qcDate, type QcDefect, type QcInspection } from '../../lib/qc';
import { buildQcSiteSheetHtml, printHtml, qcSheetFileName, qcSheetRows, qcSheetXlsxRows } from '../../lib/qcReport';
import { buildXlsx, downloadBytes } from '../../lib/xlsx';
import { baliToday } from '../../lib/timezone';
import type { QcProject } from '../../lib/qcData';
import QcModal, { qcBtn, qcBtnText, qcField, qcLabel } from './QcModal';

/** Contratista de la cabecera: el de la inspección o, si no hay, la empresa con más defectos asignados. */
const contractorOf = (i: QcInspection, defects: QcDefect[]) =>
  i.contractor_name || groupByAssignee(defects).filter(([k]) => k).sort((a, b) => b[1].length - a[1].length)[0]?.[0] || '';

interface Props { inspection: QcInspection; defects: QcDefect[]; urls: Record<string, string>; num: Map<string, number>; projectName: string; className?: string }

export function QcSheetActions({ inspection, defects, urls, num, projectName, className = '' }: Props) {
  const { t, i18n } = useTranslation();
  const data = { inspection, defects, urls, t, lang: i18n.language, num };
  const head = { project: projectName, unit: inspection.unit_label, contractor: contractorOf(inspection, defects), date: qcDate(baliToday(), i18n.language) };
  const print = () => printHtml(buildQcSiteSheetHtml(qcSheetRows(data, true, baliToday()), head, t), `${t('admin.qc.sheet.title')} ${inspection.unit_label}`);
  const excel = () => downloadBytes(buildXlsx(qcSheetXlsxRows(qcSheetRows(data, false), defects, num, t), inspection.unit_label, [5, 26, 10, 40, 8, 14, 14, 14, 22, 24]),
    qcSheetFileName(inspection.unit_label, baliToday()));
  return (
    <div className={`flex flex-wrap gap-x-4 ${className}`}>
      <button type="button" className={qcBtnText} onClick={print} data-testid="qc-sheet-print">
        <span translate="no" className="material-symbols-outlined text-lg">print</span>{t('admin.qc.sheet.print')}</button>
      <button type="button" className={qcBtnText} onClick={excel} data-testid="qc-sheet-xlsx">
        <span translate="no" className="material-symbols-outlined text-lg">table_view</span>{t('admin.qc.sheet.excel')}</button>
    </div>
  );
}

/** Hoja en blanco: solo cabecera (proyecto, unidad, contratista opcional) y filas vacías para escribir a mano. */
export function QcBlankSheetButton({ projects, initialProject = '' }: { projects: QcProject[]; initialProject?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState(initialProject);
  const [unit, setUnit] = useState('');
  const [contractor, setContractor] = useState('');
  const [pages, setPages] = useState(1);
  const print = () => {
    const head = { project: projects.find((p) => p.id === projectId)?.name ?? '', unit: unit.trim(), contractor: contractor.trim(), date: '' };
    printHtml(buildQcSiteSheetHtml([], head, t, pages), t('admin.qc.sheet.blank'));
  };
  return (
    <>
      <button type="button" className={qcBtnText} onClick={() => { setProjectId(initialProject || projects[0]?.id || ''); setOpen(true); }} data-testid="qc-blank-sheet">
        <span translate="no" className="material-symbols-outlined text-lg">print</span>{t('admin.qc.sheet.blank')}</button>
      {open && (
        <QcModal title={t('admin.qc.sheet.blank')} onClose={() => setOpen(false)} testId="qc-blank-modal"
          footer={<>
            <button type="button" className={qcBtnText} onClick={() => setOpen(false)}>{t('empleados.qc.cancel')}</button>
            <button type="button" className={`flex-1 ${qcBtn}`} onClick={print} data-testid="qc-blank-print">
              <span translate="no" className="material-symbols-outlined">print</span>{t('admin.qc.sheet.print')}</button>
          </>}>
          <div className="space-y-4">
            <p className="text-[15px] text-gray-700">{t('admin.qc.sheet.blankHint')}</p>
            <label className="block"><span className={qcLabel}>{t('empleados.qc.project')}</span>
              <select className={qcField} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
            <label className="block"><span className={qcLabel}>{t('empleados.qc.unit')}</span>
              <input className={qcField} value={unit} maxLength={60} onChange={(e) => setUnit(e.target.value)} /></label>
            <label className="block"><span className={qcLabel}>{t('empleados.qc.contractor')}</span>
              <input className={qcField} value={contractor} maxLength={120} onChange={(e) => setContractor(e.target.value)} /></label>
            <label className="block"><span className={qcLabel}>{t('admin.qc.sheet.pages')}</span>
              <input className={qcField} type="number" min={1} max={10} value={pages} onChange={(e) => setPages(Math.min(10, Math.max(1, Number(e.target.value) || 1)))} /></label>
          </div>
        </QcModal>
      )}
    </>
  );
}
