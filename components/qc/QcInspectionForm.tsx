/** Mulai inspeksi: proyek → tipe unit (o zonas comunes) → unit → contratista → jenis inspeksi. Se adjuntan TODAS las plantas
 * del tipo (denah asli) y las estancias salen de las zonas del proyecto (qc_zones) o, si no hay, del tipo de unidad.
 * "Unggah denah sendiri" (para la planta elegida) y "Ubah ruangan" quedan como enlaces secundarios. */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { defaultRoomsFor, zonesFor, QC_COMMON, QC_COMMON_ROOMS, QC_ROOM_TYPES, QC_TYPES, type QcRoom, type QcRoomType, type QcType, type QcZone } from '../../lib/qc';
import { loadQcContractors, loadQcZones, signQcPaths, uploadQcImage, type QcContractor, type QcProject } from '../../lib/qcData';
import { floorRank, qcPlansFor, qcUnitTypes } from '../../lib/qcPlans';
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

/** Planta que se previsualiza por defecto: la primera del tipo elegido. */
const defaultPlan = (projectId: string, unitType: string) => qcPlansFor(projectId, unitType)[0]?.path ?? '';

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
  const [zones, setZones] = useState<QcZone[]>([]);
  const [contractors, setContractors] = useState<QcContractor[]>([]);
  const [contractor, setContractor] = useState('');
  // Estancias: zonas configuradas del proyecto si las hay; si no, por defecto del tipo (o de zonas comunes).
  const roomsFor = (ut: string, zs: QcZone[] = zones): QcRoom[] => {
    const conf = zonesFor(zs, ut);
    if (conf.length) return conf.map((z, k) => ({ id: `r${k + 1}`, name: z.name, type: z.type, floor: z.floor }));
    const base = ut === QC_COMMON ? QC_COMMON_ROOMS : defaultRoomsFor(ut);
    return base.map((r, k) => ({
      id: `r${k + 1}`, type: r.type,
      name: 'n' in r && r.n ? t(`empleados.qc.roomDefault.${r.key}N`, { n: r.n }) : t(`empleados.qc.roomDefault.${r.key}`),
    }));
  };
  const [rooms, setRooms] = useState<QcRoom[]>(() => roomsFor(qcUnitTypes(first)[0] ?? '', []));
  const [editRooms, setEditRooms] = useState(false);
  const [err, setErr] = useState('');
  // Tipos con plano + tipos que solo existen como zonas configuradas + zonas comunes (siempre disponible).
  const unitTypes = [...new Set([...qcUnitTypes(projectId), ...zones.map((z) => z.unit_type).filter((u) => u !== '*' && u !== QC_COMMON), QC_COMMON])];
  const floors = qcPlansFor(projectId, unitType);
  const pickProject = (id: string) => {
    const ut = qcUnitTypes(id)[0] ?? '';
    setProjectId(id); setUnitType(ut); setPlanUrl(defaultPlan(id, ut)); setPlanFile(null); setZones([]); setRooms(roomsFor(ut, []));
  };
  const pickType = (ut: string) => { setUnitType(ut); setPlanUrl(defaultPlan(projectId, ut)); setPlanFile(null); setRooms(roomsFor(ut)); };

  useEffect(() => { // zonas configuradas del proyecto → estancias (si el usuario aún no las ha editado)
    let live = true;
    loadQcZones(projectId).then((zs) => { if (!live) return; setZones(zs); if (!editRooms && zs.length) setRooms(roomsFor(unitType, zs)); }).catch(() => {});
    return () => { live = false; };
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadQcContractors().then(setContractors).catch(() => {}); }, []);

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
    const plans = floors;
    const wa = contractors.find((c) => c.name === contractor.trim())?.whatsapp || null;
    const { data, error } = await supabase.from('qc_inspections')
      .insert({ project_id: projectId, unit_label: unit.trim(), type, inspection_date: date, rooms: clean,
        floor_plans: plans, floor_plan: plans[0]?.path ?? null, contractor_name: contractor.trim() || null, contractor_wa: wa })
      .select('id').single();
    if (error || !data) { setErr(t('empleados.qc.err.generic')); return; }
    if (planFile) {
      try {
        const path = await uploadQcImage(planFile, data.id, 'plan');
        const floor = floors.find((p) => p.path === planUrl)?.floor ?? 'gf'; // el plano propio sustituye a la planta elegida
        const next = [...floors.filter((p) => p.floor !== floor), { floor, path }].sort((a, b) => floorRank(a.floor) - floorRank(b.floor));
        const { error: e2 } = await supabase.from('qc_inspections').update({ floor_plan: next[0].path, floor_plans: next }).eq('id', data.id);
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

        <div><span className={qcLabel}>{t('empleados.qc.unitType')}</span>
          <div className="flex flex-wrap gap-2" data-testid="qc-unit-type">
            {unitTypes.map((u) => <button key={u} type="button" className={qcChip(unitType === u)} aria-pressed={unitType === u} onClick={() => pickType(u)}>
              {u === QC_COMMON ? t('empleados.qc.commonAreas') : u}</button>)}
          </div></div>

        <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-4">
          <label className="block"><span className={qcLabel}>{t('empleados.qc.unit')}</span>
            <input className={qcField} value={unit} maxLength={60} placeholder="DS-03" list="qc-known-units" autoCapitalize="characters"
              onChange={(e) => setUnit(e.target.value)} data-testid="qc-unit" />
            <datalist id="qc-known-units">{(knownUnits[projectId] ?? []).map((u) => <option key={u} value={u} />)}</datalist></label>
          <label className="block"><span className={qcLabel}>{t('empleados.qc.date')}</span>
            <input className={qcField} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        </div>

        <label className="block"><span className={qcLabel}>{t('empleados.qc.contractor')}</span>
          <input className={qcField} value={contractor} maxLength={120} list="qc-contractors" onChange={(e) => setContractor(e.target.value)} data-testid="qc-contractor" />
          <datalist id="qc-contractors">{contractors.map((c) => <option key={c.id} value={c.name}>{c.category ?? ''}</option>)}</datalist></label>

        <div><span className={qcLabel}>{t('empleados.qc.typeLabel')}</span>
          <div className="grid grid-cols-2 gap-2">
            {QC_TYPES.map((x) => <button key={x} type="button" className={`${qcChip(type === x)} rounded-2xl`} aria-pressed={type === x} onClick={() => setType(x)}>{t(`empleados.qc.type.${x}`)}</button>)}
          </div></div>

        <div>
          <span className={qcLabel}>{t('empleados.qc.floorPlan')}</span>
          {floors.length > 1 && (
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
            <span translate="no" className="material-symbols-outlined text-lg">upload</span>{planFile ? planFile.name : t('empleados.qc.uploadOwnPlan')}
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
                    <span translate="no" className="material-symbols-outlined">delete</span></button>
                </li>
              ))}
              <li><button type="button" className={qcBtnText}
                onClick={() => setRooms((rs) => [...rs, { id: `r${Date.now().toString(36)}`, name: '', type: 'all' }])}>
                <span translate="no" className="material-symbols-outlined text-lg">add</span>{t('empleados.qc.addRoom')}
              </button></li>
            </ul>
          )}
        </div>
        {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}
      </div>
    </QcModal>
  );
}
