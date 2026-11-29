/** Mulai inspeksi: proyek → tipe unit → unit → jenis inspeksi. Denah asli y ruangan salen solos del tipo de unidad;
 * "Unggah denah sendiri" y "Ubah ruangan" quedan como enlaces secundarios. */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { defaultRoomsFor, QC_ROOM_TYPES, QC_TYPES, type QcRoom, type QcRoomType, type QcType } from '../../lib/qc';
import { signQcPaths, uploadQcImage, type QcProject } from '../../lib/qcData';
import { qcPlanTemplates, qcUnitTypes } from '../../lib/qcPlans';
import { baliToday } from '../../lib/timezone';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnText, qcChip, qcField, qcLabel } from './QcModal';

interface Props {
  projects: QcProject[];
  initialProject?: string;
  /** Unidades ya inspeccionadas por proyecto (sugerencias del campo Unit). */
  knownUnits?: Record<string, string[]>;
  onClose: () => void;
  onCreated: (id: string, planFailed?: boolean) => void;
}

/** Denah asli por defecto: planta baja del tipo elegido (o el primero del proyecto). */
const defaultPlan = (projectId: string, unitType: string) => {
  const tpl = qcPlanTemplates(projectId);
  return (tpl.find((p) => p.unitType === unitType && p.floor === 'gf') ?? tpl.find((p) => p.unitType === unitType) ?? tpl[0])?.path ?? '';
};

