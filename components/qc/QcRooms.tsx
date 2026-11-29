/** Checklist por estancia: OK / N/A / ✗ (✗ abre el formulario de defecto pre-rellenado). */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { checklistFor, QC_ROOM_TYPES, QC_STATUS_COLOR, type QcDefect, type QcInspection, type QcRoom, type QcRoomType } from '../../lib/qc';
import AsyncButton from '../AsyncButton';
import { qcBtn, qcField } from './QcModal';

interface Props {
  inspection: QcInspection;
  defects: QcDefect[];
  onFail: (room: QcRoom, itemKey: string, category: string) => void;
  onOpenDefect: (d: QcDefect) => void;
  onChanged: () => void | Promise<void>;
}

export default function QcRooms({ inspection, defects, onFail, onOpenDefect, onChanged }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(inspection.rooms[0]?.id ?? null);
  const [err, setErr] = useState('');
  const [newRoom, setNewRoom] = useState<{ name: string; type: QcRoomType }>({ name: '', type: 'all' });
  const byId = new Map(defects.map((d) => [d.id, d]));

  const save = async (patch: Partial<Pick<QcInspection, 'rooms'>>) => {
    setErr('');
    const { error } = await supabase.from('qc_inspections').update(patch).eq('id', inspection.id);
    if (error) { setErr(t('empleados.qc.err.generic')); return; }
    await onChanged();
  };
  // Merge en servidor (qc_check_set): dos toques rápidos no se pisan.
  const mark = async (key: string, v: 'ok' | 'na') => {
    setErr('');
    const { error } = await supabase.rpc('qc_check_set', { p_id: inspection.id, p_key: key, p_val: inspection.checklist[key] === v ? null : v });
    if (error) { setErr(t('empleados.qc.err.generic')); return; }
    await onChanged();
  };
  const addRoom = async () => {
    if (!newRoom.name.trim()) return;
    const room: QcRoom = { id: `r${Date.now().toString(36)}`, name: newRoom.name.trim(), type: newRoom.type };
    await save({ rooms: [...inspection.rooms, room] });
    setNewRoom({ name: '', type: 'all' });
    setOpen(room.id);
  };

  return (
    <div className="space-y-2">
      {err && <p className="text-red-600 text-sm" role="alert">{err}</p>}
      {inspection.rooms.map((room) => {
        const items = checklistFor(room.type);
        const done = items.filter((it) => inspection.checklist[`${room.id}:${it.key}`]).length;
        const isOpen = open === room.id;
        return (
          <section key={room.id} className="bg-white rounded-2xl border border-primary/5 shadow-sm overflow-hidden">
            <button type="button" onClick={() => setOpen(isOpen ? null : room.id)} aria-expanded={isOpen}
              className="w-full flex items-center justify-between px-4 py-3 text-left">
              <span className="font-bold text-sm text-primary">{room.name} <span className="text-primary/40 font-medium">· {t(`empleados.qc.roomType.${room.type}`)}</span></span>
              <span className="flex items-center gap-2 text-xs text-primary/50">{done}/{items.length}
                <span className="material-symbols-outlined text-base">{isOpen ? 'expand_less' : 'expand_more'}</span></span>
            </button>
            {isOpen && (
              <ul className="border-t border-primary/5 divide-y divide-primary/5">
                {items.map((it) => {
                  const key = `${room.id}:${it.key}`;
                  const v = inspection.checklist[key];
                  const defect = v && v !== 'ok' && v !== 'na' ? byId.get(v) : undefined;
                  const b = (on: boolean, color: string) => `min-w-[2.5rem] px-2 h-9 rounded-lg text-xs font-black border transition ${on ? color : 'bg-white border-primary/15 text-primary/50'}`;
                  return (
                    <li key={it.key} className="px-4 py-2.5 flex items-center gap-2" data-testid={`qc-check-${it.key}`}>
                      <span className="flex-1 text-sm text-primary/80 min-w-0">{t(`empleados.qc.check.${it.key}`)}
                        {defect && (
                          <button type="button" onClick={() => onOpenDefect(defect)} className="block text-[11px] font-bold mt-0.5 truncate max-w-full text-left" style={{ color: QC_STATUS_COLOR[defect.status].pin }}>
                            ✗ {defect.title} · {t(`empleados.qc.status.${defect.status}`)}
                          </button>
                        )}
                      </span>
                      <AsyncButton className={b(v === 'ok', 'bg-green-600 border-green-600 text-white')} onClick={() => mark(key, 'ok')} aria-label="OK">OK</AsyncButton>
                      <AsyncButton className={b(v === 'na', 'bg-gray-500 border-gray-500 text-white')} onClick={() => mark(key, 'na')} aria-label="N/A">N/A</AsyncButton>
                      <button type="button" className={b(!!defect, 'bg-red-600 border-red-600 text-white')} data-testid="qc-check-fail"
                        onClick={() => (defect ? onOpenDefect(defect) : onFail(room, it.key, it.category))} aria-label={t('empleados.qc.fail')}>✗</button>
                    </li>
                  );
                })}
                {items.length === 0 && <li className="px-4 py-3 text-xs text-primary/40">—</li>}
              </ul>
            )}
          </section>
        );
      })}
      <div className="bg-white/60 rounded-2xl border border-dashed border-primary/20 p-3 flex flex-wrap gap-2">
        <input className={`${qcField} flex-1 min-w-[140px]`} placeholder={t('empleados.qc.roomName')} value={newRoom.name}
          onChange={(e) => setNewRoom((s) => ({ ...s, name: e.target.value }))} />
        <select className={`${qcField.replace('w-full ', '')} w-auto`} value={newRoom.type} onChange={(e) => setNewRoom((s) => ({ ...s, type: e.target.value as QcRoomType }))}>
          {QC_ROOM_TYPES.map((rt) => <option key={rt} value={rt}>{t(`empleados.qc.roomType.${rt}`)}</option>)}
        </select>
        <AsyncButton className={qcBtn} onClick={addRoom} disabled={!newRoom.name.trim()}>{t('empleados.qc.addRoom')}</AsyncButton>
      </div>
    </div>
  );
}
