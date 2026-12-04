/** Detalle admin de una inspección: denah (solo lectura) a la izquierda y temuan a la derecha en pantallas anchas;
 * acciones: PDF cliente (principal), PDF contratista (secundario), Imprimir (enlace). */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadPdfFromHtml } from '../../lib/pdf';
import { inspectionPlans, qcDate } from '../../lib/qc';
import { buildQcReportHtml, printHtml, qcPdfName } from '../../lib/qcReport';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnLight, qcBtnText } from '../qc/QcModal';
import { QcFloorPlans } from '../qc/QcPlan';
import { QcSheetActions } from '../qc/QcSheet';
import QcDefectList from '../qc/QcDefectList';
import QcDefectSheet from '../qc/QcDefectSheet';
import { QcCountChips } from '../qc/QcCounts';
import { useQcBundle } from '../qc/useQcBundle';

interface Props { id: string; projectName: string; onClose: () => void }

export default function QcAdminInspectionModal({ id, projectName, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { bundle, urls, error, loading, reload, num } = useQcBundle(id);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [floor, setFloor] = useState('');

  const report = (mode: 'client' | 'contractor') =>
    buildQcReportHtml({ inspection: bundle!.inspection, defects: bundle!.defects, projectName, urls, mode, t, lang: i18n.language });
  const pdf = async (mode: 'client' | 'contractor') => {
    setErr('');
    try { await downloadPdfFromHtml(report(mode), qcPdfName(bundle!.inspection, mode, t)); }
    catch (e) { setErr(t('admin.qc.pdfError', { msg: (e as Error).message })); }
  };

  const insp = bundle?.inspection;
  const sheet = bundle?.defects.find((d) => d.id === sheetId) ?? null;
  const plans = insp ? inspectionPlans(insp) : [];
  const planUrl = plans.some((p) => urls[p.path]);
  return (
    <QcModal wide onClose={onClose} testId="qc-admin-modal" title={insp ? insp.unit_label : t('admin.qc.title')}
      footer={bundle && insp ? (
        <div className="flex-1 flex flex-wrap items-center gap-2">
          <AsyncButton className={`${qcBtnText} order-last sm:order-none`} data-testid="qc-print"
            onClick={() => printHtml(report('client'), qcPdfName(insp, 'client', t))}>
            <span translate="no" className="material-symbols-outlined text-lg">print</span>{t('admin.qc.print')}
          </AsyncButton>
          <QcSheetActions className="order-last sm:order-none" inspection={insp} defects={bundle.defects} urls={urls} num={num} projectName={projectName} />
          <span className="hidden sm:block flex-1" />
          <AsyncButton className={`${qcBtnLight} flex-1 basis-44 whitespace-nowrap sm:flex-none`} onClick={() => pdf('contractor')} data-testid="qc-pdf-contractor">
            <span translate="no" className="material-symbols-outlined text-lg">engineering</span>{t('admin.qc.pdfContractor')}
          </AsyncButton>
          <AsyncButton className={`${qcBtn} flex-1 basis-44 whitespace-nowrap order-first sm:order-none sm:flex-none`} onClick={() => pdf('client')} data-testid="qc-pdf-client">
            <span translate="no" className="material-symbols-outlined text-lg">picture_as_pdf</span>{t('admin.qc.pdfClient')}
          </AsyncButton>
        </div>
      ) : undefined}>
      {loading && <span translate="no" className="material-symbols-outlined animate-spin text-2xl text-primary">refresh</span>}
      {!loading && !bundle && <p className="text-[15px] text-gray-700">{error ? t('empleados.qc.err.load', { msg: error }) : t('empleados.qc.notFound')}</p>}
      {bundle && insp && (
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-[15px] text-gray-700">
              {[projectName, t(`empleados.qc.type.${insp.type}`), qcDate(insp.inspection_date, i18n.language), t(`empleados.qc.inspStatus.${insp.status}`)].filter(Boolean).join(' · ')}
            </p>
            {insp.signed_at && (
              <p className="inline-flex items-center gap-1.5 text-[15px] text-green-800"><span translate="no" className="material-symbols-outlined text-lg">verified</span>
                {t('empleados.qc.signedBy', { name: insp.client_name || '', date: qcDate(insp.signed_at, i18n.language) })}</p>
            )}
            {insp.contractor_name && <p className="text-[15px] text-gray-700">{t('empleados.qc.contractor')}: <b className="text-primary">{insp.contractor_name}</b></p>}
            <QcCountChips defects={bundle.defects} />
          </div>
          {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}
          {error && <p className="text-red-700 text-[15px]" role="alert">{t('empleados.qc.err.load', { msg: error })}</p>}
          <div className={planUrl ? 'lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-6 lg:items-start space-y-4 lg:space-y-0' : ''}>
            {planUrl && <QcFloorPlans readOnly plans={plans} urls={urls} floor={floor} onFloor={setFloor} defects={bundle.defects} num={num} onPinClick={(d) => setSheetId(d.id)} maxH="60dvh" />}
            <QcDefectList defects={bundle.defects} num={num} urls={urls} onOpen={(d) => setSheetId(d.id)} />
          </div>
        </div>
      )}
      {sheet && insp && (
        <QcDefectSheet defect={sheet} inspection={insp} num={num.get(sheet.id)} urls={urls} isInspector={false} isStaff
          onClose={() => setSheetId(null)} onChanged={reload} />
      )}
    </QcModal>
  );
}
