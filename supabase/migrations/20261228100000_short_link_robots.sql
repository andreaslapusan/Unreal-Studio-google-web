-- Short links: split the opening counter into robots and people. `hits` (the total) keeps working exactly as before.
-- Robot = the request comes from a cloud or mail-security network (robot_networks) or a headless browser.
-- Rule and proof: funnel study of 28-dic-2026 (94 % of the openings were Microsoft mail scanners with a normal Chrome user agent).
-- hits - hits_robot - hits_person = not classified (openings before this migration, or list not loaded yet).
-- Step 1 of 2: columns and empty list. Load the list next, then 20261228100100 starts the counting.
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
commit;
