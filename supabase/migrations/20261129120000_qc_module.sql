-- 29-nov-2026 · Módulo QC/handover (Iqbal). Tablas nuevas, RLS por permiso 'qc', bucket privado qc-photos.
-- Reglas de estado en trigger: aplican aunque el front haga update directo.

-- Helpers
create or replace function public.can_qc() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin_or_team() or exists(
    select 1 from employees e
    where lower(e.email) = public.app_email() and e.active
      and coalesce((e.permissions->>'qc')::boolean, false)
      and not public.is_demo_email(e.email));
$$;
create or replace function public.qc_my_employee_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from employees where lower(email) = public.app_email() and active limit 1;
$$;
revoke all on function public.can_qc(), public.qc_my_employee_id() from public, anon;
grant execute on function public.can_qc(), public.qc_my_employee_id() to authenticated, service_role;

-- Tablas
create table if not exists public.qc_inspections (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  unit_label text not null check (length(trim(unit_label)) between 1 and 60),
  type text not null default 'pre_delivery'
    check (type in ('pre_delivery','handover','reinspection','warranty')),
  inspector_id uuid references public.employees(id) default public.qc_my_employee_id(),
  inspection_date date not null default (now() at time zone 'Asia/Makassar')::date,
  status text not null default 'in_progress' check (status in ('in_progress','completed','archived')),
  floor_plan text,                                   -- https URL o ruta qc/… del bucket
  rooms jsonb not null default '[]'::jsonb,          -- [{id,name,type}] type∈all|bathroom|kitchen|mep|pool|exterior
  checklist jsonb not null default '{}'::jsonb,      -- {"<roomId>:<itemKey>": "ok"|"na"|"<defect uuid>"}
  notes text,
  client_name text,
  client_signature_path text,                        -- qc/<id>/sign/<ts>.png
  signed_at timestamptz,
  created_by text not null default public.app_email(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists qc_inspections_project_idx on public.qc_inspections(project_id, inspection_date desc);

create table if not exists public.qc_defects (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references public.qc_inspections(id) on delete cascade,
  room text,
  pin_x numeric check (pin_x between 0 and 1),
  pin_y numeric check (pin_y between 0 and 1),
  category text not null default 'other',
  subcategory text,
  title text not null check (length(trim(title)) between 1 and 200),
  description text,
  priority text not null default 'normal' check (priority in ('safety','high','normal','cosmetic')),
  assignee_name text, assignee_company text, assignee_wa text,
  due_date date,
  status text not null default 'open'
    check (status in ('open','in_progress','fixed','verified','closed','reopened','disputed')),
  last_note text,                                    -- motivo del último cambio; el trigger lo copia a qc_events
  reopen_count int not null default 0,
  fixed_at timestamptz, fixed_by text,
  verified_at timestamptz, verified_by text,
  closed_at timestamptz,
  created_by text not null default public.app_email(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists qc_defects_insp_idx on public.qc_defects(inspection_id, status);

create table if not exists public.qc_photos (
  id uuid primary key default gen_random_uuid(),
  defect_id uuid not null references public.qc_defects(id) on delete cascade,
  kind text not null check (kind in ('before','after')),
  path text not null check (path like 'qc/%'),
  created_by text not null default public.app_email(),
  created_at timestamptz not null default now()
);
create index if not exists qc_photos_defect_idx on public.qc_photos(defect_id);

create table if not exists public.qc_events (
  id bigint generated always as identity primary key,
  defect_id uuid not null references public.qc_defects(id) on delete cascade,
  type text not null check (type in ('created','status','edit')),
  from_status text, to_status text, note text,
  actor text not null default public.app_email(),
  created_at timestamptz not null default now()
);
create index if not exists qc_events_defect_idx on public.qc_events(defect_id, created_at);

-- Grants (regla 30-oct: sin acceso automático a tablas nuevas; nada para anon)
grant select, insert, update, delete on public.qc_inspections, public.qc_defects, public.qc_photos to authenticated, service_role;
grant select on public.qc_events to authenticated;
grant select, insert, update, delete on public.qc_events to service_role;

-- RLS
alter table public.qc_inspections enable row level security;
alter table public.qc_defects     enable row level security;
alter table public.qc_photos      enable row level security;
alter table public.qc_events      enable row level security;

drop policy if exists qc_insp_rw  on public.qc_inspections;
drop policy if exists qc_insp_ins on public.qc_inspections;
drop policy if exists qc_insp_upd on public.qc_inspections;
drop policy if exists qc_insp_del on public.qc_inspections;
create policy qc_insp_rw  on public.qc_inspections for select using (public.can_qc());
create policy qc_insp_ins on public.qc_inspections for insert with check (public.can_qc());
create policy qc_insp_upd on public.qc_inspections for update using (public.can_qc()) with check (public.can_qc());
create policy qc_insp_del on public.qc_inspections for delete using (public.is_admin_or_team());

drop policy if exists qc_def_sel on public.qc_defects;
drop policy if exists qc_def_ins on public.qc_defects;
drop policy if exists qc_def_upd on public.qc_defects;
drop policy if exists qc_def_del on public.qc_defects;
create policy qc_def_sel on public.qc_defects for select using (public.can_qc());
create policy qc_def_ins on public.qc_defects for insert with check (public.can_qc());
create policy qc_def_upd on public.qc_defects for update using (public.can_qc()) with check (public.can_qc());
create policy qc_def_del on public.qc_defects for delete using (public.is_admin_or_team());

drop policy if exists qc_ph_sel on public.qc_photos;
drop policy if exists qc_ph_ins on public.qc_photos;
drop policy if exists qc_ph_del on public.qc_photos;
create policy qc_ph_sel on public.qc_photos for select using (public.can_qc());
create policy qc_ph_ins on public.qc_photos for insert with check (public.can_qc());
create policy qc_ph_del on public.qc_photos for delete
  using (public.is_admin_or_team() or (public.can_qc() and created_by = public.app_email()));

drop policy if exists qc_ev_sel on public.qc_events;
create policy qc_ev_sel on public.qc_events for select using (public.can_qc());
-- sin políticas de escritura en qc_events: solo escribe el trigger (security definer)

-- updated_at
create or replace function public.qc_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists qc_insp_touch on public.qc_inspections;
create trigger qc_insp_touch before update on public.qc_inspections for each row execute function public.qc_touch();

-- Guardia de estados + historial (misma tabla de transiciones que lib/qc.ts › QC_TRANSITIONS)
create or replace function public.qc_defect_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_staff boolean := public.is_admin_or_team();
  v_insp  boolean;
  v_ok    boolean;
begin
  if tg_op = 'INSERT' then
    new.status := 'open';
    new.created_by := coalesce(public.app_email(), new.created_by);
    return new;
  end if;

  new.updated_at := now();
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
    if new.status = 'fixed' and not exists (select 1 from qc_photos p where p.defect_id = new.id and p.kind = 'after') then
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

create or replace function public.qc_defect_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into qc_events(defect_id, type, to_status, actor) values (new.id, 'created', new.status, public.app_email());
  return null;
end $$;
revoke all on function public.qc_defect_guard(), public.qc_defect_created(), public.qc_touch() from public, anon;

drop trigger if exists qc_defect_guard on public.qc_defects;
create trigger qc_defect_guard before insert or update on public.qc_defects
  for each row execute function public.qc_defect_guard();
drop trigger if exists qc_defect_created on public.qc_defects;
create trigger qc_defect_created after insert on public.qc_defects
  for each row execute function public.qc_defect_created();

-- Storage: bucket privado (patrón 20261108090000_private_reports_bucket.sql)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('qc-photos','qc-photos', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists qc_photos_read   on storage.objects;
drop policy if exists qc_photos_insert on storage.objects;
drop policy if exists qc_photos_delete on storage.objects;
create policy qc_photos_read   on storage.objects for select to authenticated
  using (bucket_id = 'qc-photos' and name like 'qc/%' and public.can_qc());
create policy qc_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'qc-photos' and name like 'qc/%' and public.can_qc());
create policy qc_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'qc-photos' and public.is_admin_or_team());

-- Proyectos para el selector QC: staff_projects_list da 'forbidden' a un empleado que solo tiene 'qc'.
create or replace function public.qc_projects_list()
returns table(id uuid, name text, floor_plans jsonb)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, to_jsonb(p.floor_plans) from projects p where public.can_qc() order by p.name;
$$;
revoke all on function public.qc_projects_list() from public, anon;
grant execute on function public.qc_projects_list() to authenticated, service_role;
