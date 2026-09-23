#!/usr/bin/env bash
# Private migration rehearsal rig for the Slack build. Replays every migration
# under supabase/migrations/ of the given worktree into a throwaway Postgres
# container (never the shared local stack), then runs the pgTAP suites with
# prove so a plan/results mismatch fails. Usage:
#   rehearse.sh up            # start the container and bootstrap
#   rehearse.sh replay <dir>  # apply <dir>/supabase/migrations/*.sql in order
#   rehearse.sh test <dir> [suite-glob]   # run pgTAP suites
#   rehearse.sh down
set -euo pipefail
NAME=provena-slack-rig
PORT=55832
IMAGE=public.ecr.aws/supabase/postgres:17.6.1.159
export PGPASSWORD=postgres
PSQL="psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -d postgres -X -q"

wait_ready() {
  local ok=0
  for _ in $(seq 1 120); do
    if $PSQL -U postgres -c 'select 1' >/dev/null 2>&1; then ok=$((ok+1)); else ok=0; fi
    if [ "$ok" -ge 5 ]; then return 0; fi
    sleep 1
  done
  echo "rig not ready" >&2; return 1
}

case "${1:-}" in
  up)
    docker rm -f $NAME >/dev/null 2>&1 || true
    docker run -d --name $NAME -e POSTGRES_PASSWORD=postgres -e POSTGRES_HOST_AUTH_METHOD=trust -p $PORT:5432 $IMAGE >/dev/null
    wait_ready
    # Storage stub: the image ships the schema without the Storage service's
    # tables. Owned by supabase_admin, then handed to postgres.
    $PSQL -U supabase_admin <<'SQL'
create table if not exists storage.buckets (
  id text primary key, name text not null unique, owner uuid, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now(),
  avif_autodetection boolean default false, owner_id text
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text,
  owner uuid, owner_id text, metadata jsonb, path_tokens text[] generated always as (string_to_array(name, '/')) stored,
  version text, user_metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now()
);
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
create or replace function storage.reject_direct_delete() returns trigger language plpgsql as $$
begin raise exception 'Direct deletion from storage tables is not allowed.' using errcode = '42501'; end $$;
drop trigger if exists objects_delete_guard on storage.objects;
create trigger objects_delete_guard before delete on storage.objects for each statement execute function storage.reject_direct_delete();
alter table storage.buckets owner to postgres;
alter table storage.objects owner to postgres;
alter function storage.reject_direct_delete() owner to postgres;
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
alter schema supabase_migrations owner to postgres;
alter table supabase_migrations.schema_migrations owner to postgres;
create extension if not exists pgtap with schema extensions;
SQL
    echo "rig up on $PORT"
    ;;
  replay)
    DIR="${2:?worktree dir}"
    for f in "$DIR"/supabase/migrations/*.sql; do
      v=$(basename "$f" | cut -d_ -f1)
      n=$(basename "$f" .sql | cut -d_ -f2-)
      $PSQL -1 -U postgres -f "$f" >/dev/null || { echo "FAILED at $(basename "$f")" >&2; exit 1; }
      $PSQL -U postgres -c "insert into supabase_migrations.schema_migrations(version,name) values ('$v','$n') on conflict do nothing" >/dev/null
    done
    echo "replayed $(ls "$DIR"/supabase/migrations/*.sql | wc -l | tr -d ' ') migrations"
    ;;
  test)
    DIR="${2:?worktree dir}"; GLOB="${3:-*.test.sql}"
    cd "$DIR/supabase/tests"
    PGOPTIONS='-c search_path=public,extensions' prove --ext .sql --exec "env PGPASSWORD=postgres PGOPTIONS=-csearch_path=public,extensions psql -h 127.0.0.1 -p $PORT -U postgres -d postgres -X -q -tA -v ON_ERROR_STOP=0 -f" $GLOB
    ;;
  down)
    docker rm -f $NAME >/dev/null 2>&1 || true; echo "rig down";;
  *) echo "usage: rehearse.sh up|replay <dir>|test <dir> [glob]|down" >&2; exit 2;;
esac
