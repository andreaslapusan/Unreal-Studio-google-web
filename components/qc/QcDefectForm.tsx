/** Crear / editar una temuan. Orden pensado para ≤ 3 toques: foto → texto rápido (pone título + categoría) → Simpan.
 * Al guardar: defecto → subir fotos "antes" → filas qc_photos. Sin título se usa el nombre de la categoría. */
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { QC_CATEGORIES, QC_PRIORITY_ORDER, QC_QUICK, QC_ROOM_CATEGORIES, QC_TEMPLATES, qcDefaultDue, qcErrorKey, qcTemplate, type QcDefect, type QcInspection, type QcPriority } from '../../lib/qc';
import { baliToday } from '../../lib/timezone';
import { uploadQcImage } from '../../lib/qcData';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnText, qcChip, qcField, qcLabel } from './QcModal';

export interface QcDefectPreset { room?: string | null; floor?: string | null; pin_x?: number | null; pin_y?: number | null; category?: string; title?: string }

interface Props {
  inspection: QcInspection;
  defect?: QcDefect | null;
  preset?: QcDefectPreset;
  /** Temuan ya creadas: mandor anterior + sugerencias. */
  defects?: QcDefect[];
  onClose: () => void;
  onSaved: (defectId: string) => void | Promise<void>;
}

