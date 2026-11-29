/** Detalle admin de una inspección: plano (solo lectura), defectos, detalle y Imprimir / PDF cliente / PDF contratista. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadPdfFromHtml } from '../../lib/pdf';
import { buildQcReportHtml, printHtml, qcPdfName } from '../../lib/qcReport';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnLight } from '../qc/QcModal';
import QcPlan from '../qc/QcPlan';
import QcDefectList from '../qc/QcDefectList';
import QcDefectSheet from '../qc/QcDefectSheet';
import { useQcBundle } from '../qc/useQcBundle';

interface Props { id: string; projectName: string; onClose: () => void }

export default function QcAdminInspectionModal({ id, projectName, onClose }: Props) {
  const { t } = useTranslation();
  const { bundle, urls, error, loading, reload, num } = useQcBundle(id);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [err, setErr] = useState('');

  const report = (mode: 'client' | 'contractor') =>
    buildQcReportHtml({ inspection: bundle!.inspection, defects: bundle!.defects, projectName, urls, mode, t });
  const pdf = async (mode: 'client' | 'contractor') => {
    setErr('');
    try { await downloadPdfFromHtml(report(mode), qcPdfName(bundle!.inspection, mode, t)); }
    catch (e) { setErr(t('admin.qc.pdfError', { msg: (e as Error).message })); }
  };

  const insp = bundle?.inspection;
  const sheet = bundle?.defects.find((d) => d.id === sheetId) ?? null;
  return (
    <QcModal wide onClose={onClose} testId="qc-admin-modal" title={insp ? `${insp.unit_label} · ${projectName}` : t('admin.qc.title')}>
      {loading && <span className="material-symbols-outlined animate-spin text-2xl text-primary">refresh</span>}
      {!loading && !bundle && <p className="text-sm text-primary/60">{error ? t('empleados.qc.err.load', { msg: error }) : t('empleados.qc.notFound')}</p>}
      {bundle && insp && (
        <div className="space-y-5">
          <p className="text-xs text-primary/60">
            {t(`empleados.qc.type.${insp.type}`)} · {insp.inspection_date} · {t(`empleados.qc.inspStatus.${insp.status}`)}
            {insp.signed_at && <> · {t('empleados.qc.signed')}: {insp.client_name}</>}
          </p>
          <div className="flex flex-wrap gap-2">
            <AsyncButton className={`${qcBtnLight} inline-flex items-center gap-1`} data-testid="qc-print"
              onClick={() => printHtml(report('client'), qcPdfName(insp, 'client', t))}>
              <span className="material-symbols-outlined text-base">print</span>{t('admin.qc.print')}
            </AsyncButton>
            <AsyncButton className={`${qcBtn} inline-flex items-center gap-1`} onClick={() => pdf('client')} data-testid="qc-pdf-client">
              <span className="material-symbols-outlined text-base">picture_as_pdf</span>{t('admin.qc.pdfClient')}
            </AsyncButton>
            <AsyncButton className={`${qcBtn} inline-flex items-center gap-1`} onClick={() => pdf('contractor')} data-testid="qc-pdf-contractor">
              <span className="material-symbols-outlined text-base">picture_as_pdf</span>{t('admin.qc.pdfContractor')}
            </AsyncButton>
          </div>
          {err && <p className="text-red-600 text-sm" role="alert">{err}</p>}
          {error && <p className="text-red-600 text-sm" role="alert">{t('empleados.qc.err.load', { msg: error })}</p>}
          {insp.floor_plan && urls[insp.floor_plan] && (
            <QcPlan readOnly imageUrl={urls[insp.floor_plan]} defects={bundle.defects} num={num} onPinClick={(d) => setSheetId(d.id)} />
          )}
          <QcDefectList defects={bundle.defects} num={num} onOpen={(d) => setSheetId(d.id)} />
        </div>
      )}
      {sheet && insp && (
        <QcDefectSheet defect={sheet} inspection={insp} num={num.get(sheet.id)} urls={urls} isInspector={false} isStaff
          onClose={() => setSheetId(null)} onChanged={reload} />
      )}
    </QcModal>
  );
}
