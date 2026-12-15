/** Firma del cliente en canvas → imagen en qc/<id>/sign/ + client_name/signed_at en la inspección. */
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { uploadQcImage } from '../../lib/qcData';
import { qcDate, type QcInspection } from '../../lib/qc';
import AsyncButton from '../AsyncButton';
import SignatureCanvas, { type SignatureCanvasHandle } from '../SignatureCanvas';
import QcModal, { qcBtn, qcBtnLight, qcField, qcLabel } from './QcModal';

interface Props { inspection: QcInspection; projectName?: string; openCount: number; onClose: () => void; onSaved: () => void | Promise<void> }

export default function QcSignaturePad({ inspection, projectName, openCount, onClose, onSaved }: Props) {
  const { t, i18n } = useTranslation();
  const pad = useRef<SignatureCanvasHandle>(null);
  const [dirty, setDirty] = useState(false);
  const [name, setName] = useState(inspection.client_name ?? '');
  const [err, setErr] = useState('');

  const clear = () => pad.current?.clear();

  const save = async () => {
    setErr('');
    if (!pad.current || !dirty || !name.trim()) { setErr(t('empleados.qc.err.signature')); return; }
    const blob = await pad.current.toBlob();
    if (!blob) { setErr(t('empleados.qc.err.generic')); return; }
    try {
      const path = await uploadQcImage(new File([blob], 'sign.png', { type: 'image/png' }), inspection.id, 'sign');
      const { error } = await supabase.from('qc_inspections')
        .update({ client_name: name.trim(), client_signature_path: path, signed_at: new Date().toISOString() }).eq('id', inspection.id);
      if (error) throw error;
    } catch (e) {
      setErr(t('empleados.qc.err.photo', { msg: (e as Error).message }));
      return;
    }
    await onSaved();
  };

  return (
    <QcModal title={t('empleados.qc.signature')} onClose={onClose} testId="qc-sign-modal" full
      footer={<>
        <button type="button" className={qcBtnLight} onClick={clear} disabled={!dirty}>
          <span translate="no" className="material-symbols-outlined">restart_alt</span>{t('empleados.qc.clear')}</button>
        <AsyncButton className={`flex-1 ${qcBtn}`} onClick={save} data-testid="qc-sign-save">{t('empleados.qc.saveSignature')}</AsyncButton>
      </>}>
      <div className="flex flex-col gap-4 h-full min-h-[420px]">
        <p className="text-[15px] text-primary bg-almond/60 rounded-2xl px-4 py-3 leading-relaxed" data-testid="qc-sign-summary">
          {t('empleados.qc.signStatement', { unit: inspection.unit_label, project: projectName || '', date: qcDate(inspection.inspection_date, i18n.language) })}{' '}
          <b className={openCount ? 'text-red-700' : 'text-green-700'}>{openCount ? t('empleados.qc.openCount', { count: openCount }) : t('empleados.qc.allClear')}</b>
        </p>
        <label className="block"><span className={qcLabel}>{t('empleados.qc.clientName')}</span>
          <input className={qcField} value={name} onChange={(e) => setName(e.target.value)} data-testid="qc-client-name" autoComplete="name" /></label>
        <div className="flex-1 flex flex-col min-h-[220px]">
          <span className={qcLabel}>{t('empleados.qc.signHere')}</span>
          <SignatureCanvas ref={pad} testId="qc-sign-canvas" onDirty={setDirty}
            className="w-full flex-1 min-h-[200px] bg-white border-2 border-dashed border-gray-300 rounded-2xl touch-none" />
        </div>
        {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}
      </div>
    </QcModal>
  );
}
