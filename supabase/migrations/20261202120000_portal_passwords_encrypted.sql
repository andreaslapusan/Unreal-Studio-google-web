-- Contraseñas de portales CIFRADAS en reposo (Andreas TG19466, 2-dic-2026: "encripta las contraseñas pero no las cambies").
-- pgp_sym_encrypt (AES-256) con clave en Vault (portal_pw_key), nunca en código. Formato: 'enc1:'||base64.
-- Los que escriben siguen igual (un trigger cifra al guardar); los que leen para el admin descifran (SECURITY DEFINER + check admin).
-- auth.users NO se toca: las contraseñas reales de acceso no cambian.

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'portal_pw_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'portal_pw_key', 'Clave AES de contraseñas de portales (pw_enc/pw_dec)');
  end if;
end $$;

create or replace function public.pw_key() returns text language sql stable security definer set search_path = ''
as $$ select decrypted_secret from vault.decrypted_secrets where name = 'portal_pw_key' $$;

create or replace function public.pw_enc(p text) returns text language plpgsql volatile security definer set search_path = ''
as $$ begin
  if p is null or p = '' or p like 'enc1:%' then return p; end if;
  return 'enc1:' || replace(encode(extensions.pgp_sym_encrypt(p, public.pw_key(), 'cipher-algo=aes256'), 'base64'), E'\n', '');
end $$;

create or replace function public.pw_dec(p text) returns text language plpgsql stable security definer set search_path = ''
as $$ begin
  if p like 'enc1:%' then return extensions.pgp_sym_decrypt(decode(substr(p, 6), 'base64'), public.pw_key()); end if;
  return p;
end $$;

-- holders[].password_plain / temp_password (enc=true cifra, false descifra); resto intacto.
create or replace function public.pw_holders(h jsonb, enc boolean) returns jsonb language sql stable security definer set search_path = ''
as $$ select case when jsonb_typeof(h) <> 'array' then h else (
  select coalesce(jsonb_agg(case when jsonb_typeof(x) = 'object' then x
      || case when jsonb_typeof(x->'password_plain') = 'string' then jsonb_build_object('password_plain',
           case when enc then public.pw_enc(x->>'password_plain') else public.pw_dec(x->>'password_plain') end) else '{}'::jsonb end
      || case when jsonb_typeof(x->'temp_password') = 'string' then jsonb_build_object('temp_password',
           case when enc then public.pw_enc(x->>'temp_password') else public.pw_dec(x->>'temp_password') end) else '{}'::jsonb end
    else x end order by i), '[]'::jsonb)
  from jsonb_array_elements(h) with ordinality e(x, i)) end $$;

create or replace function public.trg_pw_encrypt() returns trigger language plpgsql security definer set search_path = ''
as $$ begin
  if tg_table_name = 'clients' then
    new.password_plain := public.pw_enc(new.password_plain);
    new.temp_password := public.pw_enc(new.temp_password);
    new.holders := public.pw_holders(new.holders, true);
  elsif tg_table_name = 'admin_users' then
    new.password_plain := public.pw_enc(new.password_plain);
  elsif tg_table_name = 'employees' then
    new.password := public.pw_enc(new.password);
  elsif tg_table_name = 'listing_partner_passwords' then
    new.password_plain := public.pw_enc(new.password_plain);
    new.temp_password := public.pw_enc(new.temp_password);
  end if;
  return new;
end $$;

-- Solo el propio Postgres (funciones SECURITY DEFINER) y service_role (edge agency-hub) pueden descifrar.
revoke all on function public.pw_key(), public.pw_enc(text), public.pw_dec(text), public.pw_holders(jsonb, boolean), public.trg_pw_encrypt() from public, anon, authenticated;
revoke all on function public.pw_key() from service_role;
grant execute on function public.pw_dec(text) to service_role;

