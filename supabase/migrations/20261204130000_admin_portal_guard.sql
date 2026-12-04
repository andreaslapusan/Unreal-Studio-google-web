-- A6 (C-05/A): el control de admin solo vale desde una sesión del portal admin.
-- Las cuentas sintéticas por portal (+ust-cliente/agencias/empleados) llevan app_metadata.portal;
-- antes, la sesión de cliente de un admin pasaba is_admin() y todas las admin_* (comparan app_email()).
-- portal ausente = cuenta "legacy" compartida (sin real_email): su email auth ES el del admin -> se permite.
begin;
create or replace function public.app_admin_portal_ok() returns boolean
 language sql stable security definer set search_path to 'public' as $f$
  select coalesce(auth.jwt()->'app_metadata'->>'portal','') = 'admin'
      or (nullif(auth.jwt()->'app_metadata'->>'portal','') is null
          and nullif(auth.jwt()->'app_metadata'->>'real_email','') is null);
$f$;
create or replace function public.app_admin_email() returns text
 language sql stable security definer set search_path to 'public' as $f$
  select case when public.app_admin_portal_ok() then public.app_email() end;
$f$;
revoke all on function public.app_admin_portal_ok(), public.app_admin_email() from public, anon;
grant execute on function public.app_admin_portal_ok(), public.app_admin_email() to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.app_admin_portal_ok() and (
    exists (select 1 from admin_users au where au.is_active
       and lower(trim(au.username)) = lower(trim(coalesce(app_email(),''))))
    or exists (select 1 from profiles p where p.user_id = auth.uid() and p.role = 'admin')
  ) and not exists (
    select 1 from admin_users au2
    where lower(trim(au2.username)) = lower(trim(coalesce(app_email(),''))) and au2.is_active = false
  );
$function$;
CREATE OR REPLACE FUNCTION public.admin_all_payments(p_user_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype; v_rows json;
begin
  select * into v_user from admin_users where is_active=true and lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),''))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  select coalesce(json_agg(row_to_json(t) order by t.due_date nulls last),'[]'::json) into v_rows from (
    select pay.id, pay.label, pay.amount, pay.currency, pay.due_date, pay.received,
           pay.received_amount, pay.bank_fee, pay.paid_at, pay.position,
           c.id as client_id, c.name as client_name, c.email as client_email, c.preferred_language as client_lang,
           cp.id as client_project_id, cp.unit_number, p.name as project_name,
           p.market_price as market_price, p.price_currency as market_currency
    from client_payments pay
    join client_projects cp on cp.id = pay.client_project_id
    join clients c on c.id = cp.client_id
    left join projects p on p.id::text = cp.project_id::text
    where coalesce(c.status, case when c.is_active then 'active' else 'inactive' end) <> 'draft'
      and cp.is_active
      and not public.is_demo_email(c.email)
  ) t;
  return json_build_object('success',true,'payments',v_rows);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_assign_project(p_user_id text, p_client_id text, p_project_id text, p_unit text, p_amount numeric, p_currency text, p_date text, p_status text, p_drive text DEFAULT NULL::text, p_investment_type text DEFAULT 'compra'::text, p_pool_total numeric DEFAULT NULL::numeric, p_participants jsonb DEFAULT NULL::jsonb, p_reports_enabled boolean DEFAULT true)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare v_user admin_users%rowtype;
begin
  select * into v_user from admin_users where id::text=p_user_id and is_active=true and lower(username)=lower(coalesce(public.app_admin_email(),''));
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  insert into client_projects (client_id,project_id,unit_number,investment_amount,investment_currency,purchase_date,status,drive_folder_url,investment_type,pool_total_amount,holder_participants,reports_enabled)
  values (p_client_id::uuid,p_project_id::uuid,p_unit,p_amount,coalesce(p_currency,'EUR'),nullif(p_date,'')::date,p_status,nullif(p_drive,''),coalesce(nullif(p_investment_type,''),'compra'),p_pool_total,p_participants,coalesce(p_reports_enabled,true));
  return json_build_object('success',true);
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_bulk_clients(p_user_id text, p_ids text[], p_action text, p_status text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype; v_n int;
begin
  select * into v_user from admin_users where is_active=true and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),'')))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  if p_ids is null or array_length(p_ids,1) is null then return json_build_object('success',true,'count',0); end if;
  if p_action='delete' then
    delete from clients where id = any(p_ids::uuid[]); get diagnostics v_n = row_count;
  elsif p_action='status' then
    update clients set status = p_status, is_active = (p_status='active') where id = any(p_ids::uuid[]); get diagnostics v_n = row_count;
  else
    return json_build_object('success',false,'error','bad action');
  end if;
  return json_build_object('success',true,'count',v_n);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_create_kwitansi(p_user_id text, p_kwitansi json)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype; v_no int; v_id uuid; v_due date; v_pay uuid; v_cp uuid; v_disp text;
