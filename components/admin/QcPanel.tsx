/** Admin → Control de calidad: todas las inspecciones, filtro por unidad/proyecto/estado; abre el detalle con PDF/imprimir.
 * Tabla desde sm, tarjetas en móvil (se monta solo una de las dos: mismo data-testid). */
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { loadQcProjects, type QcProject } from '../../lib/qcData';
import { qcDate, qcTally, type QcDefect, type QcInspection } from '../../lib/qc';

type Row = Pick<QcDefect, 'inspection_id' | 'status' | 'due_date' | 'category' | 'subcategory' | 'assignee_company' | 'assignee_name' | 'reopen_count'>;
import { QcOpenLine, useWide } from '../qc/QcCounts';
import { qcBtnText, qcField } from '../qc/QcModal';
import QcAdminInspectionModal from './QcAdminInspectionModal';
import QcZonesModal from './QcZonesModal';
import { QcBlankSheetButton } from '../qc/QcSheet';

const statusPill = (s: string) => (s === 'in_progress' ? 'bg-blue-50 text-blue-800' : s === 'completed' ? 'bg-green-50 text-green-800' : 'bg-gray-100 text-gray-700');

export default function QcPanel() {
  const { t, i18n } = useTranslation();
  const wide = useWide(640);
  const [projects, setProjects] = useState<QcProject[]>([]);
  const [rows, setRows] = useState<QcInspection[]>([]);
  const [defects, setDefects] = useState<Row[]>([]);
  const [fp, setFp] = useState('');
  const [fs, setFs] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [zonesOpen, setZonesOpen] = useState(false);
  const [err, setErr] = useState('');
  const [loaded, setLoaded] = useState(false);

  const load = async () => {
    try {
      const [p, i, d] = await Promise.all([
        loadQcProjects(),
        supabase.from('qc_inspections').select('*').order('inspection_date', { ascending: false }),
        supabase.from('qc_defects').select('inspection_id, status, due_date, category, subcategory, assignee_company, assignee_name, reopen_count'),
      ]);
      if (i.error) throw i.error;
      if (d.error) throw d.error;
      setProjects(p);
      setRows((i.data ?? []) as QcInspection[]);
      setDefects((d.data ?? []) as Row[]);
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
  const ds = (id: string) => defects.filter((d) => d.inspection_id === id);
  // Recurrencia (auditoría §2.12): contratista y contratista × fallo, con nº de defectos, reaperturas y proyectos (filtro de proyecto aplicado).
  const insp = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const recurrence = useMemo(() => {
    const list = defects.filter((d) => insp.has(d.inspection_id) && (!fp || insp.get(d.inspection_id)!.project_id === fp));
    const who = (d: Row) => (d.assignee_company || '').trim() || (insp.get(d.inspection_id)!.contractor_name || '').trim() || (d.assignee_name || '').trim() || '—';
    const fault = (d: Row) => (d.subcategory ? t(`empleados.qc.tpl.${d.subcategory}`) : t(`empleados.qc.cat.${d.category}`));
    const proj = (d: Row) => insp.get(d.inspection_id)!.project_id;
    return { byContractor: qcTally(list, who, proj), byFault: qcTally(list, (d) => `${who(d)} · ${fault(d)}`, proj).slice(0, 15) };
  }, [defects, insp, fp, t]);
  const status = (r: QcInspection) => (
    <span className="inline-flex flex-wrap gap-1">
      <span className={`px-2 py-0.5 rounded-full text-[13px] font-semibold ${statusPill(r.status)}`}>{t(`empleados.qc.inspStatus.${r.status}`)}</span>
      {r.signed_at && <span className="px-2 py-0.5 rounded-full text-[13px] font-semibold bg-green-50 text-green-800">{t('empleados.qc.signedShort')}</span>}
    </span>
  );

  return (
    <div className="animate-in fade-in duration-500">
      <h2 className="text-2xl font-serif text-primary mb-1">{t('admin.qc.title')}</h2>
      <p className="text-[15px] text-gray-600 mb-2">{t('admin.qc.subtitle')}</p>
      {projects.length > 0 && (
        <div className="flex flex-wrap gap-x-4 mb-4">
          <QcBlankSheetButton projects={projects} initialProject={fp} />
          <button type="button" className={qcBtnText} onClick={() => setZonesOpen(true)} data-testid="qc-zones-open">
            <span translate="no" className="material-symbols-outlined text-lg">grid_view</span>{t('admin.qc.zones.title')}</button>
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-[2fr_1.5fr_1fr] gap-2 mb-4">
        <input className={qcField} placeholder={t('admin.qc.searchUnit')} value={q} onChange={(e) => setQ(e.target.value)} data-testid="qc-admin-search" />
        <select className={qcField} value={fp} onChange={(e) => setFp(e.target.value)} data-testid="qc-admin-project" aria-label={t('empleados.qc.project')}>
          <option value="">{t('empleados.qc.allProjects')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className={qcField} value={fs} onChange={(e) => setFs(e.target.value)} data-testid="qc-admin-status" aria-label={t('empleados.qc.statusLabel')}>
          <option value="">{t('empleados.qc.allStatuses')}</option>
          {(['in_progress', 'completed', 'archived'] as const).map((s) => <option key={s} value={s}>{t(`empleados.qc.inspStatus.${s}`)}</option>)}
        </select>
      </div>
      {err && <p className="text-red-700 text-[15px] mb-3" role="alert">{err}</p>}
      {!loaded && <div className="py-10 text-center"><span translate="no" className="material-symbols-outlined animate-spin text-primary/40">progress_activity</span></div>}
      {loaded && shown.length === 0 && (
        <div className="text-center py-12 px-4 bg-white rounded-2xl border border-gray-200">
          <span translate="no" className="material-symbols-outlined text-5xl text-primary/30">rule</span>
          <p className="text-lg font-semibold text-primary mt-2">{rows.length ? t('empleados.qc.noMatch') : t('empleados.qc.empty')}</p>
          {!rows.length && <p className="text-[15px] text-gray-600 mt-1">{t('admin.qc.emptyHint')}</p>}
        </div>
      )}
      {loaded && shown.length > 0 && (wide ? (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <table className="w-full text-[15px]">
            <thead>
              <tr className="text-left text-sm font-semibold text-gray-600 border-b border-gray-200 bg-gray-50/60">
                <th className="px-4 py-3">{t('empleados.qc.unit')}</th>
                <th className="px-4 py-3">{t('empleados.qc.typeLabel')}</th>
                <th className="px-4 py-3">{t('empleados.qc.date')}</th>
                <th className="px-4 py-3">{t('empleados.qc.statusLabel')}</th>
                <th className="px-4 py-3">{t('admin.qc.defects')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} onClick={() => setOpenId(r.id)} data-testid="qc-admin-row" className="border-b border-gray-100 last:border-0 hover:bg-almond/60 cursor-pointer">
                  <td className="px-4 py-3"><b className="text-primary">{r.unit_label}</b><span className="block text-sm text-gray-600">{pName.get(r.project_id) || '—'}</span></td>
                  <td className="px-4 py-3 text-gray-700">{t(`empleados.qc.type.${r.type}`)}</td>
                  <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{qcDate(r.inspection_date, i18n.language)}</td>
                  <td className="px-4 py-3">{status(r)}</td>
                  <td className="px-4 py-3 whitespace-nowrap"><QcOpenLine defects={ds(r.id)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-2">
          {shown.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setOpenId(r.id)} data-testid="qc-admin-row"
                className="w-full text-left bg-white rounded-2xl p-4 border border-gray-200 shadow-sm active:bg-almond/40">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0"><b className="block text-primary text-[17px] break-words">{r.unit_label}</b>
                    <span className="block text-sm text-gray-600">{pName.get(r.project_id) || '—'} · {qcDate(r.inspection_date, i18n.language)}</span></span>
                  {status(r)}
                </span>
                <span className="block mt-2 text-[15px]"><QcOpenLine defects={ds(r.id)} /></span>
              </button>
            </li>
          ))}
        </ul>
      ))}
      {loaded && recurrence.byContractor.length > 0 && (
        <section className="mt-8" data-testid="qc-recurrence">
          <h3 className="text-xl font-serif text-primary mb-1">{t('admin.qc.recurrence.title')}</h3>
          <p className="text-[15px] text-gray-600 mb-3">{t('admin.qc.recurrence.hint')}</p>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {([['contractor', recurrence.byContractor], ['fault', recurrence.byFault]] as const).map(([k, list]) => (
              <div key={k} className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-x-auto">
                <table className="w-full text-[15px]">
                  <thead>
                    <tr className="text-left text-sm font-semibold text-gray-600 border-b border-gray-200 bg-gray-50/60">
                      <th className="px-4 py-2.5">{t(`admin.qc.recurrence.${k}`)}</th>
                      <th className="px-3 py-2.5 text-right">{t('admin.qc.defects')}</th>
                      <th className="px-3 py-2.5 text-right">{t('admin.qc.recurrence.reopens')}</th>
                      <th className="px-3 py-2.5 text-right">{t('admin.qc.recurrence.projects')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => (
                      <tr key={r.key} className="border-b border-gray-100 last:border-0">
                        <td className="px-4 py-2 text-primary break-words">{r.key}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.defects}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${r.reopens ? 'text-red-700 font-semibold' : 'text-gray-500'}`}>{r.reopens}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">{r.projects}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </section>
      )}
      {zonesOpen && <QcZonesModal projects={projects} onClose={() => setZonesOpen(false)} />}
      {openId && <QcAdminInspectionModal id={openId} projectName={pName.get(rows.find((r) => r.id === openId)?.project_id || '') || ''}
        onClose={() => { setOpenId(null); void load(); }} />}
    </div>
  );
}
