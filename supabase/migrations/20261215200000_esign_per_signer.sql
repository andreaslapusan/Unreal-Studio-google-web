-- Firma por titular (Andreas 15-dic TG24073): cada copropietario firma por separado con SU login; tras cada
-- firma el worker regenera el PDF sellado con las firmas que haya (parcial «1 of 2») y lo sube a la carpeta
-- Drive; COMPLETO solo cuando firman todos. Puerta: solo fichas de prueba (esign_test o email de Andreas).
-- Solo aditivo: 1 columna en clients, 2 en client_sign_docs, funciones reemplazadas.

alter table public.clients add column if not exists esign_test boolean not null default false;
alter table public.client_sign_docs add column if not exists seal_requested_at timestamptz;  -- firma nueva → resellar
alter table public.client_sign_docs add column if not exists signed_count int not null default 0;  -- firmas en signed_path

-- Firmantes requeridos: holder_participants si hay; si no, el titular principal + TODOS los copropietarios
-- (holders[] con email que puede entrar al portal). Antes solo el principal → María nunca tenía que firmar.
create or replace function public.sign_required_emails(p_cp uuid) returns text[]
language sql stable security definer set search_path=public as $$
  select case when jsonb_typeof(cp.holder_participants)='array' and jsonb_array_length(cp.holder_participants)>0
    then (select array_agg(distinct lower(h->>'email')) from jsonb_array_elements(cp.holder_participants) h where coalesce(h->>'email','') <> '')
    else (select array_agg(distinct e) from (
            select lower(c.email) e
            union select lower(h->>'email') from jsonb_array_elements(coalesce(c.holders,'[]'::jsonb)) h
             where lower(h->>'email')=any(select lower(x) from unnest(coalesce(c.extra_emails,'{}')) x)) s where coalesce(e,'')<>'') end
  from client_projects cp join clients c on c.id=cp.client_id where cp.id=p_cp;
$$;

-- Puerta de la función: ningún cliente real ve ni firma nada hasta quitarla.
create or replace function public.esign_enabled_for(p_client uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select coalesce((select c.esign_test or lower(c.email) in ('hello@unrealstudiobali.com','andreas@unrealstudiobali.com')
                     from clients c where c.id=p_client), false);
$$;

create or replace function public.can_read_sign_doc(p_doc uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select coalesce(public.is_admin() or exists (
    select 1 from client_sign_docs d join client_projects cp on cp.id=d.client_project_id
      join clients c on c.id=cp.client_id
     where d.id=p_doc and d.status in ('ready','sealing','signed') and c.is_active and cp.is_active
       and public.esign_enabled_for(c.id)
       and (lower(c.email)=public.app_email() or public.app_email()=any(c.extra_emails))
       and coalesce(c.feature_overrides->>'sign','')<>'false'
       and (jsonb_typeof(cp.holder_participants) is distinct from 'array'
            or jsonb_array_length(cp.holder_participants)=0
            or exists (select 1 from jsonb_array_elements(cp.holder_participants) h
                        where lower(h->>'email')=public.app_email()))), false);
$$;

-- Nombre de un titular: holders[].name de la ficha; si es el email principal, el nombre de la ficha.
create or replace function public.esign_holder_name(p_cp uuid, p_email text) returns text
language sql stable security definer set search_path=public as $$
  select coalesce(
    (select h->>'name' from client_projects cp join clients c on c.id=cp.client_id,
            jsonb_array_elements(coalesce(c.holders,'[]'::jsonb)) h
      where cp.id=p_cp and lower(h->>'email')=lower(p_email) and coalesce(h->>'name','')<>'' limit 1),
    (select c.name from client_projects cp join clients c on c.id=cp.client_id where cp.id=p_cp and lower(c.email)=lower(p_email)),
    p_email);
$$;

-- Lista del portal + estado POR TITULAR (quién falta, quién firmó y cuándo) + mi nombre para la firma.
create or replace function public.client_my_sign_docs() returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'client_project_id',d.client_project_id,'kind',d.kind,'seq',d.seq,'title',d.title,
    'project_name',p.name,'unit_number',cp.unit_number,'drive_folder_url',cp.drive_folder_url,
    'status',d.status,'signed_at',d.signed_at,'cert_code',d.cert_code,'signed_sha256',d.signed_sha256,'page_count',d.page_count,
    'signed_count',d.signed_count,
    'required',public.sign_required_emails(d.client_project_id),
    'signed_by',(select coalesce(jsonb_agg(jsonb_build_object('email',e.signer_email,'name',e.signer_name,'at',e.signed_at) order by e.signed_at),'[]') from client_sign_events e where e.doc_id=d.id),
    'signers',(select coalesce(jsonb_agg(jsonb_build_object('email',r.email,'name',public.esign_holder_name(d.client_project_id,r.email),
                 'signed_at',e.signed_at,'signed_name',e.signer_name,'me',r.email=public.app_email()) order by r.ord),'[]')
               from unnest(public.sign_required_emails(d.client_project_id)) with ordinality r(email,ord)
               left join client_sign_events e on e.doc_id=d.id and e.signer_email=r.email),
    'my_name',public.esign_holder_name(d.client_project_id,public.app_email()),
    'i_signed',exists(select 1 from client_sign_events e where e.doc_id=d.id and e.signer_email=public.app_email()),
    'i_must_sign',public.app_email() = any(public.sign_required_emails(d.client_project_id))
  ) order by p.name, d.kind desc, d.seq),'[]')
  from client_sign_docs d join client_projects cp on cp.id=d.client_project_id
    left join projects p on p.id::text=cp.project_id::text
  where public.can_read_sign_doc(d.id) and not public.is_admin();
$$;

-- authenticated también fuera: Supabase les da EXECUTE por defecto y son security definer (nombres/emails de otras fichas).
revoke all on function public.esign_enabled_for(uuid), public.esign_holder_name(uuid,text), public.sign_required_emails(uuid) from public, anon, authenticated;
grant execute on function public.esign_enabled_for(uuid), public.esign_holder_name(uuid,text), public.sign_required_emails(uuid) to service_role;  -- los usan funciones security definer