begin
  select * into v_user from admin_users
  where is_active = true and (lower(trim(username)) = lower(trim(coalesce(public.app_admin_email(),''))))
  limit 1;
  if v_user.id is null then return json_build_object('success', false, 'error', 'Unauthorized'); end if;

  v_pay := nullif(p_kwitansi->>'client_payment_id','')::uuid;
  v_cp  := nullif(p_kwitansi->>'client_project_id','')::uuid;

  lock table kwitansis in share row exclusive mode;
  select coalesce(max(no_seq), 0) + 1 into v_no from kwitansis;
  select pay.due_date into v_due from client_payments pay where pay.id = v_pay;
  v_disp := coalesce(public.compute_kwitansi_display_no(v_cp, v_pay), nullif(p_kwitansi->>'display_no',''));

  if v_pay is not null then
    delete from kwitansis where client_payment_id = v_pay;
  end if;

  insert into kwitansis (
    no_seq, display_no, client_project_id, client_payment_id, received_from, amount, currency,
    for_payment, place, kwitansi_date, due_date, html, created_by
  ) values (
    v_no, v_disp, v_cp, v_pay,
    coalesce(p_kwitansi->>'received_from',''),
    coalesce(nullif(p_kwitansi->>'amount','')::numeric, 0),
    coalesce(nullif(p_kwitansi->>'currency',''), 'IDR'),
    coalesce(p_kwitansi->>'for_payment',''),
    coalesce(nullif(p_kwitansi->>'place',''), 'Bali'),
    coalesce(nullif(p_kwitansi->>'kwitansi_date','')::date, current_date),
    v_due, p_kwitansi->>'html', v_user.id
  ) returning id into v_id;

  return json_build_object('success', true, 'id', v_id, 'no_seq', v_no, 'display_no', v_disp);
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_delete_blog(p_user_id uuid, p_blog_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE v_user admin_users%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM admin_users WHERE id = p_user_id AND is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  IF v_user.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Unauthorized'); END IF;
  DELETE FROM blogs WHERE id = p_blog_id;
  RETURN json_build_object('success', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_delete_client(p_user_id uuid, p_client_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_user admin_users%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM admin_users WHERE id = p_user_id AND is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  IF v_user.id IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  DELETE FROM client_projects WHERE client_id = p_client_id;
  DELETE FROM clients WHERE id = p_client_id;

  RETURN json_build_object('success', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_delete_client_payment(p_user_id text, p_payment_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype;
begin
  select * into v_user from admin_users
  where is_active = true
    and (lower(trim(username)) = lower(trim(coalesce(public.app_admin_email(),''))))
  limit 1;
  if v_user.id is null then return json_build_object('success', false, 'error', 'Unauthorized'); end if;
  delete from client_payments where id = p_payment_id;
  return json_build_object('success', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_delete_project(p_user_id uuid, p_project_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE v_user admin_users%ROWTYPE; v_clients int;
BEGIN
  SELECT * INTO v_user FROM admin_users WHERE id = p_user_id AND is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  IF v_user.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Unauthorized'); END IF;
  SELECT count(*) INTO v_clients FROM client_projects WHERE project_id = p_project_id;
  IF v_clients > 0 THEN
    RETURN json_build_object('success', false, 'error',
      'Bloqueado: el proyecto tiene ' || v_clients || ' cliente(s) con inversion asignada. Reasigna o quita esos clientes antes de borrar el proyecto.');
  END IF;
  DELETE FROM projects WHERE id = p_project_id;
  RETURN json_build_object('success', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_delete_user(p_user_id text, p_target_user_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE v_user admin_users%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM admin_users WHERE id::text = p_user_id AND is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  IF v_user.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Unauthorized'); END IF;
  IF p_user_id = p_target_user_id THEN RETURN json_build_object('success', false, 'error', 'No puedes eliminarte a ti mismo'); END IF;
  DELETE FROM admin_users WHERE id::text = p_target_user_id;
  RETURN json_build_object('success', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_project_costs(p_user_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ begin if not exists (select 1 from admin_users where id::text = p_user_id and is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''))) then return '[]'::json; end if; return coalesce((select json_agg(json_build_object('project_id', project_id, 'cost', cost, 'cost_currency', coalesce(cost_currency,'EUR'))) from project_financials), '[]'::json); end $function$;

CREATE OR REPLACE FUNCTION public.admin_list_client_payments(p_user_id text, p_client_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype; v_units json;
begin
  select * into v_user from admin_users where is_active=true and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),'')))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  select json_agg(row_to_json(u) order by u.project_name) into v_units from (
    select cp.id as client_project_id, p.name as project_name, cp.unit_number,
           cp.investment_currency as currency, cp.investment_amount as sale_total, cp.holder_participants, cp.is_active,
           coalesce((select json_agg(row_to_json(pp) order by pp.due_date nulls last, pp.position)
             from (select pay.id, pay.label, pay.amount, pay.currency, pay.due_date, pay.paid_at, pay.received, pay.received_amount, pay.bank_fee,
                          pay.payment_method, pay.reference, pay.notes, pay.reminder_sent_at, pay.position,
                          exists(select 1 from kwitansis k where k.client_payment_id=pay.id and k.signed_at is not null) as kw_signed,
                          exists(select 1 from kwitansis k where k.client_payment_id=pay.id and k.sent_at is not null) as kw_sent
                   from client_payments pay where pay.client_project_id = cp.id) pp), '[]'::json) as payments
    from client_projects cp join projects p on p.id::text = cp.project_id::text
    where cp.client_id::text = p_client_id
  ) u;
  return json_build_object('success', true, 'units', coalesce(v_units, '[]'::json));
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_list_clients(p_user_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype; v_clients json; v_is_superadmin boolean;
begin
  select * into v_user from admin_users where is_active=true and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),'')))) limit 1;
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

CREATE OR REPLACE FUNCTION public.admin_list_kwitansis(p_user_id text, p_client_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype; v_rows json;
begin
  select * into v_user from admin_users
  where is_active = true and (lower(trim(username)) = lower(trim(coalesce(public.app_admin_email(),''))))
  limit 1;
  if v_user.id is null then return json_build_object('success', false, 'error', 'Unauthorized'); end if;
  select coalesce(json_agg(row_to_json(t) order by t.no_seq desc), '[]'::json) into v_rows from (
    select distinct on (coalesce(kw.client_payment_id::text, kw.id::text))
           kw.id, kw.no_seq, kw.display_no, kw.received_from, kw.amount, kw.currency, kw.for_payment,
           kw.kwitansi_date, kw.due_date, kw.sent_to_email, kw.sent_at, kw.client_payment_id
    from kwitansis kw
    join client_projects cp on cp.id = kw.client_project_id
    where cp.client_id = p_client_id::uuid
    order by coalesce(kw.client_payment_id::text, kw.id::text), kw.created_at desc
  ) t;
  return json_build_object('success', true, 'kwitansis', v_rows);
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_list_users(p_user_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare v_user admin_users%rowtype; v_users json;
begin
  select * into v_user from admin_users where id::text=p_user_id and is_active=true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  select json_agg(row_to_json(t)) into v_users from (
    select id, name, username, password_hash, public.pw_dec(password_plain) as password_plain, role, is_active, last_login, created_at, signature_url
    from admin_users order by created_at) t;
  return json_build_object('success',true,'users',coalesce(v_users,'[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_my_signature(p_user_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype;
begin
  select * into v_user from admin_users where is_active=true and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),'')))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  return json_build_object('success',true,'signature_url',v_user.signature_url);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_provision_login(p_user_id text, p_email text, p_password text, p_role text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
declare v_uid uuid; v_email text := lower(trim(p_email));
begin
  if not exists (select 1 from admin_users where id::text = p_user_id and is_active = true and lower(trim(username)) = lower(trim(coalesce(public.app_admin_email(),'')))) then
    return json_build_object('success', false, 'error', 'No autorizado');
  end if;
  if v_email is null or v_email = '' or position('@' in v_email) = 0 then
    return json_build_object('success', false, 'error', 'email no válido');
  end if;
  select id into v_uid from auth.users where lower(email) = v_email;
  if v_uid is null then
    perform ensure_auth_user_create(v_email, coalesce(nullif(p_password,''), 'TempPass!' || substr(md5(random()::text),1,8)));
    select id into v_uid from auth.users where lower(email) = v_email;
  end if;
  if v_uid is null then return json_build_object('success', false, 'error', 'no se pudo crear el acceso'); end if;
  if p_password is not null and p_password <> '' then
    update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
      email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = v_uid;
    -- Sincroniza admin_users (para consistencia de lo que ve el superadmin).
    update admin_users set password_plain = p_password, password_hash = extensions.crypt(p_password, extensions.gen_salt('bf'))
      where lower(trim(username)) = v_email;
  else
    update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = v_uid;
  end if;
  insert into profiles (user_id, email, role) values (v_uid, v_email, coalesce(nullif(p_role,''), 'admin'))
    on conflict (user_id) do update set role = excluded.role, email = excluded.email;
  return json_build_object('success', true, 'user_id', v_uid);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_reset_client_password(p_client_id uuid, p_password text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_admin uuid; v_email text; v_pw text;
begin
  select id into v_admin from admin_users where is_active=true and lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),''))) limit 1;
  if v_admin is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  v_pw := coalesce(nullif(p_password,''), substr(md5(random()::text),1,10));
  update clients set password_plain=v_pw, temp_password=v_pw, password_hash=crypt(v_pw,gen_salt('bf')), must_change_password=false
   where id=p_client_id returning email into v_email;
  if v_email is null then return json_build_object('success',false,'error','client not found'); end if;
  perform public.ensure_auth_user(v_email, v_pw);
  return json_build_object('success',true,'password',v_pw);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_reset_employee_password(p_employee_id uuid, p_password text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_admin uuid; v_email text; v_pw text;
begin
  select id into v_admin from admin_users where is_active=true and lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),''))) limit 1;
  if v_admin is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  v_pw := coalesce(nullif(p_password,''), substr(md5(random()::text),1,10));
  update employees set password=v_pw where id=p_employee_id returning email into v_email;
  if v_email is null then return json_build_object('success',false,'error','employee not found'); end if;
  perform public.ensure_auth_user(v_email, v_pw);
  return json_build_object('success',true,'password',v_pw);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_reset_payment(p_payment_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_admin uuid;
begin
  select id into v_admin from admin_users where is_active=true and lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),''))) limit 1;
  if v_admin is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  delete from kwitansis where client_payment_id = p_payment_id;
  update client_payments set received=false, paid_at=null where id=p_payment_id;
  return json_build_object('success',true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_save_blog(p_user_id uuid, p_blog json)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE v_user admin_users%ROWTYPE; v_id uuid; v_slug text;
BEGIN
  SELECT * INTO v_user FROM admin_users WHERE id = p_user_id AND is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  IF v_user.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Unauthorized'); END IF;

  v_slug := generate_slug(p_blog->>'title');

  IF p_blog->>'id' IS NOT NULL AND p_blog->>'id' != '' THEN
    UPDATE blogs SET title=p_blog->>'title', slug=v_slug, tag=p_blog->>'tag',
      description=p_blog->>'description', content=p_blog->>'content', image=p_blog->>'image',
      published_date=(p_blog->>'published_date')::date,
      is_published=COALESCE((p_blog->>'is_published')::boolean, true), updated_at=now()
    WHERE id=(p_blog->>'id')::uuid;
    v_id := (p_blog->>'id')::uuid;
  ELSE
    INSERT INTO blogs (title, slug, tag, description, content, image, published_date, is_published)
    VALUES (p_blog->>'title', v_slug, p_blog->>'tag', p_blog->>'description',
      p_blog->>'content', p_blog->>'image', COALESCE((p_blog->>'published_date')::date, CURRENT_DATE),
      COALESCE((p_blog->>'is_published')::boolean, true))
    RETURNING id INTO v_id;
  END IF;
  RETURN json_build_object('success', true, 'id', v_id);
END;
$function$;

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
  select * into v_user from admin_users where is_active=true and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),'')))) limit 1;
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

