-- Audit 30-11 P0#3: pi_status (presence/home IP/devices) readable only by admins, not role 'team'.
drop policy if exists pi_read on public.pi_status;
create policy pi_read on public.pi_status for select to authenticated using (public.is_admin());
