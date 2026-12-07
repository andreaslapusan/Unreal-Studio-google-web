-- Security audit 07-12-2026 (M-01, L-01, M-02). 02/03 applied to prod 07-12; M-02 part applies with the frontend deploy.

-- M-01 (audit 07-12): agencies only see units of their assigned projects; commission_per_partner not client-readable.
create or replace function public.agency_property_ok(p_property uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from properties pp join projects pj on pj.slug = pp.slug
                  where pp.id = p_property
                    and coalesce(pj.is_hidden, false) = false
                    and coalesce(pj.visibility_status, '') <> 'sold_out'
                    and public.agency_partner_project_ok(pj.id, pj.name));
$$;
revoke all on function public.agency_property_ok(uuid) from public, anon;
grant execute on function public.agency_property_ok(uuid) to authenticated, service_role;

-- listers no longer read the table directly (portal uses agency_units_list / my_unit_commission)
drop policy if exists units_authenticated_read on public.property_units;
create policy units_authenticated_read on public.property_units for select
  using (available = true and "current_role"() = any (array['investor','admin','team']));

create or replace function public.agency_units_list()
 returns table(id uuid, property_id uuid, unit_name text, bedrooms integer, available boolean, reserved boolean, sold boolean, pct numeric)
 language sql stable security definer set search_path to 'public' as $$
  select u.id, u.property_id, u.unit_name, u.bedrooms::int, u.available, u.reserved, u.sold, public.agency_unit_pct(u, lp)
    from property_units u
    join listing_partners lp on lp.id = public.my_active_partner_id()
   where public.agency_property_ok(u.property_id)
   order by u.unit_name;
$$;

create or replace function public.my_unit_commission(p_unit uuid)
 returns numeric language sql stable security definer set search_path to 'public' as $$
  select public.agency_unit_pct(u, lp) from property_units u
    join listing_partners lp on lp.id = public.my_active_partner_id()
   where u.id = p_unit and public.agency_property_ok(u.property_id);
$$;

-- commission_per_partner: only definer funcs / service_role read it
revoke select on public.property_units from authenticated, anon;
do $$ declare cols text; begin
  select string_agg(quote_ident(column_name), ', ') into cols from information_schema.columns
   where table_schema = 'public' and table_name = 'property_units' and column_name <> 'commission_per_partner';
  execute format('grant select (%s) on public.property_units to authenticated, anon', cols);
end $$;

-- L-01 (audit 07-12): RPC only serves the hidden-by-direct-link fallback, without internal pricing/visibility/Drive fields.
create or replace function public.public_project_by_slug(p_slug text)
 returns json language sql stable security definer set search_path to 'public' as $$
 select row_to_json(t) from (
   select id,name,slug,location,zone,property_type,description,distance_beach,available_units,total_units,completion_percent,
          years_contract,years_extension,price_currency,image,gallery,status,sort_order,created_at,updated_at,bedrooms,bathrooms,
          area_m2,has_pool,amenities,furnishing,completion_date,brochure_url,google_maps_url,floor_plans,construction_gallery,
          furnishing_items,land_size_m2,video_url,description_en,description_id,distance_beach_en,distance_beach_id,furnishing_en,
          furnishing_id,completion_date_en,completion_date_id,description_ro,distance_beach_ro,furnishing_ro,brochures,tenure,
          land_area_m2,area_m2_label,land_m2_label,view_type,walkthrough_url,lease_end_date,lease_end_date_en,lease_end_date_id
     from projects
    where (slug = p_slug or p_slug like slug || '-%')
      and coalesce(is_hidden, false) = true                      -- public projects are read from the table, as before
      and coalesce(visibility_status, '') <> 'sold_out'
    order by (slug = p_slug) desc, length(slug) desc limit 1) t $$;

-- M-02 (audit 07-12): generic response for new lead and collision + per-agency throttle.
-- DEPLOY TOGETHER with the frontend that accepts status 'received' (AgencyClients.tsx); the live bundle treats != 'ok' as error.
CREATE OR REPLACE FUNCTION public.agency_register_lead(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pid   uuid := public.my_active_partner_id();
  v_email text := nullif(lower(trim(coalesce(p->>'client_email', ''))), '');
  v_phone text := nullif(right(regexp_replace(coalesce(p->>'client_phone', ''), '\D', '', 'g'), 9), '');
  v_hit   text;
  v_id    uuid;
  v_at    timestamptz;
  v_prop  uuid := nullif(p->>'property_id', '')::uuid;
begin
  if v_pid is null then return jsonb_build_object('status', 'not_active'); end if;
  if coalesce((p->>'consent')::boolean, false) is not true then return jsonb_build_object('status', 'consent_required'); end if;
  if length(trim(coalesce(p->>'client_name', ''))) = 0 then return jsonb_build_object('status', 'name_required'); end if;
  if v_email is null and v_phone is null then return jsonb_build_object('status', 'contact_required'); end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('status', 'invalid_email'); end if;
  if length(coalesce(v_phone, '')) between 1 and 6 then v_phone := null; end if;
  if v_prop is not null and not exists (select 1 from properties where id = v_prop) then v_prop := null; end if;

  -- per-agency throttle: makes bulk enumeration expensive; same answer whether or not the contact exists
  if (select count(*) from agency_lead_collisions where partner_id = v_pid and created_at > now() - interval '24 hours') >= 10
     or (select count(*) from agency_leads where agency_id = v_pid and created_at > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  perform pg_advisory_xact_lock(hashtext('agency_lead:' || coalesce(v_email, v_phone)));
  select case
    when exists (select 1 from agency_leads l
                  where (v_email is not null and lower(l.client_email) = v_email)
                     or (v_phone is not null and l.client_phone_norm = v_phone)) then 'agency_lead'
    when exists (select 1 from clients c
                  where (v_email is not null and lower(c.email) = v_email)
                     or (v_phone is not null and right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 9) = v_phone)) then 'client'
  end into v_hit;
  if v_hit is not null then
    insert into agency_lead_collisions (partner_id, client_name, client_email, client_phone, matched)
    values (v_pid, left(p->>'client_name', 200), v_email, left(p->>'client_phone', 60), v_hit);
    -- M-02 (audit 07-12): no membership oracle; the collision row (+ admin notice trigger) stays for admin review
    return jsonb_build_object('status', 'received', 'created_at', now());
  end if;

  insert into agency_leads (agency_id, client_name, client_email, client_phone, country, property_id, budget, notes, consent_at)
  values (v_pid, left(trim(p->>'client_name'), 200), v_email, nullif(left(trim(coalesce(p->>'client_phone', '')), 60), ''),
          nullif(left(trim(coalesce(p->>'country', '')), 100), ''), v_prop,
          nullif(left(trim(coalesce(p->>'budget', '')), 100), ''), nullif(left(trim(coalesce(p->>'notes', '')), 2000), ''), now())
  returning id, created_at into v_id, v_at;
  return jsonb_build_object('status', 'received', 'created_at', v_at);
end;
$function$
;
