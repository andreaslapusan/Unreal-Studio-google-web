-- Audit 30-11 P1#10: market value excludes App Review demo accounts (same filter as admin_all_payments).
CREATE OR REPLACE FUNCTION public.admin_sold_market_value()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_rows json;
begin
  if not (public.is_admin_or_team() or auth.role()='service_role') then return json_build_object('success',false,'error','unauthorized'); end if;
  select coalesce(json_agg(row_to_json(r)),'[]'::json) into v_rows from (
    select p.name as project_name, coalesce(p.price_currency,'EUR') as currency,
           coalesce(p.market_price,0)::numeric as market_price, count(cp.id) as units
    from client_projects cp
    join clients cl on cl.id = cp.client_id
    join projects p on p.id::text = cp.project_id::text
    where coalesce(cl.status, case when cl.is_active then 'active' else 'inactive' end) <> 'draft'
      and not public.is_demo_email(cl.email)
    group by p.name, p.price_currency, p.market_price
  ) r;
  return json_build_object('success',true,'rows',v_rows);
end $function$;
