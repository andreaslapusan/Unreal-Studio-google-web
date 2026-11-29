# Módulo QC / reportes de obra: plan de implementación

Branch `feat/qc-module` (sale de `main` @ 1f76c77). Sin push y sin deploy.
Fuente funcional: `~/jobs/rrhh/qcmep/QC-APP-RESEARCH-2026-11-29.md` (§2 flujo, §4 checklist).

## 0. Decisiones (cerradas para no dudar al implementar)

| Tema | Decisión |
|---|---|
| Clave de permiso | `qc` (en `employees.permissions`). Admin y team siempre pasan. |
| Escrituras | Inserts y updates directos a las tablas, con RLS `can_qc()`. Las reglas de estado van en **un trigger** (`qc_defect_guard`), que además escribe `qc_events`. No hay RPCs de escritura: el trigger salta también en un update directo, así nadie se lo puede saltar. |
| Inspector | `qc_inspections.inspector_id` (employees.id). Solo él o admin/team pueden verificar, cerrar o reabrir. |
| Checklist por estancia | Columnas `rooms jsonb` + `checklist jsonb` en `qc_inspections`, sin tabla nueva. Plantilla en código (`lib/qc.ts`), textos en locales. |
| Plano | `qc_inspections.floor_plan text`: una URL `https://…` (de `projects.floor_plans`) o una ruta privada `qc/<insp>/plan-<ts>.webp`. |
| Fotos | Bucket privado nuevo `qc-photos`, rutas `qc/<inspection_id>/<defect_id|plan|sign>/<ts>.webp`. Se ven con `createSignedUrls(paths, 3600)`. No se toca `report-url` ni `can_read_report`. |
| Visor del plano | `<img>` y pins en % con posición absoluta, sin dependencias (Leaflet no hace falta para el MVP). |
| PDF | `lib/pdf.ts › downloadPdfFromHtml` (html2pdf ya instalado). Imprimir: iframe oculto + `print()` (patrón de `VacationCalendar.tsx` L286). |
| Idioma | Las páginas QC siguen `employees.preferred_language` igual que el dashboard. "Bahasa por defecto" = el admin pone el idioma `id` a cada empleado de campo en el editor de empleados; si `preferred_language` es null se usa `id`. |
| Fuera del MVP | Offline/sync, dictado por voz, copiar defectos abiertos en la re-inspección, vista "Mis tareas" del mandor, QR para el comprador, zoom propio del plano. |

## 1. Migración SQL

Archivo `supabase/migrations/20261129120000_qc_module.sql` (+ `.down.sql`). Se aplica a mano con
`~/jobs/fixes/security-2026-11-06/run/sq.sh rw < file`, como todas desde abril. **Paso con OK:** es aditiva (solo objetos nuevos, ninguno existente se toca), pero escribe en la BD de producción.

```sql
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
```

`.down.sql`: drop las 4 policies de storage, los triggers y las funciones (`qc_defect_guard`, `qc_defect_created`, `qc_touch`, `can_qc`, `qc_my_employee_id`) y las tablas en orden events → photos → defects → inspections. El bucket no se borra si tiene objetos (hay que vaciarlo antes a mano).

El permiso no necesita SQL: `admin_save_employee` guarda el jsonb `permissions` entero.

## 2. Archivos

