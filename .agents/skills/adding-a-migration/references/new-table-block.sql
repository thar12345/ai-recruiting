-- Source: supabase/migrations/20260929000000_sourcing_run_lineage.sql
-- (table, constraints, comment, index and the RLS/revoke/grant/policy loop) and
-- supabase/migrations/20260927120000_company_facts.sql (several-table loop and
-- the append-only guard trigger). Trimmed. Table names here are placeholders.
--
-- Rules shown:
--   * the table lives in app, every constraint is named, foreign keys use
--     on delete restrict
--   * RLS is enabled, every role is revoked, only provena_backup may select,
--     and the only policy is the backup read policy
--   * provena_web and provena_worker never receive a table privilege. They reach
--     data through security definer doors in private.
--   * add the table to infrastructure/backups/production-classification.json

-- One table.
create table app.example_batches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  parent_id uuid not null references app.sourcing_runs (id) on delete restrict,
  batch_index integer not null check (batch_index >= 0),
  status text not null default 'claimed' check (status in ('claimed', 'persisted')),
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint example_batches_pkey primary key (id),
  constraint example_batches_parent_batch_key unique (parent_id, batch_index),
  constraint example_batches_settlement_check check (
    (status = 'claimed' and settled_at is null)
    or (status = 'persisted' and settled_at is not null)
  )
);

comment on table app.example_batches is
  'Say who writes it, who reads it, and which door fences it. Worker-only.';

create index example_batches_parent_idx
  on app.example_batches (parent_id, batch_index);

-- RLS, revoke, backup grant and backup policy for one table.
-- The role list below is the full list. provena_release_operator exists since
-- supabase/migrations/20260913160100_sending_release_capability_authority.sql.
do $tables$
declare table_name text;
begin
  foreach table_name in array array['example_batches'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- Several tables: list every name in the array. Same loop, same four statements.
--   foreach table_name in array array[
--     'company_facts', 'company_headcount_history', 'company_funding_rounds'
--   ] loop

-- Append-only table: a guard trigger function. Triggers and helpers get no grant.
create function private.guard_example_history_immutable()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  raise exception using errcode = '23514',
    message = 'Example history is append-only.';
end
$function$;

create trigger example_history_immutable
  before update or delete on app.example_history
  for each row execute function private.guard_example_history_immutable();

revoke all privileges on function private.guard_example_history_immutable()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- Additive column on an existing table: nullable or defaulted, never a rewrite.
-- alter table app.sourcing_runs
--   add column company_credits_used_milli bigint not null default 0
--     check (company_credits_used_milli >= 0);
-- comment on column app.sourcing_runs.company_credits_used_milli is '...';
