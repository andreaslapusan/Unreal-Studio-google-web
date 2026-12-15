#!/usr/bin/env bash
# Corre test_esign_per_signer.sql en un Postgres 16 desechable (docker) con stubs de Supabase. Nunca toca la BD real.
set -euo pipefail
D=$(cd "$(dirname "$0")" && pwd); M="$D/../../../supabase/migrations"; N=esign-sqltest-$$
docker run -d --rm --name $N -e POSTGRES_PASSWORD=x postgres:16-alpine >/dev/null
trap 'docker rm -f $N >/dev/null' EXIT
for i in $(seq 30); do docker exec $N pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done; sleep 1
P="docker exec -i $N psql -q -v ON_ERROR_STOP=1 -U postgres"
$P <<'SQL'
create role authenticated; create role anon; create role service_role;
create schema storage; create table storage.buckets(id text primary key,name text,public bool,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text); alter table storage.objects enable row level security;
create function public.app_email() returns text language sql stable as $$ select lower(nullif(current_setting('test.email',true),'')) $$;
create function public.is_admin() returns boolean language sql stable as $$ select false $$;
create table projects(id uuid primary key default gen_random_uuid(), name text);
create table clients(id uuid primary key default gen_random_uuid(), name text, email text, extra_emails text[] default '{}',
  holders jsonb, is_active bool default true, feature_overrides jsonb default '{}');
create table client_projects(id uuid primary key default gen_random_uuid(), client_id uuid references clients(id), project_id uuid,
  unit_number text, drive_folder_url text, holder_participants jsonb, is_active bool default true);
SQL
for f in 20261215120000_client_esign.sql 20261215170000_sign_docs_drive_url.sql 20261215200000_esign_per_signer.sql; do $P < "$M/$f"; done
$P < "$D/test_esign_per_signer.sql" 2>&1 | sed 's/^psql:.*NOTICE:  //'
# la bajada también tiene que aplicar
$P < "$M/20261215200000_esign_per_signer.down.sql" && echo "OK down migration applies"
