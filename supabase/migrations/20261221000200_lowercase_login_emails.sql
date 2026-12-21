-- Login/reset lookups (send-magic-link, send-password-reset) match clients.email,
-- employees.email and admin_users.username exactly against lower-cased input,
-- so store those columns normalised (lower + trimmed). Idempotent.
create or replace function public.normalize_login_email()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_table_name = 'admin_users' then
    if new.username is not null then new.username := lower(btrim(new.username)); end if;
  elsif new.email is not null then
    new.email := lower(btrim(new.email));
  end if;
  return new;
end;
$$;

drop trigger if exists aa_normalize_login_email on public.clients;
create trigger aa_normalize_login_email before insert or update of email on public.clients
  for each row execute function public.normalize_login_email();

drop trigger if exists aa_normalize_login_email on public.employees;
create trigger aa_normalize_login_email before insert or update of email on public.employees
  for each row execute function public.normalize_login_email();

drop trigger if exists aa_normalize_login_email on public.admin_users;
create trigger aa_normalize_login_email before insert or update of username on public.admin_users
  for each row execute function public.normalize_login_email();
