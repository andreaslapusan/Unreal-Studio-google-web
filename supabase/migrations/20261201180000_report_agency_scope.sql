-- Andreas 1-dic (TG17519): el reporte de obra se abre desde el email a agencias. La agencia solo puede
-- firmar reportes de los proyectos que ve en su portal (misma regla que agency_projects_list), no todos.
create or replace function public.can_read_report(p_name text)
returns boolean language sql stable security definer set search_path = public as $function$
  select coalesce(p_name like 'property-updates/%' and p_name not like '%..%' and (
    public.is_admin() or public.is_admin_or_team()
    or (exists (select 1 from employees e where lower(e.email) = public.app_email() and e.active)
        and not public.is_demo_email(public.app_email()))
    or (public.my_active_partner_id() is not null and exists (
      select 1 from projects p
       where p.id::text = (storage.foldername(p_name))[2]
         and coalesce(p.is_hidden, false) = false
         and coalesce(p.visibility_status, '') <> 'sold_out'
         and public.agency_partner_project_ok(p.id, p.name)))
    or exists (
      select 1 from clients c join client_projects cp on cp.client_id = c.id
       where (lower(c.email) = public.app_email() or public.app_email() = any(c.extra_emails))
         and c.is_active
         and cp.project_id::text = (storage.foldername(p_name))[2]
         and cp.is_active
         and coalesce(cp.reports_enabled, true)
         and coalesce(c.feature_overrides->>'construction', '') <> 'false'
         and (jsonb_typeof(cp.holder_participants) is distinct from 'array'
              or jsonb_array_length(cp.holder_participants) = 0
              or exists (select 1 from jsonb_array_elements(cp.holder_participants) h
                          where lower(h->>'email') = public.app_email())))
  ), false);
$function$;
revoke all on function public.can_read_report(text) from public, anon;
grant execute on function public.can_read_report(text) to authenticated, service_role;
