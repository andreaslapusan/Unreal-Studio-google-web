/** Admin → Control de calidad: todas las inspecciones, filtro por proyecto y estado; abre el detalle con PDF/imprimir. */
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { loadQcProjects, type QcProject } from '../../lib/qcData';
import { progressOf, type QcDefect, type QcInspection } from '../../lib/qc';
import QcAdminInspectionModal from './QcAdminInspectionModal';

const sel = 'px-3 py-2 bg-white rounded-xl text-sm border border-gray-200 text-primary';

export default function QcPanel() {
  const { t } = useTranslation();
  const [projects, setProjects] = useState<QcProject[]>([]);
  const [rows, setRows] = useState<QcInspection[]>([]);
  const [defects, setDefects] = useState<Pick<QcDefect, 'inspection_id' | 'status'>[]>([]);
  const [fp, setFp] = useState('');
  const [fs, setFs] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [loaded, setLoaded] = useState(false);

  const load = async () => {
    try {
      const [p, i, d] = await Promise.all([
        loadQcProjects(),
        supabase.from('qc_inspections').select('*').order('inspection_date', { ascending: false }),
        supabase.from('qc_defects').select('inspection_id, status'),
      ]);
      if (i.error) throw i.error;
      if (d.error) throw d.error;
      setProjects(p);
      setRows((i.data ?? []) as QcInspection[]);
      setDefects((d.data ?? []) as Pick<QcDefect, 'inspection_id' | 'status'>[]);
      setErr('');
    } catch (e) {
      setErr(t('empleados.qc.err.load', { msg: (e as Error).message }));
    }
    setLoaded(true);
  };
  useEffect(() => { void load(); }, []);

  const pName = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const shown = rows.filter((r) => (!fp || r.project_id === fp) && (!fs || r.status === fs)
    && (!q || r.unit_label.toLowerCase().includes(q.toLowerCase())));

  return (
    <div className="animate-in fade-in duration-500">
      <h2 className="text-2xl font-serif text-primary mb-6">{t('admin.qc.title')}</h2>
      <div className="flex flex-wrap gap-2 mb-4">
        <input className={`${sel} flex-1 min-w-[140px]`} placeholder={t('admin.qc.searchUnit')} value={q} onChange={(e) => setQ(e.target.value)} data-testid="qc-admin-search" />
        <select className={sel} value={fp} onChange={(e) => setFp(e.target.value)} data-testid="qc-admin-project">
          <option value="">{t('empleados.qc.allProjects')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className={sel} value={fs} onChange={(e) => setFs(e.target.value)} data-testid="qc-admin-status">
          <option value="">{t('empleados.qc.statusLabel')}: {t('empleados.qc.all')}</option>
          {(['in_progress', 'completed', 'archived'] as const).map((s) => <option key={s} value={s}>{t(`empleados.qc.inspStatus.${s}`)}</option>)}
        </select>
      </div>
      {err && <p className="text-red-600 text-sm mb-3" role="alert">{err}</p>}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead>
            <tr className="text-left text-[10px] font-black uppercase tracking-widest text-gray-400 border-b border-gray-100">
              <th className="px-4 py-3">{t('empleados.qc.unit')}</th>
              <th className="px-4 py-3">{t('empleados.qc.project')}</th>
              <th className="px-4 py-3">{t('empleados.qc.typeLabel')}</th>
              <th className="px-4 py-3">{t('empleados.qc.date')}</th>
              <th className="px-4 py-3">{t('empleados.qc.statusLabel')}</th>
              <th className="px-4 py-3">{t('admin.qc.defects')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const pr = progressOf(defects.filter((d) => d.inspection_id === r.id));
              return (
                <tr key={r.id} onClick={() => setOpenId(r.id)} data-testid="qc-admin-row" className="border-b border-gray-50 hover:bg-almond/60 cursor-pointer">
                  <td className="px-4 py-3 font-bold text-primary">{r.unit_label}</td>
                  <td className="px-4 py-3 text-primary/70">{pName.get(r.project_id) || '—'}</td>
                  <td className="px-4 py-3 text-primary/70">{t(`empleados.qc.type.${r.type}`)}</td>
                  <td className="px-4 py-3 text-primary/70 whitespace-nowrap">{r.inspection_date}</td>
                  <td className="px-4 py-3 text-primary/70">{t(`empleados.qc.inspStatus.${r.status}`)}{r.signed_at ? ' · ✍️' : ''}</td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap">
                    <span className="text-red-600 font-bold">{pr.open}</span> · <span className="text-blue-600 font-bold">{pr.fixed}</span> · <span className="text-green-700 font-bold">{pr.verified}</span>
                  </td>
                </tr>
              );
            })}
            {!loaded && <tr><td colSpan={6} className="px-4 py-10 text-center"><span className="material-symbols-outlined animate-spin text-primary/40">progress_activity</span></td></tr>}
            {loaded && shown.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-primary/40">{t('empleados.qc.empty')}</td></tr>}
          </tbody>
        </table>
      </div>
      {openId && <QcAdminInspectionModal id={openId} projectName={pName.get(rows.find((r) => r.id === openId)?.project_id || '') || ''}
        onClose={() => { setOpenId(null); void load(); }} />}
    </div>
  );
}
