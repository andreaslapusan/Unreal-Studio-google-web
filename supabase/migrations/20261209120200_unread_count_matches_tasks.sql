-- Audit 30-11 P1#14: the dashboard/sidebar task counter uses the same rules as the Notifications "Tareas" tab
-- (admin_attention_panel + contracts to sign + project contract requests): adds pending vacations,
-- uses Bali date for overdue and skips finished projects in the construction alerts.
CREATE OR REPLACE FUNCTION public.admin_unread_count()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when is_admin_or_team() then (
    (select count(*) from client_payments cp
       join client_projects cpj on cpj.id=cp.client_project_id
       join clients c on c.id=cpj.client_id
      where not coalesce(cp.received,false) and cp.paid_at is null
        and cp.due_date is not null and cp.due_date < (now() at time zone 'Asia/Makassar')::date
        and coalesce(c.status,'') <> 'draft' and cpj.is_active)
  + (select count(*) from projects p
      where coalesce(p.is_hidden,false)=false and coalesce(p.completion_percent,0) < 100
        and coalesce(p.status,'') not in ('Listo para Entrar','Entregado','Finalizado','Finalizada','Vendido','Completado')
        and exists(select 1 from client_projects cpj where cpj.project_id::text=p.id::text)
        and (nullif(p.construction_update_date,'') is null or nullif(p.construction_update_date,'')::date < current_date-14))
  + (select count(*) from admin_notifications where is_read=false and type = 'payment_claim')
  + (select count(*) from employee_vacations ev
      where coalesce(ev.status,'pendiente') not in ('aprobada','rechazada') and not is_demo_email(ev.employee_email))
  + (case when is_admin() then
       (select count(*) from listing_partner_applications where status = 'pending')
     + (select count(*) from listing_partners where deleted_at is null and agency_signed_path is not null
          and (signed_contract_uploaded_at is null or signed_contract_uploaded_at < agency_signed_uploaded_at))
     + (select count(*) from agency_requests where type = 'project_contract' and template_path is null and status <> 'cancelled')
     else 0 end)
  )::int else 0 end;
$function$;
