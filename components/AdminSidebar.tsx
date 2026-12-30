/**
 * AdminSidebar — menú lateral izquierdo FIJO y persistente del panel admin.
 *
 * Resuelve el problema de "te atascas en Marketing / no ves cómo salir":
 * está presente en TODAS las páginas admin (dashboard + marketing + portal +
 * agencias), con navegación entre secciones/submenús y logout SIEMPRE visible.
 *
 * - Secciones del dashboard → navegan a `/admin?view=<x>` (AdminDashboard lee
 *   el query param). Así el sidebar funciona igual desde cualquier página.
 * - Páginas independientes (Marketing, Portal, Agencias) → rutas reales.
 * - Sin iconos de fuente (evitamos el problema del subset de Material Symbols):
 *   navegación de texto, marcador de activo con barra lateral.
 *
 * Móvil: el sidebar se oculta (md:flex) y cada página mantiene su nav superior.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth-context';
import { DEMO_ADMIN_VIEWS, ADMIN_ONLY_VIEWS } from '../lib/permissions';
import BrandLogo from './BrandLogo';

export interface NavItem {
  key: string;
  label: string;
  to: string;
  /** icono Material Symbols representativo (gris, hereda el color del texto) */
  icon: string;
  /** view del dashboard que marca este item como activo (si aplica) */
  view?: string;
  /** ruta cuyo pathname marca este item como activo (si aplica) */
  path?: string;
}

/** Props opcionales para reutilizar el MISMO sidebar en otros portales (p.ej. agencias). Sin props = admin. */
interface AdminSidebarProps {
  items?: NavItem[];
  footerItem?: NavItem;
  basePath?: string;
  panelLabel?: string;
  onLogout?: () => void;
  /** avisa del nº de notificaciones sin leer (lo enseña también el menú móvil) */
  onUnread?: (n: number) => void;
}

/** Menú del panel admin (escritorio y móvil comparten lista y orden). `visible` aplica demo + vistas solo-admin. */
export function useAdminNav() {
  const { t } = useTranslation();
  const { role } = useAuth();
  const all: NavItem[] = [
    { key: 'dashboard', icon: 'dashboard', label: t('admin.nav.dashboard', 'Dashboard'), to: '/admin?view=dashboard', view: 'dashboard' },
    { key: 'notifications', icon: 'notifications', label: t('admin.nav.notifications', 'Notificaciones'), to: '/admin?view=notifications', view: 'notifications' },
    { key: 'cobros', icon: 'payments', label: t('admin.nav.cobros'), to: '/admin?view=cobros', view: 'cobros' },
    { key: 'gastos', icon: 'receipt_long', label: t('admin.nav.gastos'), to: '/admin?view=gastos', view: 'gastos' },
    { key: 'projects', icon: 'home_work', label: t('admin.nav.projects'), to: '/admin?view=projects', view: 'projects' },
    { key: 'intakes', icon: 'add_home_work', label: t('admin.nav.intakes', 'Enlaces de listing'), to: '/admin?view=intakes', view: 'intakes' },
    { key: 'agenda', icon: 'calendar_month', label: t('admin.nav.agenda', 'Calendario'), to: '/admin?view=agenda', view: 'agenda' },
    { key: 'calendar', icon: 'beach_access', label: t('admin.nav.calendar', 'Vacaciones'), to: '/admin?view=calendar', view: 'calendar' },
    { key: 'clients', icon: 'person', label: t('admin.nav.clients'), to: '/admin?view=clients', view: 'clients' },
    { key: 'contacts', icon: 'contacts', label: t('admin.nav.contacts', 'Contactos'), to: '/admin?view=contacts', view: 'contacts' },
    { key: 'arquitectura', icon: 'architecture', label: t('admin.nav.arquitectura', 'Arquitectura'), to: '/admin?view=arquitectura', view: 'arquitectura' },
    { key: 'qc', icon: 'rule', label: t('admin.nav.qc', 'Control de calidad'), to: '/admin?view=qc', view: 'qc' },
    { key: 'employees', icon: 'badge', label: t('admin.nav.employees'), to: '/admin?view=employees', view: 'employees' },
    { key: 'users', icon: 'security', label: t('admin.nav.users'), to: '/admin?view=users', view: 'users' },
    { key: 'blogs', icon: 'post_add', label: t('admin.nav.blogs'), to: '/admin?view=blogs', view: 'blogs' },
    { key: 'faqs', icon: 'help', label: t('admin.nav.faqs', 'FAQs'), to: '/admin?view=faqs', view: 'faqs' },
    { key: 'pi', icon: 'developer_board', label: t('admin.nav.pi', 'Raspberry Pi'), to: '/admin?view=pi', view: 'pi' },
    { key: 'prensa', icon: 'newspaper', label: t('admin.nav.prensa', 'Prensa y presencia'), to: '/admin?view=prensa', view: 'prensa' },
    { key: 'emails', icon: 'mail', label: t('admin.nav.emails', 'Emails (QuickMail propio)'), to: '/admin?view=emails', view: 'emails' },
    { key: 'marketing', icon: 'campaign', label: t('admin.nav.marketing'), to: '/admin/marketing', path: '/admin/marketing' },
    { key: 'agencias', icon: 'public', label: t('admin.nav.agenciesMgmt', 'Agencias'), to: '/admin?view=agencias', view: 'agencias' },
    { key: 'agencyPacks', icon: 'handshake', label: t('admin.nav.agencyPacks', 'Packs Agencia'), to: '/admin/agencias', path: '/admin/agencias' },
  ];
  const config: NavItem = { key: 'config', icon: 'settings', label: t('admin.nav.config'), to: '/admin?view=config', view: 'config' };
  const visible = (it: NavItem) => (role !== 'demo' || DEMO_ADMIN_VIEWS.includes(it.view || '')) && (!ADMIN_ONLY_VIEWS.includes(it.view || '') || role === 'admin');
  return { all, config, visible: all.filter(visible), showConfig: role !== 'demo' };
}

