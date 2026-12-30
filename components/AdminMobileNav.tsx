/**
 * AdminMobileNav — navegación admin para MÓVIL (md:hidden) de las páginas admin
 * INDEPENDIENTES (Marketing, Portal Manager, Agencias): el mismo menú lateral (MenuDrawer)
 * con todas las secciones + cerrar sesión.
 */
import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase';
import { MenuDrawer, DRAWER_MS } from './SideDrawer';

const AdminMobileNav: React.FC = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();

  const links = [
    { key: 'dashboard', label: t('admin.nav.panel', 'Panel'), to: '/admin?view=projects', match: (p: string) => p === '/admin' },
    { key: 'marketing', label: t('admin.nav.marketing'), to: '/admin/marketing', match: (p: string) => p.startsWith('/admin/marketing') },
    { key: 'portal', label: t('admin.nav.portalManager'), to: '/admin/portal', match: (p: string) => p.startsWith('/admin/portal') },
    { key: 'agencias', label: t('admin.nav.agencies', 'Agencias'), to: '/admin/agencias', match: (p: string) => p.startsWith('/admin/agencias') },
  ];

  const handleLogout = async () => {
    localStorage.removeItem('_ust_sh_');
    sessionStorage.removeItem('_ust_sh_');
    try { await supabase.auth.signOut(); } catch { /* ignore */ }
    window.location.href = '/admin/login';
  };

  return (
    <div className="lg:hidden sticky top-0 z-30 bg-primary text-white border-b border-white/10">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-xs font-bold text-white/70">Unreal · Admin</span>
        <MenuDrawer
          className="bg-[#4a2b0c] text-white"
          buttonClassName="w-9 h-9 bg-white/10"
          footer={(
            <button onClick={handleLogout} className="w-full px-3 py-2 rounded-xl text-xs font-black uppercase tracking-widest bg-red-500/80 text-white hover:bg-red-500 transition text-left">
              {t('admin.common.logout')}
            </button>
          )}
        >
          {(close) => (
            <div className="flex flex-col gap-1">
              {links.map((it) => (
                <Link key={it.key} to={it.to} onClick={(e) => { e.preventDefault(); close(); setTimeout(() => navigate(it.to), DRAWER_MS); }}
                  className={`px-3 py-2.5 rounded-xl text-base font-bold transition ${it.match(location.pathname) ? 'bg-amber-400 text-primary' : 'text-white/80 hover:bg-white/10'}`}>
                  {it.label}
                </Link>
              ))}
            </div>
          )}
        </MenuDrawer>
      </div>
    </div>
  );
};

export default AdminMobileNav;
