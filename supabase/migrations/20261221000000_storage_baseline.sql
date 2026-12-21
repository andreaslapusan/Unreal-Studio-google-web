-- Storage baseline: reproduces what is LIVE on 21-dic-2026 (read from pg_policies / pg_proc / storage.buckets).
-- Origin: ~/jobs/fixes/security-2026-10-23/06-ALTO-storage-buckets.sql plus later tightening
-- (signatures/ and property-updates/ excluded from inserts, demo accounts excluded from uploads).
-- Idempotent: safe to re-run. Record only: not applied by the 21-dic audit fix.
begin;

-- Old open policies (any authenticated user could write/delete anything in images; buckets listable by anon).
drop policy if exists images_authenticated_write  on storage.objects;
drop policy if exists images_authenticated_update on storage.objects;
drop policy if exists images_authenticated_delete on storage.objects;
drop policy if exists images_public_read          on storage.objects;
drop policy if exists intake_uploads_public_read  on storage.objects;
drop policy if exists intake_uploads_anon_write   on storage.objects;

create or replace function public.is_staff_uploader() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_admin_or_team()
      or (exists (select 1 from employees e where lower(e.email) = public.app_email() and e.active)
          and not public.is_demo_email(public.app_email()));
$$;
revoke execute on function public.is_staff_uploader() from public, anon;
grant  execute on function public.is_staff_uploader() to authenticated, service_role;

create or replace function public.intake_token_open(p_token text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from listing_intakes where token = p_token and status <> 'published');
$$;
revoke execute on function public.intake_token_open(text) from public;
grant  execute on function public.intake_token_open(text) to anon, authenticated, service_role;

drop policy if exists images_staff_insert on storage.objects;
create policy images_staff_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'images' and name not like 'partner-logos/%' and name not like 'property-updates/%'
              and name not like 'signatures/%' and public.is_staff_uploader());
drop policy if exists images_staff_update on storage.objects;
create policy images_staff_update on storage.objects for update to authenticated
  using (bucket_id = 'images' and public.is_staff_uploader())
  with check (bucket_id = 'images' and name not like 'signatures/%' and public.is_staff_uploader());
drop policy if exists images_staff_delete on storage.objects;
create policy images_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'images' and public.is_admin_or_team());
drop policy if exists images_staff_read on storage.objects;
create policy images_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'images' and public.is_staff_uploader());

drop policy if exists intake_uploads_token_write on storage.objects;
create policy intake_uploads_token_write on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'intake-uploads' and public.intake_token_open((storage.foldername(name))[1]));

-- Allowed types in images (no text/html, svg or js served from /r/ on our domain).
update storage.buckets
   set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/avif','image/gif','image/heic','image/heif','application/pdf','video/mp4','video/quicktime'],
       file_size_limit = 52428800
 where id = 'images';
commit;