-- Panel Equipo del admin: contraseñas de empleados descifradas (antes salían en el select directo de employees).
create or replace function public.admin_employee_passwords() returns table (id uuid, password text)
language plpgsql stable security definer set search_path = ''
as $$ begin
  if not public.is_admin() then raise exception 'Unauthorized' using errcode = '42501'; end if;
  return query select e.id, public.pw_dec(e.password) from public.employees e;
end $$;
revoke all on function public.admin_employee_passwords() from public, anon;
grant execute on function public.admin_employee_passwords() to authenticated;

drop trigger if exists zz_pw_encrypt on public.clients;
drop trigger if exists zz_pw_encrypt on public.admin_users;
drop trigger if exists zz_pw_encrypt on public.employees;
drop trigger if exists zz_pw_encrypt on public.listing_partner_passwords;
create trigger zz_pw_encrypt before insert or update on public.clients for each row execute function public.trg_pw_encrypt();
create trigger zz_pw_encrypt before insert or update on public.admin_users for each row execute function public.trg_pw_encrypt();
create trigger zz_pw_encrypt before insert or update on public.employees for each row execute function public.trg_pw_encrypt();
create trigger zz_pw_encrypt before insert or update on public.listing_partner_passwords for each row execute function public.trg_pw_encrypt();

