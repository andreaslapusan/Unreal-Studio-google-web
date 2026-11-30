-- Revierte 20261130120000_qc_v3_levels_signoff_zones.sql (vuelve a la guardia v2; BORRA plantas/firmas/zonas guardadas).
drop function if exists public.qc_contractors_list();
drop table if exists public.qc_zones;
alter table public.qc_defects drop constraint if exists qc_def_floor_key, drop constraint if exists qc_def_signer_len,
  drop column if exists floor, drop column if exists contractor_signed_at, drop column if exists contractor_signed_name,
  drop column if exists verified_name;
alter table public.qc_inspections drop constraint if exists qc_insp_floor_plans_arr, drop constraint if exists qc_insp_contractor_len,
  drop column if exists floor_plans, drop column if exists contractor_name, drop column if exists contractor_wa;

-- qc_defect_guard v2 (copia literal de 20261129120000_qc_module.sql)
create or replace function public.qc_defect_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_staff boolean := public.is_admin_or_team();
  v_api   boolean := coalesce(auth.role(), '') in ('authenticated', 'anon');
  v_insp  boolean;
  v_ok    boolean;
begin
  if tg_op = 'INSERT' then
    new.status := 'open';
    new.created_by := coalesce(public.app_email(), new.created_by);
    new.created_at := now(); new.reopen_count := 0;
    new.fixed_at := null; new.fixed_by := null; new.verified_at := null; new.verified_by := null; new.closed_at := null;
    return new;
  end if;

  new.updated_at := now();
  if v_api then  -- campos de auditoría y de pertenencia: solo los toca este trigger
    new.inspection_id := old.inspection_id; new.created_by := old.created_by; new.created_at := old.created_at;
    new.fixed_at := old.fixed_at; new.fixed_by := old.fixed_by;
    new.verified_at := old.verified_at; new.verified_by := old.verified_by;
    new.closed_at := old.closed_at; new.reopen_count := old.reopen_count;
  end if;
  if new.status is distinct from old.status then
    v_ok := (old.status, new.status) in (
      ('open','in_progress'), ('open','fixed'), ('open','disputed'),
      ('reopened','in_progress'), ('reopened','fixed'), ('reopened','disputed'),
      ('in_progress','fixed'), ('in_progress','disputed'),
      ('fixed','verified'), ('fixed','reopened'),
      ('verified','closed'), ('verified','reopened'),
      ('closed','reopened'),
      ('disputed','open'), ('disputed','closed'));
    if not v_ok then raise exception 'qc: transition % -> % not allowed', old.status, new.status using errcode = '22023'; end if;

    select (i.inspector_id = public.qc_my_employee_id()) into v_insp
      from qc_inspections i where i.id = new.inspection_id;
    if new.status in ('verified','closed','reopened') and old.status <> 'disputed'
       and not (v_staff or coalesce(v_insp, false)) then
      raise exception 'qc: only the inspector' using errcode = '42501';
    end if;
    if old.status = 'disputed' and not v_staff then  -- disputas las decide Andreas
      raise exception 'qc: only admin resolves disputes' using errcode = '42501';
    end if;
    -- foto de después posterior a la última reapertura (un re-arreglo necesita foto nueva)
    if new.status = 'fixed' and not exists (
         select 1 from qc_photos p where p.defect_id = new.id and p.kind = 'after'
           and p.created_at > coalesce((select max(e.created_at) from qc_events e
                                         where e.defect_id = new.id and e.to_status = 'reopened'), '-infinity')) then
      raise exception 'qc: after photo required' using errcode = '23514';
    end if;

    if new.status = 'fixed'    then new.fixed_at := now();    new.fixed_by := public.app_email(); end if;
    if new.status = 'verified' then new.verified_at := now(); new.verified_by := public.app_email(); end if;
    if new.status = 'closed'   then new.closed_at := now(); end if;
    if new.status = 'reopened' then new.reopen_count := old.reopen_count + 1; new.closed_at := null; end if;

    insert into qc_events(defect_id, type, from_status, to_status, note, actor)
    values (new.id, 'status', old.status, new.status, new.last_note, public.app_email());
  end if;
  return new;
end $$;
revoke all on function public.qc_defect_guard() from public, anon;