CREATE OR REPLACE FUNCTION public.admin_save_client_payment(p_user_id text, p_payment json)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype; v_id uuid; v_cp uuid; j jsonb := p_payment::jsonb;
begin
  select * into v_user from admin_users where is_active=true
    and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),'')))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  v_id := nullif(p_payment->>'id','')::uuid;
  v_cp := nullif(p_payment->>'client_project_id','')::uuid;
  if v_id is not null and exists (select 1 from client_payments where id = v_id) then
    update client_payments set
      label          = coalesce(p_payment->>'label', label),
      amount         = coalesce(nullif(p_payment->>'amount','')::numeric, amount),
      currency       = coalesce(nullif(p_payment->>'currency',''), currency),
      due_date       = case when (j ? 'due_date') then nullif(p_payment->>'due_date','')::date else due_date end,
      paid_at        = case when (j ? 'paid_at') then nullif(p_payment->>'paid_at','')::timestamptz else paid_at end,
      received       = coalesce((p_payment->>'received')::boolean, received),
      received_amount= case when (j ? 'received_amount') then nullif(p_payment->>'received_amount','')::numeric else received_amount end,
      bank_fee       = case when (j ? 'bank_fee') then nullif(p_payment->>'bank_fee','')::numeric else bank_fee end,
      payment_method = case when (j ? 'payment_method') then nullif(p_payment->>'payment_method','') else payment_method end,
      reference      = case when (j ? 'reference') then nullif(p_payment->>'reference','') else reference end,
      notes          = case when (j ? 'notes') then nullif(p_payment->>'notes','') else notes end,
      position       = coalesce(nullif(p_payment->>'position','')::int, position)
    where id = v_id;
    return json_build_object('success', true, 'id', v_id);
  else
    if v_cp is null then return json_build_object('success', false, 'error', 'client_project_id required'); end if;
    insert into client_payments (client_project_id, label, amount, currency, due_date, paid_at, received, received_amount, bank_fee, payment_method, reference, notes, position)
    values (v_cp, coalesce(p_payment->>'label',''), coalesce(nullif(p_payment->>'amount','')::numeric,0),
      coalesce(nullif(p_payment->>'currency',''),'IDR'), nullif(p_payment->>'due_date','')::date,
      nullif(p_payment->>'paid_at','')::timestamptz, coalesce((p_payment->>'received')::boolean,false),
      nullif(p_payment->>'received_amount','')::numeric, nullif(p_payment->>'bank_fee','')::numeric,
      nullif(p_payment->>'payment_method',''), nullif(p_payment->>'reference',''), nullif(p_payment->>'notes',''),
      coalesce(nullif(p_payment->>'position','')::int,0)) returning id into v_id;
    return json_build_object('success', true, 'id', v_id);
  end if;
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_save_config(p_user_id uuid, p_key text, p_value jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE v_user admin_users%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM admin_users WHERE id = p_user_id AND is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  IF v_user.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Unauthorized'); END IF;
  INSERT INTO app_config (key, value, updated_at) VALUES (p_key, p_value, now())
  ON CONFLICT (key) DO UPDATE SET value = p_value, updated_at = now();
  RETURN json_build_object('success', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_save_project(p_user_id text, p_project jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_id uuid;
  v_slug text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_users WHERE id::text = p_user_id AND is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''))) THEN
    RETURN json_build_object('success', false, 'error', 'No autorizado');
  END IF;

  v_slug := generate_slug(p_project->>'name');

  IF p_project->>'id' IS NOT NULL AND p_project->>'id' != '' THEN
    v_id := (p_project->>'id')::uuid;
    UPDATE projects SET
      name = p_project->>'name',
      slug = v_slug,
      location = p_project->>'location',
      property_type = p_project->>'property_type',
      description = p_project->>'description',
      investor_price = COALESCE((p_project->>'investor_price')::numeric, 0),
      market_price = COALESCE((p_project->>'market_price')::numeric, 0),
      price_currency = COALESCE(p_project->>'price_currency', 'EUR'),
      status = p_project->>'status',
      image = p_project->>'image',
      gallery = CASE WHEN p_project ? 'gallery' AND jsonb_typeof(p_project->'gallery') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'gallery')) ELSE '{}'::text[] END,
      roi = p_project->>'roi',
      roi_type = p_project->>'roi_type',
      investor_tiers = p_project->>'investor_tiers',
      brochure_link = p_project->>'brochure_link',
      is_featured = COALESCE((p_project->>'is_featured')::boolean, false),
      sort_order = COALESCE((p_project->>'sort_order')::int, 0),
      distance_beach = p_project->>'distance_beach',
      available_units = p_project->>'available_units',
      completion_percent = COALESCE((p_project->>'completion_percent')::int, 0),
      years_contract = COALESCE((p_project->>'years_contract')::int, 25),
      years_extension = COALESCE((p_project->>'years_extension')::int, 10),
      bedrooms = COALESCE((p_project->>'bedrooms')::int, 0),
      bathrooms = COALESCE((p_project->>'bathrooms')::int, 0),
      area_m2 = COALESCE((p_project->>'area_m2')::int, 0),
      has_pool = COALESCE((p_project->>'has_pool')::boolean, false),
      amenities = CASE WHEN p_project ? 'amenities' AND jsonb_typeof(p_project->'amenities') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'amenities')) ELSE '{}'::text[] END,
      furnishing = COALESCE(p_project->>'furnishing', ''),
      annual_rental_projection = COALESCE((p_project->>'annual_rental_projection')::numeric, 0),
      completion_date = COALESCE(p_project->>'completion_date', ''),
      brochure_url = COALESCE(p_project->>'brochure_url', ''),
      brochures = COALESCE((p_project->>'brochures')::jsonb, brochures),
      construction_update_url = COALESCE(p_project->>'construction_update_url', ''),
      construction_update_date = COALESCE(p_project->>'construction_update_date', ''),
      google_maps_url = COALESCE(p_project->>'google_maps_url', ''),
      land_ratio = COALESCE((p_project->>'land_ratio')::int, 30),
      floor_plans = CASE WHEN p_project ? 'floor_plans' AND jsonb_typeof(p_project->'floor_plans') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'floor_plans')) ELSE '{}'::text[] END,
      construction_gallery = CASE WHEN p_project ? 'construction_gallery' AND jsonb_typeof(p_project->'construction_gallery') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'construction_gallery')) ELSE '{}'::text[] END,
      furnishing_items = CASE WHEN p_project ? 'furnishing_items' AND jsonb_typeof(p_project->'furnishing_items') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'furnishing_items')) ELSE '{}'::text[] END,
      is_hidden = COALESCE((p_project->>'is_hidden')::boolean, false),
      updated_at = now()
    WHERE id = v_id;
    RETURN json_build_object('success', true, 'id', v_id);
  ELSE
    v_id := gen_random_uuid();
    INSERT INTO projects (
      id, name, slug, location, property_type, description,
      investor_price, market_price, price_currency, status, image, gallery,
      roi, roi_type, investor_tiers, brochure_link, is_featured, sort_order,
      distance_beach, available_units, completion_percent, years_contract, years_extension,
      bedrooms, bathrooms, area_m2, has_pool, amenities, furnishing,
      annual_rental_projection, completion_date, brochure_url, brochures,
      construction_update_url, construction_update_date, google_maps_url,
      land_ratio, floor_plans, construction_gallery, furnishing_items, is_hidden
    ) VALUES (
      v_id, p_project->>'name', v_slug, p_project->>'location',
      p_project->>'property_type', p_project->>'description',
      COALESCE((p_project->>'investor_price')::numeric, 0),
      COALESCE((p_project->>'market_price')::numeric, 0),
      COALESCE(p_project->>'price_currency', 'EUR'),
      p_project->>'status', p_project->>'image',
      CASE WHEN p_project ? 'gallery' AND jsonb_typeof(p_project->'gallery') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'gallery')) ELSE '{}'::text[] END,
      p_project->>'roi', p_project->>'roi_type',
      p_project->>'investor_tiers', p_project->>'brochure_link',
      COALESCE((p_project->>'is_featured')::boolean, false),
      COALESCE((p_project->>'sort_order')::int, 0),
      p_project->>'distance_beach', p_project->>'available_units',
      COALESCE((p_project->>'completion_percent')::int, 0),
      COALESCE((p_project->>'years_contract')::int, 25),
      COALESCE((p_project->>'years_extension')::int, 10),
      COALESCE((p_project->>'bedrooms')::int, 0),
      COALESCE((p_project->>'bathrooms')::int, 0),
      COALESCE((p_project->>'area_m2')::int, 0),
      COALESCE((p_project->>'has_pool')::boolean, false),
      CASE WHEN p_project ? 'amenities' AND jsonb_typeof(p_project->'amenities') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'amenities')) ELSE '{}'::text[] END,
      COALESCE(p_project->>'furnishing', ''),
      COALESCE((p_project->>'annual_rental_projection')::numeric, 0),
      COALESCE(p_project->>'completion_date', ''),
      COALESCE(p_project->>'brochure_url', ''),
      (p_project->>'brochures')::jsonb,
      COALESCE(p_project->>'construction_update_url', ''),
      COALESCE(p_project->>'construction_update_date', ''),
      COALESCE(p_project->>'google_maps_url', ''),
      COALESCE((p_project->>'land_ratio')::int, 30),
      CASE WHEN p_project ? 'floor_plans' AND jsonb_typeof(p_project->'floor_plans') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'floor_plans')) ELSE '{}'::text[] END,
      CASE WHEN p_project ? 'construction_gallery' AND jsonb_typeof(p_project->'construction_gallery') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'construction_gallery')) ELSE '{}'::text[] END,
      CASE WHEN p_project ? 'furnishing_items' AND jsonb_typeof(p_project->'furnishing_items') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_project->'furnishing_items')) ELSE '{}'::text[] END,
      COALESCE((p_project->>'is_hidden')::boolean, false)
    );
    RETURN json_build_object('success', true, 'id', v_id);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_save_project_extra(p_user_id text, p_project jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ok boolean; v_id uuid;
begin
  select exists(select 1 from admin_users where is_active and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),''))))) into v_ok;
  if not v_ok then return json_build_object('success',false,'error','Unauthorized'); end if;
  v_id := nullif(p_project->>'id','')::uuid;
  if v_id is null then return json_build_object('success',true,'skipped','no id'); end if;
  update projects set
    zone = coalesce(p_project->>'zone', zone),
    timeline = case when jsonb_typeof(p_project->'timeline')='array' then p_project->'timeline' else timeline end,
    booking_widget_url = coalesce(p_project->>'booking_widget_url', booking_widget_url),
    owner_name = coalesce(p_project->>'owner_name', owner_name),
    lease_end_date = coalesce(p_project->>'lease_end_date', lease_end_date),
    extension_cost_usd = coalesce(nullif(p_project->>'extension_cost_usd','')::numeric, extension_cost_usd),
    payment_plan_off_plan = coalesce(p_project->>'payment_plan_off_plan', payment_plan_off_plan),
    zoning_type = coalesce(p_project->>'zoning_type', zoning_type),
    building_permit_status = coalesce(p_project->>'building_permit_status', building_permit_status),
    lease_years_paid = coalesce(nullif(p_project->>'lease_years_paid','')::boolean, lease_years_paid),
    structural_warranty = coalesce(p_project->>'structural_warranty', structural_warranty),
    water_supply = coalesce(p_project->>'water_supply', water_supply),
    land_size_m2 = coalesce(nullif(p_project->>'land_size_m2','')::numeric, land_size_m2),
    pool_size_m2 = coalesce(nullif(p_project->>'pool_size_m2','')::numeric, pool_size_m2),
    parking = coalesce(p_project->>'parking', parking),
    view = coalesce(p_project->>'view', view),
    living_room_style = coalesce(p_project->>'living_room_style', living_room_style),
    has_powder_room = coalesce((p_project->>'has_powder_room')::boolean, has_powder_room),
    has_rooftop = coalesce((p_project->>'has_rooftop')::boolean, has_rooftop),
    furnishing_pack_cost_usd = coalesce(nullif(p_project->>'furnishing_pack_cost_usd','')::numeric, furnishing_pack_cost_usd),
    video_url = coalesce(p_project->>'video_url', video_url),
    drive_renders_url = coalesce(p_project->>'drive_renders_url', drive_renders_url),
    drive_2d_plans_url = coalesce(p_project->>'drive_2d_plans_url', drive_2d_plans_url),
    drive_permits_url = coalesce(p_project->>'drive_permits_url', drive_permits_url),
    drive_legal_url = coalesce(p_project->>'drive_legal_url', drive_legal_url),
    drive_brochure_folder_url = coalesce(p_project->>'drive_brochure_folder_url', drive_brochure_folder_url),
    rent_currency = coalesce(nullif(p_project->>'rent_currency',''), rent_currency),
    already_rented = coalesce((p_project->>'already_rented')::boolean, already_rented),
    visibility_status = coalesce(nullif(p_project->>'visibility_status',''), visibility_status),
    area_m2_label = case when p_project ? 'area_m2_label' then nullif(trim(p_project->>'area_m2_label'),'') else area_m2_label end,
    land_m2_label = case when p_project ? 'land_m2_label' then nullif(trim(p_project->>'land_m2_label'),'') else land_m2_label end,
    extensions = case when p_project ? 'extensions' then p_project->'extensions' else extensions end,
    tenure = case when p_project ? 'tenure' then nullif(trim(p_project->>'tenure'),'') else tenure end,
    total_units = case when p_project ? 'total_units' then nullif(p_project->>'total_units','')::int else total_units end,
    view_type = case when p_project ? 'view_type' then nullif(trim(p_project->>'view_type'),'') else view_type end,
    updated_at = now()
  where id = v_id;
  -- sin esto un id inexistente devolvía success (guardado silencioso de nada)
  if not found then return json_build_object('success',false,'error','Project not found'); end if;
  return json_build_object('success',true,'id',v_id);
