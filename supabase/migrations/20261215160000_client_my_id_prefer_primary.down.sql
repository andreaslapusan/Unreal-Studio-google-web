create or replace function public.client_my_id()
 returns json language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if app_email() is null then return json_build_object('success',false,'error','no session'); end if;
  select id into v_id from clients where (lower(email)=app_email() or app_email()=any(extra_emails)) and is_active=true limit 1;
  if v_id is null then return json_build_object('success',false,'error','not a client'); end if;
  return json_build_object('success',true,'client_id',v_id::text);
end $$;