export default function QcInspectionForm({ projects, initialProject, knownUnits = {}, onClose, onCreated }: Props) {
  const { t } = useTranslation();
  const first = projects.find((p) => p.id === initialProject)?.id ?? projects[0]?.id ?? '';
  const [projectId, setProjectId] = useState(first);
  const [unitType, setUnitType] = useState(() => qcUnitTypes(first)[0] ?? '');
  const [unit, setUnit] = useState('');
  const [type, setType] = useState<QcType>('pre_delivery');
  const [date, setDate] = useState(baliToday());
  const [planUrl, setPlanUrl] = useState(() => defaultPlan(first, qcUnitTypes(first)[0] ?? ''));
  const [planPreview, setPlanPreview] = useState('');
  const [planFile, setPlanFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState('');
  const roomsFor = (ut: string): QcRoom[] => defaultRoomsFor(ut).map((r, k) => ({
    id: `r${k + 1}`, type: r.type,
    name: r.n ? t(`empleados.qc.roomDefault.${r.key}N`, { n: r.n }) : t(`empleados.qc.roomDefault.${r.key}`),
  }));
  const [rooms, setRooms] = useState<QcRoom[]>(() => roomsFor(qcUnitTypes(first)[0] ?? ''));
  const [editRooms, setEditRooms] = useState(false);
  const [err, setErr] = useState('');
  const unitTypes = qcUnitTypes(projectId);
  const floors = qcPlanTemplates(projectId).filter((p) => p.floor === 'site' || !unitType || p.unitType === unitType);
  const pickProject = (id: string) => {
    const ut = qcUnitTypes(id)[0] ?? '';
    setProjectId(id); setUnitType(ut); setPlanUrl(defaultPlan(id, ut)); setPlanFile(null); setRooms(roomsFor(ut));
  };
  const pickType = (ut: string) => { setUnitType(ut); setPlanUrl(defaultPlan(projectId, ut)); setPlanFile(null); setRooms(roomsFor(ut)); };

  useEffect(() => { // miniatura del denah elegido (rutas privadas → URL firmada)
    let live = true;
    setPlanPreview('');
    if (planUrl) signQcPaths([planUrl]).then((u) => { if (live) setPlanPreview(u[planUrl] ?? ''); }).catch(() => {});
    return () => { live = false; };
  }, [planUrl]);
  useEffect(() => {
    if (!planFile) { setFilePreview(''); return undefined; }
    const u = URL.createObjectURL(planFile); setFilePreview(u);
    return () => URL.revokeObjectURL(u);
  }, [planFile]);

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
        // la inspección ya existe; la pestaña Denah avisa y deja subirlo otra vez
        console.warn('qc plan upload', (e as Error).message);
        onCreated(data.id as string, true);
        return;
      }
    }
    onCreated(data.id as string);
  };

  const preview = filePreview || planPreview;
  return (
    <QcModal title={t('empleados.qc.newInspection')} onClose={onClose} testId="qc-inspection-form"
      footer={<>
        <button type="button" className={qcBtnText} onClick={onClose}>{t('empleados.qc.cancel')}</button>
        <AsyncButton className={`flex-1 ${qcBtn}`} onClick={save} data-testid="qc-inspection-save">{t('empleados.qc.create')}</AsyncButton>
      </>}>
      <div className="space-y-5">
        <label className="block"><span className={qcLabel}>{t('empleados.qc.project')}</span>
          <select className={qcField} value={projectId} onChange={(e) => pickProject(e.target.value)} data-testid="qc-project">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>

        {unitTypes.length > 1 && (
          <div><span className={qcLabel}>{t('empleados.qc.unitType')}</span>
            <div className="flex flex-wrap gap-2" data-testid="qc-unit-type">
              {unitTypes.map((u) => <button key={u} type="button" className={qcChip(unitType === u)} aria-pressed={unitType === u} onClick={() => pickType(u)}>{u}</button>)}
            </div></div>
        )}

        <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-4">
          <label className="block"><span className={qcLabel}>{t('empleados.qc.unit')}</span>
            <input className={qcField} value={unit} maxLength={60} placeholder="DS-03" list="qc-known-units" autoCapitalize="characters"
              onChange={(e) => setUnit(e.target.value)} data-testid="qc-unit" />
            <datalist id="qc-known-units">{(knownUnits[projectId] ?? []).map((u) => <option key={u} value={u} />)}</datalist></label>
          <label className="block"><span className={qcLabel}>{t('empleados.qc.date')}</span>
            <input className={qcField} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        </div>

        <div><span className={qcLabel}>{t('empleados.qc.typeLabel')}</span>
          <div className="grid grid-cols-2 gap-2">
            {QC_TYPES.map((x) => <button key={x} type="button" className={`${qcChip(type === x)} rounded-2xl`} aria-pressed={type === x} onClick={() => setType(x)}>{t(`empleados.qc.type.${x}`)}</button>)}
          </div></div>

        <div>
          <span className={qcLabel}>{t('empleados.qc.floorPlan')}</span>
          {floors.length > 1 && !planFile && (
            <div className="flex flex-wrap gap-2 mb-2" data-testid="qc-plan-select">
              {floors.map((p) => (
                <button key={p.path} type="button" className={qcChip(planUrl === p.path)} aria-pressed={planUrl === p.path} onClick={() => setPlanUrl(p.path)}>
                  {t(`empleados.qc.planFloor.${p.floor}`)}
                </button>
              ))}
            </div>
          )}
          {preview ? (
            <img src={preview} alt={t('empleados.qc.floorPlan')} className="w-full h-52 object-contain bg-white border border-gray-200 rounded-2xl" data-testid="qc-plan-preview" />
          ) : (
            <p className="text-[15px] text-gray-600 bg-gray-50 rounded-2xl px-4 py-3">{planUrl ? t('empleados.qc.loadingPlan') : t('empleados.qc.noPlanForProject')}</p>
          )}
          <label htmlFor="qc-plan-input" className={`${qcBtnText} cursor-pointer mt-1`}>
            <span className="material-symbols-outlined text-lg">upload</span>{planFile ? planFile.name : t('empleados.qc.uploadOwnPlan')}
          </label>
          <input id="qc-plan-input" data-testid="qc-plan-input" type="file" accept="image/*" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0] ?? null; setPlanFile(f); e.target.value = ''; }} />
        </div>

        <div>
          <div className="flex items-center justify-between">
            <span className={qcLabel}>{t('empleados.qc.roomsCount', { count: rooms.length })}</span>
            <button type="button" className={qcBtnText} onClick={() => setEditRooms((v) => !v)} aria-expanded={editRooms} data-testid="qc-edit-rooms">
              {editRooms ? t('empleados.qc.done') : t('empleados.qc.edit')}</button>
          </div>
          {!editRooms ? (
            <p className="text-[15px] text-gray-700 leading-relaxed">{rooms.map((r) => r.name).join(' · ')}</p>
          ) : (
            <ul className="space-y-2">
              {rooms.map((r, k) => (
                <li key={r.id} className="flex flex-wrap gap-2 bg-gray-50 rounded-2xl p-2">
                  <input className={`${qcField} flex-1 min-w-[150px]`} value={r.name} aria-label={t('empleados.qc.roomName')} onChange={(e) => setRoom(k, { name: e.target.value })} />
                  <select className={`${qcField} flex-1 min-w-[130px]`} value={r.type} aria-label={t('empleados.qc.roomTypeLabel')} onChange={(e) => setRoom(k, { type: e.target.value as QcRoomType })}>
                    {QC_ROOM_TYPES.map((rt) => <option key={rt} value={rt}>{t(`empleados.qc.roomType.${rt}`)}</option>)}
                  </select>
                  <button type="button" aria-label={t('empleados.qc.removeRoom')} onClick={() => setRooms((rs) => rs.filter((_, j) => j !== k))}
                    className="w-12 h-12 shrink-0 rounded-xl text-gray-500 hover:text-red-700 hover:bg-red-50 flex items-center justify-center">
                    <span className="material-symbols-outlined">delete</span></button>
                </li>
              ))}
              <li><button type="button" className={qcBtnText}
                onClick={() => setRooms((rs) => [...rs, { id: `r${Date.now().toString(36)}`, name: '', type: 'all' }])}>
                <span className="material-symbols-outlined text-lg">add</span>{t('empleados.qc.addRoom')}
              </button></li>
            </ul>
          )}
        </div>
        {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}
      </div>
    </QcModal>
  );
}
