/** Nueva inspección: proyecto, unidad, tipo, fecha, plano opcional (del proyecto o subido) y estancias iniciales. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { QC_DEFAULT_ROOMS, QC_ROOM_TYPES, QC_TYPES, type QcRoom, type QcRoomType, type QcType } from '../../lib/qc';
import { uploadQcImage, type QcProject } from '../../lib/qcData';
import { baliToday } from '../../lib/timezone';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnLight, qcField, qcLabel } from './QcModal';

interface Props { projects: QcProject[]; onClose: () => void; onCreated: (id: string, planFailed?: boolean) => void }

export default function QcInspectionForm({ projects, onClose, onCreated }: Props) {
  const { t } = useTranslation();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [unit, setUnit] = useState('');
  const [type, setType] = useState<QcType>('pre_delivery');
  const [date, setDate] = useState(baliToday());
  const [planUrl, setPlanUrl] = useState('');
  const [planFile, setPlanFile] = useState<File | null>(null);
  const [rooms, setRooms] = useState<QcRoom[]>(() =>
    QC_DEFAULT_ROOMS.map((r, k) => ({ id: `r${k + 1}`, name: t(`empleados.qc.roomDefault.${r.key}`), type: r.type })));
  const [err, setErr] = useState('');
  const plans = projects.find((p) => p.id === projectId)?.floor_plans ?? [];

  const setRoom = (k: number, patch: Partial<QcRoom>) => setRooms((rs) => rs.map((r, j) => (j === k ? { ...r, ...patch } : r)));

  const save = async () => {
    setErr('');
    if (!projectId || !unit.trim()) { setErr(t('empleados.qc.err.required')); return; }
    const clean = rooms.filter((r) => r.name.trim()).map((r) => ({ ...r, name: r.name.trim() }));
    const { data, error } = await supabase.from('qc_inspections')
      .insert({ project_id: projectId, unit_label: unit.trim(), type, inspection_date: date, rooms: clean, floor_plan: planFile ? null : planUrl || null })
      .select('id').single();
    if (error || !data) { setErr(t('empleados.qc.err.generic')); return; }
    if (planFile) {
      try {
        const path = await uploadQcImage(planFile, data.id, 'plan');
        const { error: e2 } = await supabase.from('qc_inspections').update({ floor_plan: path }).eq('id', data.id);
        if (e2) throw e2;
      } catch (e) {
        // la inspección ya existe; la pestaña Plano avisa y deja subirlo otra vez
        console.warn('qc plan upload', (e as Error).message);
        onCreated(data.id as string, true);
        return;
      }
    }
    onCreated(data.id as string);
  };

  return (
    <QcModal title={t('empleados.qc.newInspection')} onClose={onClose} testId="qc-inspection-form">
      <div className="space-y-4">
        <label className="block"><span className={qcLabel}>{t('empleados.qc.project')}</span>
          <select className={qcField} value={projectId} onChange={(e) => { setProjectId(e.target.value); setPlanUrl(''); }} data-testid="qc-project">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className={qcLabel}>{t('empleados.qc.unit')}</span>
            <input className={qcField} value={unit} maxLength={60} placeholder="GBL-01" onChange={(e) => setUnit(e.target.value)} data-testid="qc-unit" /></label>
          <label className="block"><span className={qcLabel}>{t('empleados.qc.date')}</span>
            <input className={qcField} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        </div>
        <label className="block"><span className={qcLabel}>{t('empleados.qc.typeLabel')}</span>
          <select className={qcField} value={type} onChange={(e) => setType(e.target.value as QcType)}>
            {QC_TYPES.map((x) => <option key={x} value={x}>{t(`empleados.qc.type.${x}`)}</option>)}
          </select></label>
        <div>
          <span className={qcLabel}>{t('empleados.qc.floorPlan')}</span>
          {plans.length > 0 && (
            <select className={`${qcField} mb-2`} value={planUrl} onChange={(e) => { setPlanUrl(e.target.value); setPlanFile(null); }}>
              <option value="">{t('empleados.qc.noPlan')}</option>
              {plans.map((u, k) => <option key={u} value={u}>{t('empleados.qc.projectPlan', { n: k + 1 })}</option>)}
            </select>
          )}
          <label htmlFor="qc-plan-input" className={`${qcBtnLight} cursor-pointer inline-flex items-center gap-1`}>
            <span className="material-symbols-outlined text-base">upload</span>{planFile ? planFile.name : t('empleados.qc.uploadPlan')}
          </label>
          <input id="qc-plan-input" data-testid="qc-plan-input" type="file" accept="image/*" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0] ?? null; setPlanFile(f); if (f) setPlanUrl(''); e.target.value = ''; }} />
        </div>
        <div>
          <span className={qcLabel}>{t('empleados.qc.rooms')}</span>
          <ul className="space-y-2">
            {rooms.map((r, k) => (
              <li key={r.id} className="flex gap-2">
                <input className={`${qcField} flex-1 min-w-0`} value={r.name} onChange={(e) => setRoom(k, { name: e.target.value })} />
                <select className={`${qcField.replace('w-full ', '')} w-32 shrink-0`} value={r.type} onChange={(e) => setRoom(k, { type: e.target.value as QcRoomType })}>
                  {QC_ROOM_TYPES.map((rt) => <option key={rt} value={rt}>{t(`empleados.qc.roomType.${rt}`)}</option>)}
                </select>
                <button type="button" aria-label={t('empleados.qc.removeRoom')} onClick={() => setRooms((rs) => rs.filter((_, j) => j !== k))}
                  className="px-2 text-primary/40 hover:text-red-600"><span className="material-symbols-outlined text-base">delete</span></button>
              </li>
            ))}
          </ul>
          <button type="button" className="mt-2 text-xs font-bold text-primary flex items-center gap-1"
            onClick={() => setRooms((rs) => [...rs, { id: `r${Date.now().toString(36)}`, name: '', type: 'all' }])}>
            <span className="material-symbols-outlined text-base">add</span>{t('empleados.qc.addRoom')}
          </button>
        </div>
        {err && <p className="text-red-600 text-sm" role="alert">{err}</p>}
        <div className="flex gap-3">
          <button type="button" className={`flex-1 ${qcBtnLight}`} onClick={onClose}>{t('empleados.qc.cancel')}</button>
          <AsyncButton className={`flex-1 ${qcBtn}`} onClick={save} data-testid="qc-inspection-save">{t('empleados.qc.create')}</AsyncButton>
        </div>
      </div>
    </QcModal>
  );
}
