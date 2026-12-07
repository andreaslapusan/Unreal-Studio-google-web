-- Andreas 7-dic (TG21386): construction % never visible to clients, agencies or public.
-- Strip it from every client/agency/public RPC and revoke the column from anon/authenticated.
-- Staff keep it via staff_projects_list / admin RPCs (security definer).

CREATE OR REPLACE FUNCTION public.agency_pack_get(p_slug text)
 RETURNS SETOF projects
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select (public.project_only_cols(p, array['id','name','slug','location','zone','property_type','description',
           'years_contract','years_extension','investor_price','price_currency','gallery','status','bedrooms','bathrooms','area_m2',
           'furnishing','completion_date','brochure_url','construction_update_url','construction_update_date','google_maps_url',
           'floor_plans','owner_name','lease_end_date','extension_cost_usd','payment_plan_off_plan','zoning_type',
           'building_permit_status','lease_years_paid','structural_warranty','water_supply','land_size_m2','pool_size_m2','parking',
           'view','living_room_style','has_powder_room','has_rooftop','furnishing_pack_cost_usd','video_url','drive_renders_url',
           'drive_2d_plans_url','drive_permits_url','drive_legal_url','drive_brochure_folder_url','description_en','description_id',
           'payment_plan_off_plan_en','payment_plan_off_plan_id','view_en','view_id','living_room_style_en','living_room_style_id',
           'parking_en','parking_id','water_supply_en','water_supply_id','structural_warranty_en','structural_warranty_id',
           'zoning_type_en','zoning_type_id','building_permit_status_en','building_permit_status_id','furnishing_en','furnishing_id',
           'completion_date_en','completion_date_id','lease_end_date_en','lease_end_date_id','description_ro',
           'building_permit_status_ro','furnishing_ro','living_room_style_ro','parking_ro','payment_plan_off_plan_ro',
           'structural_warranty_ro','view_ro','water_supply_ro','zoning_type_ro','visibility_status','area_m2_label',
           'land_m2_label','brochures'])).*
    from projects p
   where p.slug = p_slug
     and ( public.is_admin_or_team()
           or (public.my_active_partner_id() is not null and public.agency_partner_project_ok(p.id, p.name)) );
$function$;

CREATE OR REPLACE FUNCTION public.agency_projects_list()
 RETURNS SETOF projects
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select (public.project_only_cols(p, array['id','slug','name','image','investor_price','price_currency','bedrooms','completion_date',
           'is_hidden','visibility_status','status','location','updated_at','construction_update_url',
           'construction_update_date','brochure_url','brochures','drive_renders_url','drive_renders_links','drive_2d_plans_url',
           'drive_permits_url','drive_legal_url','client_contract_template_path',
           'drive_brochure_folder_url','video_url','walkthrough_url','tenure','years_contract','sort_order',
           'completion_date_en','completion_date_id','description','description_en','description_ro','description_id'])).*
    from projects p
   where public.is_admin_or_team()
      or (public.my_active_partner_id() is not null
          and coalesce(p.is_hidden, false) = false
          and coalesce(p.visibility_status, '') <> 'sold_out'
          and public.agency_partner_project_ok(p.id, p.name));
$function$;

CREATE OR REPLACE FUNCTION public.client_get_units(p_client_id uuid)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object('investor_unit_id',iu.id,'project_name',pr.name,'unit_name',pu.unit_name,
    'price_paid',iu.price_paid,'reservation_paid',iu.reservation_paid,'full_paid',iu.full_paid,
    'contract_signed_at',iu.contract_signed_at,'delivery_date',pr.delivery_date,
    'hero_image_url',pr.hero_image_url,'walkthrough_url',pr.walkthrough_url) order by pr.name),'[]'::json)
  from clients c join investors i on lower(i.email)=lower(c.email)
    join investor_units iu on iu.investor_id=i.id join property_units pu on pu.id=iu.unit_id
    left join properties pr on pr.id=pu.property_id
  where lower(c.email)=app_email();
$function$;

