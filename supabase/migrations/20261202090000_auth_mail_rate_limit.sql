-- Rate limit for public send-magic-link / send-password-reset (audit 2-dic-2026): 3/h per email, 10/h per IP.
create table if not exists public.auth_mail_rate (id bigserial primary key, k text not null, at timestamptz not null default now());
create index if not exists auth_mail_rate_k_at on public.auth_mail_rate (k, at);
alter table public.auth_mail_rate enable row level security;
revoke all on public.auth_mail_rate from anon, authenticated;

create or replace function public.auth_mail_rate_hit(p_email text, p_ip text)
returns boolean language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  delete from auth_mail_rate where at < now() - interval '1 day';
  ok := (select count(*) from auth_mail_rate where k = 'e:' || p_email and at > now() - interval '1 hour') < 3
    and (select count(*) from auth_mail_rate where k = 'ip:' || p_ip and at > now() - interval '1 hour') < 10;
  if ok then insert into auth_mail_rate (k) values ('e:' || p_email), ('ip:' || p_ip); end if;
  return ok;
end $$;
revoke execute on function public.auth_mail_rate_hit(text, text) from public, anon, authenticated;
grant execute on function public.auth_mail_rate_hit(text, text) to service_role;
