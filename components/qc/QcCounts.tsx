/** Piezas compartidas del módulo QC: contadores por estado (rojo/ámbar/verde), resumen de una línea y barra de checklist. */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isOverdue, progressOf, QC_STATUS_COLOR, type QcDefect } from '../../lib/qc';
import { baliToday } from '../../lib/timezone';

type Counted = Pick<QcDefect, 'status'> & Partial<Pick<QcDefect, 'due_date'>>;
const overdueOf = (defects: Counted[]) => { const today = baliToday(); return defects.filter((d) => isOverdue({ status: d.status, due_date: d.due_date ?? null }, today)).length; };

const KEYS = ['open', 'fixed', 'verified'] as const;

/** 3 chips con número: Terbuka (rojo) · Sudah diperbaiki (ámbar) · Terverifikasi (verde). */
export function QcCountChips({ defects }: { defects: Counted[] }) {
  const { t } = useTranslation();
  const p = progressOf(defects);
  const late = overdueOf(defects);
  return (
    <ul className="flex flex-wrap gap-1.5" data-testid="qc-counts">
      {KEYS.map((k) => (
        <li key={k} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-sm font-medium ${QC_STATUS_COLOR[k].chip}`}>
          <span className="w-2 h-2 rounded-full" style={{ background: QC_STATUS_COLOR[k].pin }} />
          <b className="tabular-nums">{p[k]}</b> {t(`empleados.qc.bar.${k}`)}
        </li>
      ))}
      {late > 0 && <li className="inline-flex items-center px-2.5 py-1 rounded-full text-sm font-semibold bg-red-600 text-white" data-testid="qc-overdue-count">{t('empleados.qc.overdueCount', { count: late })}</li>}
    </ul>
  );
}

/** "2 temuan terbuka" en rojo / "Semua beres" en verde / "Belum ada temuan" en gris. */
export function QcOpenLine({ defects }: { defects: Counted[] }) {
  const { t } = useTranslation();
  const p = progressOf(defects);
  const late = overdueOf(defects);
  if (!defects.length) return <span className="text-gray-500">{t('empleados.qc.noDefectsShort')}</span>;
  if (p.open) return <span className="text-red-700 font-semibold">{t('empleados.qc.openCount', { count: p.open })}
    {late > 0 && <span className="ml-2 px-2 py-0.5 rounded-full text-[13px] bg-red-600 text-white" data-testid="qc-overdue-count">{t('empleados.qc.overdueCount', { count: late })}</span>}</span>;
  if (p.fixed) return <span className="text-amber-700 font-semibold">{t('empleados.qc.fixedCount', { count: p.fixed })}</span>;
  return <span className="text-green-700 font-semibold">{t('empleados.qc.allClear')}</span>;
}

/** Barra de progreso del checklist ("12/49 dicek"). */
export function QcCheckBar({ done, total, compact }: { done: number; total: number; compact?: boolean }) {
  const { t } = useTranslation();
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="flex items-center gap-2 min-w-0">
      <div className={`flex-1 ${compact ? 'h-1.5' : 'h-2'} rounded-full bg-gray-100 overflow-hidden`} role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={total}>
        <div className={`h-full rounded-full ${done === total && total ? 'bg-green-600' : 'bg-primary/70'}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-sm text-gray-600 tabular-nums whitespace-nowrap">{t('empleados.qc.checked', { done, total })}</span>
    </div>
  );
}

/** true desde `px` de ancho (para no montar dos veces la misma lista con el mismo data-testid). */
export function useWide(px = 640): boolean {
  const q = `(min-width: ${px}px)`;
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return wide;
}