-- Lectores para el admin / login: descifran.
CREATE OR REPLACE FUNCTION public.admin_list_users(p_user_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare v_user admin_users%rowtype; v_users json;
begin
  select * into v_user from admin_users where id::text=p_user_id and is_active=true and lower(username) = lower(coalesce(app_email(),''));
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  select json_agg(row_to_json(t)) into v_users from (
    select id, name, username, password_hash, public.pw_dec(password_plain) as password_plain, role, is_active, last_login, created_at, signature_url
    from admin_users order by created_at) t;
  return json_build_object('success',true,'users',coalesce(v_users,'[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_list_clients(p_user_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype; v_clients json; v_is_superadmin boolean;
begin
  select * into v_user from admin_users where is_active=true and (lower(trim(username))=lower(trim(coalesce(app_email(),'')))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  v_is_superadmin := (v_user.role='superadmin' or lower(trim(v_user.username)) like 'andreas%');
  select json_agg(row_to_json(t)) into v_clients from (
    select c.id,c.name,c.email,c.extra_emails,public.pw_holders(c.holders,false) as holders,c.phone,c.notes,c.tags,c.is_active,c.status,c.drive_folder_url,
      c.preferred_language,c.preferred_currency,c.feature_overrides,c.created_at,c.last_login,c.must_change_password,c.auto_emails_enabled,
      c.updated_at,
      (select count(*) from client_login_events e where e.client_id=c.id and e.at > now() - interval '7 days') as logins_7d,
      (select count(*) from client_login_events e where e.client_id=c.id and e.at > now() - interval '30 days') as logins_30d,
      case when v_is_superadmin then public.pw_dec(c.temp_password) else null end as temp_password,
      case when v_is_superadmin then public.pw_dec(c.password_plain) else null end as password_plain,
      case when v_is_superadmin then c.password_hash else null end as password_hash,
      (select json_agg(row_to_json(cp_data)) from (
        select cp.id,cp.client_id,cp.project_id,cp.unit_number,cp.investment_amount,
          cp.investment_currency as currency,cp.purchase_date,cp.status,cp.delivery_date,cp.drive_folder_url,
          cp.investment_type,cp.pool_total_amount,cp.holder_participants,cp.reports_enabled,cp.unit_type,cp.is_active,cp.inactive_reason,p.name as project_name
        from client_projects cp join projects p on p.id::text=cp.project_id::text
        where cp.client_id::text=c.id::text) cp_data) as projects
    from clients c order by c.created_at desc) t;
  return json_build_object('success',true,'clients',coalesce(v_clients,'[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_agency_cards()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
begin
  if not public.is_admin() then raise exception 'Unauthorized' using errcode = '42501'; end if;
  return json_build_object(
    'projects', (select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'default_on', public.agency_project_ok(p.name),
                     'drive_url', coalesce(nullif(p.drive_renders_url, ''), nullif(p.drive_brochure_folder_url, '')))
                   order by p.sort_order nulls last, p.name), '[]'::json)
                   from public.projects p where coalesce(p.is_hidden, false) = false and coalesce(p.visibility_status, '') <> 'sold_out'),
    'access', (select coalesce(json_agg(json_build_object('partner_id', a.partner_id, 'project_id', a.project_id, 'is_active', a.is_active)), '[]'::json)
                 from public.agency_project_access a),
    'passwords', (select coalesce(json_agg(json_build_object('partner_id', w.partner_id, 'password_plain', public.pw_dec(w.password_plain),
                    'temp_password', public.pw_dec(w.temp_password), 'must_change_password', w.must_change_password, 'updated_at', w.updated_at)), '[]'::json)
                   from public.listing_partner_passwords w),
    'accounts', (select coalesce(json_agg(json_build_object('partner_id', lp.id,
                    'hash', left(u.encrypted_password, 20),
                    'last_login', greatest(u.last_sign_in_at, (select max(e.created_at) from public.agency_login_events e where e.partner_id = lp.id)),
                    'logins_7d', (select count(*) from public.agency_login_events e where e.partner_id = lp.id and e.created_at > now() - interval '7 days'),
                    'logins_30d', (select count(*) from public.agency_login_events e where e.partner_id = lp.id and e.created_at > now() - interval '30 days'))), '[]'::json)
                  from public.listing_partners lp left join auth.users u on u.id = lp.user_id
                 where lp.deleted_at is null));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_save_client(p_user_id text, p_client json)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_user admin_users%rowtype; v_client_id uuid; v_temp_password text; v_email text;
        v_existing_id uuid; v_old_email text; v_new_pw text; v_plain text; v_extra text[];
        v_holders jsonb; v_name text; v_status text;
        v_p jsonb := p_client::jsonb; v_row clients%rowtype; v_conflicts text[]; v_docs jsonb[];
begin
  select * into v_user from admin_users where is_active=true and (lower(trim(username))=lower(trim(coalesce(app_email(),'')))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  v_new_pw := nullif(p_client->>'password_plain','');
  v_existing_id := nullif(p_client->>'id','')::uuid;
  v_status := nullif(p_client->>'status','');
  if p_client->'holders' is not null and json_typeof(p_client->'holders')='array' and json_array_length(p_client->'holders')>0 then
    v_holders := (p_client->'holders')::jsonb;
    select string_agg(nullif(trim(h->>'name'),''), ' & ') into v_name from jsonb_array_elements(v_holders) h where nullif(trim(h->>'name'),'') is not null;
    select lower(trim(h->>'email')) into v_email from jsonb_array_elements(v_holders) h where nullif(trim(h->>'email'),'') is not null limit 1;
    select coalesce(array_agg(lower(trim(e))) filter (where e is not null), '{}') into v_extra from (
      select (h->>'email') e, row_number() over () rn from jsonb_array_elements(v_holders) h where nullif(trim(h->>'email'),'') is not null) s where rn > 1 and trim(e)<>'';
    v_name := coalesce(v_name, p_client->>'name');
  else
    v_holders := null; v_name := p_client->>'name'; v_email := lower(trim(p_client->>'email'));
    if p_client->'extra_emails' is not null then
      v_extra := coalesce((select array_agg(lower(trim(e))) from json_array_elements_text(p_client->'extra_emails') e where trim(e)<>''), '{}');
    end if;
  end if;

  select * into v_row from clients where id=v_existing_id for update;
  if v_row.id is not null then
    -- Ficha abierta con una versión anterior: no escribir si alguien cambió un campo que esta ficha
    -- también cambia. Sin versión = UI vieja que manda la ficha entera → también se rechaza.
    if v_row.updated_at is distinct from (v_p->>'expected_updated_at')::timestamptz then
      -- Fila actual / valores cargados (base) / tecleados, con los titulares SIN sus claves de contraseña
      -- (password_*, temp_password, must_change_password): las escribe client_change_password y abajo se
      -- conservan siempre de la BD → que un titular cambie la suya en el portal mientras tanto no es conflicto.
      select array_agg(case when jsonb_typeof(d->'holders') = 'array' then jsonb_set(d, '{holders}', (
               select coalesce(jsonb_agg(case when jsonb_typeof(h) = 'object' then (
                        select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(h) where key not like '%password%' and key <> 'lang')
                      else h end order by i), '[]')
               from jsonb_array_elements(d->'holders') with ordinality e(h, i))) else d end order by n)
        into v_docs
      from unnest(array[to_jsonb(v_row), v_p->'base', v_p]) with ordinality u(d, n);
      select array_agg(k order by k) into v_conflicts
      from jsonb_object_keys(v_p - 'id' - 'expected_updated_at' - 'base') k
      where coalesce(v_docs[1]->k, 'null') is distinct from coalesce(v_docs[2]->k, 'null')
        and coalesce(v_docs[1]->k, 'null') is distinct from coalesce(v_docs[3]->k, 'null');
      if v_conflicts is not null or v_p->>'expected_updated_at' is null then
        return json_build_object('success',false,'error','conflict','fields',coalesce(v_conflicts,'{}'));
      end if;
    end if;
    -- Las contraseñas por titular son de client_change_password, no de la ficha: de cada titular que
    -- ya existe (mismo email) se conserva lo de la BD y la ficha solo pone nombre/email/teléfono/idioma.
    if v_holders is not null then
      select jsonb_agg(case when o.h is null then n.h
               else o.h || (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(n.h) where key in ('name','email','phone'))
                        -- idioma: el de la ficha solo si el admin lo cambió respecto a lo cargado; si no, el de la BD
                        -- (el que el titular eligió en su portal con client_set_my_language mientras la ficha seguía abierta).
                        || case when n.h ? 'lang' and (b.h is null or (n.h->'lang') is distinct from (b.h->'lang'))
                                then jsonb_build_object('lang', n.h->'lang') else '{}'::jsonb end end
             order by n.i) into v_holders
      from jsonb_array_elements(v_holders) with ordinality n(h, i)
      left join lateral (select x.h from jsonb_array_elements(coalesce(v_row.holders,'[]')) x(h)
                         where lower(trim(x.h->>'email')) = lower(trim(n.h->>'email')) limit 1) o on true
      left join lateral (select x.h from jsonb_array_elements(case when jsonb_typeof(v_p->'base'->'holders') = 'array'
                                                                   then v_p->'base'->'holders' else '[]' end) x(h)
                         where lower(trim(x.h->>'email')) = lower(trim(n.h->>'email')) limit 1) b on true;
    end if;
    v_old_email := v_row.email;
    update clients set
      name=coalesce(v_name,name), email=coalesce(v_email,email),
      phone=coalesce(p_client->>'phone',phone), notes=coalesce(p_client->>'notes',notes),
      drive_folder_url=coalesce(p_client->>'drive_folder_url', drive_folder_url),
      preferred_language=coalesce(nullif(p_client->>'preferred_language',''), preferred_language),
      preferred_currency=coalesce(nullif(p_client->>'preferred_currency',''), preferred_currency),
      feature_overrides=coalesce((p_client->>'feature_overrides')::jsonb, feature_overrides),
      status = coalesce(v_status, status),
      is_active = case when v_status is not null then (v_status='active') else coalesce((p_client->>'is_active')::boolean,is_active) end,
      extra_emails = case when (p_client->'holders' is not null or p_client->'extra_emails' is not null) then coalesce(v_extra,'{}') else extra_emails end,
      holders = coalesce(v_holders, holders),
      password_plain = coalesce(v_new_pw, password_plain), temp_password = coalesce(v_new_pw, temp_password),
      password_hash = case when v_new_pw is not null then crypt(v_new_pw,gen_salt('bf')) else password_hash end,
      must_change_password = case when v_new_pw is not null then false else must_change_password end,
      auto_emails_enabled = coalesce((p_client->>'auto_emails_enabled')::boolean, auto_emails_enabled)
    where id=v_existing_id;
    select public.pw_dec(password_plain) into v_plain from clients where id=v_existing_id;
    if v_email is not null and v_email<>'' and (lower(coalesce(v_old_email,'')) <> v_email or v_new_pw is not null) then
      if v_plain is null or v_plain='' then
        v_plain := public.gen_temp_password();
        update clients set password_plain=v_plain, temp_password=v_plain, password_hash=crypt(v_plain,gen_salt('bf')) where id=v_existing_id;
      end if;
      perform public.ensure_auth_user(v_email, coalesce(v_new_pw, v_plain));
    end if;
    if v_extra is not null and array_length(v_extra,1) > 0 then
      perform public.ensure_auth_user_create(e, coalesce(v_new_pw, v_plain, (select public.pw_dec(password_plain) from clients where id=v_existing_id))) from unnest(v_extra) as e;
    end if;
    return json_build_object('success',true,'client_id',v_existing_id,'temp_password',(select public.pw_dec(password_plain) from clients where id=v_existing_id));
  else
    v_temp_password := coalesce(v_new_pw, public.gen_temp_password());
    insert into clients (name,email,phone,notes,drive_folder_url,preferred_language,preferred_currency,feature_overrides,status,is_active,extra_emails,holders,password_hash,temp_password,password_plain,must_change_password,auto_emails_enabled)
    values (v_name, v_email, p_client->>'phone', p_client->>'notes', p_client->>'drive_folder_url',
      coalesce(nullif(p_client->>'preferred_language',''),'es'), coalesce(nullif(p_client->>'preferred_currency',''),'EUR'),
      (p_client->>'feature_overrides')::jsonb, coalesce(v_status,'active'),
      case when v_status is not null then (v_status='active') else coalesce((p_client->>'is_active')::boolean,true) end,
      coalesce(v_extra,'{}'), coalesce(v_holders,'[]'::jsonb),
      crypt(v_temp_password,gen_salt('bf')), v_temp_password, v_temp_password, (v_new_pw is null),
      coalesce((p_client->>'auto_emails_enabled')::boolean, true))
    returning id into v_client_id;
    if v_email is not null and v_email <> '' then perform public.ensure_auth_user(v_email, v_temp_password); end if;
    if v_extra is not null and array_length(v_extra,1) > 0 then
      perform public.ensure_auth_user_create(e, v_temp_password) from unnest(v_extra) as e;
    end if;
    return json_build_object('success',true,'client_id',v_client_id,'temp_password',v_temp_password);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.verify_client_login(p_email text, p_phone text, p_password text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_client clients%ROWTYPE; v_hpw text; v_htemp text; v_ok boolean := false;
begin
  if p_email is not null then
    select * into v_client from clients where lower(email)=lower(p_email) and is_active=true limit 1;
    if v_client.id is null then
      select c.* into v_client from clients c where c.is_active=true
        and exists (select 1 from jsonb_array_elements(coalesce(c.holders,'[]'::jsonb)) h where lower(h->>'email')=lower(p_email)) limit 1;
    end if;
  elsif p_phone is not null then
    select * into v_client from clients where phone=p_phone and is_active=true limit 1;
  end if;
  if v_client.id is null then return json_build_object('success',false,'error','Credenciales incorrectas'); end if;
  if p_email is not null then
    select nullif(h->>'password_hash',''), public.pw_dec(nullif(h->>'temp_password','')) into v_hpw,v_htemp
      from jsonb_array_elements(coalesce(v_client.holders,'[]'::jsonb)) h where lower(h->>'email')=lower(p_email) limit 1;
  end if;
  if v_hpw is not null then
    v_ok := (v_hpw = crypt(p_password,v_hpw)) or (v_htemp is not null and v_htemp = p_password);
  else
    v_ok := (v_client.password_hash is not null and v_client.password_hash = crypt(p_password,v_client.password_hash))
         or (v_client.temp_password is not null and v_client.temp_password<>'' and public.pw_dec(v_client.temp_password)=p_password);
  end if;
  if not v_ok then return json_build_object('success',false,'error','Credenciales incorrectas'); end if;
  update clients set last_login=now() where id=v_client.id;
  insert into client_activity(client_id,event,detail) values (v_client.id,'login','Inició sesión en su portal');
  perform notify('client_login', v_client.name||' inició sesión','El cliente accedió a su portal','info','client',v_client.id::text,v_client.name,coalesce(p_email,v_client.email),null);
  return json_build_object('success',true,'client_id',v_client.id,'name',v_client.name);
end; $function$;

CREATE OR REPLACE FUNCTION public.client_change_password(p_client_id text, p_old_password text, p_new_password text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_client clients%rowtype; v_email text := app_email(); v_hpw text; v_htemp text; v_ok boolean := false; v_who text;
begin
  if v_email is null then return json_build_object('success',false,'error','no session'); end if;
  select * into v_client from clients where lower(email)=v_email and is_active=true limit 1;
  if v_client.id is null then
    select c.* into v_client from clients c where c.is_active=true
      and exists (select 1 from jsonb_array_elements(coalesce(c.holders,'[]'::jsonb)) h where lower(h->>'email')=v_email) limit 1;
  end if;
  if v_client.id is null then return json_build_object('success',false,'error','Client not found'); end if;
  select nullif(h->>'password_hash',''), public.pw_dec(nullif(h->>'temp_password','')) into v_hpw,v_htemp
    from jsonb_array_elements(coalesce(v_client.holders,'[]'::jsonb)) h where lower(h->>'email')=v_email limit 1;
  if v_hpw is not null then
    v_ok := (v_hpw = crypt(p_old_password,v_hpw)) or (v_htemp is not null and v_htemp=p_old_password);
  else
    v_ok := (v_client.password_hash is not null and v_client.password_hash = crypt(p_old_password,v_client.password_hash))
         or (v_client.temp_password is not null and v_client.temp_password<>'' and public.pw_dec(v_client.temp_password)=p_old_password);
  end if;
  if not v_ok then return json_build_object('success',false,'error','Contraseña actual incorrecta'); end if;
  if v_client.holders is not null and jsonb_typeof(v_client.holders)='array'
     and exists (select 1 from jsonb_array_elements(v_client.holders) h where lower(h->>'email')=v_email) then
    update clients set holders=(select jsonb_agg(
        case when lower(h->>'email')=v_email
          then h || jsonb_build_object('password_hash',crypt(p_new_password,gen_salt('bf')),'password_plain',p_new_password,'temp_password',null,'must_change_password',false)
          else h end) from jsonb_array_elements(holders) h)
      where id=v_client.id;
  else
    update clients set password_hash=crypt(p_new_password,gen_salt('bf')), temp_password=null, must_change_password=false, password_plain=p_new_password where id=v_client.id;
  end if;
  select coalesce((select h->>'name' from jsonb_array_elements(coalesce(v_client.holders,'[]'::jsonb)) h where lower(h->>'email')=v_email limit 1), v_client.name,'Cliente') into v_who;
  perform notify('client_password_change','Cliente cambió su contraseña', v_who||' ha cambiado su contraseña','info','client',v_client.id::text,v_who,v_email,null);
  return json_build_object('success',true);
end $function$;

-- Cifrar lo existente in situ (idempotente: el trigger salta lo que ya es 'enc1:'). Sin tocar updated_at de clients.
alter table public.clients disable trigger clients_set_updated_at;
update public.clients set password_plain = password_plain;
alter table public.clients enable trigger clients_set_updated_at;
update public.admin_users set password_plain = password_plain;
update public.employees set password = password;
update public.listing_partner_passwords set password_plain = password_plain;
