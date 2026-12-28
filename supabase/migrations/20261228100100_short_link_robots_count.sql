-- Step 2 of 2: start counting. Run it only when robot_networks is complete (scripts/robot_networks.py): with half a list
-- robots would count as people. Undo for both steps: 20261228100000_short_link_robots.down.sql
begin;
set local lock_timeout = '3s';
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
