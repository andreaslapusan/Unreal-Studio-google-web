/**
 * DashboardOverview — pantalla de inicio del panel admin (?view=dashboard).
 * Vista genérica de un vistazo: KPIs del negocio y lo que requiere atención.
 * Las cifras vienen de un RPC SECURITY DEFINER (las tablas tienen RLS que
 * bloquea el conteo directo desde el cliente).
 */
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';

interface Stats {
  properties: number; clients: number; employees: number; agencies: number;
  pending_applications: number; unread: number; tasks: number; pending_vacations: number; overdue: number;
}

const card = "bg-white rounded-2xl p-4 md:p-5 shadow-sm border text-left w-full flex flex-col gap-3 transition hover:shadow-md active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

const DashboardOverview: React.FC = () => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const [s, setS] = useState<Stats | null>(null);

  useEffect(() => {
    void (async () => {
      const { data } = await supabase.rpc('admin_dashboard_stats');
      if (data && !(data as any).error) setS(data as Stats);
    })();
  }, []);

  // Rojo solo si hay algo pendiente; un pendiente a 0 se apaga (no compite con lo que sí requiere acción).
  const Stat = ({ icon, label, value, to, alert }: { icon: string; label: string; value: number; to: string; alert?: boolean }) => {
    const hot = alert && value > 0, idle = alert && s && value === 0;
    return (
      <button onClick={() => navigate(to)} className={`ov-card ${card} ${hot ? 'border-red-100' : 'border-primary/5'}`}>
        <span className={`ov-icon w-10 h-10 rounded-xl flex items-center justify-center ${hot ? 'bg-red-50 text-red-600' : 'bg-almond/70 text-primary/70'}`}><span translate="no" className="material-symbols-outlined text-[22px] leading-none">{icon}</span></span>
        <span className={`ov-num ${value > 999 ? 'ov-num--long' : ''} text-3xl md:text-4xl font-black tabular-nums leading-none ${hot ? 'text-red-600' : idle ? 'text-primary/30' : 'text-primary'}`}>{s ? value : '—'}</span>
        <span className="ov-label text-[11px] font-bold uppercase tracking-wider text-primary/60 leading-snug">{label}</span>
      </button>
    );
  };

  const chip = "ov-chip min-h-[44px] text-sm font-bold bg-white border border-amber-200 text-primary px-4 py-2 rounded-xl text-left hover:bg-amber-100 active:scale-[0.98] transition";
  // "Tareas" = admin_unread_count, mismas reglas que la pestaña Tareas de Notificaciones (incluye vacaciones).
  const attention = s ? ((s.tasks ?? 0) + s.pending_applications) : 0;

  return (
    <div className="animate-in fade-in duration-500">
      <header className="ov-head mb-6 md:mb-8">
        <h1 className="font-serif text-3xl md:text-4xl text-primary leading-tight">{t('admin.overview.title', { defaultValue: 'Resumen' })}</h1>
        <p className="text-sm text-primary/60 mt-1 first-letter:uppercase">{new Date().toLocaleDateString(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </header>

      {/* Requiere atención */}
      {s && attention > 0 && (
        <div className="ov-notice bg-amber-50 border border-amber-200 rounded-2xl p-4 md:p-5 mb-6 md:mb-8">
          <h2 className="text-sm font-black uppercase tracking-widest text-amber-700 mb-3 flex items-center gap-2">
            <span translate="no" className="material-symbols-outlined text-base">priority_high</span> {t('admin.overview.needsAttention', { defaultValue: 'Requiere tu atención' })}
          </h2>
          <div className="ov-chips flex flex-col sm:flex-row sm:flex-wrap gap-2">
            {(s.tasks ?? 0) > 0 && <button onClick={() => navigate('/admin?view=notifications')} className={chip}>{t('admin.overview.tasksPendingChip', { count: s.tasks })}</button>}
            {s.pending_applications > 0 && <button onClick={() => navigate('/admin?view=agencias')} className={chip}>{t('admin.overview.agenciesReviewChip', { count: s.pending_applications })}</button>}
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="ov-grid grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
        <Stat icon="home_work" label={t('admin.overview.properties', { defaultValue: 'Propiedades' })} value={s?.properties ?? 0} to="/admin?view=projects" />
        <Stat icon="person" label={t('admin.overview.activeClients')} value={s?.clients ?? 0} to="/admin?view=clients&status=active" />
        <Stat icon="badge" label={t('admin.overview.employees', { defaultValue: 'Empleados' })} value={s?.employees ?? 0} to="/admin?view=employees" />
        <Stat icon="public" label={t('admin.overview.agencies', { defaultValue: 'Agencias' })} value={s?.agencies ?? 0} to="/admin?view=agencias" />
        <Stat icon="notifications" label={t('admin.overview.tasksPending', { defaultValue: 'Tareas pendientes' })} value={s?.tasks ?? 0} to="/admin?view=notifications" alert />
        <Stat icon="payments" label={t('admin.overview.overduePayments', { defaultValue: 'Pagos vencidos' })} value={s?.overdue ?? 0} to="/admin?view=notifications" alert />
        <Stat icon="beach_access" label={t('admin.overview.vacationsPending', { defaultValue: 'Vacaciones pend.' })} value={s?.pending_vacations ?? 0} to="/admin?view=calendar" alert />
        <Stat icon="public" label={t('admin.overview.agenciesReview', { defaultValue: 'Agencias por revisar' })} value={s?.pending_applications ?? 0} to="/admin?view=agencias" alert />
      </div>
    </div>
  );
};

export default DashboardOverview;
