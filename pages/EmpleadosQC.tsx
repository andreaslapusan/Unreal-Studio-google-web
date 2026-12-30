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
import { checkProgress, qcDate, type QcDefect, type QcInspection } from '../lib/qc';
import PortalHeader from '../components/PortalHeader';
import EmployeeSideMenu from '../components/empleados/EmployeeSideMenu';
import QcInspectionForm from '../components/qc/QcInspectionForm';
import { qcBtn, qcField } from '../components/qc/QcModal';
import { QcCheckBar, QcOpenLine } from '../components/qc/QcCounts';
import { QcBlankSheetButton } from '../components/qc/QcSheet';

const PROJECT_KEY = 'qc_last_project';
const readKey = () => { try { return localStorage.getItem(PROJECT_KEY) || ''; } catch { return ''; } };

export default function EmpleadosQC() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { ready, user, employee, isStaff, logout } = useEmployeeGate('qc');
  const [menuOpen, setMenuOpen] = useState(false);
  const [projects, setProjects] = useState<QcProject[]>([]);
  const [rows, setRows] = useState<QcInspection[]>([]);
  const [defects, setDefects] = useState<Pick<QcDefect, 'inspection_id' | 'status' | 'due_date'>[]>([]);
  const [projectFilter, setProjectFilterRaw] = useState(readKey);
  const setProjectFilter = (v: string) => { setProjectFilterRaw(v); try { localStorage.setItem(PROJECT_KEY, v); } catch { /* sin storage */ } };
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
          supabase.from('qc_defects').select('inspection_id, status, due_date'),
        ]);
        if (i.error) throw i.error;
        if (d.error) throw d.error;
        setProjects(p);
        setRows((i.data ?? []) as QcInspection[]);
        setDefects((d.data ?? []) as Pick<QcDefect, 'inspection_id' | 'status' | 'due_date'>[]);
      } catch (e) {
        setErr(t('empleados.qc.err.load', { msg: (e as Error).message }));
      }
      setLoaded(true);
    })();
  }, [ready]);

  const pName = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const pf = projects.some((p) => p.id === projectFilter) ? projectFilter : ''; // proyecto guardado que ya no existe → todos
  const shown = rows.filter((r) => !pf || r.project_id === pf);
  const knownUnits = useMemo(() => rows.reduce<Record<string, string[]>>((m, r) => ({ ...m, [r.project_id]: [...new Set([...(m[r.project_id] ?? []), r.unit_label])] }), {}), [rows]);

  if (!ready) {
    return <div className="min-h-screen bg-almond flex items-center justify-center"><span translate="no" className="material-symbols-outlined animate-spin text-3xl text-primary">refresh</span></div>;
  }

  return (
    <div className="min-h-screen bg-almond overflow-x-hidden max-lg:overflow-x-clip">
      <EmployeeSideMenu open={menuOpen} onClose={() => setMenuOpen(false)} employee={employee} isStaff={isStaff} />
      <PortalHeader onMenu={() => setMenuOpen(true)} onLogout={logout} subtitle={employee?.full_name || user?.email || ''} />
      <main className="max-w-3xl mx-auto px-4 py-6">
        <h1 className="text-[28px] leading-tight font-serif text-primary">{t('empleados.qc.title')}</h1>
        <p className="text-[15px] text-gray-700 mt-1 mb-4">{t('empleados.qc.subtitle')}</p>
        <button type="button" className={`${qcBtn} w-full text-base mb-4`} onClick={() => setShowNew(true)} data-testid="qc-new-inspection" disabled={!projects.length}>
          <span translate="no" className="material-symbols-outlined">add</span>{t('empleados.qc.newInspection')}
        </button>
        {projects.length > 0 && <div className="-mt-2 mb-3"><QcBlankSheetButton projects={projects} initialProject={pf} /></div>}
        {projects.length > 1 && (
          <select className={`${qcField} mb-4`} value={pf} onChange={(e) => setProjectFilter(e.target.value)} aria-label={t('empleados.qc.project')}>
            <option value="">{t('empleados.qc.allProjects')}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        {err && <p className="text-red-700 text-[15px] mb-3" role="alert">{err}</p>}
        {!loaded && <div className="py-12 text-center"><span translate="no" className="material-symbols-outlined animate-spin text-3xl text-primary/50">progress_activity</span></div>}
        {loaded && shown.length === 0 && !err && (
          <div className="text-center py-12 px-4 bg-white rounded-2xl border border-gray-200">
            <span translate="no" className="material-symbols-outlined text-5xl text-primary/30">rule</span>
            <p className="text-lg font-semibold text-primary mt-2">{t('empleados.qc.empty')}</p>
            <p className="text-[15px] text-gray-600 mt-1">{t('empleados.qc.emptyHint')}</p>
          </div>
        )}
        <ul className="space-y-3" data-testid="qc-inspection-list">
          {shown.map((r) => {
            const ds = defects.filter((d) => d.inspection_id === r.id);
            const cp = checkProgress(r);
            return (
              <li key={r.id}>
                <button type="button" onClick={() => navigate(`/empleados/qc/${r.id}`)} data-testid="qc-inspection-row"
                  className="w-full text-left bg-white rounded-2xl p-4 border border-gray-200 shadow-sm hover:border-primary/40 active:bg-almond/40 transition">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block font-serif text-xl text-primary break-words">{r.unit_label}</span>
                      <span className="block text-[15px] text-gray-700">{[pName.get(r.project_id), t(`empleados.qc.type.${r.type}`)].filter(Boolean).join(' · ')}</span>
                      <span className="block text-sm text-gray-600">{qcDate(r.inspection_date, i18n.language)}{r.signed_at ? ` · ${t('empleados.qc.signedShort')}` : ''}</span>
                    </span>
                    <span className={`text-sm font-semibold px-2.5 py-1 rounded-full shrink-0 ${r.status === 'in_progress' ? 'bg-blue-50 text-blue-800' : r.status === 'completed' ? 'bg-green-50 text-green-800' : 'bg-gray-100 text-gray-700'}`}>
                      {t(`empleados.qc.inspStatus.${r.status}`)}</span>
                  </span>
                  <span className="block mt-3"><QcCheckBar done={cp.done} total={cp.total} compact /></span>
                  <span className="block mt-1.5 text-[15px]"><QcOpenLine defects={ds} /></span>
                </button>
              </li>
            );
          })}
        </ul>
      </main>
      {showNew && <QcInspectionForm projects={projects} initialProject={pf} knownUnits={knownUnits} onClose={() => setShowNew(false)} onCreated={(id, planFailed) => navigate(`/empleados/qc/${id}${planFailed ? '?tab=plan&planErr=1' : ''}`)} />}
    </div>
  );
}
