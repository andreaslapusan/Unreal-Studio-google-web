-- Firma electrónica en el portal de clientes (15-dic-2026, Andreas TG23739).
-- Flujo: el admin pide "detectar" → el worker (scripts/esign/esign_worker.py) lista la carpeta Drive
-- del client_project, copia contrato/anexos al bucket privado y crea filas 'detected' → el admin
-- revisa y marca 'ready' → el cliente pone iniciales + firma en el portal (edge fn esign-submit)
-- → cuando firman todos los titulares pasa a 'sealing' → el worker sella el PDF (iniciales en
-- páginas 1..n-1, firma en la n, página de certificado con Envelope ID + SHA-256) → 'signed'.
-- Solo aditivo: bucket, 1 columna, 2 tablas, funciones nuevas.

-- Bucket privado. Los clientes NO tienen SELECT: solo la edge fn esign-url firma enlaces de 10 min.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('client-contracts','client-contracts',false,52428800,array['application/pdf','image/png'])
on conflict (id) do update set public=false;
drop policy if exists client_contracts_admin_all on storage.objects;
create policy client_contracts_admin_all on storage.objects for all to authenticated
  using (bucket_id='client-contracts' and public.is_admin())
  with check (bucket_id='client-contracts' and public.is_admin());

alter table public.client_projects add column if not exists sign_detect_requested_at timestamptz;

-- Una fila por documento = un sobre (id = Envelope ID)
create table if not exists public.client_sign_docs (
  id uuid primary key default gen_random_uuid(),
  client_project_id uuid not null references public.client_projects(id) on delete cascade,
  kind text not null check (kind in ('contract','annex')),
  seq int not null default 0,
  title text not null,
  drive_file_id text not null,
  source_path text, source_sha256 text, page_count int,
  status text not null default 'detected'
    check (status in ('detected','ready','sealing','signed','failed','void')),
  signed_path text, signed_sha256 text, cert_code text, signed_at timestamptz, error text,
  created_at timestamptz default now(),
  unique (client_project_id, drive_file_id)
);
alter table public.client_sign_docs enable row level security;
drop policy if exists csd_admin on public.client_sign_docs;
create policy csd_admin on public.client_sign_docs for all using (public.is_admin()) with check (public.is_admin());

-- Una fila por firmante (varios titulares)
create table if not exists public.client_sign_events (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references public.client_sign_docs(id) on delete cascade,
  signer_email text not null, signer_name text not null,
  initials_path text not null, signature_path text not null,
  consent_text text not null, seen_sha256 text not null,
  ip text, user_agent text, signed_at timestamptz not null default now(),
  unique (doc_id, signer_email)
);
alter table public.client_sign_events enable row level security;
drop policy if exists cse_admin on public.client_sign_events;
create policy cse_admin on public.client_sign_events for select using (public.is_admin());
-- sin policy de insert: solo esign-submit (service role) escribe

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

-- ¿Puede firmarlo ahora? Devuelve email/hash, o null.
create or replace function public.esign_can_sign(p_doc uuid) returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object('email',public.app_email(),'source_sha256',d.source_sha256,
                            'client_project_id',d.client_project_id,'title',d.title)
  from client_sign_docs d
  where d.id=p_doc and d.status='ready' and public.can_read_sign_doc(p_doc)
    and public.app_email() = any(public.sign_required_emails(d.client_project_id))
    and not exists (select 1 from client_sign_events e where e.doc_id=d.id and e.signer_email=public.app_email());
$$;

-- Lista del cliente (portal): mis documentos, estado y quién ha firmado
create or replace function public.client_my_sign_docs() returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'client_project_id',d.client_project_id,'kind',d.kind,'seq',d.seq,'title',d.title,
    'project_name',p.name,'unit_number',cp.unit_number,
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

-- Acciones de admin
create or replace function public.admin_sign_request_detect(p_cp uuid) returns void
language plpgsql security definer set search_path=public as $$
begin if not public.is_admin() then raise exception 'forbidden'; end if;
  update client_projects set sign_detect_requested_at=now() where id=p_cp; end $$;

create or replace function public.admin_sign_doc_update(p_id uuid, p_kind text, p_seq int, p_title text, p_status text)
returns void language plpgsql security definer set search_path=public as $$
begin if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_status = 'sealing' then  -- reintentar un sellado fallido (no cambia nada más)
    update client_sign_docs set status='sealing', error=null where id=p_id and status='failed'
       and exists (select 1 from client_sign_events e where e.doc_id=p_id);
    if not found then raise exception 'locked'; end if;
    return;
  end if;
  if p_status not in ('detected','ready','void') then raise exception 'bad status'; end if;
  update client_sign_docs set kind=p_kind, seq=p_seq, title=p_title, status=p_status, error=null
   where id=p_id and status in ('detected','ready','void','failed')   -- un documento firmado no se toca
     and not (p_status='ready' and source_path is null)
     and not exists (select 1 from client_sign_events e where e.doc_id=p_id); -- ni uno a medio firmar
  if not found then raise exception 'locked'; end if;
end $$;

revoke all on function public.sign_required_emails(uuid), public.can_read_sign_doc(uuid), public.esign_can_sign(uuid),
  public.client_my_sign_docs(), public.admin_sign_request_detect(uuid), public.admin_sign_doc_update(uuid,text,int,text,text) from public, anon;
grant execute on function public.can_read_sign_doc(uuid), public.esign_can_sign(uuid), public.client_my_sign_docs(),
  public.admin_sign_request_detect(uuid), public.admin_sign_doc_update(uuid,text,int,text,text) to authenticated, service_role;
grant execute on function public.sign_required_emails(uuid) to service_role;
