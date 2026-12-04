/** Menú lateral del portal de empleados: cada entrada solo si el empleado tiene el permiso (admin/team ven todo). */
import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { hasPermission, type EmployeePermissionSource } from '../../lib/permissions';
import { useEscapeKey } from '../../lib/useEscapeKey';

interface Props {
  open: boolean;
  onClose: () => void;
  employee: EmployeePermissionSource | null;
  isStaff?: boolean;
}

const ITEMS: { key: string; icon: string; to: string; perm?: string; testId?: string }[] = [
  { key: 'home', icon: 'dashboard', to: '/empleados/dashboard' },
  { key: 'properties', icon: 'home_work', to: '/empleados/propiedades', perm: 'edit_properties' },
  { key: 'qc', icon: 'rule', to: '/empleados/qc', perm: 'qc', testId: 'menu-qc' },
];

export default function EmployeeSideMenu({ open, onClose, employee, isStaff = false }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEscapeKey(onClose, open);
  if (!open) return null;
  const items = ITEMS.filter((it) => !it.perm || isStaff || hasPermission(employee, it.perm));
  return (
    <div className="fixed inset-0 z-[150] bg-black/40" onClick={onClose}>
      <nav
        aria-label={t('empleados.menu.title')}
        className="absolute left-0 top-0 h-full w-[280px] max-w-[85vw] bg-almond shadow-2xl p-5 flex flex-col gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-primary/40">{t('empleados.menu.title')}</p>
          <button type="button" onClick={onClose} aria-label={t('admin.common.close')} className="p-2 rounded-full hover:bg-white text-primary/60 hover:text-primary transition">
            <span translate="no" className="material-symbols-outlined">close</span>
          </button>
        </div>
        {items.map((it) => {
          const active = pathname === it.to || (it.to !== '/empleados/dashboard' && pathname.startsWith(it.to));
          return (
            <button
              key={it.key}
              data-testid={it.testId}
              onClick={() => { onClose(); navigate(it.to); }}
              className={`flex items-center gap-3 px-4 py-3 rounded-2xl text-left text-sm font-bold transition ${active ? 'bg-primary text-white' : 'text-primary hover:bg-white'}`}
            >
              <span translate="no" className="material-symbols-outlined text-[20px]">{it.icon}</span>
              {t(`empleados.menu.${it.key}`)}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
