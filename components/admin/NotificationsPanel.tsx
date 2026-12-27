/**
 * NotificationsPanel — centro de TAREAS del admin (?view=notifications).
 *
 * Dos pestañas:
 *  - TAREAS (acción): lo único que cuenta para el badge. Pagos vencidos, avisos de
 *    obra (sin reporte/estancada), pago reclamado a verificar, vacaciones por
 *    aprobar, (clientes sin propiedad, baja prioridad). Las CALCULADAS (vencidos,
 *    obra) se limpian solas al corregir la causa; las de EVENTO (pago reclamado,
 *    vacaciones) se cierran con "Hecho".
 *  - ACTIVIDAD (info): feed de solo lectura — logins de clientes, fichajes tarde,
 *    genéricas. Sin badge, sin botones. Auto-purga a 7 días.
 *
 * Fuente: RPCs SECURITY DEFINER admin_notifications_* + admin_attention_panel
 * (overdue_payments, construction_alerts, clients_no_property).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { uiLocale } from '../../lib/dateLocale';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import AsyncButton from '../AsyncButton';
import { fuzzyIncludes } from '../../lib/fold';

interface Notif {
  id: string; type: string; title: string; body: string | null; severity: string;
  entity_type: string | null; entity_id: string | null; actor_name: string | null;
  actor_email: string | null; metadata: Record<string, any> | null; is_read: boolean; created_at: string;
}
interface OverduePayment { id: string; label: string; amount: number; currency: string; due_date: string; client_name: string; client_id: string; }
interface ConstructionAlert { project_id: string; project_name: string; completion_percent: number | null; construction_update_date: string | null; has_report: boolean; days_since: number | null; }
interface ClientLite { id: string; name: string; email: string | null; }

interface PendingAgencyApp { id: string; agency_name: string; email: string; country: string | null; created_at: string; }
interface PendingVacation { id: string; employee_name: string | null; start_date: string; end_date: string; type: string | null; note: string | null; }

// Tipos que van al feed de ACTIVIDAD (info). vacation_request es solo log: la TAREA
// de aprobar se calcula de employee_vacations (pendientes), no de la notificación.
const INFO_TYPES = new Set(['client_login', 'client_password_change', 'agency_application', 'agency_password_change', 'agency_login', 'agency_contract_upload', 'agency_project_contract_request', 'agency_client_signed_upload', 'agency_assistant_handoff', 'late_checkin', 'generic', 'vacation_request', 'listing_intake']);
const INFO_META: Record<string, { icon: string; labelKey: string; def: string; color: string }> = {
  client_login: { icon: 'login', labelKey: 'admin.notif.typeClientLogin', def: 'Acceso de cliente', color: 'text-primary bg-almond' },
  client_password_change: { icon: 'key', labelKey: 'admin.notif.typeClientPwChange', def: 'Cambio de contraseña', color: 'text-amber-700 bg-amber-50' },
  agency_application: { icon: 'storefront', labelKey: 'admin.notif.typeAgencyApp', def: 'Solicitud de agencia', color: 'text-emerald-700 bg-emerald-50' },
  agency_assistant_handoff: { icon: 'support_agent', labelKey: 'admin.notif.typeAgencyAssistant', def: 'Asistente → equipo', color: 'text-amber-700 bg-amber-50' },
  agency_project_contract_request: { icon: 'gavel', labelKey: 'admin.notif.typeAgencyProjReq', def: 'Acuerdo de proyecto pedido', color: 'text-amber-700 bg-amber-50' },
  agency_client_signed_upload: { icon: 'task', labelKey: 'admin.notif.typeAgencyClientSigned', def: 'Firmado por el cliente (agencia)', color: 'text-emerald-700 bg-emerald-50' },
  agency_contract_upload: { icon: 'description', labelKey: 'admin.notif.typeAgencyContract', def: 'Contrato subido (agencia)', color: 'text-emerald-700 bg-emerald-50' },
  agency_login: { icon: 'login', labelKey: 'admin.notif.typeAgencyLogin', def: 'Acceso de agencia', color: 'text-primary bg-almond' },
  agency_password_change: { icon: 'key', labelKey: 'admin.notif.typeAgencyPwChange', def: 'Cambio de contraseña (agencia)', color: 'text-amber-700 bg-amber-50' },
  late_checkin: { icon: 'schedule', labelKey: 'admin.notif.typeLateCheckin', def: 'Fichaje tarde', color: 'text-orange-600 bg-orange-50' },
  vacation_request: { icon: 'beach_access', labelKey: 'admin.notif.typeVacation', def: 'Solicitud de vacaciones', color: 'text-amber-600 bg-amber-50' },
  listing_intake: { icon: 'add_home_work', labelKey: 'admin.notif.typeListingIntake', def: 'Nuevo listing', color: 'text-emerald-700 bg-emerald-50' },
  generic: { icon: 'notifications', labelKey: 'admin.notif.typeGeneric', def: 'Aviso', color: 'text-gray-600 bg-gray-100' },
};
const ACT_FILTERS: { value: string; def: string }[] = [
  { value: 'all', def: 'Todo' },
  { value: 'listing_intake', def: 'Nuevos listings' },
  { value: 'client_login', def: 'Accesos de clientes' },
  { value: 'client_password_change', def: 'Cambios de contraseña' },
  { value: 'agency_application', def: 'Solicitudes de agencias' },
  { value: 'agency_password_change', def: 'Contraseñas de agencias' },
  { value: 'agency_login', def: 'Accesos de agencias' },
  { value: 'agency_contract_upload', def: 'Contratos de agencias' },
  { value: 'agency_project_contract_request', def: 'Acuerdos de proyecto' },
  { value: 'agency_assistant_handoff', def: 'Preguntas del asistente' },
  { value: 'agency_client_signed_upload', def: 'Firmados por clientes' },
  { value: 'late_checkin', def: 'Fichajes tarde' },
  { value: 'vacation_request', def: 'Solicitudes de vacaciones' },
  { value: 'generic', def: 'Avisos' },
];
const SELECT_CLS = 'rounded-lg border border-gray-200 py-1.5 text-sm bg-white';

// Cuerpo del evento en el IDIOMA del admin, reconstruido desde datos estructurados
// (actor_name + metadata), en vez del body guardado en español. Cae al body si no
// hay datos suficientes.
function locBody(n: any, t: any): string {
  const m = n.metadata || {};
  const d = (s: string) => { try { return new Date(s + 'T00:00:00').toLocaleDateString(uiLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' }); } catch { return s; } };
  switch (n.type) {
    case 'client_login':
      return t('admin.notif.b_clientLogin', { defaultValue: 'Ha entrado en su portal' });
    case 'client_password_change':
      return t('admin.notif.b_clientPwChange', { defaultValue: 'Ha cambiado su contraseña' });
    case 'agency_application':
      return t('admin.notif.b_agencyApp', { defaultValue: 'Nueva solicitud de alta{{country}}', country: m.country ? ` · ${m.country}` : '' });
    case 'agency_assistant_handoff':
    case 'agency_project_contract_request':
    case 'agency_client_signed_upload':
      return n.body || '';
    case 'agency_contract_upload':
      return t('admin.notif.t_contract', { defaultValue: 'Ha subido su contrato firmado' });
    case 'agency_login':
      return t('admin.notif.b_clientLogin', { defaultValue: 'Ha entrado en su portal' });
    case 'agency_password_change':
      return t('admin.notif.b_clientPwChange', { defaultValue: 'Ha cambiado su contraseña' });
    case 'late_checkin':
      return m.checkin ? t('admin.notif.b_lateCheckin', { defaultValue: 'Entrada a las {{checkin}} (horario {{start}} +{{margin}} min de margen)', checkin: m.checkin, start: m.start, margin: m.margin }) : (n.body || '');
    case 'vacation_request':
      return m.start ? `${d(m.start)} → ${d(m.end)} · ${t('admin.notif.vtype_' + (m.vtype || 'vacaciones'), { defaultValue: m.vtype || 'vacaciones' })}` : (n.body || '');
    case 'payment_claim': {
      const label = (n.body || '').replace(/^Pago:\s*/i, '');
      return t('admin.notif.b_paymentClaim', { defaultValue: 'Pago: {{label}}', label });
    }
    default:
      return n.body || '';
  }
}

