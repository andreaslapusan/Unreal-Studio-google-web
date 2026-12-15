-- Deshace 20261215200000_esign_per_signer: vuelve can_read_sign_doc y client_my_sign_docs anteriores.
-- Firmantes requeridos: holder_participants si hay; si no, el email del cliente
create or replace function public.sign_required_emails(p_cp uuid) returns text[]
language sql stable security definer set search_path=public as $$
  select case when jsonb_typeof(cp.holder_participants)='array' and jsonb_array_length(cp.holder_participants)>0
    then (select array_agg(distinct lower(h->>'email')) from jsonb_array_elements(cp.holder_participants) h where coalesce(h->>'email','') <> '')
    else array[lower(c.email)] end
  from client_projects cp join clients c on c.id=cp.client_id where cp.id=p_cp;
$$;

-- ¿Puede quien llama ver este documento? Misma regla que can_read_report.
create or replace function public.can_read_sign_doc(p_doc uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select coalesce(public.is_admin() or exists (
    select 1 from client_sign_docs d join client_projects cp on cp.id=d.client_project_id
      join clients c on c.id=cp.client_id
     where d.id=p_doc and d.status in ('ready','sealing','signed') and c.is_active and cp.is_active
       and (lower(c.email)=public.app_email() or public.app_email()=any(c.extra_emails))
       and coalesce(c.feature_overrides->>'sign','')<>'false'
       and (jsonb_typeof(cp.holder_participants) is distinct from 'array'
            or jsonb_array_length(cp.holder_participants)=0
            or exists (select 1 from jsonb_array_elements(cp.holder_participants) h
                        where lower(h->>'email')=public.app_email()))), false);
$$;

create or replace function public.client_my_sign_docs() returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'client_project_id',d.client_project_id,'kind',d.kind,'seq',d.seq,'title',d.title,
    'project_name',p.name,'unit_number',cp.unit_number,'drive_folder_url',cp.drive_folder_url,
    'status',d.status,'signed_at',d.signed_at,'cert_code',d.cert_code,'signed_sha256',d.signed_sha256,'page_count',d.page_count,
    'required',public.sign_required_emails(d.client_project_id),
    'signed_by',(select coalesce(jsonb_agg(jsonb_build_object('email',e.signer_email,'name',e.signer_name,'at',e.signed_at)),'[]') from client_sign_events e where e.doc_id=d.id),
    'i_signed',exists(select 1 from client_sign_events e where e.doc_id=d.id and e.signer_email=public.app_email()),
    'i_must_sign',public.app_email() = any(public.sign_required_emails(d.client_project_id))
  ) order by p.name, d.kind desc, d.seq),'[]')
  from client_sign_docs d join client_projects cp on cp.id=d.client_project_id
    left join projects p on p.id::text=cp.project_id::text
  where public.can_read_sign_doc(d.id) and not public.is_admin();
$$;
drop function if exists public.esign_holder_name(uuid,text);
drop function if exists public.esign_enabled_for(uuid);
alter table public.client_sign_docs drop column if exists signed_count;
alter table public.client_sign_docs drop column if exists seal_requested_at;
alter table public.clients drop column if exists esign_test;
