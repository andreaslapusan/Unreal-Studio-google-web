/**
 * /empleados/qc — Control de calidad / reportes de obra: lista de inspecciones de entrega.
 * Acceso: permiso `qc` del empleado (Admin → Empleados) o admin/team. La BD lo vuelve a comprobar (can_qc()).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase';
import { useEmployeeGate } from '../lib/useEmployeeGate';
import { loadQcProjects, type QcProject } from '../lib/qcData';
import { progressOf, type QcDefect, type QcInspection } from '../lib/qc';
import PortalHeader from '../components/PortalHeader';
import EmployeeSideMenu from '../components/empleados/EmployeeSideMenu';
import QcInspectionForm from '../components/qc/QcInspectionForm';
import { qcBtn } from '../components/qc/QcModal';

export default function EmpleadosQC() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { ready, user, employee, isStaff, logout } = useEmployeeGate('qc');
  const [menuOpen, setMenuOpen] = useState(false);
  const [projects, setProjects] = useState<QcProject[]>([]);
  const [rows, setRows] = useState<QcInspection[]>([]);
  const [defects, setDefects] = useState<Pick<QcDefect, 'inspection_id' | 'status'>[]>([]);
  const [projectFilter, setProjectFilter] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [err, setErr] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!ready) return;
    void (async () => {
      try {
        // shortcut: trae todos los estados de defectos para las barras; si crece mucho, pasar a una vista agregada.
        const [p, i, d] = await Promise.all([
          loadQcProjects(),
          supabase.from('qc_inspections').select('*').order('inspection_date', { ascending: false }).order('created_at', { ascending: false }),
          supabase.from('qc_defects').select('inspection_id, status'),
        ]);
        if (i.error) throw i.error;
        if (d.error) throw d.error;
        setProjects(p);
        setRows((i.data ?? []) as QcInspection[]);
        setDefects((d.data ?? []) as Pick<QcDefect, 'inspection_id' | 'status'>[]);
      } catch (e) {
        setErr(t('empleados.qc.err.load', { msg: (e as Error).message }));
      }
      setLoaded(true);
    })();
  }, [ready]);

  const pName = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const shown = rows.filter((r) => !projectFilter || r.project_id === projectFilter);

  if (!ready) {
    return <div className="min-h-screen bg-almond flex items-center justify-center"><span className="material-symbols-outlined animate-spin text-3xl text-primary">refresh</span></div>;
  }

  return (
    <div className="min-h-screen bg-almond overflow-x-hidden">
      <EmployeeSideMenu open={menuOpen} onClose={() => setMenuOpen(false)} employee={employee} isStaff={isStaff} />
      <PortalHeader onMenu={() => setMenuOpen(true)} onLogout={logout} subtitle={employee?.full_name || user?.email || ''} />
      <main className="max-w-3xl mx-auto px-4 py-6">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h1 className="text-2xl font-serif text-primary">{t('empleados.qc.title')}</h1>
          <button type="button" className={`${qcBtn} inline-flex items-center gap-1`} onClick={() => setShowNew(true)} data-testid="qc-new-inspection" disabled={!projects.length}>
            <span className="material-symbols-outlined text-base">add</span>{t('empleados.qc.newInspection')}
          </button>
        </div>
        {projects.length > 1 && (
          <select className="mb-4 px-3 py-2 bg-white rounded-xl text-sm border border-primary/15 text-primary w-full sm:w-auto" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
            <option value="">{t('empleados.qc.allProjects')}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        {err && <p className="text-red-600 text-sm mb-3" role="alert">{err}</p>}
        {loaded && shown.length === 0 && !err && (
          <div className="text-center py-16">
            <span className="material-symbols-outlined text-4xl text-primary/20">rule</span>
            <p className="text-primary/50 mt-2 text-sm">{t('empleados.qc.empty')}</p>
          </div>
        )}
        <ul className="space-y-3" data-testid="qc-inspection-list">
          {shown.map((r) => {
            const pr = progressOf(defects.filter((d) => d.inspection_id === r.id));
            const total = pr.open + pr.fixed + pr.verified;
            return (
              <li key={r.id}>
                <button type="button" onClick={() => navigate(`/empleados/qc/${r.id}`)} data-testid="qc-inspection-row"
                  className="w-full text-left bg-white rounded-2xl p-4 border border-primary/5 shadow-sm hover:border-primary/25 transition">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-serif text-lg text-primary truncate">{r.unit_label}</p>
                      <p className="text-xs text-primary/50 truncate">{pName.get(r.project_id) || '—'} · {t(`empleados.qc.type.${r.type}`)} · {r.inspection_date}</p>
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-primary/50 bg-almond px-2 py-1 rounded-full shrink-0">{t(`empleados.qc.inspStatus.${r.status}`)}</span>
                  </div>
                  <div className="mt-3 h-2 rounded-full bg-gray-100 overflow-hidden flex" aria-hidden>
                    {total > 0 && <>
                      <span className="bg-red-500" style={{ width: `${(pr.open / total) * 100}%` }} />
                      <span className="bg-blue-500" style={{ width: `${(pr.fixed / total) * 100}%` }} />
                      <span className="bg-green-600" style={{ width: `${(pr.verified / total) * 100}%` }} />
                    </>}
                  </div>
                  <p className="mt-1.5 text-[11px] text-primary/60">
                    {t('empleados.qc.bar.open')} {pr.open} · {t('empleados.qc.bar.fixed')} {pr.fixed} · {t('empleados.qc.bar.verified')} {pr.verified}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      </main>
      {showNew && <QcInspectionForm projects={projects} onClose={() => setShowNew(false)} onCreated={(id, planFailed) => navigate(`/empleados/qc/${id}?tab=plan${planFailed ? '&planErr=1' : ''}`)} />}
    </div>
  );
}
