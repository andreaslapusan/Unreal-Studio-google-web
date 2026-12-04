/** Firma del cliente en canvas → imagen en qc/<id>/sign/ + client_name/signed_at en la inspección. */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { uploadQcImage } from '../../lib/qcData';
import { qcDate, type QcInspection } from '../../lib/qc';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnLight, qcField, qcLabel } from './QcModal';

interface Props { inspection: QcInspection; projectName?: string; openCount: number; onClose: () => void; onSaved: () => void | Promise<void> }

export default function QcSignaturePad({ inspection, projectName, openCount, onClose, onSaved }: Props) {
  const { t, i18n } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [name, setName] = useState(inspection.client_name ?? '');
  const [err, setErr] = useState('');

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext('2d');
    if (ctx) { ctx.scale(ratio, ratio); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1f2937'; }
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const down = (e: React.PointerEvent) => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    canvas.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const [x, y] = pos(e);
    ctx.beginPath(); ctx.moveTo(x, y);
  };
  const moveP = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const [x, y] = pos(e);
    ctx.lineTo(x, y); ctx.stroke();
    setDirty(true);
  };
  const clear = () => {
    const c = canvas.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setDirty(false);
  };

  const save = async () => {
    setErr('');
    const c = canvas.current;
    if (!c || !dirty || !name.trim()) { setErr(t('empleados.qc.err.signature')); return; }
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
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
          <canvas ref={canvas} data-testid="qc-sign-canvas"
            className="w-full flex-1 min-h-[200px] bg-white border-2 border-dashed border-gray-300 rounded-2xl touch-none"
            onPointerDown={down} onPointerMove={moveP} onPointerUp={() => { drawing.current = false; }} onPointerLeave={() => { drawing.current = false; }} />
        </div>
        {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}
      </div>
    </QcModal>
  );
}