function fmtWhen(iso: string): string {
  try { return new Date(iso).toLocaleString(uiLocale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return iso; }
}
// Fecha date-only (YYYY-MM-DD) sin desfase de -1 día (T00:00:00 local). Helper de
// MÓDULO — el `d()` de locBody es local a esa función y no está en scope en el render.
function fmtDateOnly(s: string | null | undefined): string {
  if (!s) return '';
  try { return new Date(s + 'T00:00:00').toLocaleDateString(uiLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' }); } catch { return s; }
}
function fmtMoney(n: number, c: string): string {
  try { return new Intl.NumberFormat('es-ES', { style: 'currency', currency: c || 'EUR', maximumFractionDigits: 0 }).format(n); } catch { return `${c} ${n}`; }
}

const NotificationsPanel: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'tasks' | 'activity'>('tasks');
  const [items, setItems] = useState<Notif[]>([]);
  const [loading, setLoading] = useState(true);
  const [overdue, setOverdue] = useState<OverduePayment[]>([]);
  const [missingReports, setMissingReports] = useState<ConstructionAlert[]>([]);
  const [staleProps, setStaleProps] = useState<ConstructionAlert[]>([]);
  const [pendingVacs, setPendingVacs] = useState<PendingVacation[]>([]);
  const [noProp, setNoProp] = useState<ClientLite[]>([]);
  const [agencyApps, setAgencyApps] = useState<PendingAgencyApp[]>([]);
  const [projReqs, setProjReqs] = useState<{ id: string; created_at: string; client_name: string | null; listing_partners: { agency_name: string } | null; projects: { name: string } | null }[]>([]);
  const [toSign, setToSign] = useState<{ id: string; agency_name: string; email: string; uploaded_at: string }[]>([]);
  // Filtros/orden del feed de Actividad.
  const [actType, setActType] = useState<string>('all');
  const [actSearch, setActSearch] = useState('');
  const [actOrder, setActOrder] = useState<'recent' | 'old'>('recent');
  const [actLimit, setActLimit] = useState(20); // scroll infinito: cuántas mostrar
  const sentinelRef = useRef<HTMLLIElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    await supabase.rpc('admin_notifications_cleanup');
    const [{ data: notifs }, { data: panel }] = await Promise.all([
      supabase.rpc('admin_notifications_list', { p_type: null, p_only_unread: false, p_limit: 300 }),
      supabase.rpc('admin_attention_panel'),
    ]);
    const { data: ts } = await supabase.rpc('admin_agency_contracts_to_sign');
    setToSign((ts as any[]) ?? []);
    const { data: pr } = await supabase.from('agency_requests').select('id, created_at, client_name, listing_partners(agency_name), projects(name)').eq('type', 'project_contract').is('template_path', null).neq('status', 'cancelled').order('created_at');
    setProjReqs((pr as any[]) ?? []);
    setItems((notifs as Notif[]) ?? []);
    const p = (panel as any) ?? {};
    setOverdue((p.overdue_payments as OverduePayment[]) ?? []);
    setStaleProps((p.stale_properties as ConstructionAlert[]) ?? []);
    setMissingReports((p.missing_reports as ConstructionAlert[]) ?? []);
    setPendingVacs((p.pending_vacations as PendingVacation[]) ?? []);
    setNoProp((p.clients_no_property as ClientLite[]) ?? []);
    setAgencyApps((p.pending_agency_apps as PendingAgencyApp[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  // "Hecho": cierra una tarea de EVENTO (marca resuelta). No hay estado leído/no-leído.
  const resolve = async (id: string) => {
    setItems((prev) => prev.filter((n) => n.id !== id));
    const { error } = await supabase.rpc('admin_notifications_mark_read', { p_id: id, p_read: true });
    if (error) { alert(t('admin.common.actionFailed')); await load(); } // vuelve a mostrar la tarea
  };

  // Eventos abiertos por tipo (sin resolver).
  const claims = useMemo(() => items.filter((n) => n.type === 'payment_claim' && !n.is_read), [items]);

  // Feed de Actividad: detallado, filtrable y ordenable (quién / qué / cuándo).
  const activity = useMemo(() => {
    let arr = items.filter((n) => INFO_TYPES.has(n.type));
    if (actType !== 'all') arr = arr.filter((n) => n.type === actType);
    const q = actSearch.trim().toLowerCase();
    if (q) arr = arr.filter((n) => fuzzyIncludes(`${n.title} ${n.body || ''} ${n.actor_name || ''} ${n.actor_email || ''}`, q));
    arr = [...arr].sort((a, b) => actOrder === 'recent' ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at));
    return arr;
  }, [items, actType, actSearch, actOrder]);

  // Al cambiar de filtro/orden/pestaña, reinicia la ventana de scroll infinito.
  useEffect(() => { setActLimit(20); }, [actType, actSearch, actOrder, tab]);

  // Scroll infinito: al llegar al fondo del feed, carga más automáticamente (hasta el máximo).
  useEffect(() => {
    if (tab !== 'activity') return;
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) setActLimit((n) => (n < activity.length ? n + 20 : n));
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [tab, activity.length]);

  const obraCount = missingReports.length + staleProps.length;
  const cobrosCount = overdue.length + claims.length;
  const equipoCount = pendingVacs.length; // clients_no_property es baja prioridad, no cuenta
  const taskCount = cobrosCount + obraCount + equipoCount + agencyApps.length + toSign.length + projReqs.length;

  // Resumen "empieza tu día"
  const summaryParts: string[] = [];
  if (overdue.length) summaryParts.push(t('admin.notif.sumOverdue', { defaultValue: '{{n}} por cobrar', n: overdue.length }));
  if (claims.length) summaryParts.push(t('admin.notif.sumClaims', { defaultValue: '{{n}} por verificar', n: claims.length }));
  if (pendingVacs.length) summaryParts.push(t('admin.notif.sumVacs', { defaultValue: '{{n}} vacaciones', n: pendingVacs.length }));
  if (agencyApps.length) summaryParts.push(t('admin.notif.sumAgencyApps', { defaultValue: '{{n}} agencias por revisar', n: agencyApps.length }));
  if (obraCount) summaryParts.push(t('admin.notif.sumObra', { defaultValue: '{{n}} obra sin actualizar', n: obraCount }));

  const Chip: React.FC<{ n: number }> = ({ n }) => n > 0 ? <span className="text-[10px] font-black bg-primary/10 text-primary rounded-full px-2 py-0.5">{n}</span> : null;
  const groupTitle = (icon: string, title: string, n: number) => (
    <div className="flex items-center gap-2 mb-3 mt-1">
      <span translate="no" className="material-symbols-outlined text-primary/60 text-base">{icon}</span>
      <h3 className="text-xs font-black uppercase tracking-widest text-primary/60">{title}</h3>
      <Chip n={n} />
    </div>
  );
  const Row: React.FC<{ icon: string; color: string; children: React.ReactNode; actions: React.ReactNode }> = ({ icon, color, children, actions }) => (
    <li className="flex items-start gap-3 rounded-2xl border border-gray-100 bg-white p-4">
      <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${color}`}><span translate="no" className="material-symbols-outlined text-[20px]">{icon}</span></span>
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex flex-col items-end gap-2 shrink-0">{actions}</div>
    </li>
  );
  const PrimaryBtn: React.FC<{ onClick: () => void; label: string }> = ({ onClick, label }) => (
    <button onClick={onClick} className="inline-flex items-center gap-1 text-[11px] font-bold text-white bg-primary rounded-full px-3 py-1.5 hover:bg-black transition whitespace-nowrap">{label} <span translate="no" className="material-symbols-outlined text-sm">arrow_forward</span></button>
  );

  return (
    <div className="animate-in fade-in duration-500">
      <div className="mb-5">
        <h1 className="text-2xl font-black uppercase tracking-widest text-primary/20">{t('admin.notif.title')}</h1>
        <p className="text-xs text-primary/50 mt-1">
          {taskCount > 0
            ? `${t('admin.notif.startDay', { defaultValue: 'Para hoy' })}: ${summaryParts.join(' · ')}`
            : t('admin.notif.allClear', { defaultValue: 'Todo al día. No tienes tareas pendientes.' })}
        </p>
      </div>

      {/* Pestañas */}
      <div className="flex items-center gap-1 mb-6 border-b border-gray-100">
        <button onClick={() => setTab('tasks')} className={`relative px-4 py-2.5 text-xs font-black uppercase tracking-widest transition ${tab === 'tasks' ? 'text-primary border-b-2 border-primary' : 'text-primary/40 hover:text-primary/70'}`}>
          {t('admin.notif.tabTasks', { defaultValue: 'Tareas' })}
          {taskCount > 0 && <span className="ml-2 text-[10px] bg-primary text-white rounded-full px-1.5 py-0.5">{taskCount}</span>}
        </button>
        <button onClick={() => setTab('activity')} className={`px-4 py-2.5 text-xs font-black uppercase tracking-widest transition ${tab === 'activity' ? 'text-primary border-b-2 border-primary' : 'text-primary/40 hover:text-primary/70'}`}>
          {t('admin.notif.tabActivity', { defaultValue: 'Actividad' })}
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><span translate="no" className="material-symbols-outlined animate-spin text-3xl text-primary/30">refresh</span></div>
      ) : tab === 'tasks' ? (
        taskCount === 0 ? (
          <div className="text-center py-16">
            <span translate="no" className="material-symbols-outlined text-5xl text-green-500/50">check_circle</span>
            <p className="text-sm font-bold text-primary mt-3">{t('admin.notif.allClear', { defaultValue: 'Todo al día. No tienes tareas pendientes.' })}</p>
          </div>
        ) : (
          <div className="space-y-8">
            {/* COBROS */}
            {cobrosCount > 0 && (
              <div>
                {groupTitle('payments', t('admin.notif.grpCobros', { defaultValue: 'Cobros' }), cobrosCount)}
                <ul className="space-y-2">
                  {overdue.map((o) => (
                    <Row key={`ov-${o.id}`} icon="priority_high" color="text-red-600 bg-red-50"
                      actions={<PrimaryBtn onClick={() => navigate(`/admin?view=clients&q=${encodeURIComponent(o.client_name || '')}`)} label={t('admin.notif.actViewPayment', { defaultValue: 'Ver cobro' })} />}>
                      <p className="font-bold text-primary text-sm">{o.client_name}</p>
                      <p className="text-sm text-primary/70">{o.label} · <span className="text-red-600 font-bold">{fmtMoney(Number(o.amount), o.currency)}</span></p>
                      <p className="text-[11px] text-red-500 mt-0.5">{t('admin.notif.expiredOn', { date: fmtDateOnly(o.due_date) })}</p>
                    </Row>
                  ))}
                  {claims.map((n) => (
                    <Row key={n.id} icon="payments" color="text-green-700 bg-green-50"
                      actions={<>
                        <PrimaryBtn onClick={() => navigate(`/admin?view=clients${n.actor_name ? '&q=' + encodeURIComponent(n.actor_name) : ''}`)} label={t('admin.notif.actVerify', { defaultValue: 'Verificar' })} />
                        <AsyncButton onClick={() => resolve(n.id)} className="text-[10px] font-bold uppercase tracking-widest text-primary/40 hover:text-primary transition">{t('admin.notif.done', { defaultValue: 'Hecho' })}</AsyncButton>
                      </>}>
                      <p className="font-bold text-primary text-sm">{t('admin.notif.t_paymentClaim', { defaultValue: '{{name}} dice que ya pagó', name: n.actor_name || '' })}</p>
                      {locBody(n, t) && <p className="text-sm text-primary/70 mt-0.5">{locBody(n, t)}</p>}
                      <p className="text-[11px] text-primary/40 mt-1">{fmtWhen(n.created_at)}</p>
                    </Row>
                  ))}
                </ul>
              </div>
            )}

            {/* AGENCIAS — solicitudes pendientes (calculadas; se limpian solas al aprobar/rechazar) */}
            {agencyApps.length > 0 && (
              <div>
                {groupTitle('storefront', t('admin.notif.grpAgencias', { defaultValue: 'Agencias' }), agencyApps.length)}
                <ul className="space-y-2">
                  {agencyApps.map((a) => (
                    <Row key={`ag-${a.id}`} icon="storefront" color="text-emerald-700 bg-emerald-50"
                      actions={<PrimaryBtn onClick={() => navigate('/admin?view=agencias')} label={t('admin.notif.actReview', { defaultValue: 'Revisar' })} />}>
                      <p className="font-bold text-primary text-sm break-words">{a.agency_name}</p>
                      <p className="text-sm text-primary/70 break-all">{[a.email, a.country].filter(Boolean).join(' · ')}</p>
                      <p className="text-[11px] text-primary/40 mt-0.5">{t('admin.notif.t_agencyApp', { defaultValue: 'Solicitud de alta pendiente' })} · {fmtWhen(a.created_at)}</p>
                    </Row>
                  ))}
                </ul>
              </div>
            )}

            {projReqs.length > 0 && (
              <div>
                {groupTitle('gavel', t('admin.notif.grpProjReqs', { defaultValue: 'Acuerdos de proyecto por preparar' }), projReqs.length)}
                <ul className="space-y-2">
                  {projReqs.map((r) => (
                    <Row key={`pr-${r.id}`} icon="gavel" color="text-amber-700 bg-amber-50"
                      actions={<PrimaryBtn onClick={() => navigate('/admin?view=agencias')} label={t('admin.notif.actReview', { defaultValue: 'Revisar' })} />}>
                      <p className="font-bold text-primary text-sm break-words">{r.listing_partners?.agency_name ?? '—'}</p>
                      <p className="text-sm text-primary/70 break-words">{[r.projects?.name, r.client_name].filter(Boolean).join(' · ')}</p>
                      <p className="text-[11px] text-primary/40 mt-0.5">{fmtWhen(r.created_at)}</p>
                    </Row>
                  ))}
                </ul>
              </div>
            )}

            {toSign.length > 0 && (
              <div>
                {groupTitle('description', t('admin.notif.grpContracts', { defaultValue: 'Contratos por contrafirmar' }), toSign.length)}
                <ul className="space-y-2">
                  {toSign.map((a) => (
                    <Row key={`cs-${a.id}`} icon="description" color="text-emerald-700 bg-emerald-50"
                      actions={<PrimaryBtn onClick={() => navigate('/admin?view=agencias')} label={t('admin.notif.actReview', { defaultValue: 'Revisar' })} />}>
                      <p className="font-bold text-primary text-sm break-words">{a.agency_name}</p>
                      <p className="text-[11px] text-primary/40 mt-0.5">{t('admin.notif.t_contract', { defaultValue: 'Ha subido su contrato firmado' })} · {fmtWhen(a.uploaded_at)}</p>
                    </Row>
                  ))}
                </ul>
              </div>
            )}

            {/* OBRA — estancada (>30d) primero, luego reporte faltante */}
            {obraCount > 0 && (
              <div>
                {groupTitle('construction', t('admin.notif.grpObra', { defaultValue: 'Obra' }), obraCount)}
                <ul className="space-y-2">
                  {staleProps.map((c) => (
                    <Row key={`st-${c.project_id}`} icon="priority_high" color="text-red-600 bg-red-50"
                      actions={<PrimaryBtn onClick={() => navigate('/admin?view=projects')} label={t('admin.notif.actUpdateObra', { defaultValue: 'Actualizar estado' })} />}>
                      <p className="font-bold text-primary text-sm">{c.project_name}</p>
                      <p className="text-sm text-primary/70">{t('admin.notif.obraStale', { defaultValue: 'Obra sin novedades hace {{n}} días', n: c.days_since })}{typeof c.completion_percent === 'number' ? ` · ${c.completion_percent}%` : ''}</p>
                    </Row>
                  ))}
                  {missingReports.map((c) => (
                    <Row key={`mr-${c.project_id}`} icon="construction" color="text-amber-700 bg-amber-50"
                      actions={<PrimaryBtn onClick={() => navigate('/admin?view=projects')} label={t('admin.notif.actUploadReport', { defaultValue: 'Subir reporte' })} />}>
                      <p className="font-bold text-primary text-sm">{c.project_name}</p>
                      <p className="text-sm text-primary/70">
                        {c.days_since == null
                          ? t('admin.notif.obraNever', { defaultValue: 'Nunca se ha subido reporte de obra' })
                          : t('admin.notif.obraMissing', { defaultValue: 'Sin reporte nuevo hace {{n}} días', n: c.days_since })}
                        {typeof c.completion_percent === 'number' ? ` · ${c.completion_percent}%` : ''}
                      </p>
                    </Row>
                  ))}
                </ul>
              </div>
            )}

            {/* EQUIPO — vacaciones PENDIENTES (calculadas de employee_vacations; se
                limpian solas al aprobar/rechazar en Calendario). */}
            {(pendingVacs.length > 0 || noProp.length > 0) && (
              <div>
                {groupTitle('groups', t('admin.notif.grpEquipo', { defaultValue: 'Equipo' }), equipoCount)}
                <ul className="space-y-2">
                  {pendingVacs.map((v) => (
                    <Row key={v.id} icon="beach_access" color="text-amber-600 bg-amber-50"
                      actions={<PrimaryBtn onClick={() => navigate('/admin?view=calendar')} label={t('admin.notif.actApprove', { defaultValue: 'Aprobar / Rechazar' })} />}>
                      <p className="font-bold text-primary text-sm">{v.employee_name || '—'}</p>
                      <p className="text-sm text-primary/70">{fmtDateOnly(v.start_date)} → {fmtDateOnly(v.end_date)}{v.type ? ` · ${v.type}` : ''}</p>
                      {v.note && <p className="text-[12px] text-primary/50 mt-0.5">{v.note}</p>}
                    </Row>
                  ))}
                </ul>
                {noProp.length > 0 && (
                  <div className="mt-3">
                    <p className="text-[11px] font-bold uppercase tracking-widest text-primary/30 mb-2">{t('admin.notif.clientsNoProperty', { count: noProp.length })}</p>
                    <div className="flex flex-wrap gap-2">
                      {noProp.map((c) => (
                        <button key={c.id} onClick={() => navigate(`/admin?view=clients&q=${encodeURIComponent(c.name || '')}`)} className="text-xs bg-gray-50 text-primary/70 px-3 py-1 rounded-full hover:bg-primary/10">{c.name}</button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )
      ) : (
        // ACTIVIDAD — log detallado, filtrable y ordenable (quién / qué / cuándo)
        <>
          <div className="flex flex-wrap items-center gap-2 mb-4">
            <select value={actType} onChange={(e) => setActType(e.target.value)} className={SELECT_CLS}>
              {ACT_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.value === 'all' ? t('admin.notif.allTypes', { defaultValue: 'Todo' }) : t(`admin.notif.f_${f.value}`, { defaultValue: f.def })}</option>)}
            </select>
            <select value={actOrder} onChange={(e) => setActOrder(e.target.value as any)} className={SELECT_CLS}>
              <option value="recent">{t('admin.notif.orderRecent', { defaultValue: 'Más recientes' })}</option>
              <option value="old">{t('admin.notif.orderOld', { defaultValue: 'Más antiguas' })}</option>
            </select>
            <input value={actSearch} onChange={(e) => setActSearch(e.target.value)} placeholder={t('admin.notif.searchActor', { defaultValue: 'Buscar por nombre…' })} className="rounded-lg border border-gray-200 py-1.5 px-3 text-sm bg-white flex-1 min-w-[160px]" />
            <span className="text-xs text-primary/40 ml-auto">{t('admin.notif.notifCount', { count: activity.length })}</span>
          </div>
          {activity.length === 0 ? (
            <p className="text-center text-primary/40 py-12">{t('admin.notif.noActivity', { defaultValue: 'Sin actividad reciente.' })}</p>
          ) : (
            <ul className="space-y-2">
              {activity.slice(0, actLimit).map((n) => {
                const m = INFO_META[n.type] || INFO_META.generic;
                const who = n.actor_name || n.title;
                return (
                  <li key={n.id} className="flex items-start gap-3 rounded-2xl border border-gray-100 bg-white/60 p-3.5">
                    <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${m.color}`}><span translate="no" className="material-symbols-outlined text-[18px]">{m.icon}</span></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-primary text-sm">{who}</span>
                        <span className="text-[10px] uppercase tracking-widest text-primary/30">{t(m.labelKey, { defaultValue: m.def })}</span>
                      </div>
                      {locBody(n, t) && <p className="text-sm text-primary/60 mt-0.5">{locBody(n, t)}</p>}
                      {n.actor_email && <p className="text-[11px] text-primary/40">{n.actor_email}</p>}
                    </div>
                    <span className="text-[11px] text-primary/40 shrink-0 whitespace-nowrap">{fmtWhen(n.created_at)}</span>
                  </li>
                );
              })}
              <li ref={sentinelRef} className="h-px list-none" aria-hidden />
            </ul>
          )}
          {activity.length > 0 && (
            <p className="text-center text-primary/30 py-4 text-xs">
              {actLimit < activity.length
                ? t('admin.notif.loadingMore', { defaultValue: 'Cargando más…' })
                : t('admin.notif.endOfList', { defaultValue: '— No hay más —' })}
            </p>
          )}
        </>
      )}
    </div>
  );
};

export default NotificationsPanel;
