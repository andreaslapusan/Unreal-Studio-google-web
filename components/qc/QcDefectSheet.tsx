/**
 * Detalle de una temuan: detalles, mini-denah con el pin, fotos antes/después (tocar = pantalla completa), historial,
 * y abajo SOLO el siguiente paso como botón principal (+ secundarios). "Sudah diperbaiki" sin foto de después → abre la cámara.
 * Quien decide de verdad es el trigger qc_defect_guard; aquí solo se ocultan botones.
 */
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { defectFloor, inspectionPlans, isOverdue, nextStatuses, qcActorName, qcDate, qcDateTime, qcErrorKey, QC_PRIORITY_COLOR, QC_STATUS_COLOR, type QcDefect, type QcInspection, type QcStatus } from '../../lib/qc';
import { uploadQcImage } from '../../lib/qcData';
import { baliToday } from '../../lib/timezone';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnLight, qcBtnText, qcField, qcLabel } from './QcModal';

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
// El siguiente paso "normal" va como principal; reabrir/disputar/volver atrás, secundarios.
const PRIMARY_ORDER: QcStatus[] = ['fixed', 'verified', 'closed', 'in_progress', 'open'];

export default function QcDefectSheet({ defect: d, inspection, num, urls, isInspector, isStaff, onClose, onChanged, onEdit }: Props) {
  const { t, i18n } = useTranslation();
  const [err, setErr] = useState('');
  const [noteFor, setNoteFor] = useState<QcStatus | null>(null);
  const [note, setNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const photos = d.qc_photos ?? [];
  // Igual que el trigger: tras reabrir hace falta una foto de después NUEVA.
  const lastReopen = (d.qc_events ?? []).filter((e) => e.to_status === 'reopened').reduce((m, e) => (e.created_at > m ? e.created_at : m), '');
  const hasAfter = photos.some((p) => p.kind === 'after' && new Date(p.created_at).getTime() > (lastReopen ? new Date(lastReopen).getTime() : -Infinity));
  const hasBefore = photos.some((p) => p.kind === 'before');
  // "Confirmado por Unreal" (verified) solo tras la firma del contratista y con foto de antes + después (el trigger lo exige igual).
  const proofMissing = !hasBefore || !photos.some((p) => p.kind === 'after');
  const buttons = nextStatuses(d.status, { isInspector, isStaff }).filter((s) => s !== 'verified' || (!!d.contractor_signed_at && !proofMissing));
  const [signName, setSignName] = useState<string | null>(null);
  const plans = inspectionPlans(inspection);
  const dFloor = defectFloor(d, plans);
  const primary = PRIMARY_ORDER.find((s) => buttons.includes(s));
  const secondary = buttons.filter((s) => s !== primary);
  const canAddAfter = ['open', 'in_progress', 'reopened', 'fixed'].includes(d.status);
  const planPath = plans.find((p) => p.floor === dFloor)?.path;
  const planUrl = planPath ? urls[planPath] : undefined;
  const canSign = !d.contractor_signed_at && !['verified', 'closed', 'disputed'].includes(d.status);
  const saveSign = async () => {
    setErr('');
    const { error } = await supabase.from('qc_defects').update({ contractor_signed_name: (signName || '').trim() }).eq('id', d.id);
    if (error) { setErr(t(`empleados.qc.err.${qcErrorKey(error.message)}`)); return; }
    setSignName(null);
    await onChanged();
  };

  const move = async (to: QcStatus, n?: string) => {
    setErr('');
    const { error } = await supabase.from('qc_defects').update({ status: to, last_note: n?.trim() || null }).eq('id', d.id);
    if (error) { setErr(t(`empleados.qc.err.${qcErrorKey(error.message)}`)); await onChanged(); return; }
    setNoteFor(null); setNote('');
    await onChanged();
  };

  // Sube la foto de después; si viene del botón "Sudah diperbaiki", cambia el estado a continuación.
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

  const statusBtn = (s: QcStatus, main: boolean) => {
    const cls = `${main ? qcBtn : qcBtnLight} ${main ? 'w-full' : 'flex-1 basis-40 whitespace-nowrap'}`;
    if (s === 'fixed' && !hasAfter) {
      return (
        <label key={s} htmlFor="qc-after-fixed" className={`${cls} cursor-pointer`} data-testid="qc-status-fixed">
          <span translate="no" className="material-symbols-outlined">photo_camera</span>{t(`empleados.qc.action.${s}`)}
        </label>
      );
    }
    if (NOTE_REQUIRED.includes(s)) {
      return <button key={s} type="button" className={cls} data-testid={`qc-status-${s}`} onClick={() => { setNoteFor(s); setNote(''); }}>{t(`empleados.qc.action.${s}`)}</button>;
    }
    return <AsyncButton key={s} className={cls} data-testid={`qc-status-${s}`} onClick={() => move(s)}>{t(`empleados.qc.action.${s}`)}</AsyncButton>;
  };

  const photoCol = (kind: 'before' | 'after') => {
    const list = photos.filter((p) => p.kind === kind);
    return (
      <div className="min-w-0">
        <span className={qcLabel}>{t(`empleados.qc.photo.${kind}`)}</span>
        {list.length === 0 ? (
          kind === 'after' && canAddAfter ? (
            <label htmlFor="qc-after-add" className="flex flex-col items-center justify-center gap-1 aspect-[4/3] rounded-xl border-2 border-dashed border-gray-300 text-gray-600 text-sm cursor-pointer text-center px-2">
              <span translate="no" className="material-symbols-outlined text-3xl">add_a_photo</span>{t('empleados.qc.addAfterPhoto')}
            </label>
          ) : <div className="aspect-[4/3] rounded-xl bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-400"><span translate="no" className="material-symbols-outlined">hide_image</span></div>
        ) : (
          <div className="grid gap-2">
            {list.map((p) => urls[p.path]
              ? <button key={p.id} type="button" onClick={() => setZoom(urls[p.path])} aria-label={t('empleados.qc.enlarge')} className="block">
                  <img src={urls[p.path]} alt="" className="w-full aspect-[4/3] object-cover rounded-xl border border-gray-200" /></button>
              : <span key={p.id} className="block w-full aspect-[4/3] rounded-xl bg-gray-100" />)}
          </div>
        )}
      </div>
    );
  };

  const footer = uploading ? (
    <p className="flex-1 text-[15px] text-gray-700 flex items-center justify-center gap-2 min-h-[48px]"><span translate="no" className="material-symbols-outlined animate-spin">progress_activity</span>{t('empleados.qc.uploading')}</p>
  ) : noteFor ? (
    <div className="flex-1 space-y-2">
      <label className="block"><span className={qcLabel}>{t('empleados.qc.noteFor', { action: t(`empleados.qc.action.${noteFor}`) })}</span>
        <textarea className={qcField} rows={2} value={note} onChange={(e) => setNote(e.target.value)} data-testid="qc-note" autoFocus /></label>
      <div className="flex items-center gap-3">
        <button type="button" className={qcBtnText} onClick={() => setNoteFor(null)}>{t('empleados.qc.cancel')}</button>
        <AsyncButton className={`flex-1 ${qcBtn}`} disabled={!note.trim()} onClick={() => move(noteFor, note)} data-testid="qc-note-confirm">{t('empleados.qc.confirm')}</AsyncButton>
      </div>
    </div>
  ) : buttons.length ? (
    <div className="flex-1 space-y-2">
      {d.status === 'fixed' && d.contractor_signed_at && proofMissing && <p className="text-[15px] text-red-700" role="alert">{t('empleados.qc.err.proofPhotos')}</p>}
      {primary && statusBtn(primary, true)}
      {secondary.length > 0 && <div className="flex flex-wrap gap-2">{secondary.map((s) => statusBtn(s, false))}</div>}
    </div>
  ) : (
    <p className="flex-1 text-[15px] text-gray-600 min-h-[48px] flex items-center">{t(d.status === 'fixed' ? 'empleados.qc.waitVerify' : 'empleados.qc.noActions')}</p>
  );

  return (
    <QcModal title={<>{num ? `#${num} ` : ''}{d.title}</>} onClose={onClose} testId="qc-defect-sheet" z="z-[205]" footer={footer}
      headerAction={onEdit && (
        <button type="button" onClick={onEdit} aria-label={t('empleados.qc.edit')} data-testid="qc-defect-edit"
          className="-mt-1 w-11 h-11 shrink-0 rounded-full hover:bg-gray-100 text-gray-600 hover:text-primary flex items-center justify-center">
          <span translate="no" className="material-symbols-outlined">edit</span></button>
      )}>
      <div className="space-y-5">
        <div className="flex flex-wrap gap-1.5 items-center">
          <span className={`px-2.5 py-1 rounded-full text-sm font-semibold ${QC_STATUS_COLOR[d.status].chip}`} data-testid="qc-sheet-status">{t(`empleados.qc.status.${d.status}`)}</span>
          {d.priority !== 'normal' && <span className={`px-2.5 py-1 rounded-full text-sm font-semibold ${QC_PRIORITY_COLOR[d.priority]}`}>{t(`empleados.qc.priority.${d.priority}`)}</span>}
          {isOverdue(d, baliToday()) && <span className="px-2.5 py-1 rounded-full text-sm font-semibold bg-red-600 text-white" data-testid="qc-sheet-overdue">{t('empleados.qc.overdue')}</span>}
          {d.reopen_count > 0 && <span className="px-2.5 py-1 rounded-full text-sm font-semibold bg-red-100 text-red-800" data-testid="qc-sheet-reopens">{t('empleados.qc.reopenCount', { count: d.reopen_count })}</span>}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[15px]">
          {([
            ['room', [plans.length > 1 ? t(`empleados.qc.planFloor.${dFloor}`) : '', d.room || t('empleados.qc.noRoom')].filter(Boolean).join(' · ')],
            ['category', t(`empleados.qc.cat.${d.category}`)],
            ['assignee', d.assignee_name ? [d.assignee_name, d.assignee_company].filter(Boolean).join(' · ') : '—'],
            ['due', d.due_date ? qcDate(d.due_date, i18n.language) : '—'],
          ] as [string, string][]).map(([k, v]) => (
            <div key={k} className="min-w-0"><dt className="text-sm text-gray-600">{t(`empleados.qc.${k === 'category' ? 'category' : k}`)}</dt><dd className="text-primary font-medium break-words">{v}</dd></div>
          ))}
        </dl>
        {d.assignee_wa && (
          <a className={`${qcBtnLight} w-full`} href={`https://wa.me/${d.assignee_wa.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">
            <span translate="no" className="material-symbols-outlined">chat</span>{t('empleados.qc.whatsappMandor')}</a>
        )}
        <div className="rounded-2xl border border-gray-200 divide-y divide-gray-100" data-testid="qc-signoff">
          <div className="px-3 py-2.5 space-y-2">
            <p className="text-sm text-gray-600">{t('empleados.qc.contractorDone')}</p>
            {d.contractor_signed_at ? (
              <p className="text-[15px] font-medium text-green-800 flex items-center gap-1.5"><span translate="no" className="material-symbols-outlined text-lg">task_alt</span>
                {d.contractor_signed_name} · {qcDateTime(d.contractor_signed_at, i18n.language)}</p>
            ) : signName !== null ? (
              <div className="flex flex-wrap gap-2">
                <input className={`${qcField} flex-1 min-w-[160px]`} value={signName} maxLength={120} autoFocus aria-label={t('empleados.qc.contractor')}
                  onChange={(e) => setSignName(e.target.value)} data-testid="qc-sign-name" />
                <AsyncButton className={qcBtn} disabled={!signName.trim()} onClick={saveSign} data-testid="qc-sign-save">{t('empleados.qc.confirm')}</AsyncButton>
              </div>
            ) : canSign && !hasAfter ? (
              <label htmlFor="qc-after-add" className={`${qcBtnLight} w-full cursor-pointer`} data-testid="qc-sign-needs-after">
                <span translate="no" className="material-symbols-outlined">photo_camera</span>{t('empleados.qc.signNeedsAfter')}</label>
            ) : canSign ? (
              <button type="button" className={`${qcBtnLight} w-full`} data-testid="qc-sign-contractor"
                onClick={() => setSignName(d.assignee_company || d.assignee_name || inspection.contractor_name || '')}>
                <span translate="no" className="material-symbols-outlined">draw</span>{t('empleados.qc.markContractorDone')}</button>
            ) : <p className="text-[15px] text-gray-500">—</p>}
          </div>
          <div className="px-3 py-2.5">
            <p className="text-sm text-gray-600">{t('empleados.qc.unrealConfirmed')}</p>
            {d.verified_at ? (
              <p className="text-[15px] font-medium text-green-800 flex items-center gap-1.5"><span translate="no" className="material-symbols-outlined text-lg">verified</span>
                {d.verified_name || qcActorName(d.verified_by || '')} · {qcDateTime(d.verified_at, i18n.language)}</p>
            ) : <p className="text-[15px] text-gray-500">{d.contractor_signed_at ? t('empleados.qc.waitUnreal') : t('empleados.qc.waitContractor')}</p>}
          </div>
        </div>

        {d.description && <p className="text-[15px] text-primary/90 whitespace-pre-wrap bg-gray-50 rounded-xl px-3 py-2">{d.description}</p>}
        {d.last_note && <p className="text-[15px] text-gray-700 italic">“{d.last_note}”</p>}

        <div className="grid grid-cols-2 gap-3">{photoCol('before')}{photoCol('after')}</div>
        <input id="qc-after-fixed" data-testid="qc-after-fixed-input" type="file" accept="image/*" capture="environment" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void addAfter(f, true); }} />
        <input id="qc-after-add" data-testid="qc-after-add-input" type="file" accept="image/*" capture="environment" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void addAfter(f, false); }} />
        {photos.some((p) => p.kind === 'after') && canAddAfter && (
          <label htmlFor="qc-after-add" className={`${qcBtnText} cursor-pointer`}><span translate="no" className="material-symbols-outlined text-lg">add_a_photo</span>{t('empleados.qc.addAfterPhoto')}</label>
        )}

        {planUrl && d.pin_x != null && d.pin_y != null && (
          <div>
            <span className={qcLabel}>{t('empleados.qc.location')}</span>
            <div className="relative rounded-xl border border-gray-200 overflow-hidden bg-white">
              <img src={planUrl} alt={t('empleados.qc.tab.plan')} className="block w-full h-auto" />
              <span className="absolute w-8 h-8 -ml-4 -mt-4 rounded-full text-white text-xs font-bold border-2 border-white shadow-lg flex items-center justify-center"
                style={{ left: `${Number(d.pin_x) * 100}%`, top: `${Number(d.pin_y) * 100}%`, background: QC_STATUS_COLOR[d.status].pin }}>{num}</span>
            </div>
          </div>
        )}
        {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}

        <div>
          <span className={qcLabel}>{t('empleados.qc.history')}</span>
          <ol className="text-sm text-gray-700 space-y-2" data-testid="qc-history">
            {(d.qc_events ?? []).map((ev) => (
              <li key={ev.id} className="border-l-2 border-gray-200 pl-3">
                <span className="font-semibold text-primary">{ev.type === 'created' ? t('empleados.qc.created') : ev.type === 'edit' ? t('empleados.qc.edited') : `${t(`empleados.qc.status.${ev.from_status}`)} → ${t(`empleados.qc.status.${ev.to_status}`)}`}</span>
                <span className="block text-gray-600">{qcActorName(ev.actor)} · {qcDateTime(ev.created_at, i18n.language)}</span>
                {ev.note && <span className="block italic">“{ev.note}”</span>}
              </li>
            ))}
          </ol>
        </div>
      </div>
      {zoom && createPortal(
        <div className="fixed inset-0 z-[300] bg-black/90 flex items-center justify-center" onClick={() => setZoom(null)} role="dialog" aria-modal="true">
          <img src={zoom} alt="" className="max-w-full max-h-full object-contain" />
          <button type="button" onClick={() => setZoom(null)} aria-label={t('admin.common.close')} data-testid="qc-zoom-close"
            className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 w-12 h-12 rounded-full bg-white/90 text-primary flex items-center justify-center">
            <span translate="no" className="material-symbols-outlined">close</span></button>
        </div>, document.body)}
    </QcModal>
  );
}
