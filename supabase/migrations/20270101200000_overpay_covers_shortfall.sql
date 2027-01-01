-- Lo pagado de más en un pago cubre lo que faltó en otro de la misma unidad (Andreas 1-ene-2027, TG26764: DS-13 faltaban 295 €
-- en el 2º pago, pagó 295 € de más en el 4º y el 5º seguía pidiéndolos). Arrastre y avisos propios de parciales van en NETO.
-- Misma regla que lib/paymentBalance.ts (prevOwedOf). Down: 20270101200000_overpay_covers_shortfall.down.sql.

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
      x.received_total, round(pay.amount - x.received_total, 2) as outstanding, pay.received as is_partial,
      round(coalesce(co.carry_over, 0), 2) as carry_over
    from client_payments pay
    cross join lateral (select case when pay.received then coalesce(pay.received_amount, pay.amount) + coalesce(pay.bank_fee,0) else 0 end as received_total) x
    -- Arrastre al PRÓXIMO pago: lo que queda de pagos ANTERIORES (orden due_date, position) de la unidad,
    -- ya vencidos a hoy (Bali), misma divisa, en neto: no pagados enteros + huecos − lo pagado de más.
    -- Misma regla que lib/paymentBalance.ts (prevOwedOf / nextCarryOf). Solo si este pago es el próximo
    -- (no recibido, no vencido y sin otro anterior aún por vencer); si no, 0.
    -- shortcut: empates exactos de due_date+position no se ordenan (raro); la tolerancia 0 está también en paymentBalance.ts.
    left join lateral (
      select greatest(0, sum(case when q.received then q.amount - (q.received_amount + coalesce(q.bank_fee,0)) else q.amount end)) as carry_over
      from client_payments q
      where pay.received = false and pay.due_date >= (now() at time zone 'Asia/Makassar')::date
        and q.client_project_id = pay.client_project_id and q.id <> pay.id
        and (q.due_date, q.position) < (pay.due_date, pay.position)
        and q.due_date <= (now() at time zone 'Asia/Makassar')::date
        and (q.currency is null or pay.currency is null or q.currency = pay.currency)
        and (q.received = false or q.received_amount is not null)
        and not exists (select 1 from client_payments e where e.client_project_id = pay.client_project_id and e.id <> pay.id
                          and e.received = false and e.due_date >= (now() at time zone 'Asia/Makassar')::date
                          and (e.due_date, e.position) < (pay.due_date, pay.position))
    ) co on true
    join client_projects cp on cp.id=pay.client_project_id
    join clients c on c.id=cp.client_id and c.is_active=true and c.auto_emails_enabled
    join projects p on p.id::text=cp.project_id::text
    where (pay.received=false
           or (pay.received_amount is not null and pay.amount - x.received_total > 0.05*pay.amount
               -- ...y la unidad sigue debiéndolo en neto (un pago posterior de más pudo cubrirlo)
               and (select sum(n.amount - coalesce(n.received_amount, n.amount) - coalesce(n.bank_fee,0)) from client_payments n
                     where n.client_project_id = pay.client_project_id and n.received and (n.currency is null or pay.currency is null or n.currency = pay.currency)) > 0.05*pay.amount))
      and pay.due_date is not null and cp.is_active
      and c.email is not null and c.email not like '%@pendiente.%'
  ) r;
  return json_build_object('success',true,'payments',coalesce(v_rows,'[]'::json));
end; $function$;
