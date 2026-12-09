-- Audit 30-11: dashboard Agencias counter = same rows as the Agencias list (no deleted agencies).
CREATE OR REPLACE FUNCTION public.admin_dashboard_stats()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v json;
BEGIN IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  if not is_admin_or_team() then return json_build_object('error','forbidden'); end if;
  select json_build_object(
    'properties', (select count(*) from projects where coalesce(slug,'') not like 'demo-%'),
    'clients', (select count(*) from clients where is_active and not is_demo_email(email)),
    'employees', (select count(*) from employees where active and not is_demo_email(email)),
    'agencies', (select count(*) from listing_partners where deleted_at is null and coalesce(status,'') <> 'deleted'),
    'pending_applications', (select count(*) from listing_partner_applications where status='pending'),
    'pending_vacations', (select count(*) from employee_vacations where coalesce(status,'pendiente') not in ('aprobada','rechazada') and not is_demo_email(employee_email)),
    'tasks', public.admin_unread_count(),
    'unread', (select count(*) from admin_notifications where is_read=false),
    'overdue', (select count(*) from client_payments cp
                  join client_projects cpj on cpj.id=cp.client_project_id
                  join clients c on c.id=cpj.client_id
                 where not coalesce(cp.received,false) and cp.paid_at is null
                   and cp.due_date is not null and cp.due_date < (now() at time zone 'Asia/Makassar')::date
                   and coalesce(c.status,'') <> 'draft' and cpj.is_active)
  ) into v;
  return v;
end; $function$;
