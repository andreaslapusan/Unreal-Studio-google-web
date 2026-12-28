-- Undo of 20261228100000 and 20261228100100: the previous function word for word, then the new columns and list. `hits` is not touched.
-- This deletes the robot/person counts: to keep them, run only the "create or replace" part.
begin;
set local lock_timeout = '3s';
create or replace function public.resolve_short_link(p_code text)
returns text language sql security definer set search_path = public as $$
  update public.short_links set hits = hits + 1 where code = p_code returning target;
$$;
alter table public.short_links drop column if exists hits_robot, drop column if exists hits_person;
drop table if exists public.robot_networks;
commit;
