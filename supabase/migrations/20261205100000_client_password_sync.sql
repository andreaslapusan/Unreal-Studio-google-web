-- Admin must always show the password that actually opens each client login (5-dic).
-- 1) portal_store_plain_password: after supabase.auth.updateUser (reset page / in-portal change), stores the new
--    password on the caller's OWN row: main client fields and/or their holders[] entry (+ password_hash), and keeps
--    the client's twin login (real / +ust-cliente) on the same hash. Only accepted when p_new IS the caller's
--    current auth password, so nobody can write an arbitrary value.
-- 2) admin_sync_client_logins: before a welcome email / after saving a client, makes every login of the client
--    exist with the password admin shows. Never changes a login that has already signed in (its owner may have
--    changed it); those come back as 'in_use_differs' with password null so no wrong password is emailed.
-- 3) provision_client_login (service_role only): send-magic-link calls it before generateLink so GoTrue never
--    creates a client login with a random password.

create or replace function public.portal_store_plain_password(p_new text)
 returns json language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
declare v_email text; v_done text := ''; v_partner uuid; v_name text; v_hash text; v_cid uuid; v_who text;
begin
  v_email := app_email();
  if v_email is null then return json_build_object('success',false,'error','no session'); end if;
  if p_new is null or length(p_new) < 6 then return json_build_object('success',false,'error','weak'); end if;
  select encrypted_password into v_hash from auth.users where id = auth.uid();
  if v_hash is null or v_hash <> crypt(p_new, v_hash) then
    return json_build_object('success',false,'error','not_current_password');
  end if;
  if coalesce(auth.jwt()->'app_metadata'->>'portal','') = 'agencias' then
    select id, agency_name into v_partner, v_name from listing_partners where user_id = auth.uid() and deleted_at is null limit 1;
    if v_partner is null then return json_build_object('success',true,'updated',''); end if;
    insert into listing_partner_passwords (partner_id, password_plain, temp_password, must_change_password, updated_at)
      values (v_partner, p_new, null, false, now())
      on conflict (partner_id) do update set password_plain = excluded.password_plain, temp_password = null, must_change_password = false, updated_at = now();
    perform notify('agency_password_change', v_name, 'Ha cambiado su contraseña', 'info', 'listing_partner', v_partner::text, v_name, v_email, null);
    return json_build_object('success',true,'updated','agency');
  end if;
  -- Main holder fields.
  update clients set password_plain=p_new, temp_password=null, password_hash=crypt(p_new,gen_salt('bf')), must_change_password=false
    where lower(trim(email))=v_email;
  if found then v_done := 'client'; end if;
  -- The caller's own holders[] entry (co-holders, and the main holder's entry too).
  update clients c set holders=(select jsonb_agg(case when lower(trim(h->>'email'))=v_email
        then h || jsonb_build_object('password_hash',crypt(p_new,gen_salt('bf')),'password_plain',p_new,'temp_password',null,'must_change_password',false)
        else h end order by i) from jsonb_array_elements(c.holders) with ordinality e(h,i))
    where jsonb_typeof(c.holders)='array'
      and exists (select 1 from jsonb_array_elements(c.holders) h where lower(trim(h->>'email'))=v_email);
  if found then v_done := 'client'; end if;
  if v_done = 'client' then
    -- (the same email can be on more than one client card: UPDATE ... INTO would fail on >1 row)
    select c.id, coalesce((select h->>'name' from jsonb_array_elements(coalesce(c.holders,'[]')) h where lower(trim(h->>'email'))=v_email limit 1), c.name)
      into v_cid, v_who from clients c
     where lower(trim(c.email))=v_email or exists (select 1 from jsonb_array_elements(coalesce(c.holders,'[]')) h where lower(trim(h->>'email'))=v_email)
     limit 1;
    -- Same password on the twin login, so an older password stops working through the other one.
    -- The bare real-email login is shared by every portal: only touch it when it's a client-only account.
    update auth.users set encrypted_password=v_hash, updated_at=now()
      where id <> auth.uid() and (lower(email) = regexp_replace(v_email, '@', '+ust-cliente@')
        or (lower(email) = v_email
            and not exists (select 1 from employees where lower(email) = v_email)
            and not exists (select 1 from admin_users where lower(trim(username)) = v_email)
            and not exists (select 1 from listing_partners where lower(email) = v_email and deleted_at is null)));
    perform notify('client_password_change','Cliente cambió su contraseña', coalesce(v_who,'Cliente')||' ha cambiado su contraseña','info','client',v_cid::text,v_who,v_email,null);
  end if;
  -- A client-portal change must not overwrite the employee password of the same person.
  if coalesce(auth.jwt()->'app_metadata'->>'portal','') <> 'cliente' then
    update employees set password=p_new where lower(email)=v_email;
  end if;
  if found and v_done='' then v_done := 'employee'; end if;
  return json_build_object('success',true,'updated',v_done);
