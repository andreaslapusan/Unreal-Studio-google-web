-- Self-check (audit 07-12): agency unit scope, public_project_by_slug fields, agency_register_lead generic answer.
-- Run each DO block SEPARATELY (each always raises "ZZRESULT {...}" at the end, so nothing persists; 04 needs migration 04 applied).

-- run AFTER 02 (appended to it for the dry run). Always raises at the end -> whole batch rolls back in the dry run.
do $t$
declare
  v_demo uuid := 'df0af8ee-8cc9-4410-a803-bfb55c8ce277';
  v_demo_user uuid := (select user_id from listing_partners where id = 'df0af8ee-8cc9-4410-a803-bfb55c8ce277');
  v_admin uuid := (select id from auth.users where email = 'smoke_admin@unrealstudiobali.com');
  v_vm uuid; v_vm_unit uuid; r jsonb := '{}'; n int; x numeric;
begin
  select pj.id into v_vm from projects pj where pj.name ilike 'Vista Mar%' limit 1;
  select u.id into v_vm_unit from property_units u join properties pp on pp.id = u.property_id where pp.slug in (select slug from projects where id = v_vm) limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_demo_user, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from property_units; r := r || jsonb_build_object('agency_table_rows', n);
  select count(*) into n from agency_units_list(); r := r || jsonb_build_object('agency_rpc_units', n);
  select count(distinct property_id) into n from agency_units_list(); r := r || jsonb_build_object('agency_rpc_props', n);
  select count(*) into n from property_units_public; r := r || jsonb_build_object('agency_public_view', n);
  r := r || jsonb_build_object('vm_unit_commission', (select my_unit_commission(v_vm_unit)));
  begin
    execute 'select commission_per_partner from property_units limit 1';
    r := r || jsonb_build_object('cpp_read', 'ALLOWED');
  exception when insufficient_privilege then r := r || jsonb_build_object('cpp_read', '42501'); end;
  execute 'reset role';
  insert into agency_project_access (partner_id, project_id, is_active) values (v_demo, v_vm, true);
  execute 'set local role authenticated';
  select count(*) into n from agency_units_list(); r := r || jsonb_build_object('agency_rpc_with_vm_override', n);
  r := r || jsonb_build_object('vm_unit_commission_override', (select my_unit_commission(v_vm_unit)));
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select count(*) into n from property_units; r := r || jsonb_build_object('admin_table_rows', n);
  execute 'select count(*) from (select id, property_id, unit_name, price_publico, price_inversor, price_agencia, commission_default_pct, bedrooms, bathrooms, available, reserved, sold from property_units) s' into n;
  r := r || jsonb_build_object('admin_portal_manager_select', n);
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  select count(*) into n from property_units_public; r := r || jsonb_build_object('anon_public_view', n);
  execute 'reset role';
  raise exception 'ZZRESULT %', r;
end $t$;

do $t$ declare r jsonb := '{}'; j json; begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  j := public_project_by_slug('demo-villa-2bd');
  r := r || jsonb_build_object('hidden_found', j is not null,
        'leaked_keys', (select coalesce(jsonb_agg(k),'[]') from json_object_keys(coalesce(j,'{}'::json)) k
                        where k in ('market_price','investor_price','roi','investor_tiers','annual_rental_projection','is_featured','is_hidden','visibility_status','already_rented','rent_currency','extension_years','drive_renders_links')),
        'amante', public_project_by_slug('amante-villas-1bd') is not null,
        'nook', public_project_by_slug('the-nook-1bd') is not null,
        'n_keys', (select count(*) from json_object_keys(coalesce(j,'{}'::json))));
  execute 'reset role';
  raise exception 'ZZRESULT %', r;
end $t$;

do $t$
declare
  v_demo uuid := 'df0af8ee-8cc9-4410-a803-bfb55c8ce277';
  v_demo_user uuid := (select user_id from listing_partners where id = 'df0af8ee-8cc9-4410-a803-bfb55c8ce277');
  a jsonb; b jsonb; c jsonb; r jsonb := '{}'; nl0 int; nc0 int;
begin
  select count(*) into nl0 from agency_leads where agency_id = v_demo;
  select count(*) into nc0 from agency_lead_collisions where partner_id = v_demo;
  perform set_config('request.jwt.claims', json_build_object('sub', v_demo_user, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  a := agency_register_lead(jsonb_build_object('client_name','zz-check new','client_email','zz-new-'||gen_random_uuid()||'@example.com','consent',true));
  b := agency_register_lead(jsonb_build_object('client_name','zz-check existing','client_email','demo.cliente@unrealstudiobali.com','consent',true));
  execute 'reset role';
  r := r || jsonb_build_object('new', a - 'created_at', 'existing', b - 'created_at',
     'same_keys', (select array_agg(k order by k) from jsonb_object_keys(a) k) = (select array_agg(k order by k) from jsonb_object_keys(b) k),
     'lead_rows_added', (select count(*) from agency_leads where agency_id = v_demo) - nl0,
     'collision_rows_added', (select count(*) from agency_lead_collisions where partner_id = v_demo) - nc0);
  insert into agency_lead_collisions (partner_id, client_name, matched) select v_demo, 'zz-check', 'client' from generate_series(1,10);
  execute 'set local role authenticated';
  c := agency_register_lead(jsonb_build_object('client_name','zz-check 11','client_email','zz-x@example.com','consent',true));
  execute 'reset role';
  r := r || jsonb_build_object('after_10_collisions', c);
  raise exception 'ZZRESULT %', r;
end $t$;
