drop function if exists public.admin_sign_doc_update(uuid,text,int,text,text);
drop function if exists public.admin_sign_request_detect(uuid);
drop function if exists public.client_my_sign_docs();
drop function if exists public.esign_can_sign(uuid);
drop function if exists public.can_read_sign_doc(uuid);
drop function if exists public.sign_required_emails(uuid);
drop table if exists public.client_sign_events;
drop table if exists public.client_sign_docs;
alter table public.client_projects drop column if exists sign_detect_requested_at;
drop policy if exists client_contracts_admin_all on storage.objects;
-- el bucket client-contracts se deja (puede tener PDF firmados); borrarlo a mano si está vacío
