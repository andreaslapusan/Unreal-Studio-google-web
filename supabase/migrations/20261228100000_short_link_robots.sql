-- Short links: split the opening counter into robots and people. `hits` (the total) keeps working exactly as before.
-- Robot = the request comes from a cloud or mail-security network (robot_networks) or a headless browser.
-- Rule and proof: funnel study of 28-dic-2026 (94 % of the openings were Microsoft mail scanners with a normal Chrome user agent).
-- hits - hits_robot - hits_person = not classified (openings before this migration, or list not loaded yet).
-- The address is only compared in memory: no IP, browser or time of opening is stored.
begin;
set local lock_timeout = '3s';

alter table public.short_links
  add column if not exists hits_robot  int not null default 0,
  add column if not exists hits_person int not null default 0;

-- Filled and refreshed with scripts/robot_networks.py
create table if not exists public.robot_networks (
  net cidr primary key,
  seen_on date not null default current_date
);
create index if not exists robot_networks_net_gist on public.robot_networks using gist (net inet_ops);
alter table public.robot_networks enable row level security;  -- no policies: only the function below and service_role
revoke all on public.robot_networks from anon, authenticated;
grant select, insert, update, delete on public.robot_networks to service_role;

-- create or replace keeps the current grants (anon, authenticated, service_role)
create or replace function public.resolve_short_link(p_code text)
returns text language plpgsql security definer set search_path = public as $$
declare v_hdr jsonb; v_ip inet; v_robot boolean; v_target text;
begin
  begin
    v_hdr := current_setting('request.headers', true)::jsonb;
    -- same address rule as record_attribution
    v_ip := coalesce(nullif(trim(v_hdr->>'cf-connecting-ip'), ''),
                     nullif(trim(regexp_replace(coalesce(v_hdr->>'x-forwarded-for', ''), '^.*,', '')), ''))::inet;
    if v_hdr->>'user-agent' like '%Headless%' then
      v_robot := true;
    elsif v_ip is not null and exists (select 1 from robot_networks) then  -- empty list = unknown, not "all people"
      v_robot := exists (select 1 from robot_networks where net >>= v_ip);
    end if;
  exception when others then v_robot := null;  -- the link must open even if it cannot be classified
  end;
  update short_links
     set hits = hits + 1,
         hits_robot  = hits_robot  + (v_robot is true)::int,
         hits_person = hits_person + (v_robot is false)::int
   where code = p_code returning target into v_target;
  return v_target;
end $$;
commit;