end $function$;

-- Internal: one row per login of the client with the password admin shows for it, provisioning when safe.
create or replace function public.sync_client_logins(p_client_id uuid)
 returns jsonb language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
declare v_c clients%rowtype; r record; v_u auth.users%rowtype; v_status text; v_out jsonb := '[]';
begin
  select * into v_c from clients where id = p_client_id;
  if v_c.id is null then return null; end if;
  for r in
    with em as (
      select lower(trim(v_c.email)) e, null::jsonb h, 0 o
      union all select lower(trim(x)), null, 1 from unnest(coalesce(v_c.extra_emails,'{}')) x
      union all select lower(trim(h->>'email')), h, 2 from jsonb_array_elements(coalesce(v_c.holders,'[]')) h
    )
    select e, nullif(coalesce(public.pw_dec(nullif(max(h->>'password_plain'),'')), public.pw_dec(nullif(max(h->>'temp_password'),'')),
                              public.pw_dec(v_c.password_plain), public.pw_dec(v_c.temp_password)),'') pw
      from em where e is not null and e <> '' and position('@' in e) > 0 and e !~ '@pendiente\.'
     group by e order by min(o)
  loop
    select * into v_u from auth.users where lower(email) = r.e limit 1;
    if r.pw is null then v_status := 'no_password';
    elsif v_u.id is null then perform public.ensure_auth_user(r.e, r.pw); v_status := 'created';
    elsif v_u.encrypted_password = crypt(r.pw, v_u.encrypted_password) then v_status := 'ok';
    elsif v_u.last_sign_in_at is null
          and not exists (select 1 from employees where lower(email) = r.e)
          and not exists (select 1 from admin_users where lower(trim(username)) = r.e) then
      perform public.ensure_auth_user(r.e, r.pw); v_status := 'set';
    else v_status := 'in_use_differs';
    end if;
    v_out := v_out || jsonb_build_object('email', r.e, 'status', v_status,
               'password', case when v_status in ('ok','created','set') then r.pw end);
  end loop;
  return v_out;
end $function$;
revoke all on function public.sync_client_logins(uuid) from public, anon, authenticated;

create or replace function public.admin_sync_client_logins(p_user_id text, p_client_id uuid)
 returns json language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
begin
  if not exists (select 1 from admin_users where id::text = p_user_id and is_active = true
                 and lower(trim(username)) = lower(trim(coalesce(public.app_admin_email(),'')))) then
    return json_build_object('success',false,'error','Unauthorized');
  end if;
  return json_build_object('success',true,'logins',coalesce(public.sync_client_logins(p_client_id),'[]'));
end $function$;
revoke all on function public.admin_sync_client_logins(text, uuid) from public, anon;
grant execute on function public.admin_sync_client_logins(text, uuid) to authenticated;

create or replace function public.provision_client_login(p_email text)
 returns void language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
declare v_email text := lower(trim(p_email)); v_id uuid;
begin
  if v_email is null or exists (select 1 from auth.users where lower(email) = v_email) then return; end if;
  select id into v_id from clients c where lower(trim(c.email)) = v_email
     or exists (select 1 from jsonb_array_elements(coalesce(c.holders,'[]')) h where lower(trim(h->>'email')) = v_email)
   order by (lower(trim(c.email)) = v_email) desc limit 1;
  if v_id is not null then perform public.sync_client_logins(v_id); end if;
end $function$;
revoke all on function public.provision_client_login(text) from public, anon, authenticated;
grant execute on function public.provision_client_login(text) to service_role;
