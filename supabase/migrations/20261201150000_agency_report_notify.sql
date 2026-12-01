-- Andreas 1-dic (TG17473): agencias reciben el reporte de obra por email al subirse (Ajustes → Notificaciones, ON por defecto).
alter table public.listing_partners add column if not exists notify_reports boolean not null default true;

-- la agencia puede cambiar su propio interruptor (resto de columnas sigue protegido)
create or replace function public.protect_partner_privileged_cols()
returns trigger language plpgsql as $function$
declare
  allowed text[] := array['logo_url','phone','whatsapp','manager_name','agency_name','website','country','notify_reports'];
begin
  if current_user = 'authenticated' and coalesce(public."current_role"(), '') <> 'admin' then
    if (to_jsonb(new) - allowed) is distinct from (to_jsonb(old) - allowed) then
      raise exception 'not_allowed: an agency can only change its name, manager, phone, WhatsApp, website, country, logo and notifications' using errcode = '42501';
    end if;
    if coalesce(trim(new.agency_name), '') = '' then raise exception 'agency_name_required' using errcode = '22023'; end if;
  end if;
  return new;
end;
$function$;

-- idempotencia: un envío por reporte (ruta del PDF) y agencia
create table if not exists public.agency_report_sends (
  report_path text not null,
  partner_id uuid not null references public.listing_partners(id) on delete cascade,
  project_id uuid not null,
  sent_at timestamptz not null default now(),
  primary key (report_path, partner_id)
);
alter table public.agency_report_sends enable row level security;
grant select, insert, update, delete on public.agency_report_sends to service_role;

-- disparador: cada reporte nuevo fijado en el proyecto (RPC del equipo o admin) → agency-hub action report
create or replace function public.trg_project_report_agencies()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.construction_update_url, '') <> '' and new.construction_update_url is distinct from old.construction_update_url then
    perform agency_hub_post(jsonb_build_object('action', 'report', 'project_id', new.id));
  end if;
  return new;
end;
$$;
drop trigger if exists trg_project_report_agencies on public.projects;
create trigger trg_project_report_agencies after update of construction_update_url on public.projects
  for each row execute function public.trg_project_report_agencies();

-- destinatarios de un reporte: misma visibilidad que el portal (agency_projects_list) pero para cada agencia,
-- solo aprobadas/no borradas/no suspendidas/no demo/con el aviso ON y sin envío previo de ese reporte
create or replace function public.agency_report_recipients(p_project uuid)
returns table(partner_id uuid, email text, lang text, market text, agency_name text, manager_name text)
language sql stable security definer set search_path = public as $$
  select lp.id, lp.email, lp.lang, lp.market, lp.agency_name, lp.manager_name
    from projects p
    join listing_partners lp on lp.status = 'approved' and lp.deleted_at is null and lp.suspended_at is null
                            and not coalesce(lp.is_demo, false) and lp.notify_reports and coalesce(lp.email, '') <> ''
   where p.id = p_project
     and coalesce(p.is_hidden, false) = false and coalesce(p.visibility_status, '') <> 'sold_out'
     and coalesce(p.construction_update_url, '') <> ''
     and coalesce((select a.is_active from agency_project_access a where a.partner_id = lp.id and a.project_id = p.id),
                  public.agency_project_ok(p.name))
     and not exists (select 1 from agency_report_sends s where s.report_path = p.construction_update_url and s.partner_id = lp.id);
$$;
revoke all on function public.agency_report_recipients(uuid) from public, anon, authenticated;
grant execute on function public.agency_report_recipients(uuid) to service_role;
revoke all on function public.trg_project_report_agencies() from public, anon, authenticated;
