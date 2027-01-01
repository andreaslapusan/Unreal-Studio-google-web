-- 1-Jan-2027 TG26890: these rules looked only at profiles.role, so an admin disabled in the panel still read staff data
alter policy att_admin_select  on public.attendance         using (public.is_admin());
alter policy emp_admin_all     on public.employees          using (public.is_admin()) with check (public.is_admin());
alter policy ev_select         on public.employee_vacations using (employee_email = app_email() or public.is_admin_or_team());
alter policy ev_update_admin   on public.employee_vacations using (public.is_admin_or_team()) with check (public.is_admin_or_team());
alter policy ev_delete         on public.employee_vacations using ((employee_email = app_email() and status = 'pendiente') or public.is_admin_or_team());
alter policy team_members_read on public.team_members       using (user_id = auth.uid() or public.is_admin_or_team());
alter policy att_storage_admin on storage.objects           using (bucket_id = 'attendance' and public.is_admin());
-- any logged-in account could guess client passwords with it; the website does not call it
revoke execute on function public.verify_client_login(text,text,text) from authenticated, public;