### Nuevos
| Archivo | Contenido |
|---|---|
| `lib/qc.ts` | Lógica pura y tipos, sin React ni supabase. Tipos `QcInspection`, `QcDefect`, `QcPhoto`, `QcEvent`, `QcStatus`, `QcPriority`, `QcType`. `QC_TRANSITIONS` (la misma tabla que el trigger). `nextStatuses(status, {isInspector, isStaff})`: botones permitidos. `QC_ROOM_TYPES` y `QC_CHECKLIST: Record<roomType, itemKey[]>` (§4 del research). `QC_CATEGORIES` (las 18 claves de los chips). `QC_PRIORITY_ORDER`. `groupByRoom(defects)` y `groupByAssignee(defects)` ordenados por prioridad. `countByStatus(defects)`. `qcPhotoPath(inspId, sub, ext)`. |
| `lib/qcData.ts` | Acceso a datos fino: `BUCKET='qc-photos'`; `uploadQcImage(file, path)`, que hace `compressImage(file,{maxDim:1600,quality:0.78,skipUnder:150_000})` y luego `storage.upload`; `signQcPaths(paths)`, que devuelve un `Record<path,url>` vía `createSignedUrls(paths,3600)` y deja pasar las rutas `http…` tal cual; `loadInspectionBundle(id)`: inspección, defectos, fotos y eventos en paralelo. |
| `lib/qcReport.ts` | `buildQcReportHtml({inspection, projectName, defects, photos, urls, mode:'client'|'contractor', t, locale})`, que devuelve un string HTML con `<style>` en línea y todo el texto escapado con `esc` de `lib/kwitansi.ts`. También `printHtml(html)`, el iframe oculto copiado de VacationCalendar (si acaso se extrae de allí después, de momento no se toca). |
| `lib/useEmployeeGate.ts` | Hook `useEmployeeGate(perm?: string)`. Usa `useAuth()` y luego `employees.select('id, full_name, active, permissions, can_upload_reports, preferred_language').eq('email', realEmailOf(user)).maybeSingle()`. Redirige a `/empleados` si no hay sesión o el empleado no está activo, y a `/empleados/dashboard` si le falta `perm`. Aplica el idioma (`preferred_language ?? 'id'`). Devuelve `{emp, loading}`. Solo lo usan las páginas QC; el dashboard no se refactoriza. |
| `components/empleados/EmployeeSideMenu.tsx` | Drawer lateral izquierdo: overlay `bg-black/40`, panel `w-72 bg-white`, X, `useEscapeKey`. Props `{open, onClose, emp}`. Entradas: Inicio → `/empleados/dashboard`, Propiedades (`edit_properties`) → `/empleados/propiedades`, **Control de calidad (`qc`)** → `/empleados/qc` con `data-testid="menu-qc"`. Cada entrada se muestra solo si `hasPermission`. |
| `pages/EmpleadosQC.tsx` | `/empleados/qc`. Gate `qc`, `PortalHeader` con menú y lista de inspecciones (tarjetas: proyecto · unidad · tipo · fecha · barra abiertos/arreglados/verificados). Botón "Nueva inspección" que abre `QcInspectionForm`. Filtro por proyecto. |
| `pages/EmpleadosQCInspection.tsx` | `/empleados/qc/:id`. Cabecera con proyecto/unidad/tipo/estado y pestañas por `?tab=plan|rooms|defects` (estado en la URL). Botones: completar inspección y firma del cliente (abre `QcSignaturePad`). |
| `components/qc/QcInspectionForm.tsx` | Modal con X. Campos: proyecto (`rpc('staff_projects_list').select('id, name, floor_plans').order('name')`), unidad (texto), tipo (chips), fecha y plano opcional (imágenes de `floor_plans` o subir/foto). Al crear, `rooms` arranca con la plantilla `[{all:'Umum'}, {bathroom:'Kamar mandi 1'}, {kitchen:'Dapur'}, {mep:'MEP'}, {exterior:'Eksterior'}]` (nombres traducidos), editable. Usa `AsyncButton`. |
| `components/qc/QcPlan.tsx` | Contenedor `relative` con `<img>`. Al pulsar: `x=(clientX-left)/width`, `y=…`, y `onDrop({x,y})`. Pins absolutos `left:x%; top:y%` con número y color por estado; pulsar un pin llama a `onOpen(defect)`. Sin plano, muestra el botón subir/elegir. Comentario: `shortcut: sin pinch-zoom propio (usa el zoom del navegador); si Iqbal lo pide, Leaflet CRS.Simple`. |
| `components/qc/QcRooms.tsx` | Acordeón por estancia con añadir/renombrar estancia. Cada ítem tiene tres botones: OK · N/A · ✗. ✗ abre `QcDefectForm` con `room` y `title` = texto del ítem; al guardar, `checklist[key]` = id del defecto. OK y N/A hacen update de `checklist`. Comentario: `shortcut: el jsonb se sobrescribe entero, last-write-wins; si inspeccionan 2 a la vez, tabla qc_checklist_items`. |
| `components/qc/QcDefectList.tsx` | Filtros (estado, estancia, prioridad, categoría, asignado) como chips/selects en cliente y filas con miniatura, prioridad y estado. Se reutiliza en el admin. |
| `components/qc/QcDefectForm.tsx` | Modal con X, crea o edita. Estancia, categoría (chips `QC_CATEGORIES`), subcategoría, título con 3 plantillas rápidas, descripción, prioridad (chips), asignado nombre/empresa/WA, fecha límite y fotos "antes" (`<label htmlFor>` + `<input type=file accept="image/*" capture="environment" multiple className="sr-only">`). Pin y estancia vienen pre-rellenados. Orden al guardar: insert defecto → subir fotos → insert `qc_photos`. Si falla una foto, el defecto queda y se avisa. |
| `components/qc/QcDefectSheet.tsx` | Modal o bottom-sheet de detalle con X: fotos antes/después (firmadas, con lightbox simple), datos, historial (`qc_events`) y botones de `nextStatuses`. Con "Selesai diperbaiki" sin foto de después se abre la cámara, se sube la foto (`kind='after'`) y luego se hace el update. Reabrir y disputar piden una nota (`last_note`). Los errores del trigger se mapean a textos traducidos (`after photo required` → `empleados.qc.err.afterPhoto`, `only the inspector` → `…err.inspectorOnly`, el resto → genérico, con `console.error`). Se reutiliza en el admin. |
| `components/qc/QcSignaturePad.tsx` | Modal con X: `<canvas>` con pointer events, nombre del cliente, borrar/guardar. Sube un PNG a `qc/<id>/sign/<ts>.png` y actualiza `client_name, client_signature_path, signed_at`. ~60 líneas. |
| `components/admin/QcPanel.tsx` | `h2` serif y filtros (proyecto, estado de inspección, estado de defecto, búsqueda con `ListControls`). Tabla de inspecciones: proyecto, unidad, tipo, inspector, fecha, contadores. Pulsar una abre `QcAdminInspectionModal`. |
| `components/admin/QcAdminInspectionModal.tsx` | Modal grande con X: cabecera, plano con pins (solo lectura, reutiliza `QcPlan`), `QcDefectList`, `QcDefectSheet` (el admin verifica, cierra y resuelve disputas) y 3 botones `AsyncButton`: **Imprimir**, **PDF cliente**, **PDF contratista**. |
| `tests/qc.spec.ts` | Spec Playwright de tipo unitario, como `client-card-diff.spec.ts`: transiciones, `nextStatuses` por rol, agrupado por estancia/asignado y orden por prioridad, `qcPhotoPath`, `buildQcReportHtml` escapa `<script>` y los textos de pantalla del modo cliente no incluyen datos del contratista. |
| `supabase/checks/qc_rls.sql` | Verificación en `begin … rollback` (ver §6). |
| `supabase/migrations/20261129120000_qc_module.sql` y `.down.sql` | §1. |

