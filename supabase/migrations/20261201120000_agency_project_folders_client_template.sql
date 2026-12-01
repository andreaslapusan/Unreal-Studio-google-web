-- 1-dic-2026: agency portal shows per-project Drive folders (permits, legal) + a client contract template per project.
-- Template files live in the private bucket agency-contracts/templates/<slug>/… (PDF in the column, DOCX alongside);
-- any active agency can read that folder (signed URL from the portal).
alter table public.projects add column if not exists client_contract_template_path text;

CREATE OR REPLACE FUNCTION public.agency_projects_list()
 RETURNS SETOF projects LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select (public.project_only_cols(p, array['id','slug','name','image','investor_price','price_currency','bedrooms','completion_date',
           'is_hidden','visibility_status','status','location','completion_percent','updated_at','construction_update_url',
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

drop policy if exists agency_contracts_templates_read on storage.objects;
create policy agency_contracts_templates_read on storage.objects for select to authenticated
  using (bucket_id = 'agency-contracts' and (storage.foldername(name))[1] = 'templates' and public.my_active_partner_id() is not null);
