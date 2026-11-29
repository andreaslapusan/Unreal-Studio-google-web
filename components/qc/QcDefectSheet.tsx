/**
 * Detalle de un defecto: fotos antes/después, historial y botones de estado.
 * "Arreglado" sin foto de después → primero abre la cámara. Reabrir/disputar piden nota.
 * Quien decide de verdad es el trigger qc_defect_guard; aquí solo se ocultan botones.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { nextStatuses, qcErrorKey, QC_PRIORITY_COLOR, QC_STATUS_COLOR, type QcDefect, type QcInspection, type QcStatus } from '../../lib/qc';
import { uploadQcImage } from '../../lib/qcData';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnLight, qcField, qcLabel } from './QcModal';

interface Props {
  defect: QcDefect;
  inspection: QcInspection;
  num?: number;
  urls: Record<string, string>;
  isInspector: boolean;
  isStaff: boolean;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
  onEdit?: () => void;
}

const NOTE_REQUIRED: QcStatus[] = ['reopened', 'disputed'];

export default function QcDefectSheet({ defect: d, inspection, num, urls, isInspector, isStaff, onClose, onChanged, onEdit }: Props) {
  const { t, i18n } = useTranslation();
  const [err, setErr] = useState('');
  const [noteFor, setNoteFor] = useState<QcStatus | null>(null);
  const [note, setNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const photos = d.qc_photos ?? [];
  // Igual que el trigger: tras reabrir hace falta una foto de después NUEVA.
  const lastReopen = (d.qc_events ?? []).filter((e) => e.to_status === 'reopened').reduce((m, e) => (e.created_at > m ? e.created_at : m), '');
  const hasAfter = photos.some((p) => p.kind === 'after' && new Date(p.created_at).getTime() > (lastReopen ? new Date(lastReopen).getTime() : -Infinity));
  const buttons = nextStatuses(d.status, { isInspector, isStaff });

  const move = async (to: QcStatus, n?: string) => {
    setErr('');
    const { error } = await supabase.from('qc_defects').update({ status: to, last_note: n?.trim() || null }).eq('id', d.id);
    if (error) { setErr(t(`empleados.qc.err.${qcErrorKey(error.message)}`)); await onChanged(); return; }
    setNoteFor(null); setNote('');
    await onChanged();
  };

  // Sube la foto de después; si viene del botón "Arreglado", cambia el estado a continuación.
  const addAfter = async (file: File | undefined, thenFixed: boolean) => {
    if (!file) return;
    setErr(''); setUploading(true);
    try {
      try {
        const path = await uploadQcImage(file, inspection.id, d.id);
        const { error } = await supabase.from('qc_photos').insert({ defect_id: d.id, kind: 'after', path });
        if (error) throw error;
      } catch (e) {
        setErr(t('empleados.qc.err.photo', { msg: (e as Error).message }));
        return;
      }
      if (thenFixed) await move('fixed'); else await onChanged();
    } finally {
      setUploading(false);
    }
  };

  const statusBtn = (s: QcStatus) => {
    const cls = s === 'reopened' || s === 'disputed' ? qcBtnLight : qcBtn;
    if (s === 'fixed' && !hasAfter) {
      return (
        <label key={s} htmlFor="qc-after-fixed" className={`${cls} cursor-pointer inline-flex items-center gap-1`} data-testid="qc-status-fixed">
          <span className="material-symbols-outlined text-base">add_photo_alternate</span>{t(`empleados.qc.action.${s}`)}
        </label>
      );
    }
    if (NOTE_REQUIRED.includes(s)) {
      return <button key={s} type="button" className={cls} data-testid={`qc-status-${s}`} onClick={() => { setNoteFor(s); setNote(''); }}>{t(`empleados.qc.action.${s}`)}</button>;
    }
    return <AsyncButton key={s} className={cls} data-testid={`qc-status-${s}`} onClick={() => move(s)}>{t(`empleados.qc.action.${s}`)}</AsyncButton>;
  };

  const photoGrid = (kind: 'before' | 'after') => {
    const list = photos.filter((p) => p.kind === kind);
    return (
      <div>
        <span className={qcLabel}>{t(`empleados.qc.photo.${kind}`)}</span>
        {list.length === 0 ? <p className="text-xs text-primary/40">—</p> : (
          <div className="flex flex-wrap gap-2">
            {list.map((p) => urls[p.path]
              ? <a key={p.id} href={urls[p.path]} target="_blank" rel="noreferrer"><img src={urls[p.path]} alt="" className="w-24 h-24 object-cover rounded-xl border" /></a>
              : <span key={p.id} className="w-24 h-24 rounded-xl bg-gray-100 inline-block" />)}
          </div>
        )}
      </div>
    );
  };

  return (
    <QcModal title={<>{num ? `#${num} ` : ''}{d.title}</>} onClose={onClose} testId="qc-defect-sheet" z="z-[205]">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5 items-center text-xs">
          <span className={`px-2 py-1 rounded-full font-bold ${QC_STATUS_COLOR[d.status].chip}`} data-testid="qc-sheet-status">{t(`empleados.qc.status.${d.status}`)}</span>
          <span className={`px-2 py-1 rounded-full font-bold ${QC_PRIORITY_COLOR[d.priority]}`}>{t(`empleados.qc.priority.${d.priority}`)}</span>
          <span className="px-2 py-1 rounded-full bg-almond text-primary/70">{t(`empleados.qc.cat.${d.category}`)}</span>
          {d.room && <span className="px-2 py-1 rounded-full bg-almond text-primary/70">{d.room}</span>}
        </div>
        {d.description && <p className="text-sm text-primary/80 whitespace-pre-wrap">{d.description}</p>}
        {(d.assignee_name || d.assignee_company || d.due_date) && (
          <p className="text-xs text-primary/60">
            {[d.assignee_name, d.assignee_company].filter(Boolean).join(' · ')}
            {d.assignee_wa && <> · <a className="underline" href={`https://wa.me/${d.assignee_wa.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">{d.assignee_wa}</a></>}
            {d.due_date && <> · {t('empleados.qc.due')}: {d.due_date}</>}
          </p>
        )}
        {photoGrid('before')}
        {photoGrid('after')}
        <input id="qc-after-fixed" data-testid="qc-after-fixed-input" type="file" accept="image/*" capture="environment" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void addAfter(f, true); }} />
        <input id="qc-after-add" data-testid="qc-after-add-input" type="file" accept="image/*" capture="environment" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void addAfter(f, false); }} />

        {uploading && <p className="text-xs text-primary/60 flex items-center gap-1"><span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>{t('empleados.qc.uploading')}</p>}
        {err && <p className="text-red-600 text-sm" role="alert">{err}</p>}

        {uploading ? null : noteFor ? (
          <div className="space-y-2 bg-almond rounded-2xl p-3">
            <span className={qcLabel}>{t('empleados.qc.noteFor', { action: t(`empleados.qc.action.${noteFor}`) })}</span>
            <textarea className={qcField} rows={2} value={note} onChange={(e) => setNote(e.target.value)} data-testid="qc-note" />
            <div className="flex gap-2">
              <button type="button" className={`flex-1 ${qcBtnLight}`} onClick={() => setNoteFor(null)}>{t('empleados.qc.cancel')}</button>
              <AsyncButton className={`flex-1 ${qcBtn}`} disabled={!note.trim()} onClick={() => move(noteFor, note)} data-testid="qc-note-confirm">{t('empleados.qc.confirm')}</AsyncButton>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {buttons.map(statusBtn)}
            <label htmlFor="qc-after-add" className={`${qcBtnLight} cursor-pointer inline-flex items-center gap-1`}>
              <span className="material-symbols-outlined text-base">add_photo_alternate</span>{t('empleados.qc.addAfterPhoto')}
            </label>
            {onEdit && <button type="button" className={qcBtnLight} onClick={onEdit}>{t('empleados.qc.edit')}</button>}
          </div>
        )}

        <div>
          <span className={qcLabel}>{t('empleados.qc.history')}</span>
          <ol className="text-xs text-primary/70 space-y-1" data-testid="qc-history">
            {(d.qc_events ?? []).map((ev) => (
              <li key={ev.id} className="border-l-2 border-primary/15 pl-2">
                <b>{ev.type === 'created' ? t('empleados.qc.created') : `${t(`empleados.qc.status.${ev.from_status}`)} → ${t(`empleados.qc.status.${ev.to_status}`)}`}</b>
                {' · '}{ev.actor} · {new Date(ev.created_at).toLocaleString(i18n.language)}
                {ev.note && <div className="italic">“{ev.note}”</div>}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </QcModal>
  );
}
