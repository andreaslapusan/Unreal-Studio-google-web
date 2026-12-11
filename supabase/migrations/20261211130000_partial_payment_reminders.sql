-- Recordatorios también para pagos PARCIALES (Andreas 11-dic-2026, radar #98).
-- Antes: solo received=false → un pago marcado recibido pero cobrado a medias nunca se reclamaba
-- (caso DS-20 Arnuncio '2º pago' 23.750 EUR, recibidos 20.000).
-- Ahora: también received=true cuyo hueco (amount - received_amount - bank_fee) supera el 5 % del
-- importe (huecos menores = comisión bancaria no anotada; misma tolerancia que lib/paymentBalance.ts).
-- received_amount NULL con received=true = pagado entero (pools IDR antiguos) → NO es parcial.
-- Columnas nuevas: received_total, outstanding, is_partial (la edge fn reclama solo outstanding).
-- ORDEN DE DESPLIEGUE: primero la edge fn payment-reminders nueva, luego esta migración
-- (la fn vieja con este RPC reclamaría el importe entero del pago parcial).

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

-- ===== ONE-OFF anti-duplicado (NO es lógica, solo este cliente) =====
-- Chloe escribió a mano a Arnuncio el 2026-12-11 por los 3.750 EUR pendientes del '2º pago'
-- (vence 2026-11-15). Con el RPC nuevo, la siguiente etapa automática sería a28 = 2026-12-13,
-- 2 días después del correo manual. Se marca a28 como ya enviada → el primer automático será a35
-- (2026-12-20). Solo toca reminder_stages_sent de esa única fila (verificado: 1 fila). No marca nada como pagado.
update client_payments pay
   set reminder_stages_sent = array_append(pay.reminder_stages_sent, 'a28')
  from client_projects cp
  join clients c on c.id = cp.client_id
 where cp.id = pay.client_project_id
   and c.name ilike '%arnuncio%'
   and pay.label = '2º pago'
   and not (coalesce(pay.reminder_stages_sent, '{}') @> array['a28']);
