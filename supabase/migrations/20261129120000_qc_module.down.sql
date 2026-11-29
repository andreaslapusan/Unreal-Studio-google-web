-- Revierte 20261129120000_qc_module.sql. El bucket qc-photos solo se borra si está vacío (vaciarlo antes a mano).
drop policy if exists qc_photos_read   on storage.objects;
drop policy if exists qc_photos_insert on storage.objects;
drop policy if exists qc_photos_delete on storage.objects;
-- El bucket qc-photos se deja: vaciarlo y borrarlo a mano desde Storage (la API de storage no permite borrarlo por SQL).

drop trigger if exists qc_defect_guard   on public.qc_defects;
drop trigger if exists qc_defect_created on public.qc_defects;
drop trigger if exists qc_insp_touch     on public.qc_inspections;
drop trigger if exists qc_insp_guard     on public.qc_inspections;

drop table if exists public.qc_events;
drop table if exists public.qc_photos;
drop table if exists public.qc_defects;
drop table if exists public.qc_inspections;

drop function if exists public.qc_defect_guard();
drop function if exists public.qc_defect_created();
drop function if exists public.qc_touch();
drop function if exists public.qc_insp_guard();
drop function if exists public.qc_check_set(uuid, text, text);
drop function if exists public.qc_projects_list();
drop function if exists public.qc_my_employee_id();
drop function if exists public.can_qc();
