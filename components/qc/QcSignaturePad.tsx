/** Firma del cliente en canvas → imagen en qc/<id>/sign/ + client_name/signed_at en la inspección. */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { uploadQcImage } from '../../lib/qcData';
import type { QcInspection } from '../../lib/qc';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnLight, qcField, qcLabel } from './QcModal';

interface Props { inspection: QcInspection; onClose: () => void; onSaved: () => void | Promise<void> }

export default function QcSignaturePad({ inspection, onClose, onSaved }: Props) {
  const { t } = useTranslation();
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
    <QcModal title={t('empleados.qc.signature')} onClose={onClose} testId="qc-sign-modal">
      <div className="space-y-3">
        <label className="block"><span className={qcLabel}>{t('empleados.qc.clientName')}</span>
          <input className={qcField} value={name} onChange={(e) => setName(e.target.value)} data-testid="qc-client-name" /></label>
        <canvas ref={canvas} data-testid="qc-sign-canvas"
          className="w-full h-48 bg-gray-50 border border-gray-200 rounded-xl touch-none"
          onPointerDown={down} onPointerMove={moveP} onPointerUp={() => { drawing.current = false; }} onPointerLeave={() => { drawing.current = false; }} />
        {err && <p className="text-red-600 text-sm" role="alert">{err}</p>}
        <div className="flex gap-3">
          <button type="button" className={`flex-1 ${qcBtnLight}`} onClick={clear}>{t('empleados.qc.clear')}</button>
          <AsyncButton className={`flex-1 ${qcBtn}`} onClick={save} data-testid="qc-sign-save">{t('empleados.qc.save')}</AsyncButton>
        </div>
      </div>
    </QcModal>
  );
}
