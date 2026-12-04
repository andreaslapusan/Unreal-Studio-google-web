/** Checklist por ruangan: OK / T/A / Masalah (Masalah abre la temuan pre-rellenada), "Semua OK" por ruangan y barra de progreso. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { checklistFor, QC_ROOM_TYPES, QC_STATUS_COLOR, type QcDefect, type QcInspection, type QcRoom, type QcRoomType } from '../../lib/qc';
import AsyncButton from '../AsyncButton';
import { QcCheckBar } from './QcCounts';
import { qcBtn, qcBtnLight, qcBtnText, qcChip, qcField, qcLabel } from './QcModal';

interface Props {
  inspection: QcInspection;
  defects: QcDefect[];
  num: Map<string, number>;
  onFail: (room: QcRoom, itemKey: string, category: string) => void;
  onOpenDefect: (d: QcDefect) => void;
  onChanged: () => void | Promise<void>;
}

const seg = (on: boolean, color: string) =>
  `h-12 rounded-xl text-[15px] font-semibold border transition active:scale-[.97] ${on ? color : 'bg-white border-gray-300 text-gray-700 hover:border-primary/50'}`;

export default function QcRooms({ inspection, defects, num, onFail, onOpenDefect, onChanged }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(() =>
    inspection.rooms.find((r) => checklistFor(r.type).some((it) => !inspection.checklist[`${r.id}:${it.key}`]))?.id ?? inspection.rooms[0]?.id ?? null);
  const [err, setErr] = useState('');
  const [adding, setAdding] = useState(false);
  const [newRoom, setNewRoom] = useState<{ name: string; type: QcRoomType }>({ name: '', type: 'all' });
  const byId = new Map(defects.map((d) => [d.id, d]));

  const save = async (patch: Partial<Pick<QcInspection, 'rooms'>>) => {
    setErr('');
    const { error } = await supabase.from('qc_inspections').update(patch).eq('id', inspection.id);
    if (error) { setErr(t('empleados.qc.err.generic')); return false; }
    await onChanged();
    return true;
  };
  // Merge en servidor (qc_check_set): dos toques rápidos no se pisan.
  const setKey = (key: string, val: string | null) => supabase.rpc('qc_check_set', { p_id: inspection.id, p_key: key, p_val: val });
  const mark = async (key: string, v: 'ok' | 'na') => {
    setErr('');
    const { error } = await setKey(key, inspection.checklist[key] === v ? null : v);
    if (error) { setErr(t('empleados.qc.err.generic')); return; }
    await onChanged();
  };
  const allOk = async (room: QcRoom) => {
    setErr('');
    for (const it of checklistFor(room.type)) {
      const key = `${room.id}:${it.key}`;
      if (inspection.checklist[key]) continue; // no pisa T/A ni temuan
      const { error } = await setKey(key, 'ok');
      if (error) { setErr(t('empleados.qc.err.generic')); break; }
    }
    await onChanged();
  };
  const addRoom = async () => {
    if (!newRoom.name.trim()) return;
    const room: QcRoom = { id: `r${Date.now().toString(36)}`, name: newRoom.name.trim(), type: newRoom.type };
    if (await save({ rooms: [...inspection.rooms, room] })) { setNewRoom({ name: '', type: 'all' }); setAdding(false); setOpen(room.id); }
  };

  return (
    <div className="space-y-3">
      {err && <p className="text-red-700 text-[15px]" role="alert">{err}</p>}
      {inspection.rooms.map((room) => {
        const items = checklistFor(room.type);
        const done = items.filter((it) => inspection.checklist[`${room.id}:${it.key}`]).length;
        const issues = items.filter((it) => { const v = inspection.checklist[`${room.id}:${it.key}`]; return v && v !== 'ok' && v !== 'na'; }).length;
        const isOpen = open === room.id;
        const typeLabel = t(`empleados.qc.roomType.${room.type}`);
        const [tl, nl] = [typeLabel.toLowerCase(), room.name.toLowerCase()];
        const showType = room.type !== 'all' && !nl.startsWith(tl) && !tl.startsWith(nl); // "Instalasi" · "Instalasi (MEP)" no se repite
        return (
          <section key={room.id} className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden" data-testid="qc-room">
            <button type="button" onClick={() => setOpen(isOpen ? null : room.id)} aria-expanded={isOpen}
              className="w-full px-4 pt-3.5 pb-3 text-left">
              <span className="flex items-center gap-2">
                <span className="flex-1 min-w-0 font-semibold text-[17px] text-primary truncate">{room.name}
                  {showType && <span className="text-gray-500 font-normal text-[15px]"> · {typeLabel}</span>}</span>
                {issues > 0 && <span className="shrink-0 px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-sm font-semibold">{t('empleados.qc.issuesCount', { count: issues })}</span>}
                {done === items.length && items.length > 0 && !issues && <span translate="no" className="material-symbols-outlined text-green-700 shrink-0" aria-label={t('empleados.qc.allClear')}>check_circle</span>}
                <span translate="no" className="material-symbols-outlined text-gray-500 shrink-0">{isOpen ? 'expand_less' : 'expand_more'}</span>
              </span>
              <span className="block mt-2"><QcCheckBar done={done} total={items.length} compact /></span>
            </button>
            {isOpen && (
              <div className="border-t border-gray-100">
                {done < items.length && (
                  <div className="px-4 pt-3">
                    <AsyncButton className={`${qcBtnLight} w-full`} onClick={() => allOk(room)} data-testid="qc-room-all-ok">
                      <span translate="no" className="material-symbols-outlined">done_all</span>{t('empleados.qc.allOk')}
                    </AsyncButton>
                  </div>
                )}
                <ul className="divide-y divide-gray-100">
                  {items.map((it) => {
                    const key = `${room.id}:${it.key}`;
                    const v = inspection.checklist[key];
                    const defect = v && v !== 'ok' && v !== 'na' ? byId.get(v) : undefined;
                    const title = t(`empleados.qc.checkTitle.${it.key}`);
                    const full = t(`empleados.qc.check.${it.key}`);
                    const hint = full.toLowerCase().startsWith(title.toLowerCase()) ? full.slice(title.length).replace(/^[\s:–-]+/, '') : full;
                    return (
                      <li key={it.key} className="px-4 py-3" data-testid={`qc-check-${it.key}`}>
                        <p className="text-[15px] text-primary leading-snug"><b className="font-semibold">{title}</b>{hint && <span className="text-gray-600"> – {hint}</span>}</p>
                        {defect && (
                          <button type="button" onClick={() => onOpenDefect(defect)} className="mt-1 inline-flex items-center gap-1 min-h-[36px] text-[15px] font-semibold underline-offset-4 hover:underline" style={{ color: QC_STATUS_COLOR[defect.status].pin }}>
                            <span translate="no" className="material-symbols-outlined text-lg">report</span>
                            {t('empleados.qc.defectN', { n: num.get(defect.id) })} · {t(`empleados.qc.status.${defect.status}`)}
                          </button>
                        )}
                        <div className="grid grid-cols-3 gap-2 mt-2">
                          <AsyncButton className={seg(v === 'ok', 'bg-green-600 border-green-600 text-white')} onClick={() => mark(key, 'ok')} aria-pressed={v === 'ok'} data-testid="qc-mark-ok">{t('empleados.qc.mark.ok')}</AsyncButton>
                          <AsyncButton className={seg(v === 'na', 'bg-gray-600 border-gray-600 text-white')} onClick={() => mark(key, 'na')} aria-pressed={v === 'na'} data-testid="qc-mark-na">{t('empleados.qc.mark.na')}</AsyncButton>
                          <button type="button" className={seg(!!defect, 'bg-red-600 border-red-600 text-white')} data-testid="qc-check-fail" aria-pressed={!!defect}
                            onClick={() => (defect ? onOpenDefect(defect) : onFail(room, it.key, it.category))}>{t('empleados.qc.mark.fail')}</button>
                        </div>
                      </li>
                    );
                  })}
                  {items.length === 0 && <li className="px-4 py-3 text-[15px] text-gray-500">{t('empleados.qc.noChecklist')}</li>}
                </ul>
              </div>
            )}
          </section>
        );
      })}
      {!adding ? (
        <button type="button" className={qcBtnText} onClick={() => setAdding(true)} data-testid="qc-add-room">
          <span translate="no" className="material-symbols-outlined text-lg">add</span>{t('empleados.qc.addRoom')}
        </button>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-3">
          <label className="block"><span className={qcLabel}>{t('empleados.qc.roomName')}</span>
            <input className={qcField} autoFocus value={newRoom.name} onChange={(e) => setNewRoom((s) => ({ ...s, name: e.target.value }))} /></label>
          <div><span className={qcLabel}>{t('empleados.qc.roomTypeLabel')}</span>
            <div className="flex flex-wrap gap-2">
              {QC_ROOM_TYPES.map((rt) => <button key={rt} type="button" className={qcChip(newRoom.type === rt)} aria-pressed={newRoom.type === rt} onClick={() => setNewRoom((s) => ({ ...s, type: rt }))}>{t(`empleados.qc.roomType.${rt}`)}</button>)}
            </div></div>
          <div className="flex items-center gap-3">
            <button type="button" className={qcBtnText} onClick={() => setAdding(false)}>{t('empleados.qc.cancel')}</button>
            <AsyncButton className={`flex-1 ${qcBtn}`} onClick={addRoom} disabled={!newRoom.name.trim()}>{t('empleados.qc.addRoom')}</AsyncButton>
          </div>
        </div>
      )}
    </div>
  );
}
