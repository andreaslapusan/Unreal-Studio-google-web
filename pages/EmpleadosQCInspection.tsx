/** /empleados/qc/:id — una inspección. Flujo: Ruangan (checklist) → temuan con foto (barra fija "+ Tambah temuan") →
 * Denah (pins) → Langkah akhir (tanda tangan + selesaikan, principal solo con todo el checklist hecho). ?tab=rooms|plan|defects */
import React, { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase';
import { useEmployeeGate } from '../lib/useEmployeeGate';
import { loadQcProjects, uploadQcImage } from '../lib/qcData';
import { checkProgress, defectFloor, guessRoom, inspectionPlans, progressOf, qcDate, type QcDefect, type QcRoom } from '../lib/qc';
import { floorRank, QC_FLOORS } from '../lib/qcPlans';
import PortalHeader from '../components/PortalHeader';
import EmployeeSideMenu from '../components/empleados/EmployeeSideMenu';
import AsyncButton from '../components/AsyncButton';
import { QcFloorPlans } from '../components/qc/QcPlan';
import { QcSheetActions } from '../components/qc/QcSheet';
import QcRooms from '../components/qc/QcRooms';
import QcDefectList from '../components/qc/QcDefectList';
import QcDefectForm, { type QcDefectPreset } from '../components/qc/QcDefectForm';
import QcDefectSheet from '../components/qc/QcDefectSheet';
import QcSignaturePad from '../components/qc/QcSignaturePad';
import { QcCheckBar, QcCountChips } from '../components/qc/QcCounts';
import { qcBtn, qcBtnLight, qcBtnText } from '../components/qc/QcModal';
import { useQcBundle } from '../components/qc/useQcBundle';

type Tab = 'rooms' | 'plan' | 'defects';
const TABS: Tab[] = ['rooms', 'plan', 'defects'];

export default function EmpleadosQCInspection() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab: Tab = TABS.includes(sp.get('tab') as Tab) ? (sp.get('tab') as Tab) : 'rooms';
  const gate = useEmployeeGate('qc');
  const { bundle, urls, error, loading, reload, num } = useQcBundle(gate.ready ? id : undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const [form, setForm] = useState<{ preset?: QcDefectPreset; defect?: QcDefect; checkKey?: string } | null>(null);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [signOpen, setSignOpen] = useState(false);
  const [err, setErr] = useState('');
  const [planBusy, setPlanBusy] = useState(false);
  const [floor, setFloor] = useState('');
  const [newFloor, setNewFloor] = useState(''); // planta que se va a añadir con el siguiente archivo
  const [projectName, setProjectName] = useState('');
  const pid = bundle?.inspection.project_id;
  React.useEffect(() => {
    if (!pid) return;
    loadQcProjects().then((ps) => setProjectName(ps.find((p) => p.id === pid)?.name ?? '')).catch(() => {});
  }, [pid]);

  if (!gate.ready || loading) {
    return <div className="min-h-screen bg-almond flex items-center justify-center"><span translate="no" className="material-symbols-outlined animate-spin text-3xl text-primary">refresh</span></div>;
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
        <p className="text-center text-primary/70 py-16">{error ? t('empleados.qc.err.load', { msg: error }) : t('empleados.qc.notFound')}</p>
      </div>
    );
  }

  const { inspection: insp, defects } = bundle;
  const isInspector = !!gate.employee?.id && insp.inspector_id === gate.employee.id;
  const sheet = defects.find((d) => d.id === sheetId) ?? null;
  const plans = inspectionPlans(insp);
  const curFloor = plans.some((p) => p.floor === floor) ? floor : plans[0]?.floor ?? '';
  const curPlan = plans.find((p) => p.floor === curFloor);
  const planUrl = curPlan ? urls[curPlan.path] : undefined;
  const missingFloors = QC_FLOORS.filter((f) => !plans.some((p) => p.floor === f));
  const cp = checkProgress(insp);
  const allChecked = cp.total > 0 && cp.done === cp.total;
  const openCount = progressOf(defects).open;
  const done = insp.status !== 'in_progress';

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
      // sustituye la planta actual o añade la nueva; los pins guardan su planta, así que no se mueven
      const f = newFloor || curFloor || 'gf';
      const next = [...plans.filter((p) => p.floor !== f), { floor: f, path }]
        .sort((a, b) => floorRank(a.floor) - floorRank(b.floor));
      const { error: e } = await supabase.from('qc_inspections').update({ floor_plans: next, floor_plan: next[0].path }).eq('id', insp.id);
      if (e) throw e;
      setFloor(f);
      if (sp.get('planErr')) setSp({ tab: 'plan' }, { replace: true });
      await reload();
    } catch (e) {
      setErr(t('empleados.qc.err.photo', { msg: (e as Error).message }));
    } finally {
      setPlanBusy(false); setNewFloor('');
    }
  };
  const setInspStatus = async (status: 'in_progress' | 'completed') => {
    const { error: e } = await supabase.from('qc_inspections').update({ status }).eq('id', insp.id);
    if (e) { setErr(t('empleados.qc.err.generic')); return; }
    await reload();
  };
  const failItem = (room: QcRoom, itemKey: string, category: string) =>
    setForm({ preset: { room: room.name, ...(room.floor ? { floor: room.floor } : {}), category, title:t(`empleados.qc.checkTitle.${itemKey}`) }, checkKey: `${room.id}:${itemKey}` });
  const pickOnPlan = (x: number, y: number, f: string) =>
    setForm({ preset: { pin_x: x, pin_y: y, floor: f, room: guessRoom(defects.filter((d) => defectFloor(d, plans) === f), x, y) } });

  const planBlock = (
    <div>
      <QcFloorPlans plans={plans} urls={urls} floor={curFloor} onFloor={setFloor} defects={defects} num={num} onPick={pickOnPlan} onPinClick={(d) => setSheetId(d.id)} />
      {!planUrl && <p className="text-[15px] text-gray-700 bg-white rounded-2xl border border-gray-200 px-4 py-6 text-center">{t('empleados.qc.noPlanYet')}</p>}
      <div className="flex flex-wrap items-center gap-x-4 mt-1">
        <label htmlFor="qc-plan-upload" aria-busy={planBusy} className={`${qcBtnText} cursor-pointer ${planBusy ? 'pointer-events-none opacity-50' : ''}`}
          onClick={() => setNewFloor('')}>
          <span translate="no" className={`material-symbols-outlined text-lg ${planBusy ? 'animate-spin' : ''}`}>{planBusy ? 'progress_activity' : 'upload'}</span>
          {planBusy ? t('empleados.qc.uploading') : planUrl ? t('empleados.qc.replacePlan') : t('empleados.qc.uploadPlan')}
        </label>
        {plans.length > 0 && missingFloors.length > 0 && !planBusy && (
          <label className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-primary/75">
            <span translate="no" className="material-symbols-outlined text-lg">add</span>
            <select className="bg-transparent border-0 p-0 pr-6 font-semibold text-primary/75 focus:ring-0" value="" data-testid="qc-add-floor"
              aria-label={t('empleados.qc.addFloor')}
              onChange={(e) => { setNewFloor(e.target.value); document.getElementById('qc-plan-upload')?.click(); }}>
              <option value="">{t('empleados.qc.addFloor')}</option>
              {missingFloors.map((f) => <option key={f} value={f}>{t(`empleados.qc.planFloor.${f}`)}</option>)}
            </select>
          </label>
        )}
      </div>
      <input id="qc-plan-upload" data-testid="qc-plan-upload" type="file" accept="image/*" className="hidden" disabled={planBusy}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void uploadPlan(f); }} />
    </div>
  );

  return (
    <div className="min-h-screen bg-almond overflow-x-hidden">
      {header}
      <main className={`${tab === 'plan' ? 'max-w-6xl' : 'max-w-3xl'} mx-auto px-4 pt-4 pb-32`}>
        <button type="button" onClick={() => navigate('/empleados/qc')} className={`${qcBtnText} -ml-1`}>
          <span translate="no" className="material-symbols-outlined text-lg">arrow_back</span>{t('empleados.qc.back')}
        </button>
        <div className="mt-1 mb-4 space-y-2">
          <h1 className="text-[28px] leading-tight font-serif text-primary break-words" data-testid="qc-insp-title">{insp.unit_label}</h1>
          <p className="text-[15px] text-gray-700">{[projectName, t(`empleados.qc.type.${insp.type}`), qcDate(insp.inspection_date, i18n.language)].filter(Boolean).join(' · ')}</p>
          <QcCountChips defects={defects} />
          <QcCheckBar done={cp.done} total={cp.total} />
          {insp.contractor_name && <p className="text-[15px] text-gray-700"><span translate="no" className="material-symbols-outlined text-lg align-[-4px] mr-1">engineering</span>{insp.contractor_name}</p>}
          <QcSheetActions inspection={insp} defects={defects} urls={urls} num={num} projectName={projectName} />
        </div>

        <div className="flex gap-1 bg-white rounded-2xl p-1 border border-gray-200 mb-4 sticky top-2 z-20 shadow-sm" role="tablist">
          {TABS.map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} data-testid={`qc-tab-${k}`}
              onClick={() => setSp({ tab: k }, { replace: true })}
              className={`flex-1 min-h-[44px] rounded-xl text-[15px] font-semibold transition ${tab === k ? 'bg-primary text-white' : 'text-gray-700 hover:bg-almond'}`}>
              {t(`empleados.qc.tab.${k}`)}{k === 'defects' && defects.length ? ` (${defects.length})` : ''}
            </button>
          ))}
        </div>
        {err && <p className="text-red-700 text-[15px] mb-3" role="alert">{err}</p>}
        {error && <p className="text-red-700 text-[15px] mb-3" role="alert">{t('empleados.qc.err.load', { msg: error })}</p>}
        {sp.get('planErr') && !planUrl && <p className="text-red-700 text-[15px] mb-3" role="alert">{t('empleados.qc.err.photo', { msg: t('empleados.qc.uploadPlan') })}</p>}

        {tab === 'rooms' && <QcRooms inspection={insp} defects={defects} num={num} onFail={failItem} onOpenDefect={(d) => setSheetId(d.id)} onChanged={reload} />}
        {tab === 'plan' && (
          <div className="lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-6 lg:items-start">
            {planBlock}
            <div className="hidden lg:block"><QcDefectList defects={defects} num={num} urls={urls} onOpen={(d) => setSheetId(d.id)} /></div>
          </div>
        )}
        {tab === 'defects' && <QcDefectList defects={defects} num={num} urls={urls} onOpen={(d) => setSheetId(d.id)} />}

        <section className="mt-8 bg-white rounded-2xl border border-gray-200 p-4 sm:p-5 space-y-3 max-w-3xl" data-testid="qc-final-step">
          <h2 className="text-lg font-serif text-primary">{t('empleados.qc.finalStep')}</h2>
          <p className="text-[15px] text-gray-700">
            {done ? t('empleados.qc.inspectionDone') : allChecked ? t('empleados.qc.finalReady') : t('empleados.qc.finalPending', { left: cp.total - cp.done })}
          </p>
          {insp.signed_at ? (
            <p className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-green-50 text-green-800 text-[15px] font-medium" data-testid="qc-signed-badge">
              <span translate="no" className="material-symbols-outlined">verified</span>
              {t('empleados.qc.signedBy', { name: insp.client_name || '', date: qcDate(insp.signed_at, i18n.language) })}
            </p>
          ) : (
            <button type="button" className={`${allChecked ? qcBtnLight : qcBtnText} w-full sm:w-auto`} onClick={() => setSignOpen(true)} data-testid="qc-sign-btn">
              <span translate="no" className="material-symbols-outlined">draw</span>{t('empleados.qc.sign')}
            </button>
          )}
          {!done
            ? <AsyncButton className={`${allChecked ? qcBtn : qcBtnLight} w-full sm:w-auto`} onClick={() => setInspStatus('completed')} data-testid="qc-complete">
                <span translate="no" className="material-symbols-outlined">task_alt</span>{t('empleados.qc.complete')}</AsyncButton>
            : insp.status === 'completed' && <AsyncButton className={`${qcBtnText}`} onClick={() => setInspStatus('in_progress')}>{t('empleados.qc.reopenInspection')}</AsyncButton>}
        </section>
      </main>

      {!done && (
        <div className="fixed inset-x-0 bottom-0 z-[150] bg-white/95 backdrop-blur border-t border-gray-200 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="max-w-3xl mx-auto">
            <button type="button" className={`${qcBtn} w-full text-base`} onClick={() => setForm({})} data-testid="qc-add-defect">
              <span translate="no" className="material-symbols-outlined">add_a_photo</span>{t('empleados.qc.newDefect')}
            </button>
          </div>
        </div>
      )}

      {sheet && !form && (
        <QcDefectSheet defect={sheet} inspection={insp} num={num.get(sheet.id)} urls={urls} isInspector={isInspector} isStaff={gate.isStaff}
          onClose={() => setSheetId(null)} onChanged={reload} onEdit={() => setForm({ defect: sheet })} />
      )}
      {form && (
        <QcDefectForm inspection={insp} defect={form.defect} preset={{ floor: plans.length ? curFloor : null, ...form.preset }} defects={defects} onClose={() => setForm(null)} onSaved={onDefectSaved} />
      )}
      {signOpen && <QcSignaturePad inspection={insp} projectName={projectName} openCount={openCount} onClose={() => setSignOpen(false)} onSaved={async () => { setSignOpen(false); await reload(); }} />}
    </div>
  );
}