export default function QcDefectForm({ inspection, defect, preset, defects = [], onClose, onSaved }: Props) {
  const { t } = useTranslation();
  const last = !defect ? [...defects].reverse().find((d) => d.assignee_name) : undefined;
  const [f, setF] = useState({
    room: defect?.room ?? preset?.room ?? '',
    category: defect?.category ?? preset?.category ?? '',
    title: defect?.title ?? preset?.title ?? '',
    description: defect?.description ?? '',
    priority: (defect?.priority ?? 'normal') as QcPriority,
    assignee_name: defect?.assignee_name ?? last?.assignee_name ?? '',
    assignee_company: defect?.assignee_company ?? last?.assignee_company ?? inspection.contractor_name ?? '',
    assignee_wa: defect?.assignee_wa ?? last?.assignee_wa ?? inspection.contractor_wa ?? '',
    due_date: defect?.due_date ?? qcDefaultDue('normal', baliToday()),
  });
  // Plazo automático por severidad hasta que el usuario lo cambia a mano (auditoría: "sin plazo por ítem, nadie persigue").
  const [dueTouched, setDueTouched] = useState(!!defect);
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [allCats, setAllCats] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const setPriority = (p: QcPriority) => setF((s) => ({ ...s, priority: p, due_date: dueTouched ? s.due_date : qcDefaultDue(p, baliToday()) }));
  const roomType = inspection.rooms.find((r) => r.name === f.room)?.type ?? 'all';
  const topCats = QC_ROOM_CATEGORIES[roomType];
  const cats = allCats ? [...QC_CATEGORIES] : [...topCats, ...(f.category && !topCats.includes(f.category) ? [f.category] : [])];
  const templates = QC_TEMPLATES.filter((tp) => tp.category === f.category);
  const isTpl = (txt: string) => QC_TEMPLATES.some((tp) => t(`empleados.qc.tpl.${tp.key}`) === txt); // cambiar de categoría borra la plantilla anterior
  const pickQuick = (key: string) => {
    const tp = qcTemplate(key); const txt = t(`empleados.qc.tpl.${key}`);
    setF((s) => (s.title === txt ? { ...s, title: '' } : { ...s, title: txt, category: tp?.category ?? s.category, priority: tp?.priority ?? s.priority }));
    if (tp?.priority && !dueTouched) setF((s) => ({ ...s, due_date: qcDefaultDue(s.priority, baliToday()) }));
  };
  // Estancias de la planta del pin (las que no tienen planta valen para todas).
  const floor = defect?.floor ?? preset?.floor ?? null;
  const roomList = inspection.rooms.filter((r) => !floor || !r.floor || r.floor === floor);
  const assignees = useMemo(() => [...new Set(defects.map((d) => d.assignee_name || '').filter(Boolean))], [defects]);

  useEffect(() => {
    const urls = files.map((x) => URL.createObjectURL(x));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  const save = async () => {
    setErr('');
    const title = f.title.trim() || (f.category ? t(`empleados.qc.cat.${f.category}`) : '');
    if (!title) { setErr(t('empleados.qc.err.title')); return; }
    const row = {
      room: f.room || null, category: f.category || 'other', title, description: f.description.trim() || null,
      priority: f.priority, assignee_name: f.assignee_name.trim() || null, assignee_company: f.assignee_company.trim() || null,
      assignee_wa: f.assignee_wa.trim() || null, due_date: f.due_date || null,
      // clave de la plantilla (contador de recurrencia contratista × fallo); texto libre = null
      // título sin tocar al editar (p. ej. en otro idioma) = conserva la clave guardada
      subcategory: QC_TEMPLATES.find((tp) => t(`empleados.qc.tpl.${tp.key}`) === title)?.key
        ?? (defect && title === defect.title ? defect.subcategory : null),
    };
    let id = defect?.id ?? savedId;
    if (id) {
      const { error } = await supabase.from('qc_defects').update(row).eq('id', id);
      if (error) { setErr(t(`empleados.qc.err.${qcErrorKey(error.message)}`)); return; }
    } else {
      const { data, error } = await supabase.from('qc_defects')
        .insert({ ...row, inspection_id: inspection.id, floor: preset?.floor || null, pin_x: preset?.pin_x ?? null, pin_y: preset?.pin_y ?? null })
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
      setFiles(left); // quedan solo las que faltan; "Simpan" otra vez las reintenta
      setErr(t('empleados.qc.err.photo', { msg: (e as Error).message }));
      return;
    }
    await onSaved(id);
  };

  // Si el defecto ya se creó (falló una foto), cerrar = terminar el guardado: enlaza el checklist y recarga.
  const close = () => (savedId ? void onSaved(savedId) : onClose());

  return (
    <QcModal title={defect ? t('empleados.qc.editDefect') : t('empleados.qc.newDefect')} onClose={close} testId="qc-defect-form" z="z-[210]"
      footer={<>
        <button type="button" onClick={close} className={qcBtnText}>{t('empleados.qc.cancel')}</button>
        <AsyncButton onClick={save} className={`flex-1 ${qcBtn}`} data-testid="qc-defect-save">{t('empleados.qc.saveDefect')}</AsyncButton>
      </>}>
      <div className="space-y-5">
        <div>
          <span className={qcLabel}>{t('empleados.qc.photo.before')}</span>
          {previews.length === 0 ? (
            <label htmlFor="qc-before-input"
              className="flex flex-col items-center justify-center gap-1 h-32 rounded-2xl border-2 border-dashed border-primary/30 bg-almond/40 text-primary cursor-pointer active:bg-almond">
              <span translate="no" className="material-symbols-outlined text-4xl">photo_camera</span>
              <span className="text-[15px] font-semibold">{t('empleados.qc.takePhoto')}</span>
            </label>
          ) : (
            <div className="flex flex-wrap gap-2 items-center">
              {previews.map((u, k) => (
                <span key={u} className="relative">
                  <img src={u} alt="" className="w-20 h-20 object-cover rounded-xl border border-gray-200" />
                  <button type="button" aria-label={t('empleados.qc.removePhoto')} onClick={() => setFiles((fs) => fs.filter((_, j) => j !== k))}
                    className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-white border border-gray-300 shadow flex items-center justify-center">
                    <span translate="no" className="material-symbols-outlined text-base">close</span></button>
                </span>
              ))}
              <label htmlFor="qc-before-input" aria-label={t('empleados.qc.takePhoto')}
                className="w-20 h-20 rounded-xl border-2 border-dashed border-primary/30 text-primary flex items-center justify-center cursor-pointer">
                <span translate="no" className="material-symbols-outlined text-3xl">add_a_photo</span>
              </label>
            </div>
          )}
          <input id="qc-before-input" data-testid="qc-before-input" type="file" accept="image/*" capture="environment" multiple className="hidden"
            onChange={(e) => { const fl = Array.from(e.target.files ?? []); setFiles((fs) => [...fs, ...fl]); e.target.value = ''; }} />
        </div>

        {!defect && (
          <div>
            <span className={qcLabel}>{t('empleados.qc.quickText')}</span>
            <div className="flex flex-wrap gap-2" data-testid="qc-quick-chips">
              {QC_QUICK.map((key) => {
                const txt = t(`empleados.qc.tpl.${key}`);
                return <button key={key} type="button" className={qcChip(f.title === txt)} aria-pressed={f.title === txt} onClick={() => pickQuick(key)}>{txt}</button>;
              })}
            </div>
          </div>
        )}

        {roomList.length > 0 && (
          <div>
            <span className={qcLabel}>{t('empleados.qc.room')}</span>
            <div className="flex gap-2 overflow-x-auto -mx-5 px-5 pb-1 sm:mx-0 sm:px-0 sm:flex-wrap" data-testid="qc-room-chips">
              {roomList.map((r) => (
                <button key={r.id} type="button" className={`${qcChip(f.room === r.name)} shrink-0`} aria-pressed={f.room === r.name}
                  onClick={() => set('room', f.room === r.name ? '' : r.name)}>{r.name}</button>
              ))}
              {f.room && !inspection.rooms.some((r) => r.name === f.room) && <button type="button" className={`${qcChip(true)} shrink-0`}>{f.room}</button>}
            </div>
          </div>
        )}

        <div>
          <span className={qcLabel}>{t('empleados.qc.category')}</span>
          <div className="flex flex-wrap gap-2" data-testid="qc-category-chips">
            {cats.map((c) => (
              <button key={c} type="button" className={qcChip(f.category === c)} aria-pressed={f.category === c}
                onClick={() => setF((s) => ({ ...s, category: c, title: isTpl(s.title) ? '' : s.title }))}>
                {t(`empleados.qc.cat.${c}`)}
              </button>
            ))}
            {!allCats && <button type="button" className={`${qcChip(false)} border-dashed`} onClick={() => setAllCats(true)}>{t('empleados.qc.moreCategories')}</button>}
          </div>
        </div>

        <div>
          <label className={qcLabel} htmlFor="qc-defect-title">{t('empleados.qc.titleLabel')}</label>
          {templates.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              {templates.map((tp) => {
                const txt = t(`empleados.qc.tpl.${tp.key}`);
                return (
                  <button key={tp.key} type="button" aria-pressed={f.title === txt}
                    className={`min-h-[40px] px-3 rounded-xl text-sm font-medium border transition ${f.title === txt ? 'bg-almond border-primary text-primary' : 'bg-almond/40 border-transparent text-primary/80 hover:border-primary/30'}`}
                    onClick={() => set('title', f.title === txt ? '' : txt)}>
                    {f.title === txt && <span translate="no" className="material-symbols-outlined text-base align-[-3px] mr-1">check</span>}{txt}
                  </button>
                );
              })}
            </div>
          )}
          <input id="qc-defect-title" className={qcField} value={f.title} maxLength={200} onChange={(e) => set('title', e.target.value)} data-testid="qc-defect-title"
            placeholder={f.category ? t(`empleados.qc.cat.${f.category}`) : t('empleados.qc.titlePlaceholder')} />
        </div>

        <div>
          <span className={qcLabel}>{t('empleados.qc.priorityLabel')}</span>
          <div className="flex flex-wrap gap-2">
            {QC_PRIORITY_ORDER.map((p) => (
              <button key={p} type="button" className={qcChip(f.priority === p)} aria-pressed={f.priority === p} onClick={() => setPriority(p)}>{t(`empleados.qc.priority.${p}`)}</button>
            ))}
          </div>
          <label className="block mt-3"><span className={qcLabel}>{t('empleados.qc.due')}</span>
            <input className={qcField} type="date" value={f.due_date} data-testid="qc-defect-due"
              onChange={(e) => { setDueTouched(true); set('due_date', e.target.value); }} /></label>
        </div>

        <details className="group rounded-2xl border border-gray-200 open:bg-gray-50/60" open={!!defect?.description}>
          <summary className="flex items-center justify-between min-h-[48px] px-4 cursor-pointer list-none text-[15px] font-semibold text-primary">
            {t('empleados.qc.moreDetails')}
            <span translate="no" className="material-symbols-outlined transition group-open:rotate-180">expand_more</span>
          </summary>
          <div className="px-4 pb-4 space-y-4">
            <label className="block"><span className={qcLabel}>{t('empleados.qc.description')}</span>
              <textarea className={qcField} rows={2} value={f.description} onChange={(e) => set('description', e.target.value)} /></label>
            <label className="block"><span className={qcLabel}>{t('empleados.qc.assignee')}</span>
              <input className={qcField} list="qc-assignees" value={f.assignee_name} onChange={(e) => set('assignee_name', e.target.value)} />
              <datalist id="qc-assignees">{assignees.map((a) => <option key={a} value={a} />)}</datalist></label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block"><span className={qcLabel}>{t('empleados.qc.company')}</span>
                <input className={qcField} value={f.assignee_company} onChange={(e) => set('assignee_company', e.target.value)} /></label>
              <label className="block"><span className={qcLabel}>{t('empleados.qc.whatsapp')}</span>
                <input className={qcField} type="tel" inputMode="tel" value={f.assignee_wa} onChange={(e) => set('assignee_wa', e.target.value)} /></label>
            </div>
          </div>
        </details>
        {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}
      </div>
    </QcModal>
  );
}
