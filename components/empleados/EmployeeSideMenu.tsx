/** Menú lateral del portal de empleados: cada entrada solo si el empleado tiene el permiso (admin/team ven todo). */
import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { hasPermission, type EmployeePermissionSource } from '../../lib/permissions';
import SideDrawer, { DRAWER_MS } from '../SideDrawer';

interface Props {
  open: boolean;
  onClose: () => void;
  employee: EmployeePermissionSource | null;
  isStaff?: boolean;
}

const ITEMS: { key: string; icon: string; to: string; perm?: string; testId?: string }[] = [
  { key: 'home', icon: 'dashboard', to: '/empleados/dashboard' },
  { key: 'properties', icon: 'home_work', to: '/empleados/propiedades', perm: 'edit_properties' },
  { key: 'upload', icon: 'upload', to: '/empleados/upload', perm: 'upload_reports', testId: 'menu-upload' },
  { key: 'qc', icon: 'rule', to: '/empleados/qc', perm: 'qc', testId: 'menu-qc' },
];

export default function EmployeeSideMenu({ open, onClose, employee, isStaff = false }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const items = ITEMS.filter((it) => !it.perm || isStaff || hasPermission(employee, it.perm));
  return (
    <SideDrawer open={open} onClose={onClose} side="left" label={t('empleados.menu.title')} className="bg-almond text-primary">
      <nav aria-label={t('empleados.menu.title')} className="flex flex-col gap-2">
        {items.map((it) => {
          const active = pathname === it.to || (it.to !== '/empleados/dashboard' && pathname.startsWith(it.to));
          return (
            <button
              key={it.key}
              data-testid={it.testId}
              onClick={() => { onClose(); setTimeout(() => navigate(it.to), DRAWER_MS); }}
              className={`flex items-center gap-3 px-4 py-3 rounded-2xl text-left text-sm font-bold transition ${active ? 'bg-primary text-white' : 'text-primary hover:bg-white'}`}
            >
              <span translate="no" className="material-symbols-outlined text-[20px]">{it.icon}</span>
              {t(`empleados.menu.${it.key}`)}
            </button>
          );
        })}
      </nav>
    </SideDrawer>
  );
}
