/** /empleados/qc/:id — una inspección: pestañas Plano / Estancias / Defectos (?tab=plan|rooms|defects), firma y completar. */
import React, { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase';
import { useEmployeeGate } from '../lib/useEmployeeGate';
import { uploadQcImage } from '../lib/qcData';
import { progressOf, type QcDefect, type QcRoom } from '../lib/qc';
import PortalHeader from '../components/PortalHeader';
import EmployeeSideMenu from '../components/empleados/EmployeeSideMenu';
import AsyncButton from '../components/AsyncButton';
import QcPlan from '../components/qc/QcPlan';
import QcRooms from '../components/qc/QcRooms';
import QcDefectList from '../components/qc/QcDefectList';
import QcDefectForm, { type QcDefectPreset } from '../components/qc/QcDefectForm';
import QcDefectSheet from '../components/qc/QcDefectSheet';
import QcSignaturePad from '../components/qc/QcSignaturePad';
import { qcBtn, qcBtnLight } from '../components/qc/QcModal';
import { useQcBundle } from '../components/qc/useQcBundle';

type Tab = 'plan' | 'rooms' | 'defects';
const TABS: Tab[] = ['plan', 'rooms', 'defects'];

export default function EmpleadosQCInspection() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab: Tab = TABS.includes(sp.get('tab') as Tab) ? (sp.get('tab') as Tab) : 'plan';
  const gate = useEmployeeGate('qc');
  const { bundle, urls, error, loading, reload, num } = useQcBundle(gate.ready ? id : undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const [form, setForm] = useState<{ preset?: QcDefectPreset; defect?: QcDefect; checkKey?: string } | null>(null);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [signOpen, setSignOpen] = useState(false);
  const [err, setErr] = useState('');
  const [planBusy, setPlanBusy] = useState(false);

  if (!gate.ready || loading) {
    return <div className="min-h-screen bg-almond flex items-center justify-center"><span className="material-symbols-outlined animate-spin text-3xl text-primary">refresh</span></div>;
  }

  const header = (
    <>
      <EmployeeSideMenu open={menuOpen} onClose={() => setMenuOpen(false)} employee={gate.employee} isStaff={gate.isStaff} />
      <PortalHeader onMenu={() => setMenuOpen(true)} onLogout={gate.logout} subtitle={gate.employee?.full_name || gate.user?.email || ''} />
    </>
  );
  if (!bundle) {
    return (
      <div className="min-h-screen bg-almond">{header}
        <p className="text-center text-primary/60 py-16">{error ? t('empleados.qc.err.load', { msg: error }) : t('empleados.qc.notFound')}</p>
      </div>
    );
  }

  const { inspection: insp, defects } = bundle;
  const isInspector = !!gate.employee?.id && insp.inspector_id === gate.employee.id;
  const sheet = defects.find((d) => d.id === sheetId) ?? null;
  const pr = progressOf(defects);
  const planUrl = insp.floor_plan ? urls[insp.floor_plan] : undefined;

  const onDefectSaved = async (defectId: string) => {
    if (form?.checkKey) {
      const { error: e } = await supabase.rpc('qc_check_set', { p_id: insp.id, p_key: form.checkKey, p_val: defectId });
      if (e) setErr(t('empleados.qc.err.generic'));
    }
    setForm(null);
    await reload();
  };
  const uploadPlan = async (file: File | undefined) => {
    if (!file) return;
    setErr(''); setPlanBusy(true);
    try {
      const path = await uploadQcImage(file, insp.id, 'plan');
      const { error: e } = await supabase.from('qc_inspections').update({ floor_plan: path }).eq('id', insp.id);
      if (e) throw e;
      if (sp.get('planErr')) setSp({ tab: 'plan' }, { replace: true });
      await reload();
    } catch (e) {
      setErr(t('empleados.qc.err.photo', { msg: (e as Error).message }));
    } finally {
      setPlanBusy(false);
    }
  };
  const setInspStatus = async (status: 'in_progress' | 'completed') => {
    const { error: e } = await supabase.from('qc_inspections').update({ status }).eq('id', insp.id);
    if (e) { setErr(t('empleados.qc.err.generic')); return; }
    await reload();
  };
  const failItem = (room: QcRoom, itemKey: string, category: string) =>
    setForm({ preset: { room: room.name, category, title: t(`empleados.qc.check.${itemKey}`) }, checkKey: `${room.id}:${itemKey}` });

  return (
    <div className="min-h-screen bg-almond overflow-x-hidden">
      {header}
      <main className="max-w-3xl mx-auto px-4 py-5">
        <button type="button" onClick={() => navigate('/empleados/qc')} className="text-xs font-bold uppercase tracking-widest text-primary/50 hover:text-primary flex items-center gap-1 mb-3">
          <span className="material-symbols-outlined text-base">arrow_back</span>{t('empleados.qc.back')}
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-serif text-primary break-words" data-testid="qc-insp-title">{insp.unit_label}</h1>
            <p className="text-xs text-primary/50">{t(`empleados.qc.type.${insp.type}`)} · {insp.inspection_date} · {t(`empleados.qc.inspStatus.${insp.status}`)}</p>
            <p className="text-[11px] text-primary/60 mt-1">{t('empleados.qc.bar.open')} {pr.open} · {t('empleados.qc.bar.fixed')} {pr.fixed} · {t('empleados.qc.bar.verified')} {pr.verified}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${qcBtnLight} inline-flex items-center gap-1`} onClick={() => setSignOpen(true)} data-testid="qc-sign-btn">
              <span className="material-symbols-outlined text-base">edit</span>{insp.signed_at ? t('empleados.qc.signed') : t('empleados.qc.sign')}
            </button>
            {insp.status === 'in_progress'
              ? <AsyncButton className={qcBtn} onClick={() => setInspStatus('completed')}>{t('empleados.qc.complete')}</AsyncButton>
              : insp.status === 'completed' && <AsyncButton className={qcBtnLight} onClick={() => setInspStatus('in_progress')}>{t('empleados.qc.reopenInspection')}</AsyncButton>}
          </div>
        </div>

        <div className="flex gap-1 bg-white rounded-2xl p-1 border border-primary/5 mb-4" role="tablist">
          {TABS.map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} data-testid={`qc-tab-${k}`}
              onClick={() => setSp({ tab: k }, { replace: true })}
              className={`flex-1 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition ${tab === k ? 'bg-primary text-white' : 'text-primary/60 hover:bg-almond'}`}>
              {t(`empleados.qc.tab.${k}`)}{k === 'defects' && defects.length ? ` (${defects.length})` : ''}
            </button>
          ))}
        </div>
        {err && <p className="text-red-600 text-sm mb-3" role="alert">{err}</p>}
        {error && <p className="text-red-600 text-sm mb-3" role="alert">{t('empleados.qc.err.load', { msg: error })}</p>}
        {sp.get('planErr') && !planUrl && <p className="text-red-600 text-sm mb-3" role="alert">{t('empleados.qc.err.photo', { msg: t('empleados.qc.uploadPlan') })}</p>}

        {tab === 'plan' && (
          <div>
            {planUrl
              ? <QcPlan imageUrl={planUrl} defects={defects} num={num}
                  onPick={(x, y) => setForm({ preset: { pin_x: x, pin_y: y } })} onPinClick={(d) => setSheetId(d.id)} />
              : <p className="text-sm text-primary/50 mb-3">{t('empleados.qc.noPlanYet')}</p>}
            <label htmlFor="qc-plan-upload" aria-busy={planBusy} className={`${qcBtnLight} cursor-pointer inline-flex items-center gap-1 mt-3 ${planBusy ? 'pointer-events-none opacity-50' : ''}`}>
              <span className={`material-symbols-outlined text-base ${planBusy ? 'animate-spin' : ''}`}>{planBusy ? 'progress_activity' : 'upload'}</span>
              {planBusy ? t('empleados.qc.uploading') : planUrl ? t('empleados.qc.replacePlan') : t('empleados.qc.uploadPlan')}
            </label>
            <input id="qc-plan-upload" data-testid="qc-plan-upload" type="file" accept="image/*" className="hidden" disabled={planBusy}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void uploadPlan(f); }} />
          </div>
        )}
        {tab === 'rooms' && (
          <QcRooms inspection={insp} defects={defects} onFail={failItem} onOpenDefect={(d) => setSheetId(d.id)} onChanged={reload} />
        )}
        {tab === 'defects' && (
          <div>
            <button type="button" className={`${qcBtn} inline-flex items-center gap-1 mb-3`} onClick={() => setForm({})} data-testid="qc-add-defect">
              <span className="material-symbols-outlined text-base">add</span>{t('empleados.qc.newDefect')}
            </button>
            <QcDefectList defects={defects} num={num} onOpen={(d) => setSheetId(d.id)} />
          </div>
        )}
      </main>

      {sheet && !form && (
        <QcDefectSheet defect={sheet} inspection={insp} num={num.get(sheet.id)} urls={urls} isInspector={isInspector} isStaff={gate.isStaff}
          onClose={() => setSheetId(null)} onChanged={reload} onEdit={() => setForm({ defect: sheet })} />
      )}
      {form && (
        <QcDefectForm inspection={insp} defect={form.defect} preset={form.preset} onClose={() => setForm(null)} onSaved={onDefectSaved} />
      )}
      {signOpen && <QcSignaturePad inspection={insp} onClose={() => setSignOpen(false)} onSaved={async () => { setSignOpen(false); await reload(); }} />}
    </div>
  );
}
