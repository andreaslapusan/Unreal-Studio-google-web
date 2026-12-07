-- 6-dic: cuota diaria de Resend agotada → envíos fallidos sin rastro. Cada edge function que
-- manda email registra aquí cada intento (ver functions/_shared/outbox.ts). Lo lee el cron
-- ~/jobs/tools/email_delivery_check.py (alerta de fallos) y sirve para reenvíos.
create table if not exists public.email_outbox (
  id bigint generated always as identity primary key,
  kind text not null,               -- notify-report | agency-hub:<action> | payment-reminders | send-client-email | send-magic-link | send-password-reset
  to_email text not null,
  subject text,
  status text not null check (status in ('sent','failed','resent')),
  error text,
  meta jsonb,
  created_at timestamptz not null default now()
);
create index if not exists email_outbox_failed_idx on public.email_outbox (created_at) where status = 'failed';
alter table public.email_outbox enable row level security;   -- sin políticas: solo service_role
grant select, insert, update on public.email_outbox to service_role;
