#!/usr/bin/env bash
# Self-check of 20261227200000_lead_contact_message on a throwaway Postgres (docker), never on the live database.
# before → up → up again → down: old and new form payloads, limits, grants, what an agency can read, exact undo.
set -euo pipefail
cd "$(dirname "$0")/.."
C=lead-msg-check-$$
trap 'docker rm -f "$C" >/dev/null 2>&1' EXIT
docker run -d --name "$C" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine >/dev/null
q() { docker exec -i "$C" psql -h 127.0.0.1 -U postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
for _ in $(seq 30); do q -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
fail() { echo "FAIL: $*"; exit 1; }
eq() { [ "$2" = "$3" ] || fail "$1: got [$2], want [$3]"; }

q <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create table investors (id uuid primary key);
create table listing_partners (id uuid primary key, personal_link_slug text, status text, deleted_at timestamptz);
insert into listing_partners values ('00000000-0000-0000-0000-00000000000a', 'agency-a', 'approved', null);
create table lead_attributions (
  id uuid primary key default gen_random_uuid(), contact_email text, contact_phone text, contact_name text, utm_source text,
  partner_id uuid references listing_partners(id) on delete set null, property_slug text, utm_campaign text, utm_medium text,
  event_type text default 'visit' check (event_type in ('visit','form_submit','signup','reservation','sale')),
  ghl_contact_id text, investor_id uuid references investors(id) on delete set null, user_agent text, referrer text,
  ip_country text, created_at timestamptz default now(), ip text);
grant select, insert, update on lead_attributions to anon, authenticated;
grant all on lead_attributions to service_role;
alter table lead_attributions enable row level security;
-- the caller is always agency A: what matters here is which columns it can read
create policy la_partner_read on lead_attributions for select using (partner_id = '00000000-0000-0000-0000-00000000000a');
create table hook (body jsonb); -- stands for notify_ghl_sync, which posts to_jsonb(new) to ghl-sync
create function hook() returns trigger language plpgsql security definer as $$ begin insert into hook values (to_jsonb(new)); return new; end $$;
create trigger trg_la_to_ghl after insert on lead_attributions for each row execute function hook();
SQL
UP=migrations/20261227200000_lead_contact_message.sql DOWN=migrations/20261227200000_lead_contact_message.down.sql
q < migrations/20261221000100_record_attribution_ip.sql # = the live function on 27-Dec-2026
q -c "revoke all on function record_attribution(jsonb) from public; grant execute on function record_attribution(jsonb) to anon, authenticated, service_role"

state() { q -c "select pg_get_functiondef('record_attribution(jsonb)'::regprocedure), (select proacl from pg_proc where proname='record_attribution'),
  (select relacl from pg_class where relname='lead_attributions'),
  (select string_agg(attname || coalesce(attacl::text,''), ',' order by attnum) from pg_attribute where attrelid='lead_attributions'::regclass and attnum>0 and not attisdropped)"; }
send() { q -c "set role anon" -c "select set_config('request.headers','{\"cf-connecting-ip\":\"${2:-1.1.1.1}\",\"user-agent\":\"ua\"}',false) is null" -c "select record_attribution(\$j\$$1\$j\$)->>'status'" | tail -1; }
OLD='{"event_type":"form_submit","name":"Old","email":" OLD@x.com ","phone":"1","utm_source":"lister","partner":"agency-a","property_slug":"p","utm_campaign":"c","utm_medium":"m","referrer":"r"}'
NEW='{"event_type":"form_submit","name":"New","email":"new@x.com","partner":"agency-a","message":"Motivo: ROI\nMensaje: it'"'"'s «ok»"}'
ROW="select contact_name,contact_email,contact_phone,utm_source,partner_id,property_slug,utm_campaign,utm_medium,event_type,user_agent,referrer,ip from lead_attributions where contact_name="

BEFORE=$(state)
eq "new form, old function" "$(send "$NEW")" ok
eq "message is lost before" "$(q -c "select count(*) from hook where body::text like '%Motivo%'")" 0
eq "old form, old function" "$(send "$OLD")" ok
OLDROW=$(q -c "$ROW'Old'"); q -c "truncate lead_attributions, hook"

q < $UP; q < $UP 2>/dev/null # twice: a repeated run is harmless
eq "function grants kept" "$(q -c "select proacl from pg_proc where proname='record_attribution'")" "{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}"
eq "old form, new function" "$(send "$OLD")" ok
eq "old form: same row" "$(q -c "$ROW'Old'")" "$OLDROW"
eq "old form: null message" "$(q -c "select contact_message is null from lead_attributions")" t
eq "new form, new function" "$(send "$NEW")" ok
WANT=$'Motivo: ROI\nMensaje: it\'s «ok»'
eq "message stored" "$(q -c "select contact_message from lead_attributions where contact_name='New'")" "$WANT"
eq "message reaches the CRM step" "$(q -c "select body->>'contact_message' from hook where body->>'contact_name'='New'")" "$WANT"
LONG=$(printf 'ñ%.0s' $(seq 5000))
eq "long message accepted" "$(send "{\"event_type\":\"form_submit\",\"name\":\"Long\",\"message\":\"$LONG\"}" 2.2.2.2)" ok
eq "long message cut" "$(q -c "select length(contact_message) from lead_attributions where contact_name='Long'")" 4000
eq "blank message is null" "$(send '{"event_type":"form_submit","name":"Blank","message":"  "}' 2.2.2.2; q -c "select contact_message is null from lead_attributions where contact_name='Blank'")" $'ok\nt'
eq "unknown event" "$(send '{"event_type":"sale"}')" invalid
for _ in 1 2 3 4; do send "$NEW" >/dev/null; done
eq "5 per email and hour" "$(send "$NEW" 3.3.3.3)" rate_limited
q -c "insert into lead_attributions (ip) select '4.4.4.4' from generate_series(1,30)"
eq "30 per address in 10 minutes" "$(send '{"event_type":"visit"}' 4.4.4.4)" rate_limited

eq "agency still reads its leads" "$(q -c "set role authenticated" -c "select count(id), count(contact_email) from lead_attributions where contact_name='New'")" "5|5"
eq "every earlier column readable" "$(q -c "select string_agg(attname, ',') from pg_attribute where attrelid='lead_attributions'::regclass and attnum>0 and not attisdropped and not has_column_privilege('authenticated', attrelid, attnum, 'select')")" contact_message
q -c "set role authenticated" -c "select contact_message from lead_attributions" >/dev/null 2>&1 && fail "an agency can read the message"
eq "service_role reads the message" "$(q -c "set role service_role" -c "select count(contact_message) from lead_attributions where contact_name='New'")" 5

q < $DOWN
eq "undo leaves everything as before" "$(state)" "$BEFORE"
eq "new form after the undo" "$(send '{"event_type":"form_submit","name":"Undo","message":"x"}' 5.5.5.5)" ok
echo "lead_contact_message self-check PASS"
