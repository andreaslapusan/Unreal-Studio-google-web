-- undo of 20270101222500: back to profiles.role only
alter policy att_storage_admin on storage.objects using (((bucket_id = 'attendance'::text) AND (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = 'admin'::text))))));
alter policy team_members_read on public.team_members using (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = ANY (ARRAY['admin'::text, 'team'::text])))))));
alter policy att_admin_select on public.attendance using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = 'admin'::text)))));
alter policy emp_admin_all on public.employees using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = 'admin'::text))))) with check ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = 'admin'::text)))));
alter policy ev_delete on public.employee_vacations using ((((employee_email = app_email()) AND (status = 'pendiente'::text)) OR (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = ANY (ARRAY['admin'::text, 'team'::text])))))));
alter policy ev_select on public.employee_vacations using (((employee_email = app_email()) OR (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = ANY (ARRAY['admin'::text, 'team'::text])))))));
alter policy ev_update_admin on public.employee_vacations using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = ANY (ARRAY['admin'::text, 'team'::text])))))) with check ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.role = ANY (ARRAY['admin'::text, 'team'::text]))))));
grant execute on function public.verify_client_login(text,text,text) to authenticated;
