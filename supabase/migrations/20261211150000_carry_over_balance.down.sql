-- Revierte 20261211150000: vuelve a la definición de 20261211130000 (sin carry_over).

CREATE OR REPLACE FUNCTION public.payment_reminders_candidates() RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
declare v_rows json;
begin
  if not (public.is_admin_or_team() or auth.role()='service_role') then return json_build_object('success',false,'error','unauthorized'); end if;
  select json_agg(row_to_json(r)) into v_rows from (
    select pay.id as payment_id, pay.label as payment_label, pay.amount, pay.currency, pay.due_date,
      pay.reminder_stages_sent,
      c.name as client_name, c.email as client_email, c.extra_emails as client_extra_emails, c.holders as client_holders,
      c.preferred_language as lang,
      p.name as project_name, cp.unit_number,
      p.completion_percent, p.construction_update_url,
      cp.holder_participants as holder_participants,
      x.received_total, round(pay.amount - x.received_total, 2) as outstanding, pay.received as is_partial
    from client_payments pay
    cross join lateral (select case when pay.received then coalesce(pay.received_amount, pay.amount) + coalesce(pay.bank_fee,0) else 0 end as received_total) x
    join client_projects cp on cp.id=pay.client_project_id
    join clients c on c.id=cp.client_id and c.is_active=true and c.auto_emails_enabled
    join projects p on p.id::text=cp.project_id::text
    where (pay.received=false
           or (pay.received_amount is not null and pay.amount - x.received_total > 0.05*pay.amount))
      and pay.due_date is not null and cp.is_active
      and c.email is not null and c.email not like '%@pendiente.%'
  ) r;
  return json_build_object('success',true,'payments',coalesce(v_rows,'[]'::json));
end; $function$;