CREATE OR REPLACE FUNCTION public.client_get_dashboard(p_client_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_client clients%rowtype; v_projects json;
begin
  if app_email() is null then return json_build_object('success',false,'error','no session'); end if;
  select * into v_client from clients where (lower(email)=app_email() or app_email()=any(extra_emails)) and is_active=true limit 1;
  if v_client.id is null then return json_build_object('success',false,'error','not a client'); end if;
  select json_agg(row_to_json(t)) into v_projects from (
    select cp.project_id, cp.unit_number, cp.investment_amount, cp.investment_currency,
      cp.purchase_date, cp.status, cp.delivery_date, cp.drive_folder_url, cp.reports_enabled, p.name as project_name, p.location as project_location, p.image as project_image,
      p.slug as project_slug, p.brochure_url, p.brochures, p.construction_update_url, p.construction_update_date,
      p.investor_price, p.market_price, p.price_currency, p.annual_rental_projection, p.years_contract, p.years_extension, p.land_ratio,
      (select count(*) from client_payments pay where pay.client_project_id = cp.id) as payments_count,
      cp.investment_type, cp.pool_total_amount, cp.holder_participants,
      (select coalesce(sum(pay.amount),0) from client_payments pay where pay.client_project_id = cp.id and coalesce(pay.received,false)) as received_total
    from client_projects cp join projects p on p.id::text=cp.project_id::text
    where cp.client_id = v_client.id and cp.is_active
      and (jsonb_typeof(cp.holder_participants) is distinct from 'array' or jsonb_array_length(cp.holder_participants)=0
           or exists (select 1 from jsonb_array_elements(cp.holder_participants) e where lower(e->>'email')=app_email()))
  ) t;
  return json_build_object('success',true,
    'client', json_build_object('name',v_client.name,'email',v_client.email,'drive_folder_url',v_client.drive_folder_url,
      'preferred_language',v_client.preferred_language,'preferred_currency',v_client.preferred_currency,'feature_overrides',v_client.feature_overrides,'holders',v_client.holders,
      -- idioma de QUIEN ha entrado: el de su titular si lo tiene, si no el del cliente
      'my_language', coalesce((select nullif(h->>'lang','') from jsonb_array_elements(case when jsonb_typeof(v_client.holders)='array' then v_client.holders else '[]' end) h
                               where lower(trim(h->>'email')) = app_email() limit 1), v_client.preferred_language)),
    'projects', coalesce(v_projects,'[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION public.public_project_by_slug(p_slug text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select row_to_json(t) from (
   select id,name,slug,location,zone,property_type,description,distance_beach,available_units,total_units,
          years_contract,years_extension,price_currency,image,gallery,status,sort_order,created_at,updated_at,bedrooms,bathrooms,
          area_m2,has_pool,amenities,furnishing,completion_date,brochure_url,google_maps_url,floor_plans,construction_gallery,
          furnishing_items,land_size_m2,video_url,description_en,description_id,distance_beach_en,distance_beach_id,furnishing_en,
          furnishing_id,completion_date_en,completion_date_id,description_ro,distance_beach_ro,furnishing_ro,brochures,tenure,
          land_area_m2,area_m2_label,land_m2_label,view_type,walkthrough_url,lease_end_date,lease_end_date_en,lease_end_date_id
     from projects
    where (slug = p_slug or p_slug like slug || '-%')
      and coalesce(is_hidden, false) = true                      -- public projects are read from the table, as before
      and coalesce(visibility_status, '') <> 'sold_out'
    order by (slug = p_slug) desc, length(slug) desc limit 1) t $function$;

revoke select (completion_percent) on public.projects from anon, authenticated;
-- properties: anon has a table-level SELECT, so a column revoke is a no-op → re-grant every column except pct_progress.
do $$ declare cols text; begin
  select string_agg(quote_ident(column_name), ', ') into cols from information_schema.columns
   where table_schema = 'public' and table_name = 'properties' and column_name <> 'pct_progress';
  revoke select on public.properties from anon;
  execute format('grant select (%s) on public.properties to anon', cols);
end $$;