### Modificados
| Archivo | Cambio |
|---|---|
| `lib/permissions.ts` | `{ key: 'qc', label: 'Control de calidad / reportes de obra' }`. El toggle aparece solo en `EmployeeEditModal`, en `AdminDashboard.toggleEmployeePermission` y en la tabla de `AdminPortalManager` (verificar que sale en las tres). |
| `components/PortalHeader.tsx` | Prop opcional `onMenu?: () => void`: botón `material-symbols-outlined menu` a la izquierda del logo, `aria-label`. Si no se pasa, nada cambia (los demás portales quedan igual). |
| `pages/EmpleadosDashboard.tsx` | Estado `menuOpen`, `onMenu` en `PortalHeader` (solo si el empleado tiene alguna entrada además de Inicio) y `<EmployeeSideMenu emp={…}>`. El select ya trae `permissions`. Cambio mínimo, sin tocar el resto. |
| `App.tsx` | Dos rutas lazy: `/empleados/qc` y `/empleados/qc/:id`. |
| `components/AdminSidebar.tsx` | Entrada `{ key:'qc', icon:'fact_check', label:t('admin.nav.qc','Control de calidad'), to:'/admin?view=qc', view:'qc' }`, sin filtro de rol (la RLS deja admin+team). |
| `pages/AdminDashboard.tsx` | `'qc'` en `AdminView`, `ADMIN_VIEWS` y `ADMIN_MOBILE_NAV`; `{activeView === 'qc' && <QcPanel />}` con import lazy. |
| `locales/{es,en,ro,id}.json` | §4. |

Árbol de componentes:
```
EmpleadosDashboard ─ PortalHeader(onMenu) ─ EmployeeSideMenu → /empleados/qc
EmpleadosQC ─ PortalHeader(onMenu) + EmployeeSideMenu
           ├─ InspectionCard[]
           └─ QcInspectionForm (modal)
EmpleadosQCInspection ─ PortalHeader + tabs
           ├─ plan:    QcPlan → QcDefectForm (pin) / QcDefectSheet (tap pin)
           ├─ rooms:   QcRooms → QcDefectForm (ítem ✗)
           ├─ defects: QcDefectList → QcDefectSheet
           └─ QcSignaturePad (modal)
AdminDashboard(view=qc) ─ QcPanel ─ QcAdminInspectionModal
           ├─ QcPlan(readOnly) · QcDefectList · QcDefectSheet
           └─ lib/qcReport → downloadPdfFromHtml / printHtml
```

