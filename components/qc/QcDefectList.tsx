/** Lista de defectos con filtros en cliente (estado, estancia, prioridad, categoría, asignado). Se usa también en el admin. */
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QC_CATEGORIES, QC_PRIORITY_COLOR, QC_PRIORITY_ORDER, QC_STATUSES, QC_STATUS_COLOR, type QcDefect } from '../../lib/qc';

interface Props {
  defects: QcDefect[];
  num: Map<string, number>;
  onOpen: (d: QcDefect) => void;
}

const sel = 'px-2 py-1.5 bg-white rounded-lg text-xs border border-primary/15 text-primary min-w-0';

export default function QcDefectList({ defects, num, onOpen }: Props) {
  const { t } = useTranslation();
  const [fl, setFl] = useState({ status: '', room: '', priority: '', category: '', assignee: '' });
  const set = (k: keyof typeof fl, v: string) => setFl((s) => ({ ...s, [k]: v }));
  const rooms = useMemo(() => [...new Set(defects.map((d) => d.room || ''))].filter(Boolean).sort(), [defects]);
  const assignees = useMemo(() => [...new Set(defects.map((d) => d.assignee_name || ''))].filter(Boolean).sort(), [defects]);
  const shown = defects.filter((d) =>
    (!fl.status || d.status === fl.status) && (!fl.room || d.room === fl.room) && (!fl.priority || d.priority === fl.priority)
    && (!fl.category || d.category === fl.category) && (!fl.assignee || d.assignee_name === fl.assignee));

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-3">
        <select className={sel} value={fl.status} onChange={(e) => set('status', e.target.value)} aria-label={t('empleados.qc.statusLabel')} data-testid="qc-filter-status">
          <option value="">{t('empleados.qc.statusLabel')}: {t('empleados.qc.all')}</option>
          {QC_STATUSES.map((s) => <option key={s} value={s}>{t(`empleados.qc.status.${s}`)}</option>)}
        </select>
        <select className={sel} value={fl.room} onChange={(e) => set('room', e.target.value)} aria-label={t('empleados.qc.room')}>
          <option value="">{t('empleados.qc.room')}: {t('empleados.qc.all')}</option>
          {rooms.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <select className={sel} value={fl.priority} onChange={(e) => set('priority', e.target.value)} aria-label={t('empleados.qc.priorityLabel')}>
          <option value="">{t('empleados.qc.priorityLabel')}: {t('empleados.qc.all')}</option>
          {QC_PRIORITY_ORDER.map((p) => <option key={p} value={p}>{t(`empleados.qc.priority.${p}`)}</option>)}
        </select>
        <select className={sel} value={fl.category} onChange={(e) => set('category', e.target.value)} aria-label={t('empleados.qc.category')}>
          <option value="">{t('empleados.qc.category')}: {t('empleados.qc.all')}</option>
          {QC_CATEGORIES.map((c) => <option key={c} value={c}>{t(`empleados.qc.cat.${c}`)}</option>)}
        </select>
        <select className={sel} value={fl.assignee} onChange={(e) => set('assignee', e.target.value)} aria-label={t('empleados.qc.assignee')}>
          <option value="">{t('empleados.qc.assignee')}: {t('empleados.qc.all')}</option>
          {assignees.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-primary/50 text-center py-8">{t('empleados.qc.noDefects')}</p>
      ) : (
        <ul className="space-y-2" data-testid="qc-defect-list">
          {shown.map((d) => (
            <li key={d.id}>
              <button type="button" onClick={() => onOpen(d)} data-testid="qc-defect-row"
                className="w-full text-left bg-white rounded-2xl p-3 border border-primary/5 shadow-sm hover:border-primary/25 transition flex items-start gap-3">
                <span className="w-7 h-7 shrink-0 rounded-full text-white text-[11px] font-black flex items-center justify-center" style={{ background: QC_STATUS_COLOR[d.status].pin }}>{num.get(d.id)}</span>
                <span className="flex-1 min-w-0">
                  <span className="block font-bold text-sm text-primary truncate">{d.title}</span>
                  <span className="block text-[11px] text-primary/50 truncate">{[d.room, t(`empleados.qc.cat.${d.category}`), d.assignee_name].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="flex flex-col items-end gap-1 shrink-0">
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${QC_STATUS_COLOR[d.status].chip}`}>{t(`empleados.qc.status.${d.status}`)}</span>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${QC_PRIORITY_COLOR[d.priority]}`}>{t(`empleados.qc.priority.${d.priority}`)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
