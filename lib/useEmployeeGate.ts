/**
 * Gate de las páginas del portal de empleados con permiso (de momento solo QC).
 * - Sin sesión o empleado inactivo → /empleados. Sin el permiso → /empleados/dashboard.
 * - admin/team siempre pasan (como can_qc() en la BD).
 * - Idioma: el preferido del empleado; si no tiene, bahasa (`id`) — gente de campo.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from './supabase';
import { useAuth } from './auth-context';
import { hasPermission, type EmployeePermissionSource } from './permissions';
import { realEmailOf } from './portalAuth';
import { useLanguagePicked } from '../components/LanguageSwitcher';

export interface GateEmployee extends EmployeePermissionSource { id: string; full_name: string | null }

export function useEmployeeGate(perm: string) {
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const { user, role, loading, signOut } = useAuth();
  const isStaff = role === 'admin' || role === 'team';
  const [employee, setEmployee] = useState<GateEmployee | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!user) { navigate('/empleados', { replace: true }); return; }
    let alive = true;
    void (async () => {
      // Error de red ≠ empleado inactivo: reintenta (spinner) en vez de cerrar la sesión en mitad de una inspección.
      let data = null;
      for (let tries = 0; ; tries++) {
        const r = await supabase
          .from('employees')
          .select('id, full_name, active, can_upload_reports, permissions, preferred_language')
          .eq('email', realEmailOf(user))
          .maybeSingle();
        if (!alive) return;
        if (!r.error) { data = r.data; break; }
        console.warn('employee gate', r.error.message);
        await new Promise((ok) => setTimeout(ok, Math.min(2000 * (tries + 1), 10000)));
        if (!alive) return;
      }
      if (!isStaff && (!data || data.active === false)) {
        try { await signOut(); } catch { /* ignore */ }
        navigate('/empleados', { replace: true });
        return;
      }
      if (!isStaff && !hasPermission(data, perm)) { navigate('/empleados/dashboard', { replace: true }); return; }
      if (data) {
        setEmployee({ id: data.id, full_name: data.full_name ?? null, permissions: data.permissions, can_upload_reports: data.can_upload_reports });
        const lang = data.preferred_language || 'id';
        if (['es', 'en', 'ro', 'id'].includes(lang) && i18n.language !== lang) void i18n.changeLanguage(lang);
      }
      setReady(true);
    })();
    return () => { alive = false; };
  }, [user, loading, isStaff, perm]);

  useLanguagePicked((lang) => {
    if (employee?.id) void supabase.rpc('employee_set_language', { p_lang: lang }).then(({ error }) => { if (error) console.warn('employee_set_language', error.message); });
  });

  const logout = async () => { try { await signOut(); } catch { /* ignore */ } window.location.href = '/empleados'; };
  return { ready, user, employee, isStaff, logout };
}