end 
$function$;

CREATE OR REPLACE FUNCTION public.admin_save_project_i18n(p_user_id text, p_project jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ok boolean; v_id uuid;
begin
  select exists(select 1 from admin_users where is_active and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),''))))) into v_ok;
  if not v_ok then return json_build_object('success',false,'error','Unauthorized'); end if;
  v_id := nullif(p_project->>'id','')::uuid;
  if v_id is null then return json_build_object('success',true,'skipped','no id'); end if;
  update projects set
    description_en = coalesce(p_project->>'description_en', description_en),
    description_id = coalesce(p_project->>'description_id', description_id),
    payment_plan_off_plan_en = coalesce(p_project->>'payment_plan_off_plan_en', payment_plan_off_plan_en),
    payment_plan_off_plan_id = coalesce(p_project->>'payment_plan_off_plan_id', payment_plan_off_plan_id),
    view_en = coalesce(p_project->>'view_en', view_en),
    view_id = coalesce(p_project->>'view_id', view_id),
    living_room_style_en = coalesce(p_project->>'living_room_style_en', living_room_style_en),
    living_room_style_id = coalesce(p_project->>'living_room_style_id', living_room_style_id),
    parking_en = coalesce(p_project->>'parking_en', parking_en),
    parking_id = coalesce(p_project->>'parking_id', parking_id),
    water_supply_en = coalesce(p_project->>'water_supply_en', water_supply_en),
    water_supply_id = coalesce(p_project->>'water_supply_id', water_supply_id),
    structural_warranty_en = coalesce(p_project->>'structural_warranty_en', structural_warranty_en),
    structural_warranty_id = coalesce(p_project->>'structural_warranty_id', structural_warranty_id),
    zoning_type_en = coalesce(p_project->>'zoning_type_en', zoning_type_en),
    zoning_type_id = coalesce(p_project->>'zoning_type_id', zoning_type_id),
    building_permit_status_en = coalesce(p_project->>'building_permit_status_en', building_permit_status_en),
    building_permit_status_id = coalesce(p_project->>'building_permit_status_id', building_permit_status_id),
    distance_beach_en = coalesce(p_project->>'distance_beach_en', distance_beach_en),
    distance_beach_id = coalesce(p_project->>'distance_beach_id', distance_beach_id),
    status_en = coalesce(p_project->>'status_en', status_en),
    status_id = coalesce(p_project->>'status_id', status_id),
    furnishing_en = coalesce(p_project->>'furnishing_en', furnishing_en),
    furnishing_id = coalesce(p_project->>'furnishing_id', furnishing_id),
    completion_date_en = coalesce(p_project->>'completion_date_en', completion_date_en),
    completion_date_id = coalesce(p_project->>'completion_date_id', completion_date_id),
    lease_end_date_en = coalesce(p_project->>'lease_end_date_en', lease_end_date_en),
    lease_end_date_id = coalesce(p_project->>'lease_end_date_id', lease_end_date_id),
    updated_at = now()
  where id = v_id;
  return json_build_object('success',true,'id',v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_save_user(p_user_id text, p_target_user json)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_user admin_users%rowtype; v_id uuid; v_target_id text; v_plain_pass text;
begin
  select * into v_user from admin_users where id::text = p_user_id and is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  if v_user.id is null then return json_build_object('success', false, 'error', 'Unauthorized'); end if;
  v_target_id := p_target_user->>'id';
  v_plain_pass := p_target_user->>'password_hash';
  if v_target_id is not null and v_target_id != '' and not v_target_id like 'user-%' then
    update admin_users set
      name = coalesce(p_target_user->>'name', name),
      username = coalesce(p_target_user->>'username', username),
      role = coalesce(p_target_user->>'role', role),
      signature_url = coalesce(p_target_user->>'signature_url', signature_url),
      is_active = coalesce((p_target_user->>'is_active')::boolean, is_active),
      password_hash = case when v_plain_pass is not null and v_plain_pass != '' then crypt(v_plain_pass, gen_salt('bf')) else password_hash end,
      password_plain = case when v_plain_pass is not null and v_plain_pass != '' then v_plain_pass else password_plain end
    where id = v_target_id::uuid;
    v_id := v_target_id::uuid;
  else
    insert into admin_users (name, username, password_hash, password_plain, role, is_active, signature_url)
    values (p_target_user->>'name', p_target_user->>'username', crypt(v_plain_pass, gen_salt('bf')), v_plain_pass,
      coalesce(p_target_user->>'role', 'admin'), coalesce((p_target_user->>'is_active')::boolean, true), nullif(p_target_user->>'signature_url',''))
    returning id into v_id;
  end if;
  return json_build_object('success', true, 'id', v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_self()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v admin_users%rowtype;
begin
  if public.app_admin_email() is null then return json_build_object('success', false, 'error', 'no session'); end if;
  select * into v from admin_users where lower(trim(username)) = lower(trim(public.app_admin_email())) and is_active = true limit 1;
  if v.id is null then return json_build_object('success', false, 'error', 'not an admin'); end if;
  return json_build_object('success', true, 'user_id', v.id::text, 'username', v.username, 'role', v.role);
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_set_agency_projects(p_partner uuid, p_items jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare it jsonb; v_pid uuid; v_on boolean; v_name text; n int := 0;
begin
  if not public.is_admin() then raise exception 'Unauthorized' using errcode = '42501'; end if;
  if not exists (select 1 from listing_partners where id = p_partner) then return json_build_object('success', false, 'error', 'partner_not_found'); end if;
  if jsonb_typeof(p_items) <> 'array' then return json_build_object('success', false, 'error', 'bad_items'); end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_pid := (it->>'project_id')::uuid; v_on := (it->>'is_active')::boolean;
    select name into v_name from projects where id = v_pid;
    if v_name is null or v_on is null then continue; end if;
    if v_on = public.agency_project_ok(v_name) then
      delete from agency_project_access where partner_id = p_partner and project_id = v_pid;
    else
      insert into agency_project_access (partner_id, project_id, is_active) values (p_partner, v_pid, v_on)
        on conflict (partner_id, project_id) do update set is_active = excluded.is_active, updated_at = now();
    end if;
    n := n + 1;
  end loop;
  insert into partner_audit (partner_id, action, actor, detail) values (p_partner, 'projects_access', coalesce(public.app_admin_email(), 'admin'), jsonb_build_object('items', p_items));
  return json_build_object('success', true, 'saved', n);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_client_auto_emails(p_user_id text, p_client_id uuid, p_enabled boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype;
begin
  select * into v_user from admin_users where is_active = true and lower(trim(username)) = lower(trim(coalesce(public.app_admin_email(), ''))) limit 1;
  if v_user.id is null then return json_build_object('success', false, 'error', 'Unauthorized'); end if;
  update clients set auto_emails_enabled = coalesce(p_enabled, true) where id = p_client_id;
  if not found then return json_build_object('success', false, 'error', 'not found'); end if;
  return json_build_object('success', true, 'auto_emails_enabled', coalesce(p_enabled, true));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_client_participants(p_user_id text, p_client_id text, p_participants jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare v_user admin_users%rowtype; v_n int;
begin
  select * into v_user from admin_users where id::text=p_user_id and is_active=true and lower(username)=lower(coalesce(public.app_admin_email(),''));
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  update client_projects set holder_participants = p_participants where client_id::text = p_client_id;
  get diagnostics v_n = row_count;
  return json_build_object('success',true,'updated',v_n);
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_set_my_signature(p_user_id text, p_url text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype;
begin
  select * into v_user from admin_users where is_active=true and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),'')))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  update admin_users set signature_url=p_url where id=v_user.id;
  return json_build_object('success',true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_partner_status(p_id uuid, p_status text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid;
  v_by  text := coalesce(public.app_admin_email(), 'admin');
  v_staff boolean;
begin
  if public.current_role() is distinct from 'admin' and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_status not in ('approved','suspended','deleted','rejected','pending') then
    return jsonb_build_object('status', 'bad_status');
  end if;
  update listing_partners set
      status = p_status, status_reason = nullif(trim(coalesce(p_reason, '')), ''),
      deleted_at   = case when p_status = 'deleted' then now() else null end,
      suspended_at = case when p_status = 'suspended' then now() else null end,
      personal_link_slug = case when p_status = 'deleted' then null else personal_link_slug end,
      approved_at = case when p_status = 'approved' then coalesce(approved_at, now()) else approved_at end
   where id = p_id
  returning user_id into v_uid;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if p_status = 'approved' then
    update listing_partners
       set personal_link_slug = coalesce(nullif(public.slugify(agency_name), ''), 'partner') || '-' || left(replace(id::text, '-', ''), 5)
     where id = p_id and personal_link_slug is null;
  end if;
  if v_uid is not null then
    -- never lock out an admin/team account that happens to own a partner row (e.g. the internal "Unreal Studio")
    v_staff := exists (select 1 from profiles where user_id = v_uid and role is not null and role <> 'lister');
    if not v_staff then
      if p_status in ('suspended','deleted','rejected') then
        update auth.users set banned_until = now() + interval '100 years' where id = v_uid;
        delete from auth.refresh_tokens where user_id = v_uid::text;
        delete from auth.sessions where user_id = v_uid;
      elsif p_status = 'approved' then
        update auth.users set banned_until = null where id = v_uid;
      end if;
    end if;
  end if;
  insert into partner_audit (partner_id, action, actor, detail) values (p_id, 'status:' || p_status, v_by, jsonb_build_object('reason', p_reason));
  return jsonb_build_object('status', 'ok', 'partner_status', p_status);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_project_cost(p_user_id text, p_project_id uuid, p_cost numeric)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not exists (select 1 from admin_users where id::text = p_user_id and is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''))) then
    return json_build_object('success', false, 'error', 'No autorizado');
  end if;
  if p_cost is null then
    delete from project_financials where project_id = p_project_id;
  else
    insert into project_financials(project_id, cost, updated_at) values (p_project_id, p_cost, now())
      on conflict (project_id) do update set cost = excluded.cost, updated_at = now();
  end if;
  return json_build_object('success', true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_project_cost(p_user_id text, p_project_id uuid, p_cost numeric, p_cost_currency text DEFAULT 'EUR'::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ begin if not exists (select 1 from admin_users where id::text = p_user_id and is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''))) then return json_build_object('success', false, 'error', 'No autorizado'); end if; if p_cost is null then delete from project_financials where project_id = p_project_id; else insert into project_financials(project_id, cost, cost_currency, updated_at) values (p_project_id, p_cost, coalesce(p_cost_currency,'EUR'), now()) on conflict (project_id) do update set cost = excluded.cost, cost_currency = excluded.cost_currency, updated_at = now(); end if; return json_build_object('success', true); end $function$;

CREATE OR REPLACE FUNCTION public.admin_sign_kwitansi(p_user_id text, p_id uuid, p_html text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user admin_users%rowtype;
begin
  select * into v_user from admin_users
  where is_active=true and (lower(trim(username))=lower(trim(coalesce(public.app_admin_email(),'')))) limit 1;
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  update kwitansis set signed_at=now(), signed_by=v_user.id, html=coalesce(p_html, html) where id=p_id;
  return json_build_object('success',true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_unassign_project(p_user_id text, p_client_id text, p_assignment_id text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_user admin_users%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM admin_users WHERE id::text = p_user_id AND is_active = true and lower(username) = lower(coalesce(public.app_admin_email(),''));
  IF v_user.id IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  DELETE FROM client_projects WHERE id::text = p_assignment_id AND client_id::text = p_client_id;
  RETURN json_build_object('success', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_update_assignment(p_user_id text, p_assignment_id text, p_amount numeric, p_currency text, p_date text, p_status text, p_unit text, p_delivery text DEFAULT NULL::text, p_drive text DEFAULT NULL::text, p_investment_type text DEFAULT NULL::text, p_pool_total numeric DEFAULT NULL::numeric, p_participants jsonb DEFAULT NULL::jsonb, p_reports_enabled boolean DEFAULT NULL::boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare v_user admin_users%rowtype;
begin
  select * into v_user from admin_users where id::text=p_user_id and is_active=true and lower(username)=lower(coalesce(public.app_admin_email(),''));
  if v_user.id is null then return json_build_object('success',false,'error','Unauthorized'); end if;
  update client_projects set
    unit_number=p_unit, investment_amount=p_amount, investment_currency=coalesce(p_currency,'EUR'),
    purchase_date=case when p_date is not null and p_date<>'' then p_date::date else purchase_date end,
    status=p_status,
    delivery_date=case when p_delivery is null then delivery_date when p_delivery='' then null else p_delivery::timestamptz end,
    drive_folder_url=case when p_drive is null then drive_folder_url when p_drive='' then null else p_drive end,
    investment_type=coalesce(nullif(p_investment_type,''), investment_type),
    pool_total_amount=coalesce(p_pool_total, pool_total_amount),
    holder_participants=case when p_participants is null then holder_participants else p_participants end,
    reports_enabled=coalesce(p_reports_enabled, reports_enabled)
  where id::text=p_assignment_id;
  return json_build_object('success',true);
end; $function$;

CREATE OR REPLACE FUNCTION public.verify_admin_login(p_username text, p_password text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_user admin_users%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_users WHERE is_active AND lower(trim(username)) = lower(coalesce(public.app_admin_email(), ''))) THEN
    RETURN json_build_object('success', false, 'error', 'Invalid credentials');
  END IF;

  SELECT * INTO v_user FROM admin_users
  WHERE lower(trim(username)) = lower(trim(p_username)) AND is_active = true;

  IF v_user.id IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Invalid credentials');
  END IF;

  IF v_user.password_hash = crypt(p_password, v_user.password_hash) THEN
    RETURN json_build_object(
      'success', true,
      'user_id', v_user.id::text,
      'username', v_user.username,
      'role', v_user.role
    );
  ELSE
    RETURN json_build_object('success', false, 'error', 'Invalid credentials');
  END IF;
END;
$function$;
commit;