## 3. UI y reglas

- Mobile-first (`max-w-md mx-auto` en el portal empleados) con los tokens de la casa: `bg-almond`, `text-primary`, micro-labels `text-[11px] font-black uppercase tracking-widest text-primary/40` e inputs `bg-gray-50 border-gray-200 rounded-2xl`.
- Modales: overlay con clase `bg-black/…` (para `modalScrollLock`), X con `aria-label` y `useEscapeKey`; a pantalla completa en 390 px.
- Botones async: `AsyncButton` (su `onClick` devuelve la promesa).
- Colores de estado: open/reopened rojo, in_progress ámbar, fixed azul, verified verde, closed gris, disputed morado. Prioridad: chip safety rojo con icono `warning`.
- Gating en front: el botón verificar/cerrar solo aparece si `isInspector || isStaff`. Igualmente decide el trigger.
- No se toca la web pública.

## 4. Claves i18n (las 4 a mano: es, en, ro, id)

- `admin.nav.qc`, `admin.perms.qc`
- `empleados.menu.{title,home,properties,qc}`
- `empleados.qc.{title,subtitle,newInspection,noInspections,project,unit,type,date,inspector,floorPlan,uploadPlan,choosePlan,noPlan,tapToPin,rooms,addRoom,defects,plan,complete,completed,sign,clientName,signHere,clear,save,cancel,filters,all,assignee,company,wa,dueDate,photosBefore,photosAfter,addPhoto,history,note,notePrompt,title_,description,category,subcategory,priority,room,created,count_open,count_fixed,count_verified}`
- `empleados.qc.type.{pre_delivery,handover,reinspection,warranty}`
- `empleados.qc.status.{open,in_progress,fixed,verified,closed,reopened,disputed}`, en id: Terbuka · Dikerjakan · Selesai diperbaiki · Terverifikasi · Ditutup · Dibuka kembali · Disanggah
- `empleados.qc.action.{start,fixed,verify,close,reopen,dispute,resolveOpen,resolveClose}`
- `empleados.qc.priority.{safety,high,normal,cosmetic}`, en id: Keselamatan · Tinggi · Normal · Kosmetik
- `empleados.qc.cat.{crack,tile,silicone,leak,damp,doorWindow,electrical,plumbing,hotWater,noise,smell,ac,pool,roofDrain,kitchenSet,cleaning,safety,other}` (los chips de §4 del research)
- `empleados.qc.roomType.{all,bathroom,kitchen,mep,pool,exterior}`
- `empleados.qc.check.<itemKey>`: unos 30 ítems de §4 (p. ej. `wallsCracks`, `paintTouchups`, `tileHollow`, `doorsClose`, `socketsWork`, `acCools`, `siliconeContinuous`, `floorSlope`, `screenNoLeak`, `hotWaterAll`, `wcFlush`, `extractorNoSmell`, `cabinetsAligned`, `sinkHotCold`, `appliancesWork`, `circuitsLabelled`, `rcdTest`, `tapPressure`, `waterHammer`, `drainSmell`, `poolPump`, `poolLightsRcd`, `poolLevel`, `roofRecheckRain`, `terraceNoPonding`, `gutters`, `renderCracks`, `railingsFirm`)
- `empleados.qc.tpl.{silicone,lampTilted,repaint}`, las plantillas rápidas
- `empleados.qc.err.{generic,afterPhoto,inspectorOnly,disputeAdmin,upload}`
- `admin.qc.{title,filterProject,filterStatus,print,pdfClient,pdfContractor,reportTitleClient,reportTitleContractor,summary,unassigned,generated,signature}`

Comprobación: un script node compara las claves `empleados.qc|empleados.menu|admin.qc` en los 4 archivos (que no falte ninguna y que en/ro/id no sean idénticas a es). Además, el `i18nGuard` del smoke. Hay que pedir a Iqbal que revise el bahasa (nota del research).

## 5. PDF e impresión

