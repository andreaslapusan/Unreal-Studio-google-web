-- 30-nov-2026 · QC v3 (aditiva): varias plantas por inspección, contratista por inspección, cadena de firma por defecto
-- (contratista hecho → confirmado por Unreal con nombre), zonas configurables por proyecto y contratistas desde Contactos.
-- Down: 20261130120000_qc_v3_levels_signoff_zones.down.sql

-- Inspección: planos por planta [{floor:'gf'|'ff'|'sf'|'roof'|'site', path}] (floor_plan queda como el primero, compat v2)
alter table public.qc_inspections add column if not exists floor_plans jsonb not null default '[]'::jsonb;
alter table public.qc_inspections add column if not exists contractor_name text;
alter table public.qc_inspections add column if not exists contractor_wa text;
do $$ begin
  alter table public.qc_inspections add constraint qc_insp_floor_plans_arr check (jsonb_typeof(floor_plans) = 'array');
  alter table public.qc_inspections add constraint qc_insp_contractor_len check (contractor_name is null or length(contractor_name) <= 120);
exception when duplicate_object then null; end $$;

-- Defecto: planta del pin + firma del contratista + nombre de quien confirma por Unreal
alter table public.qc_defects add column if not exists floor text;
alter table public.qc_defects add column if not exists contractor_signed_at timestamptz;
alter table public.qc_defects add column if not exists contractor_signed_name text;
alter table public.qc_defects add column if not exists verified_name text;
do $$ begin
  alter table public.qc_defects add constraint qc_def_floor_key check (floor is null or floor ~ '^[a-z0-9_-]{1,20}$');
  alter table public.qc_defects add constraint qc_def_signer_len check (contractor_signed_name is null or length(trim(contractor_signed_name)) between 1 and 120);
exception when duplicate_object then null; end $$;

-- Zonas/estancias por proyecto (y tipo de unidad; 'common' = zonas comunes, '*' = todas las unidades). Admin/team las edita.
create table if not exists public.qc_zones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  unit_type text not null default '*' check (length(unit_type) between 1 and 60),
  floor text check (floor is null or floor ~ '^[a-z0-9_-]{1,20}$'),
  name text not null check (length(trim(name)) between 1 and 60),
  type text not null default 'all' check (type in ('all','bathroom','kitchen','mep','pool','exterior')),
  sort int not null default 0,
  created_by text not null default public.app_email(),
  created_at timestamptz not null default now()
);
create index if not exists qc_zones_project_idx on public.qc_zones(project_id, unit_type, sort);
grant select, insert, update, delete on public.qc_zones to authenticated, service_role;
revoke all on public.qc_zones from anon;
revoke truncate, references, trigger on public.qc_zones from authenticated;
alter table public.qc_zones enable row level security;
drop policy if exists qc_zones_sel on public.qc_zones;
drop policy if exists qc_zones_ins on public.qc_zones;
drop policy if exists qc_zones_upd on public.qc_zones;
drop policy if exists qc_zones_del on public.qc_zones;
create policy qc_zones_sel on public.qc_zones for select to authenticated using (public.can_qc());
create policy qc_zones_ins on public.qc_zones for insert to authenticated with check (public.is_admin_or_team());
create policy qc_zones_upd on public.qc_zones for update to authenticated using (public.is_admin_or_team()) with check (public.is_admin_or_team());
create policy qc_zones_del on public.qc_zones for delete to authenticated using (public.is_admin_or_team());

-- Contratistas para el selector: service_contacts es solo admin (RLS is_admin); aquí solo nombre/WA de construcción y proveedores.
create or replace function public.qc_contractors_list()
returns table(id uuid, name text, whatsapp text, category text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, coalesce(nullif(c.whatsapp, ''), c.phone), c.category
    from service_contacts c
   where public.can_qc() and c.name is not null and c.category in ('Construcción', 'Proveedores')
   order by c.name;
$$;
revoke all on function public.qc_contractors_list() from public, anon;
grant execute on function public.qc_contractors_list() to authenticated, service_role;

-- Guardia de estados v3 = v2 + firma del contratista (sello de hora en servidor, solo staff la borra, reabrir la borra)
-- + verificar exige firma del contratista + verified_name. Tabla de transiciones SIN cambios (lib/qc.ts › QC_TRANSITIONS).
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
    new.verified_name := null; new.contractor_signed_at := null; new.contractor_signed_name := null;
    return new;
  end if;

  new.updated_at := now();
  if v_api then  -- campos de auditoría y de pertenencia: solo los toca este trigger
    new.inspection_id := old.inspection_id; new.created_by := old.created_by; new.created_at := old.created_at;
    new.fixed_at := old.fixed_at; new.fixed_by := old.fixed_by;
    new.verified_at := old.verified_at; new.verified_by := old.verified_by; new.verified_name := old.verified_name;
    new.closed_at := old.closed_at; new.reopen_count := old.reopen_count;
    -- firma del contratista: la hora la pone el servidor; una vez firmada solo staff la quita
    if old.contractor_signed_at is null then
      new.contractor_signed_at := case when nullif(trim(new.contractor_signed_name), '') is not null then now() end;
      new.contractor_signed_name := nullif(trim(new.contractor_signed_name), '');
    elsif new.contractor_signed_name is null and v_staff then
      new.contractor_signed_at := null;
    else
      new.contractor_signed_at := old.contractor_signed_at; new.contractor_signed_name := old.contractor_signed_name;
    end if;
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
    -- "si no firma, no se paga": Unreal confirma solo lo que el contratista ha dado por hecho
    if new.status = 'verified' and new.contractor_signed_at is null then
      raise exception 'qc: contractor sign-off required' using errcode = '23514';
    end if;

    if new.status = 'fixed'    then new.fixed_at := now();    new.fixed_by := public.app_email(); end if;
    if new.status = 'verified' then
      new.verified_at := now(); new.verified_by := public.app_email();
      new.verified_name := coalesce((select e.full_name from employees e where lower(e.email) = public.app_email() limit 1), public.app_email());
    end if;
    if new.status = 'closed'   then new.closed_at := now(); end if;
    if new.status = 'reopened' then
      new.reopen_count := old.reopen_count + 1; new.closed_at := null;
      new.contractor_signed_at := null; new.contractor_signed_name := null;  -- re-arreglo = nueva firma
    end if;

    insert into qc_events(defect_id, type, from_status, to_status, note, actor)
    values (new.id, 'status', old.status, new.status, new.last_note, public.app_email());
  end if;
  return new;
end $$;
revoke all on function public.qc_defect_guard() from public, anon;