const AdminSidebar: React.FC<AdminSidebarProps> = ({ items, footerItem, basePath = '/admin', panelLabel, onLogout, onUnread }) => {
  const { t } = useTranslation();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const { role } = useAuth();
  const isDemo = !items && role === 'demo'; // cuenta demo de solo lectura (App Review)
  const currentView = searchParams.get('view') || (isDemo ? 'projects' : 'dashboard');
  const onDashboard = location.pathname === basePath;

  // Contador de notificaciones sin leer (badge). Refresca cada 60s.
  const [unread, setUnread] = useState(0);
  // Listings pendientes de revisar (propietarios que subieron su propiedad).
  const [intakesPending, setIntakesPending] = useState(0);
  useEffect(() => {
    if (items || isDemo) return; // badges solo en el panel admin (la demo no tiene acceso)
    let alive = true;
    const fetchUnread = async () => {
      const { data } = await supabase.rpc('admin_unread_count');
      if (alive && typeof data === 'number') { setUnread(data); onUnread?.(data); }
      const { data: ip } = await supabase.rpc('admin_intake_pending_count');
      if (alive && typeof ip === 'number') setIntakesPending(ip);
    };
    void fetchUnread();
    const iv = setInterval(fetchUnread, 60000);
    return () => { alive = false; clearInterval(iv); };
  }, [currentView, items, isDemo]);

  // Orden único pedido por Andreas (móvil + escritorio): mismo listado que el menú móvil (useAdminNav).
  const adminNav = useAdminNav();
  const nav: NavItem[] = items ?? adminNav.all;

  // Configuración siempre al fondo del todo.
  const configItem: NavItem = footerItem ?? adminNav.config;

  // A 1440×900 el menú no cabe entero: la sección activa siempre a la vista.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => { navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' }); }, [currentView, location.pathname]);

  const isSectionActive = (it: NavItem) => onDashboard && it.view === currentView;
  const isPageActive = (it: NavItem) => it.path && location.pathname.startsWith(it.path);

  const handleLogout = async () => {
    if (onLogout) { onLogout(); return; }
    localStorage.removeItem('_ust_sh_');
    sessionStorage.removeItem('_ust_sh_');
    try { await supabase.auth.signOut(); } catch { /* ignore */ }
    window.location.href = '/admin/login';
  };

  const itemClass = (active: boolean) =>
    `relative flex items-center gap-3 px-5 py-1.5 text-sm font-medium transition-colors ${
      active
        ? 'bg-white/10 text-white before:absolute before:left-0 before:top-0 before:bottom-0 before:w-1 before:bg-amber-400'
        : 'text-white/55 hover:text-white hover:bg-white/5'
    }`;

  const renderItem = (it: NavItem, active: boolean) => (
    <Link key={it.key} to={it.to} className={itemClass(active)} aria-current={active ? 'page' : undefined}>
      {/^[a-z_]+$/.test(it.icon)
        ? <span translate="no" className="material-symbols-outlined text-[20px] leading-none">{it.icon}</span>
        : <span className="text-[18px] leading-none w-5 text-center">{it.icon}</span>}
      {it.label}
      {it.key === 'notifications' && unread > 0 && (
        <span className="ml-auto bg-red-500 text-white text-[10px] font-black rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
      {it.key === 'intakes' && intakesPending > 0 && (
        <span className="ml-auto bg-amber-500 text-white text-[10px] font-black rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center">
          {intakesPending > 99 ? '99+' : intakesPending}
        </span>
      )}
    </Link>
  );

  return (
    <aside className="hidden lg:flex flex-col w-60 shrink-0 bg-primary text-white h-screen sticky top-0 self-start overflow-y-auto">
      <Link to={`${basePath}?view=dashboard`} className="px-5 py-4 border-b border-white/10 block">
        <BrandLogo imgClassName="h-8 w-auto object-contain" textClassName="font-serif text-xl tracking-tight text-white" />
        <span className="block text-[10px] uppercase tracking-widest text-white/40 mt-1">{panelLabel ?? t('admin.nav.panel', 'Panel de administración')}</span>
      </Link>

      <nav ref={navRef} className="flex-1 overflow-y-auto py-2">
        {nav.filter((it) => (!isDemo || DEMO_ADMIN_VIEWS.includes(it.view || '')) && (!ADMIN_ONLY_VIEWS.includes(it.view || '') || role === 'admin')).map((it) => renderItem(it, it.view ? isSectionActive(it) : !!isPageActive(it)))}
      </nav>

      {/* Configuración: siempre al fondo del todo, justo encima del logout. */}
      {!isDemo && <div className="border-t border-white/10 pt-2">
        {renderItem(configItem, isSectionActive(configItem))}
      </div>}

      <div className="border-t border-white/10 p-3">
        <button
          onClick={() => navigate('/')}
          className="block w-full text-left px-2 py-2 text-xs text-white/50 hover:text-white transition"
        >
          {t('admin.nav.viewSite', 'Ver web pública')}
        </button>
        <button
          onClick={handleLogout}
          className="block w-full text-left px-2 py-2 mt-1 text-xs font-bold text-red-300 hover:text-white hover:bg-red-600/40 rounded transition"
        >
          {t('admin.common.logout')}
        </button>
      </div>
    </aside>
  );
};

export default AdminSidebar;
