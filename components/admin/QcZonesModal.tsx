/** Admin → QC → Zonas: estancias/zonas por proyecto y tipo de unidad (tabla qc_zones). Las inspecciones nuevas las usan
 * en lugar de las estancias por defecto. 'common' = zonas comunes (piscina, bar, recepción…), '*' = todas las unidades. */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { loadQcZones, type QcProject } from '../../lib/qcData';
import { zonesFor, QC_COMMON, QC_ROOM_TYPES, type QcRoomType, type QcZone } from '../../lib/qc';
import { qcUnitTypes, QC_FLOORS } from '../../lib/qcPlans';
import { writeFailed } from '../../lib/writeFailed';
import AsyncButton from '../AsyncButton';
import QcModal, { qcBtn, qcBtnText, qcChip, qcField, qcLabel } from '../qc/QcModal';

export default function QcZonesModal({ projects, onClose }: { projects: QcProject[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [unitType, setUnitType] = useState('*');
  const [zones, setZones] = useState<QcZone[]>([]);
  const [draft, setDraft] = useState({ name: '', type: 'all' as QcRoomType, floor: '' });
  const [err, setErr] = useState('');
  const reload = () => loadQcZones(projectId).then(setZones).catch((e) => setErr((e as Error).message));
  useEffect(() => { setZones([]); if (projectId) void reload(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const types = [...new Set(['*', ...qcUnitTypes(projectId), ...zones.map((z) => z.unit_type), QC_COMMON])];
  const label = (u: string) => (u === '*' ? t('admin.qc.zones.allUnits') : u === QC_COMMON ? t('empleados.qc.commonAreas') : u);
  const list = zones.filter((z) => z.unit_type === unitType);
  const shown = unitType === '*' || unitType === QC_COMMON ? list : zonesFor(zones, unitType);

  const add = async () => {
    setErr('');
    if (!draft.name.trim()) return;
    const { error } = await supabase.from('qc_zones').insert({
      project_id: projectId, unit_type: unitType, name: draft.name.trim(), type: draft.type, floor: draft.floor || null,
      sort: list.length ? Math.max(...list.map((z) => z.sort)) + 1 : 0,
    });
    if (error) { setErr(error.message); return; }
    setDraft((d) => ({ ...d, name: '' }));
    await reload();
  };
  const remove = async (id: string) => {
    setErr('');
    const res = await supabase.from('qc_zones').delete().eq('id', id).select('id');
    if (writeFailed(res)) setErr(res.error?.message || t('admin.common.actionFailed'));
    await reload();
  };

  return (
    <QcModal title={t('admin.qc.zones.title')} onClose={onClose} testId="qc-zones-modal" wide>
      <div className="space-y-4">
        <p className="text-[15px] text-gray-700">{t('admin.qc.zones.hint')}</p>
        <label className="block"><span className={qcLabel}>{t('empleados.qc.project')}</span>
          <select className={qcField} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        <div><span className={qcLabel}>{t('empleados.qc.unitType')}</span>
          <div className="flex flex-wrap gap-2">
            {types.map((u) => <button key={u} type="button" className={qcChip(unitType === u)} aria-pressed={unitType === u} onClick={() => setUnitType(u)}>{label(u)}</button>)}
          </div></div>
        {shown.length === 0
          ? <p className="text-[15px] text-gray-600 bg-gray-50 rounded-2xl px-4 py-3">{t('admin.qc.zones.empty')}</p>
          : (
            <ul className="divide-y divide-gray-100 bg-white rounded-2xl border border-gray-200" data-testid="qc-zones-list">
              {shown.map((z) => (
                <li key={z.id} className="flex items-center gap-3 px-4 py-2">
                  <span className="flex-1 min-w-0"><b className="text-primary">{z.name}</b>
                    <span className="block text-sm text-gray-600">{[t(`empleados.qc.roomType.${z.type}`), z.floor ? t(`empleados.qc.planFloor.${z.floor}`) : '', z.unit_type !== unitType ? label(z.unit_type) : ''].filter(Boolean).join(' · ')}</span></span>
                  {z.unit_type === unitType && (
                    <AsyncButton className="w-11 h-11 rounded-xl text-gray-500 hover:text-red-700 hover:bg-red-50 flex items-center justify-center" aria-label={t('empleados.qc.removeRoom')} onClick={() => remove(z.id)}>
                      <span translate="no" className="material-symbols-outlined">delete</span></AsyncButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        <div className="grid grid-cols-1 sm:grid-cols-[2fr_1.3fr_1.2fr_auto] gap-2 items-end">
          <label className="block"><span className={qcLabel}>{t('empleados.qc.roomName')}</span>
            <input className={qcField} value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} data-testid="qc-zone-name" /></label>
          <label className="block"><span className={qcLabel}>{t('empleados.qc.roomTypeLabel')}</span>
            <select className={qcField} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value as QcRoomType })}>
              {QC_ROOM_TYPES.map((rt) => <option key={rt} value={rt}>{t(`empleados.qc.roomType.${rt}`)}</option>)}
            </select></label>
          <label className="block"><span className={qcLabel}>{t('admin.qc.zones.floor')}</span>
            <select className={qcField} value={draft.floor} onChange={(e) => setDraft({ ...draft, floor: e.target.value })}>
              <option value="">—</option>
              {QC_FLOORS.map((f) => <option key={f} value={f}>{t(`empleados.qc.planFloor.${f}`)}</option>)}
            </select></label>
          <AsyncButton className={qcBtn} onClick={add} disabled={!draft.name.trim()} data-testid="qc-zone-add">
            <span translate="no" className="material-symbols-outlined">add</span>{t('empleados.qc.addRoom')}</AsyncButton>
        </div>
        {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}
        <button type="button" className={qcBtnText} onClick={onClose}>{t('empleados.qc.done')}</button>
      </div>
    </QcModal>
  );
}
