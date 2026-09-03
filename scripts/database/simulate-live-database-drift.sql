-- Reproduce, on a local database, the state a live one has already accumulated
-- when `supabase test db` runs against it. The deployed `reconcile-provider-v1`
-- cron probes Instantly every fifteen minutes and, with no configured key,
-- records the global connection as disconnected; with a key it also records the
-- provider objects it reconciled. The pgTAP suites must pass with or without
-- this state, so it is not a migration, not a seed, and not part of the default
-- test path. Run it by hand against the local database only:
--
--   pnpm db:reset
--   psql '<local owner URL on 127.0.0.1:54322>' -v ON_ERROR_STOP=1 \
--     -f scripts/database/simulate-live-database-drift.sql
--   pnpm db:test
--
-- Then `pnpm db:reset && pnpm db:test` again: both directions must pass.

begin;

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;

select private.record_provider_connection_probe(
  'instantly',
  'disconnected',
  'provider_not_configured'
);

-- With a configured key the same run also claims a provider effect, and an
-- effect outlives the run that recorded it.
select *
from private.claim_provider_effect(
  'provider_effect:instantly',
  'v1|order_domain|7b1c4d2e-9f30-4a51-8c62-1d0e5a7b39c4',
  'v1|order_domain|7b1c4d2e-9f30-4a51-8c62-1d0e5a7b39c4',
  300
);

reset role;
set local role provena_migrator;

-- A configured key also leaves the objects the reconciliation matched. The
-- internal id is deliberately not a row in `app.sending_domains`: the column
-- carries no foreign key, and the point is only that the mapping exists.
insert into app.provider_object_mappings (
  provider_connection_id, object_type, internal_type, internal_id,
  external_id, metadata_json, first_seen_at, last_synced_at
)
select
  connection_row.id,
  'dfy_domain',
  'sending_domain',
  '00000000-0000-4000-8000-00000000df01'::uuid,
  'livedriftcareers.example',
  '{}'::jsonb,
  pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp()
from app.provider_connections as connection_row
where connection_row.provider = 'instantly'
  and connection_row.scope_type = 'global'
  and connection_row.scope_key = 'global'
on conflict do nothing;

reset role;

-- The membership was only a way to call the worker's function as the worker.
-- Leaving it granted would change the privilege baseline that
-- `02_foundations_privileges` asserts, so this script leaves behind data drift
-- and nothing else.
revoke provena_worker from postgres;

commit;
