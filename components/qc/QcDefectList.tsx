/** Lista de temuan: chips de estado (Terbuka / Sudah diperbaiki / Terverifikasi / Semua) + "Filter" (ruangan, kategori,
 * mandor, prioritas). Tarjeta: foto, título, "ruangan · kategori · mandor", estado. Se usa también en el admin. */
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isOverdue, qcDate, QC_CATEGORIES, QC_PRIORITY_COLOR, QC_PRIORITY_ORDER, QC_STATUS_COLOR, QC_STATUS_GROUPS, type QcDefect } from '../../lib/qc';
import { baliToday } from '../../lib/timezone';
import { qcChip, qcField, qcLabel } from './QcModal';

interface Props {
  defects: QcDefect[];
  num: Map<string, number>;
  urls?: Record<string, string>;
  onOpen: (d: QcDefect) => void;
}

type Group = keyof typeof QC_STATUS_GROUPS | '';
const GROUPS: Group[] = ['open', 'fixed', 'verified', ''];

export default function QcDefectList({ defects, num, urls = {}, onOpen }: Props) {
  const { t, i18n } = useTranslation();
  const today = baliToday();
  const [group, setGroup] = useState<Group>('');
  const [showFilters, setShowFilters] = useState(false);
  const [fl, setFl] = useState({ room: '', priority: '', category: '', assignee: '' });
  const set = (k: keyof typeof fl, v: string) => setFl((s) => ({ ...s, [k]: v }));
  const rooms = useMemo(() => [...new Set(defects.map((d) => d.room || ''))].filter(Boolean).sort(), [defects]);
  const assignees = useMemo(() => [...new Set(defects.map((d) => d.assignee_name || ''))].filter(Boolean).sort(), [defects]);
  const inGroup = (d: QcDefect, g: Group) => !g || QC_STATUS_GROUPS[g].includes(d.status);
  const active = Object.values(fl).filter(Boolean).length;
  const shown = defects.filter((d) => inGroup(d, group)
    && (!fl.room || d.room === fl.room) && (!fl.priority || d.priority === fl.priority)
    && (!fl.category || d.category === fl.category) && (!fl.assignee || d.assignee_name === fl.assignee));

  return (
    <div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('empleados.qc.statusLabel')} data-testid="qc-filter-status">
        {GROUPS.map((g) => (
          <button key={g || 'all'} type="button" aria-pressed={group === g} className={`${qcChip(group === g)} inline-flex items-center gap-1.5`} onClick={() => setGroup(g)}>
            {g && <span className="w-2.5 h-2.5 rounded-full" style={{ background: QC_STATUS_COLOR[g].pin }} />}
            {g ? t(`empleados.qc.bar.${g}`) : t('empleados.qc.allShort')}
            <span className="tabular-nums opacity-70">{defects.filter((d) => inGroup(d, g)).length}</span>
          </button>
        ))}
        <button type="button" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)} data-testid="qc-filter-toggle"
          className={`${qcChip(active > 0)} inline-flex items-center gap-1`}>
          <span translate="no" className="material-symbols-outlined text-lg">tune</span>{t('empleados.qc.filter')}{active > 0 && ` (${active})`}
        </button>
      </div>
      {showFilters && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 bg-white rounded-2xl border border-gray-200 p-4">
          {([
            ['room', t('empleados.qc.room'), rooms.map((r) => [r, r])],
            ['category', t('empleados.qc.category'), QC_CATEGORIES.map((c) => [c, t(`empleados.qc.cat.${c}`)])],
            ['assignee', t('empleados.qc.assignee'), assignees.map((a) => [a, a])],
            ['priority', t('empleados.qc.priorityLabel'), QC_PRIORITY_ORDER.map((p) => [p, t(`empleados.qc.priority.${p}`)])],
          ] as [keyof typeof fl, string, string[][]][]).map(([k, label, opts]) => (
            <label key={k} className="block"><span className={qcLabel}>{label}</span>
              <select className={qcField} value={fl[k]} onChange={(e) => set(k, e.target.value)}>
                <option value="">{t('empleados.qc.allShort')}</option>
                {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select></label>
          ))}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="text-[15px] text-gray-600 text-center py-10">{defects.length ? t('empleados.qc.noMatch') : t('empleados.qc.noDefects')}</p>
      ) : (
        <ul className="space-y-2 mt-3" data-testid="qc-defect-list">
          {shown.map((d) => {
            const photo = (d.qc_photos ?? []).find((p) => p.kind === 'before' && urls[p.path]) ?? (d.qc_photos ?? []).find((p) => urls[p.path]);
            return (
              <li key={d.id}>
                <button type="button" onClick={() => onOpen(d)} data-testid="qc-defect-row"
                  className="w-full text-left bg-white rounded-2xl p-2.5 pr-3 border border-gray-200 shadow-sm hover:border-primary/40 active:bg-almond/40 transition flex items-center gap-3">
                  <span className="relative w-16 h-16 shrink-0 rounded-xl overflow-hidden bg-gray-100 flex items-center justify-center">
                    {photo ? <img src={urls[photo.path]} alt="" className="w-full h-full object-cover" loading="lazy" />
                      : <span translate="no" className="material-symbols-outlined text-gray-400">image</span>}
                    <span className="absolute top-1 left-1 min-w-[24px] h-6 px-1 rounded-full text-white text-xs font-bold flex items-center justify-center border border-white"
                      style={{ background: QC_STATUS_COLOR[d.status].pin }}>{num.get(d.id)}</span>
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-[15px] text-primary leading-snug line-clamp-2">{d.title}</span>
                    <span className="block text-sm text-gray-600 truncate">{[d.room, t(`empleados.qc.cat.${d.category}`), d.assignee_name].filter(Boolean).join(' · ')}</span>
                    <span className="flex flex-wrap gap-1.5 mt-1">
                      <span className={`text-[13px] px-2 py-0.5 rounded-full font-semibold ${QC_STATUS_COLOR[d.status].chip}`}>{t(`empleados.qc.status.${d.status}`)}</span>
                      {(d.priority === 'safety' || d.priority === 'high') && (
                        <span className={`text-[13px] px-2 py-0.5 rounded-full font-semibold ${QC_PRIORITY_COLOR[d.priority]}`}>{t(`empleados.qc.priority.${d.priority}`)}</span>
                      )}
                      {isOverdue(d, today) ? (
                        <span className="text-[13px] px-2 py-0.5 rounded-full font-semibold bg-red-600 text-white" data-testid="qc-row-overdue">{t('empleados.qc.overdue')} · {qcDate(d.due_date, i18n.language)}</span>
                      ) : d.due_date && !['verified', 'closed'].includes(d.status) && (
                        <span className="text-[13px] px-2 py-0.5 rounded-full font-medium bg-gray-100 text-gray-700">{t('empleados.qc.due')} {qcDate(d.due_date, i18n.language)}</span>
                      )}
                      {d.reopen_count > 0 && <span className="text-[13px] px-2 py-0.5 rounded-full font-semibold bg-red-100 text-red-800">{t('empleados.qc.reopenCount', { count: d.reopen_count })}</span>}
                    </span>
                  </span>
                  <span translate="no" className="material-symbols-outlined text-gray-400 shrink-0">chevron_right</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
