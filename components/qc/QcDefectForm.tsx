/** Crear / editar un defecto. Al guardar: defecto → subir fotos "antes" → filas qc_photos. */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { QC_CATEGORIES, QC_PRIORITY_ORDER, QC_TEMPLATES, qcErrorKey, type QcDefect, type QcInspection, type QcPriority } from '../../lib/qc';
import { uploadQcImage } from '../../lib/qcData';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnLight, qcChip, qcField, qcLabel } from './QcModal';

export interface QcDefectPreset { room?: string | null; pin_x?: number | null; pin_y?: number | null; category?: string; title?: string }

interface Props {
  inspection: QcInspection;
  defect?: QcDefect | null;
  preset?: QcDefectPreset;
  onClose: () => void;
  onSaved: (defectId: string) => void | Promise<void>;
}

export default function QcDefectForm({ inspection, defect, preset, onClose, onSaved }: Props) {
  const { t } = useTranslation();
  const [f, setF] = useState({
    room: defect?.room ?? preset?.room ?? '',
    category: defect?.category ?? preset?.category ?? 'other',
    title: defect?.title ?? preset?.title ?? '',
    description: defect?.description ?? '',
    priority: (defect?.priority ?? 'normal') as QcPriority,
    assignee_name: defect?.assignee_name ?? '',
    assignee_company: defect?.assignee_company ?? '',
    assignee_wa: defect?.assignee_wa ?? '',
    due_date: defect?.due_date ?? '',
  });
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));

  useEffect(() => {
    const urls = files.map((x) => URL.createObjectURL(x));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  const save = async () => {
    setErr('');
    if (!f.title.trim()) { setErr(t('empleados.qc.err.title')); return; }
    const row = {
      room: f.room || null, category: f.category, title: f.title.trim(), description: f.description.trim() || null,
      priority: f.priority, assignee_name: f.assignee_name.trim() || null, assignee_company: f.assignee_company.trim() || null,
      assignee_wa: f.assignee_wa.trim() || null, due_date: f.due_date || null,
    };
    let id = defect?.id ?? savedId;
    if (id) {
      const { error } = await supabase.from('qc_defects').update(row).eq('id', id);
      if (error) { setErr(t(`empleados.qc.err.${qcErrorKey(error.message)}`)); return; }
    } else {
      const { data, error } = await supabase.from('qc_defects')
        .insert({ ...row, inspection_id: inspection.id, pin_x: preset?.pin_x ?? null, pin_y: preset?.pin_y ?? null })
        .select('id').single();
      if (error || !data) { setErr(t(`empleados.qc.err.${qcErrorKey(error?.message)}`)); return; }
      id = data.id as string;
      setSavedId(id); // un reintento tras fallar una foto actualiza, no duplica el defecto
    }
    let left = files;
    try {
      for (const file of files) {
        const path = await uploadQcImage(file, inspection.id, id);
        const { error } = await supabase.from('qc_photos').insert({ defect_id: id, kind: 'before', path });
        if (error) throw error;
        left = left.filter((x) => x !== file);
      }
    } catch (e) {
      setFiles(left); // quedan solo las que faltan; "Guardar" otra vez las reintenta
      setErr(t('empleados.qc.err.photo', { msg: (e as Error).message }));
      return;
    }
    await onSaved(id);
  };

  // Si el defecto ya se creó (falló una foto), cerrar = terminar el guardado: enlaza el checklist y recarga.
  const close = () => (savedId ? void onSaved(savedId) : onClose());

  return (
    <QcModal title={defect ? t('empleados.qc.editDefect') : t('empleados.qc.newDefect')} onClose={close} testId="qc-defect-form" z="z-[210]">
      <div className="space-y-4">
        <div>
          <span className={qcLabel}>{t('empleados.qc.room')}</span>
          <select className={qcField} value={f.room} onChange={(e) => set('room', e.target.value)}>
            <option value="">{t('empleados.qc.noRoom')}</option>
            {inspection.rooms.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
            {f.room && !inspection.rooms.some((r) => r.name === f.room) && <option value={f.room}>{f.room}</option>}
          </select>
        </div>
        <div>
          <span className={qcLabel}>{t('empleados.qc.category')}</span>
          <div className="flex flex-wrap gap-1.5">
            {QC_CATEGORIES.map((c) => (
              <button key={c} type="button" className={qcChip(f.category === c)} onClick={() => set('category', c)}>{t(`empleados.qc.cat.${c}`)}</button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className={qcLabel}>{t('empleados.qc.titleLabel')}</span>
          <input className={qcField} value={f.title} maxLength={200} onChange={(e) => set('title', e.target.value)} data-testid="qc-defect-title" />
          {!defect && (
            <span className="flex flex-wrap gap-1.5 mt-2">
              {QC_TEMPLATES.map((tp) => (
                <button key={tp.key} type="button" className="text-[11px] px-2 py-1 rounded-lg bg-almond text-primary/70 hover:text-primary"
                  onClick={() => setF((s) => ({ ...s, title: t(`empleados.qc.tpl.${tp.key}`), category: tp.category }))}>
                  {t(`empleados.qc.tpl.${tp.key}`)}
                </button>
              ))}
            </span>
          )}
        </label>
        <label className="block">
          <span className={qcLabel}>{t('empleados.qc.description')}</span>
          <textarea className={qcField} rows={2} value={f.description} onChange={(e) => set('description', e.target.value)} />
        </label>
        <div>
          <span className={qcLabel}>{t('empleados.qc.priorityLabel')}</span>
          <div className="flex flex-wrap gap-1.5">
            {QC_PRIORITY_ORDER.map((p) => (
              <button key={p} type="button" className={qcChip(f.priority === p)} onClick={() => set('priority', p)}>{t(`empleados.qc.priority.${p}`)}</button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block"><span className={qcLabel}>{t('empleados.qc.assignee')}</span>
            <input className={qcField} value={f.assignee_name} onChange={(e) => set('assignee_name', e.target.value)} /></label>
          <label className="block"><span className={qcLabel}>{t('empleados.qc.company')}</span>
            <input className={qcField} value={f.assignee_company} onChange={(e) => set('assignee_company', e.target.value)} /></label>
          <label className="block"><span className={qcLabel}>WhatsApp</span>
            <input className={qcField} type="tel" inputMode="tel" value={f.assignee_wa} onChange={(e) => set('assignee_wa', e.target.value)} /></label>
          <label className="block"><span className={qcLabel}>{t('empleados.qc.due')}</span>
            <input className={qcField} type="date" value={f.due_date} onChange={(e) => set('due_date', e.target.value)} /></label>
        </div>
        <div>
          <span className={qcLabel}>{t('empleados.qc.photo.before')}</span>
          <div className="flex flex-wrap gap-2 items-center">
            {previews.map((u, k) => (
              <span key={u} className="relative">
                <img src={u} alt="" className="w-16 h-16 object-cover rounded-lg border" />
                <button type="button" aria-label={t('admin.common.close')} onClick={() => setFiles((fs) => fs.filter((_, j) => j !== k))}
                  className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-white border text-[10px] leading-none">✕</button>
              </span>
            ))}
            <label htmlFor="qc-before-input" className={`${qcBtnLight} cursor-pointer inline-flex items-center gap-1`}>
              <span className="material-symbols-outlined text-base">add_photo_alternate</span>{t('empleados.qc.addPhoto')}
            </label>
            <input id="qc-before-input" data-testid="qc-before-input" type="file" accept="image/*" capture="environment" multiple className="hidden"
              onChange={(e) => { const fl = Array.from(e.target.files ?? []); setFiles((fs) => [...fs, ...fl]); e.target.value = ''; }} />
          </div>
        </div>
        {err && <p className="text-red-600 text-sm" role="alert">{err}</p>}
        <div className="flex gap-3 pt-1">
          <button type="button" onClick={close} className={`flex-1 ${qcBtnLight}`}>{t('empleados.qc.cancel')}</button>
          <AsyncButton onClick={save} className={`flex-1 ${qcBtn}`} data-testid="qc-defect-save">{t('empleados.qc.save')}</AsyncButton>
        </div>
      </div>
    </QcModal>
  );
}