- Datos: `loadInspectionBundle(id)`, luego `signQcPaths` sobre todas las fotos, el plano y la firma (3600 s). `downloadPdfFromHtml` ya convierte las URLs firmadas en data URL.
- **Cliente** (`mode:'client'`):
  - Portada: proyecto, unidad, tipo, fecha, inspector y resumen por estado.
  - Plano con pins numerados (imagen `position:relative` y pins absolutos).
  - Secciones **por estancia**. Cada defecto: n.º, título, categoría, prioridad, estado, descripción, fotos antes/después a 150 px.
  - Firma del cliente al final si existe.
  - Sin datos del contratista (ni WA ni empresa).
- **Contratista** (`mode:'contractor'`):
  - Agrupado **por asignado** (nombre + empresa + WA; "Sin asignar" al final).
  - Solo estados distintos de closed/verified.
  - Columnas: n.º, estancia, título, prioridad, fecha límite, foto antes.
  - Orden por prioridad y luego fecha límite.
- CSS: A4, `page-break-inside:avoid` en cada defecto y `page-break-before` por grupo.
- Nombre del archivo: `QC-<unidad>-<fecha>-<cliente|contratista>.pdf`.
- **Imprimir** = `printHtml(html)` con el mismo HTML del modo cliente.
- El idioma del PDF es el de la UI del admin (`t` en el builder).

## 6. Plan de pruebas

Todo con `timeout` y `nice -n 15`, un build cada vez y nunca `cd X && …`.

1. **Unitario**: `timeout 300 nice -n 15 npx --prefix <repo> playwright test tests/qc.spec.ts --project=chromium-desktop` (con `-c`/cwd según `playwright.config`).
2. **Tipos y build**: `timeout 600 nice -n 15 npm --prefix <repo> run build`, y después `git -C <repo> checkout -- lib/version.ts public/version.json`.
3. **SQL** (paso con OK, después de aplicar la migración): `supabase/checks/qc_rls.sql` en `begin; … rollback;` vía `sq.sh rw`. Para hacerse pasar por usuario: `set local role authenticated; select set_config('request.jwt.claims', json_build_object('sub',<uid>,'email',<synthetic>,'app_metadata',json_build_object('real_email',<real>))::text, true);`.
   - Sin `qc`: `select count(*) from qc_inspections` = 0 y el insert falla por RLS.
   - Con `qc`: el insert de inspección y defecto funciona; `qc_events` tiene 'created'.
   - `update status='fixed'` sin foto de después → error `after photo required`.
   - Otro empleado con `qc` que no es el inspector → `verified` falla.
   - El inspector, tras insertar la foto de después: fixed → verified → closed funciona y hay 3 eventos 'status'.
   - Transición inválida open → closed → error.
   - `anon` → permission denied.
   - Storage: un insert en `qc-photos/qc/…` como empleado sin `qc` falla.
4. **Cuentas de smoke** (paso con OK, BD de producción): dos empleados de test sin horario (no generan avisos de retraso) y sin `check_in`:
   - `smoke.qc@unrealstudiobali.com`: `permissions {"qc":true,"check_in":false,"request_vacation":false}`, idioma `id`.
   - `smoke.noqc@…`: `{"check_in":false,"request_vacation":false}`.
   - Se crean con `admin_save_employee`. Credenciales en `~/.config/qc_smoke.env` (600, nunca impresas).
   - Riesgo: hay que comprobar que los crons de fichajes (`daily_attendance_report.py`, `attendance_report.py`) no los listen. Si los listan, añadir `smoke.%` a su filtro de demo.
5. **Smoke E2E**: `~/jobs/smoke/qc-check.js` (estilo `fin-check.js`), lanzado igual que `run.sh` (docker playwright v1.49.1, `--network host`, vite preview `PORT=4190`). Escribe de verdad en las tablas QC, que son nuevas y aisladas; los envíos (`functions/v1/(send-|notify)`) se bloquean con route.
   - a. **Sin permiso** (390 px): login `/empleados` → dashboard → abrir el menú si existe → no hay `[data-testid=menu-qc]`; ir a `/empleados/qc` → redirige a `/empleados/dashboard`.
   - b. **Con permiso** (390 px): menú → `menu-qc` → lista.
     - Nueva inspección: primer proyecto, unidad `SMOKE-<ts>`, tipo pre_delivery → guardar → detalle.
     - Pestaña plano: `setInputFiles` de `/smoke/fixtures/qc-plan.png` → aparece la img.
     - Click en (30 %, 40 %) → `QcDefectForm` con pin → título `SMOKE defect`, chip de categoría, prioridad high, `setInputFiles` de la foto antes (`/smoke/fixtures/qc-photo.jpg`) → guardar → 1 pin visible.
     - Pestaña defectos: 1 fila → abrir sheet → Dikerjakan → "Selesai diperbaiki" (pide foto, `setInputFiles` de la foto después) → estado fixed → Terverifikasi (el smoke es el inspector) → historial ≥ 3.
     - Pestaña estancias: ✗ en un ítem → el formulario se abre pre-rellenado → cerrar con X → se cierra.
     - Firma: trazo con `page.mouse` en el canvas → guardar → `signed_at` visible.
   - c. **Admin** (1440 y 390 px, `admin_smoke.env`): `/admin?view=qc` → fila `SMOKE-…` → filtrar por proyecto → abrir modal.
     - "PDF cliente": `page.waitForEvent('download')`, el nombre acaba en `.pdf` y pesa > 20 KB. Lo mismo con "PDF contratista".
     - El botón Imprimir existe (no se dispara: `addInitScript` deja `print` como no-op).
     - Cerrar con X.
   - d. Falla si hay `pageerror`, console error, HTTP ≥ 400 (salvo el 400 esperado del check sin permiso), un modal sin X o scroll horizontal. Capturas en `OUT` de cada pantalla.
   - e. **Limpieza**: `~/jobs/smoke/qc-cleanup.sh` (service key) borra `qc_inspections where unit_label like 'SMOKE-%'` (cascade) y los objetos `qc-photos/qc/<esos ids>/…`. Se ejecuta siempre (trap).
6. **Regresión**: `PORT=4190 bash ~/jobs/smoke/run.sh`, que debe dar PASS (es el candado de deploy, aunque aquí no se despliega). Opcional: añadir `/empleados/qc` a las rutas de `responsive-audit.js`.
7. **Revisión visual**: miro yo las capturas a 390 y 1440 px con la checklist de `~/jobs/smoke/CHECKLIST.md` (alineación, sin cortes, modales a pantalla completa en móvil).

## 7. Orden de trabajo

1. `lib/qc.ts` + `tests/qc.spec.ts` (RED → GREEN).
2. Migración + `qc_rls.sql` → **OK** → aplicar y verificar.
3. Permiso, `PortalHeader.onMenu`, `EmployeeSideMenu`, rutas y `useEmployeeGate`.
4. Pantallas de empleado: lista → formulario → detalle (plano, estancias, defectos) → sheet → firma.
5. Admin: panel + modal + `qcReport` (PDF/print).
6. Locales (4) + script de claves.
7. Build → unitario → cuentas smoke (**OK**) → `qc-check.js` → `run.sh` → revisión de capturas.
8. Commit en `feat/qc-module` (conventional commits). Sin push y sin deploy.

---
## Notas de implementación (29-nov)
- **Añadido a la migración:** `qc_projects_list()` (id, name, floor_plans) con `can_qc()`. `staff_projects_list` da `forbidden` a un empleado que solo tiene `qc`, así que el selector de proyectos no habría funcionado.
- Categoría extra `other` (19 chips): es el default de `qc_defects.category`.
- Componentes extra pequeños: `components/qc/QcModal.tsx` (modal con X/Escape/overlay) y `components/qc/useQcBundle.ts` (carga + firma de fotos, compartido empleado/admin).
- Iconos del subset de Material Symbols ya cargado (`rule` en vez de `fact_check`) para no tocar `index.html`.
- `supabase/checks/qc_rls.sql` crea sus propios empleados de prueba dentro de `begin…rollback`; no necesita las cuentas smoke.

## 29-nov (2ª tanda): revisión + aplicación
- Arreglados los hallazgos high/medium de las dos revisiones (commit 8277dc3): guardias de inspección/defecto en BD, `qc_check_set`, foto de después nueva tras reabrir, revokes explícitos (anon), rutas de foto verificadas, estados de carga/errores en el front, Escape solo cierra el modal de arriba.
- Migración aplicada en producción 29-nov (Management API, dentro de begin/commit; antes, dry-run con begin…rollback). `supabase/checks/qc_rls.sql` → OK en vivo.
- Smoke: `PORT=4193 bash ~/jobs/smoke/qc-module-check.sh` (dist ya construido; limpia SMOKE-QC-*). Sin cuentas nuevas: demo.equipo para el caso sin permiso, admin smoke (staff) para el flujo. Capturas en `~/jobs/smoke/qc-shots/`.
