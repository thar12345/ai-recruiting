-- PRO-672. Autonomous sourcing searches only companies smaller than the client or growing more slowly. The
-- client's own stage is data a Member can enter, every target company and every found person's current
-- employer is compared with it by one rule that PostgreSQL and TypeScript run over the same vectors, a Role
-- runs no cycle while the client's stage is unknown, a pin brings a company back, and a cluster of rejects as
-- too strong takes a company off a Role's list. The doors a deployed build calls keep their names and read
-- the new code as the nearest one that build knows.
begin;
select plan(259);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261127011544'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor because the change is additive');

create temporary table stage_doors (signature text primary key, runtime_role text) on commit drop;
insert into stage_doors (signature, runtime_role) values
  ('private.claim_autonomous_sourcing_stage_lookups(uuid, text)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_stage_lookup(uuid, uuid, text, text)', 'provena_worker'),
  ('private.begin_client_company_stage_lookup(uuid, text)', 'provena_worker'),
  ('private.admit_autonomous_sourcing_stage_crust_call(uuid, text)', 'provena_worker'),
  ('private.record_autonomous_sourcing_stage_facts(text, integer, bigint, text, date)', 'provena_worker'),
  ('private.record_autonomous_sourcing_stage_lookup(uuid, text, text, integer, bigint, text, date, integer, bigint, bigint, boolean, text)', 'provena_worker'),
  ('private.advance_autonomous_sourcing_role(uuid, uuid)', 'provena_worker'),
  ('private.advance_autonomous_sourcing_role_v2(uuid, uuid)', 'provena_worker'),
  ('private.complete_autonomous_sourcing_target_list_build(uuid, uuid)', 'provena_worker'),
  ('private.complete_autonomous_sourcing_target_list_build_v2(uuid, uuid)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text)', 'provena_worker'),
  ('private.fail_autonomous_sourcing_target_list_build_v2(uuid, uuid, text)', 'provena_worker'),
  ('private.load_client_company_stage(uuid, uuid, uuid)', 'provena_web'),
  ('private.set_client_company_stage(uuid, uuid, uuid, bigint, uuid, uuid, integer, integer, text, bigint)', 'provena_web'),
  ('private.load_autonomous_sourcing_target_list_v3(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_role(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_role_v2(uuid, uuid, uuid)', 'provena_web'),
  ('private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.request_autonomous_sourcing_cycle_v3(uuid, uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_advance(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_advance_v2(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_target_list_build_v2(uuid, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_stage_round_rank(text)', null),
  ('private.autonomous_sourcing_stage_verdict(integer, integer, text, bigint, integer, integer, text, bigint)', null),
  ('private.autonomous_sourcing_stage_needs_growth(integer, integer, integer, integer)', null),
  ('private.client_company_stage_known(uuid)', null),
  ('private.autonomous_sourcing_target_stage_verdicts(uuid)', null),
  ('private.autonomous_sourcing_profile_current_employer(jsonb)', null),
  ('private.autonomous_sourcing_employer_state(uuid, jsonb)', null),
  ('private.autonomous_sourcing_result_employer_state(uuid, uuid)', null),
  ('private.autonomous_sourcing_targets_awaiting_stage(uuid)', null),
  ('private.apply_autonomous_sourcing_company_stage(uuid)', null),
  ('private.autonomous_sourcing_company_too_strong(integer, integer, integer, integer, boolean)', null),
  ('private.autonomous_sourcing_company_too_strong_clusters(uuid, integer, integer)', null),
  ('private.autonomous_sourcing_stage_pending(uuid)', null),
  ('private.interrupt_autonomous_sourcing_stage_lookups(uuid)', null);
grant select on stage_doors to public;

select is((select pg_catalog.count(*)::integer from stage_doors as door
  where pg_catalog.to_regprocedure(door.signature) is null), 0,
  'every door and helper the change adds or renames exists');
select is((select pg_catalog.count(*)::integer
  from stage_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'each door runs only as the runtime that calls it and each helper as no role');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  cross join (values ('app.client_company_stages'), ('app.autonomous_sourcing_company_stages'),
    ('app.autonomous_sourcing_stage_lookups')) as relation(name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, relation.name, privilege.privilege_name)),
  0, 'the runtimes hold no privilege on the three new tables');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  where relation.oid in ('app.client_company_stages'::pg_catalog.regclass,
      'app.autonomous_sourcing_company_stages'::pg_catalog.regclass,
      'app.autonomous_sourcing_stage_lookups'::pg_catalog.regclass)
    and relation.relrowsecurity
    and pg_catalog.has_table_privilege('provena_backup', relation.oid, 'select')
    and exists (select 1 from pg_catalog.pg_policy as policy_row
      where policy_row.polrelid = relation.oid and policy_row.polname = 'backup_select')),
  3, 'each new table has row-level security and is read by the backup role through its policy');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosrc like '%company\_facts%'
    and proc_row.proname ~ 'stage'), 0,
  'no stage function names the company facts cache, which the market suites keep apart');

-- ---------------------------------------------------------------------------
-- The shared rule vectors, run by the SQL twin.
-- ---------------------------------------------------------------------------

create temporary table stage_vectors (v jsonb not null) on commit drop;
grant all on stage_vectors to public;
insert into stage_vectors values ($stage_vectors$
{
  "schemaVersion": 1,
  "verdicts": [
    {
      "name": "a larger company growing faster is above",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 3500,
        "growthBasisPoints": 18000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client"
    },
    {
      "name": "a larger company growing at exactly the client's rate is above",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": 4000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client"
    },
    {
      "name": "a larger company growing one basis point slower is below",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": 3999,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "a larger company shrinking is below",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 125,
        "growthBasisPoints": -2000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "a larger company growing more slowly is below",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 750,
        "growthBasisPoints": 3000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "a larger company with unknown growth is above",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 850,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client_growth_unknown"
    },
    {
      "name": "a company with the client's headcount is below",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 60,
        "growthBasisPoints": 99999,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "a smaller company is below however fast it grows",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 25,
        "growthBasisPoints": 21000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "a larger company is above when the client's growth is unknown",
      "client": {
        "headcount": 60,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": -5000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client_growth_unknown"
    },
    {
      "name": "a larger company is above when neither growth is known",
      "client": {
        "headcount": 60,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client_growth_unknown"
    },
    {
      "name": "a smaller company is below when no growth is known",
      "client": {
        "headcount": 60,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 30,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "a client that shrinks is passed by a larger company that shrinks less",
      "client": {
        "headcount": 60,
        "growthBasisPoints": -1000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": -500,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client"
    },
    {
      "name": "headcount decides before the round",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_a",
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 30,
        "growthBasisPoints": null,
        "latestRound": "series_d",
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "a later round is above when the target has no headcount",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_c",
        "fundingTotalUsd": null
      },
      "expected": "above_client_by_funding"
    },
    {
      "name": "a later round is above when the client has no headcount",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_a",
        "fundingTotalUsd": 5000000
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 1000000
      },
      "expected": "above_client_by_funding"
    },
    {
      "name": "an earlier round is below even with more funding",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_c",
        "fundingTotalUsd": 10000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_a",
        "fundingTotalUsd": 90000000
      },
      "expected": "below"
    },
    {
      "name": "the same round with more funding is above",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 74000000
      },
      "expected": "above_client_by_funding"
    },
    {
      "name": "the same round with the same funding is below",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "expected": "below"
    },
    {
      "name": "the same round with less funding is below",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 20000000
      },
      "expected": "below"
    },
    {
      "name": "an unknown round compares the funding",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_a",
        "fundingTotalUsd": 100000000
      },
      "expected": "above_client_by_funding"
    },
    {
      "name": "a round with no place in the order compares the funding",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_unknown",
        "fundingTotalUsd": 20000000
      },
      "expected": "below"
    },
    {
      "name": "a round with no place in the order and more funding is above",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "venture_round",
        "fundingTotalUsd": 90000000
      },
      "expected": "above_client_by_funding"
    },
    {
      "name": "no headcount, no round and no funding on the target is unknown",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "stage_unknown"
    },
    {
      "name": "funding on one side only is unknown",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "stage_unknown"
    },
    {
      "name": "nothing comparable is unknown",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "stage_unknown"
    },
    {
      "name": "a round on one side and funding on the other is unknown",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": 5000000
      },
      "expected": "stage_unknown"
    },
    {
      "name": "Warp: Anthropic is above",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 3500,
        "growthBasisPoints": 18000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client"
    },
    {
      "name": "Warp: Cursor with no stated growth is above",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 850,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client_growth_unknown"
    },
    {
      "name": "Warp: Cognition is above",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 350,
        "growthBasisPoints": 50000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "above_client"
    },
    {
      "name": "Warp: Vercel growing more slowly is below",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 750,
        "growthBasisPoints": 3000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "Warp: Sourcegraph shrinking is below",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 125,
        "growthBasisPoints": -2000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "Warp: Greptile is smaller",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 25,
        "growthBasisPoints": 21000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "Warp: Cline is smaller",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 25,
        "growthBasisPoints": 5000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "Warp: CodeRabbit at the client's size is below",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 60,
        "growthBasisPoints": 15000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    },
    {
      "name": "Warp: Augment Code growing more slowly is below",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": "series_b",
        "fundingTotalUsd": 73000000
      },
      "target": {
        "headcount": 90,
        "growthBasisPoints": 2000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": "below"
    }
  ],
  "clientKnown": [
    {
      "name": "a headcount is a known stage",
      "client": {
        "headcount": 60,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": true
    },
    {
      "name": "a round alone is a known stage",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": null
      },
      "expected": true
    },
    {
      "name": "a funding alone is a known stage",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": 73000000
      },
      "expected": true
    },
    {
      "name": "growth alone is not a known stage",
      "client": {
        "headcount": null,
        "growthBasisPoints": 4000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": false
    },
    {
      "name": "nothing is not a known stage",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": false
    },
    {
      "name": "a round with no place in the order is still a known stage",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_unknown",
        "fundingTotalUsd": null
      },
      "expected": true
    }
  ],
  "needsGrowth": [
    {
      "name": "a larger company with unknown growth needs growth",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": true
    },
    {
      "name": "a larger company with known growth needs none",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": 3000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": false
    },
    {
      "name": "a smaller company needs none",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 30,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": false
    },
    {
      "name": "a company the client's size needs none",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 60,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": false
    },
    {
      "name": "an unknown client growth makes any growth useless",
      "client": {
        "headcount": 60,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": false
    },
    {
      "name": "no target headcount needs none",
      "client": {
        "headcount": 60,
        "growthBasisPoints": 4000,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_c",
        "fundingTotalUsd": null
      },
      "expected": false
    },
    {
      "name": "no client headcount needs none",
      "client": {
        "headcount": null,
        "growthBasisPoints": null,
        "latestRound": "series_b",
        "fundingTotalUsd": null
      },
      "target": {
        "headcount": 100,
        "growthBasisPoints": null,
        "latestRound": null,
        "fundingTotalUsd": null
      },
      "expected": false
    }
  ],
  "rounds": [
    {
      "round": "pre_seed",
      "rank": 0
    },
    {
      "round": "angel",
      "rank": 1
    },
    {
      "round": "seed",
      "rank": 2
    },
    {
      "round": "series_a",
      "rank": 3
    },
    {
      "round": "series_b",
      "rank": 4
    },
    {
      "round": "series_c",
      "rank": 5
    },
    {
      "round": "series_d",
      "rank": 6
    },
    {
      "round": "series_e",
      "rank": 7
    },
    {
      "round": "series_f",
      "rank": 8
    },
    {
      "round": "series_g",
      "rank": 9
    },
    {
      "round": "series_h",
      "rank": 10
    },
    {
      "round": "series_i",
      "rank": 11
    },
    {
      "round": "series_j",
      "rank": 12
    },
    {
      "round": "series_unknown",
      "rank": null
    },
    {
      "round": "venture_round",
      "rank": null
    },
    {
      "round": "private_equity",
      "rank": null
    },
    {
      "round": "ipo",
      "rank": null
    },
    {
      "round": "grant",
      "rank": null
    },
    {
      "round": "Series_B",
      "rank": null
    },
    {
      "round": "",
      "rank": null
    },
    {
      "round": null,
      "rank": null
    }
  ]
}
$stage_vectors$::jsonb);

-- The rule helpers are granted to no runtime, so the vectors are read as their owner.
grant select on stage_vectors to provena_migrator;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer
  from stage_vectors, pg_catalog.jsonb_to_recordset(v -> 'verdicts') as vector(name text,
    client jsonb, target jsonb, expected text)
  where private.autonomous_sourcing_stage_verdict(
      (vector.client ->> 'headcount')::integer, (vector.client ->> 'growthBasisPoints')::integer,
      vector.client ->> 'latestRound', (vector.client ->> 'fundingTotalUsd')::bigint,
      (vector.target ->> 'headcount')::integer, (vector.target ->> 'growthBasisPoints')::integer,
      vector.target ->> 'latestRound', (vector.target ->> 'fundingTotalUsd')::bigint)
    is distinct from vector.expected), 0,
  'SQL reads every shared verdict vector as TypeScript does');
select is((select pg_catalog.jsonb_array_length(v -> 'verdicts') from stage_vectors),
  35, 'there are 35 shared verdict vectors');
select is((select pg_catalog.count(*)::integer
  from stage_vectors, pg_catalog.jsonb_to_recordset(v -> 'needsGrowth') as vector(name text,
    client jsonb, target jsonb, expected boolean)
  where private.autonomous_sourcing_stage_needs_growth(
      (vector.client ->> 'headcount')::integer, (vector.client ->> 'growthBasisPoints')::integer,
      (vector.target ->> 'headcount')::integer, (vector.target ->> 'growthBasisPoints')::integer)
    is distinct from vector.expected), 0,
  'SQL reads every shared growth vector as TypeScript does');
select is((select pg_catalog.count(*)::integer
  from stage_vectors, pg_catalog.jsonb_to_recordset(v -> 'rounds') as vector(round text, rank integer)
  where private.autonomous_sourcing_stage_round_rank(vector.round)
    is distinct from vector.rank), 0,
  'SQL ranks every shared round as TypeScript does');
select is((select pg_catalog.count(*)::integer
  from stage_vectors, pg_catalog.jsonb_to_recordset(v -> 'clientKnown') as vector(name text,
    client jsonb, expected boolean)
  where ((vector.client ->> 'headcount') is not null or (vector.client ->> 'latestRound') is not null
      or (vector.client ->> 'fundingTotalUsd') is not null)
    is distinct from vector.expected), 0,
  'the known-stage rule of SQL, a headcount or a round or a funding, agrees with every shared vector');
reset role;

-- ---------------------------------------------------------------------------
-- Fixtures: ids 357xxxx. Members 11 and 12, Companies 21 (a known client) and 22 (none),
-- and a Role n has id 357(n*100).
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000035701'),
  ('00000000-0000-4000-8000-000000035702');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000357' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000357' || pg_catalog.lpad((p_n - 10)::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer) to public;

create function pg_temp.q(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.x(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
create function pg_temp.trap(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text; violated text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      outcome := 'ok';
    when others then
      get stacked diagnostics violated = constraint_name;
      outcome := coalesce(nullif(violated, ''), sqlstate);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;
create function pg_temp.as_role(p_role text, p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
grant execute on function pg_temp.as_role(text, text) to public;
create function pg_temp.void(anyelement) returns void language sql as 'select';
grant execute on function pg_temp.void(anyelement) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(11), 'stage-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(12), 'stage-revoked@example.test', 'Revoked Member', 'revoked',
   pg_catalog.now());
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Warp Client', 'stage-warp', 'warp.example.test', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Unstaged Client', 'stage-unstaged', 'unstaged.example.test', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Switch Client', 'stage-switch', 'switch.example.test', pg_temp.tid(11));
-- The Warp Role's client: 60 people growing 40%, a Series B with 73M raised.
insert into app.client_company_stages (company_id, headcount, growth_basis_points, latest_round,
  funding_total_usd, source, observed_at)
values (pg_temp.tid(21), 60, 4000, 'series_b', 73000000, 'provider', pg_catalog.now());
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22)), (pg_temp.tid(43), pg_temp.tid(23));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'stage-fixture-1', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'stage-fixture-2', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(53), pg_temp.tid(43), 1, 'human_edit', 1, 'stage-fixture-3', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);
update app.company_brains set current_version_id = pg_temp.tid(53) where id = pg_temp.tid(43);

-- A switched-on Role with an approved Role Brain that lists the given target companies.
create function pg_temp.mk_role(p_n integer, p_company integer, p_targets text[],
  p_switched_on boolean default true)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Stage Role ' || p_n::text, 'active',
    'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1, 'stage-role-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  values
    (new_version_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0,
      'human_authored', pg_temp.tid(11)),
    (new_version_id, 'must_have:2', 'must_have', 'Has led a team of engineers', 1,
      'human_authored', pg_temp.tid(11)),
    (new_version_id, 'anti_pattern:1', 'anti_pattern', 'Hops jobs every year', 0,
      'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  if p_switched_on then
    insert into app.autonomous_sourcing_settings (role_id, enabled,
      enabled_changed_by_member_id, enabled_changed_at)
    values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
  end if;
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer, text[], boolean) to public;

-- Roles: 1 the Warp Role and its pins, 2 a client with no stage, 3 the employers of found people, 4 the
-- rejects, 5 the paid lookups, 6 the first start since the switch, 7 and 8 switch-on builds for a client with no stage.
select pg_temp.mk_role(1, 21, array['Anthropic', 'Cursor', 'Cognition', 'Sourcegraph', 'Greptile',
  'CodeRabbit', 'Augment Code', 'Held Co']);
select pg_temp.mk_role(2, 22, array['Aurora Pay']);
select pg_temp.mk_role(3, 21, array['Aurora Pay']);
select pg_temp.mk_role(4, 21, array['Reject Co A', 'Reject Co B']);
select pg_temp.mk_role(5, 21, array['Lookup Co A', 'Lookup Co B', 'Lookup Co C', 'Lookup Co D',
  'Lookup Co E', 'Lookup Co F']);
select pg_temp.mk_role(6, 21, array['Start Co']);
select pg_temp.mk_role(7, 23, array['Switch Co'], false);
select pg_temp.mk_role(8, 23, array['Switch Co B'], false);
reset role;

-- ---------------------------------------------------------------------------
-- Calls, as the runtimes make them.
-- ---------------------------------------------------------------------------

create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on cycle_tokens to public;
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select entry.claim_token from pg_temp.cycle_tokens as entry where entry.cycle_id = p_cycle
$function$;
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.tgn(p_role integer, p_name text) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.id::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.name = %L$q$,
    pg_temp.tid(p_role * 100), p_name))::uuid
$function$;
create function pg_temp.ts(p_target uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.status || ':'
    || coalesce(target_row.status_reason, '-') || ':' || target_row.pinned::text
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
    p_target))
$function$;
-- The Role's companies by name with status and reason.
create function pg_temp.states(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      target_row.name || '=' || target_row.status || ':' || coalesce(target_row.status_reason, '-'),
      ',' order by target_row.name)
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L$q$, pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.aud(p_target uuid, p_action text) returns integer
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.audit_events as audit_row
    where audit_row.action = %L and audit_row.resource_id = %L$q$, p_action, p_target))::integer
$function$;
grant execute on function pg_temp.tok(uuid), pg_temp.cyc(integer), pg_temp.tgn(integer, text),
  pg_temp.ts(uuid), pg_temp.states(integer), pg_temp.aud(uuid, text) to public;

-- A web call of the request door under the name a deployed build uses (2) or the new build uses (3).
create function pg_temp.request(p_role integer, p_door integer default 3, p_member integer default 11)
returns text language plpgsql as $function$
declare caller text := current_user; requested record;
begin
  set local role provena_web;
  if p_door = 3 then
    select * into requested from private.request_autonomous_sourcing_cycle_v3(
      pg_temp.tid(p_member), pg_temp.au(p_member), pg_temp.tid(p_role * 100),
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  else
    select * into requested from private.request_autonomous_sourcing_cycle_v2(
      pg_temp.tid(p_member), pg_temp.au(p_member), pg_temp.tid(p_role * 100),
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return requested.outcome;
end
$function$;
grant execute on function pg_temp.request(integer, integer, integer) to public;

-- The worker's claim and release of the cycle, which builds its list of companies.
create function pg_temp.cclaim(p_cycle uuid) returns text
language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(p_cycle);
  if claimed.claim_token is not null then
    perform 1 from private.release_autonomous_sourcing_cycle(p_cycle, claimed.claim_token);
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome;
end
$function$;
-- Every company waiting for its lookup is identified, queued and given an Exa id from its name.
create function pg_temp.queue_targets(p_role integer) returns void language sql
as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
    as target_row set status = 'queued',
    provider_company_id = 'exa-' || pg_catalog.lower(pg_catalog.replace(target_row.name, ' ', '-')),
    domain = pg_catalog.lower(pg_catalog.replace(target_row.name, ' ', '')) || '.example.test'
    where target_row.role_id = %L and target_row.status = 'pending_lookup'$q$,
    pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.open_cycle(p_role integer) returns uuid language plpgsql
as $function$
begin
  if pg_temp.request(p_role) <> 'requested' then
    raise exception 'cycle not requested for role %', p_role;
  end if;
  perform pg_temp.cclaim(pg_temp.cyc(p_role));
  perform pg_temp.queue_targets(p_role);
  return pg_temp.cyc(p_role);
end
$function$;
create function pg_temp.pclaim(p_cycle uuid) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_persona_stage(p_cycle);
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome;
end
$function$;
create function pg_temp.plan(p_cycle uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.name, ','
      order by target_row.name)
    from app.autonomous_sourcing_cycle_personas as persona_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = persona_row.target_company_id
    where persona_row.cycle_id = %L$q$, p_cycle)), '-')
$function$;
grant execute on function pg_temp.open_cycle(integer), pg_temp.cclaim(uuid),
  pg_temp.queue_targets(integer), pg_temp.pclaim(uuid), pg_temp.plan(uuid) to public;

-- ---------------------------------------------------------------------------
-- The start gate: a Role cannot run a cycle while the client's own stage is unknown.
-- ---------------------------------------------------------------------------

select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_cycle_blocker(%L)',
  pg_temp.tid(200))), 'client_stage_unknown',
  'a Role of a Company with no recorded stage cannot start a cycle');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_cycle_blocker(%L)',
  pg_temp.tid(100))), null,
  'a Role of a Company with a recorded stage can');
select is(pg_temp.q($q$select pg_catalog.count(*)::text || ':' || (select pg_catalog.count(*) from app.job_runs
  where job_type = 'run-autonomous-sourcing-cycle-v1')::text || ':' || (select pg_catalog.count(*)
  from app.outbox_events where event_type = 'provena/autonomous-sourcing-cycle.requested.v1')::text
  from app.autonomous_sourcing_cycles$q$), '0:0:0',
  'no cycle, job run or event exists before any request');
select is(pg_temp.request(2), 'client_stage_unknown',
  'the request door of the new build refuses with the unknown stage');
select is(pg_temp.request(2, 2), 'company_brain_missing',
  'the request door of a deployed build reads it as the nearest code it knows');
select is(pg_temp.q($q$select pg_catalog.count(*)::text || ':' || (select pg_catalog.count(*) from app.job_runs
  where job_type = 'run-autonomous-sourcing-cycle-v1')::text || ':' || (select pg_catalog.count(*)
  from app.outbox_events where event_type = 'provena/autonomous-sourcing-cycle.requested.v1')::text
  || ':' || (select pg_catalog.count(*) from app.idempotency_records
  where scope like 'autonomous\_sourcing.cycle:%')::text
  from app.autonomous_sourcing_cycles$q$), '0:0:0:0',
  'and the refusals wrote no cycle, job run, event or idempotency record');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from private.open_autonomous_sourcing_cycle(
  '00000000-0000-4000-8000-000003570200'::uuid, pg_catalog.gen_random_uuid(), 'switch_on') as opened
  where opened.outcome = 'client_stage_unknown' and opened.opened_cycle_id is null$q$), '1',
  'a build that ends cannot open the first cycle either');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles$q$), '0',
  'and writes no cycle');

create function pg_temp.role_read(p_role integer, p_door integer) returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  if p_door = 2 then
    select * into r from private.load_autonomous_sourcing_role_v2(pg_temp.tid(11), pg_temp.au(11),
      pg_temp.tid(p_role * 100));
  else
    select * into r from private.load_autonomous_sourcing_role(pg_temp.tid(11), pg_temp.au(11),
      pg_temp.tid(p_role * 100));
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || coalesce(r.role_json ->> 'startBlocker', '-');
end
$function$;
grant execute on function pg_temp.role_read(integer, integer) to public;
select is(pg_temp.role_read(2, 2), 'loaded:client_stage_unknown',
  'the Role page of the new build reads the blocker as it is');
select is(pg_temp.role_read(2, 1), 'loaded:company_brain_missing',
  'the Role read of a deployed build reads it as the nearest code it knows');
select is(pg_temp.role_read(1, 2), 'loaded:-', 'a Role with a recorded stage has no blocker');

-- The advance state, and a visit of the cron.
create function pg_temp.advance(p_role integer, p_door integer) returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  if p_door = 2 then
    select * into r from private.advance_autonomous_sourcing_role_v2(pg_temp.tid(p_role * 100),
      pg_catalog.gen_random_uuid());
  else
    select * into r from private.advance_autonomous_sourcing_role(pg_temp.tid(p_role * 100),
      pg_catalog.gen_random_uuid());
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || coalesce(r.state, '-');
end
$function$;
create function pg_temp.advance_read(p_role integer, p_door integer) returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  if p_door = 2 then
    select * into r from private.load_autonomous_sourcing_advance_v2(pg_temp.tid(11), pg_temp.au(11),
      pg_temp.tid(p_role * 100));
  else
    select * into r from private.load_autonomous_sourcing_advance(pg_temp.tid(11), pg_temp.au(11),
      pg_temp.tid(p_role * 100));
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || coalesce(r.advance_json ->> 'state', '-') || ':'
    || coalesce(r.advance_json ->> 'runNowBlocker', '-');
end
$function$;
grant execute on function pg_temp.advance(integer, integer), pg_temp.advance_read(integer, integer) to public;
select is(pg_temp.q(pg_catalog.format('select state from private.autonomous_sourcing_advance_state(%L)',
  pg_temp.tid(200))), 'client_stage_unknown',
  'the engine waits for the client''s stage after the Company Brain');
select is(pg_temp.advance(2, 2), 'waiting:client_stage_unknown',
  'the cron''s visit of the new worker waits and starts nothing');
select is(pg_temp.advance(2, 1), 'waiting:company_brain_missing',
  'the visit of a deployed worker reads the state as the nearest one it knows');
select is(pg_temp.advance_read(2, 2), 'loaded:client_stage_unknown:client_stage_unknown',
  'the Role page of the new build reads the state and the run-now blocker as they are');
select is(pg_temp.advance_read(2, 1), 'loaded:company_brain_missing:company_brain_missing',
  'a deployed build reads both as the nearest code it knows');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles$q$), '0',
  'the cron, the page and the gate wrote no cycle for a Role with no client stage');
select is(pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.audit_events where action = %L',
  'autonomous_sourcing.cycle_requested')), '0', 'and no audit row says one was requested');

select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_employer_state(%L,
  '{"currentEmployment": [{"providerCompanyId": "exa-big-co", "employerName": "Big Co"}]}'::jsonb)$q$,
  pg_temp.tid(200))), 'wait', 'any employer waits for a Role whose client has no stage');

-- A Member enters the stage by hand on the Company page.
create temporary table stage_calls (n serial primary key, outcome text, lock_version bigint,
  was_replayed boolean) on commit drop;
grant all on stage_calls to public;
grant usage on sequence stage_calls_n_seq to public;
create function pg_temp.set_stage(p_company integer, p_expected bigint, p_key uuid,
  p_headcount integer, p_growth integer, p_round text, p_funding bigint, p_member integer default 11)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.set_client_company_stage(pg_temp.tid(p_member), pg_temp.au(p_member),
    pg_temp.tid(p_company), p_expected, p_key, pg_catalog.gen_random_uuid(), p_headcount, p_growth,
    p_round, p_funding);
  execute pg_catalog.format('set local role %I', caller);
  insert into stage_calls (outcome, lock_version, was_replayed)
  values (r.outcome, r.lock_version, r.was_replayed);
  return r.outcome || ':' || coalesce(r.lock_version::text, '-') || ':' || r.was_replayed::text;
end
$function$;
create function pg_temp.stage_read(p_company integer, p_member integer default 11) returns text
language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_client_company_stage(pg_temp.tid(p_member), pg_temp.au(p_member),
    pg_temp.tid(p_company));
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || coalesce(r.stage_json ->> 'lockVersion', '-') || ':'
    || coalesce(r.stage_json -> 'stage' ->> 'headcount', '-') || ':'
    || coalesce(r.stage_json -> 'stage' ->> 'source', '-');
end
$function$;
grant execute on function pg_temp.set_stage(integer, bigint, uuid, integer, integer, text, bigint, integer),
  pg_temp.stage_read(integer, integer) to public;

select is(pg_temp.stage_read(22), 'loaded:0:-:-', 'a Company with no stage reads as lock version 0 and no figures');
select is(pg_temp.stage_read(22, 12), 'actor_forbidden:-:-:-', 'a revoked Member cannot read it');
select is(pg_temp.stage_read(99), 'company_not_found:-:-:-', 'an unknown Company is not found');
select is(pg_temp.set_stage(22, 0, pg_catalog.gen_random_uuid(), null, 3000, null, null),
  'invalid_request:-:false', 'growth alone is not a known stage');
select is(pg_temp.set_stage(22, 0, pg_catalog.gen_random_uuid(), -1, null, null, null),
  'invalid_request:-:false', 'a negative headcount is refused');
select is(pg_temp.set_stage(22, 0, pg_catalog.gen_random_uuid(), 10, null, 'Series B', null),
  'invalid_request:-:false', 'a round that is not a token is refused');
select is(pg_temp.set_stage(22, 0, pg_catalog.gen_random_uuid(), 10, 200000000, null, null),
  'invalid_request:-:false', 'a growth past the bound is refused');
select is(pg_temp.set_stage(22, 0, pg_catalog.gen_random_uuid(), 10, null, null, null, 12),
  'actor_forbidden:-:false', 'a revoked Member cannot enter it');
select is(pg_temp.set_stage(99, 0, pg_catalog.gen_random_uuid(), 10, null, null, null),
  'company_not_found:-:false', 'an unknown Company is refused');
select is(pg_temp.set_stage(22, 3, pg_catalog.gen_random_uuid(), 10, null, null, null),
  'state_conflict:0:false', 'a stale lock version is a conflict and writes nothing');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.client_company_stages
  where company_id = '00000000-0000-4000-8000-000003570022'$q$), '0', 'so no row was written');

create temporary table stage_key (k uuid not null) on commit drop;
grant all on stage_key to public;
insert into stage_key values (pg_catalog.gen_random_uuid());
select is(pg_temp.set_stage(22, 0, (select k from stage_key), 40, null, null, null),
  'saved:1:false', 'a Member enters a headcount, with no growth, and the row starts at lock version 1');
select is(pg_temp.set_stage(22, 0, (select k from stage_key), 40, null, null, null),
  'replayed:1:true', 'the same request again replays the first answer');
select is(pg_temp.set_stage(22, 0, (select k from stage_key), 41, null, null, null),
  'idempotency_conflict:1:false', 'the same key with another body is a conflict');
select is(pg_temp.stage_read(22), 'loaded:1:40:member', 'the page reads the Member''s figures');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events
  where action = 'autonomous_sourcing.client_stage_set' and resource_id = %L and member_id = %L$q$,
  pg_temp.tid(22), pg_temp.tid(11))), '1', 'one audit row names the Member and the figures');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_cycle_blocker(%L)',
  pg_temp.tid(200))), null, 'the Role of that Company can now start a cycle');
select is(pg_temp.request(2), 'requested', 'and the request is accepted');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles$q$), '1',
  'one cycle exists');

-- ---------------------------------------------------------------------------
-- The Warp Role: the rule over a target list, a held company, a pin.
-- ---------------------------------------------------------------------------

select pg_temp.void(pg_temp.open_cycle(1));
-- The facts the confirmations kept. Held Co has none. Growth: Anthropic 180%, Cognition 500%, Vercel and
-- Sourcegraph less than the client; Cursor states none.
select pg_temp.x($q$insert into app.autonomous_sourcing_company_stages (provider_company_id, lookup_status,
  headcount, growth_status, growth_basis_points, crust_company_id, growth_observed_at, facts_observed_at)
  values ('exa-anthropic', 'found', 3500, 'found', 18000, 1, pg_catalog.now(), pg_catalog.now()),
    ('exa-cursor', 'found', 850, 'none', null, null, null, pg_catalog.now()),
    ('exa-cognition', 'found', 350, 'found', 50000, 2, pg_catalog.now(), pg_catalog.now()),
    ('exa-sourcegraph', 'found', 125, 'found', -2000, 3, pg_catalog.now(), pg_catalog.now()),
    ('exa-greptile', 'found', 25, 'found', 21000, 4, pg_catalog.now(), pg_catalog.now()),
    ('exa-coderabbit', 'found', 60, 'none', null, null, null, pg_catalog.now()),
    ('exa-augment-code', 'found', 90, 'found', 2000, 5, pg_catalog.now(), pg_catalog.now())$q$);
select is(pg_temp.states(1), 'Anthropic=queued:-,Augment Code=queued:-,CodeRabbit=queued:-,Cognition=queued:-,Cursor=queued:-,Greptile=queued:-,Held Co=queued:-,Sourcegraph=queued:-',
  'before the rule runs, every company the Role Brain lists is queued');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.name || '=' || verdict_row.verdict
  || ':' || verdict_row.has_facts::text || ':' || verdict_row.needs_growth::text, ',' order by target_row.name)
  from private.autonomous_sourcing_target_stage_verdicts(%L) as verdict_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = verdict_row.target_company_id$q$, pg_temp.tid(100))),
  'Anthropic=above_client:true:false,Augment Code=below:true:false,CodeRabbit=below:true:false,Cognition=above_client:true:false,Cursor=above_client_growth_unknown:true:true,Greptile=below:true:false,Held Co=stage_unknown:false:false,Sourcegraph=below:true:false',
  'the verdicts are the Warp Role''s: Anthropic, Cursor and Cognition are above, Held Co is unknown');
select is(pg_temp.pclaim(pg_temp.cyc(1)), 'claimed', 'the persona stage claims the cycle and plans it');
select is(pg_temp.states(1), 'Anthropic=dropped:above_client,Augment Code=queued:-,CodeRabbit=queued:-,Cognition=dropped:above_client,Cursor=dropped:above_client_growth_unknown,Greptile=queued:-,Held Co=dropped:stage_unknown,Sourcegraph=queued:-',
  'Anthropic, Cursor and Cognition are dropped with the stated reason and the four smaller companies stay queued');
select is(pg_temp.plan(pg_temp.cyc(1)), 'Augment Code,CodeRabbit,Greptile,Sourcegraph',
  'the plan holds Sourcegraph, Greptile, CodeRabbit and Augment Code and none of the three above the client');
select is(pg_temp.aud(pg_temp.tgn(1, 'Anthropic'), 'autonomous_sourcing.target_dropped'), 1,
  'one audit row records Anthropic dropped');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.after_json ->> 'reason'
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.target_dropped'
  and audit_row.resource_id = %L$q$, pg_temp.tgn(1, 'Cursor'))), 'above_client_growth_unknown',
  'and the audit row carries the reason');
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_stage(%L)::text',
  pg_temp.tid(100))), '0', 'running the rule again drops nothing more');
select is(pg_temp.aud(pg_temp.tgn(1, 'Anthropic'), 'autonomous_sourcing.target_dropped'), 1,
  'and writes no second audit row');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_targets_awaiting_stage(%L)::text',
  pg_temp.tid(100))), 'true',
  'a held company with no facts and a larger company whose growth is unread are work a cycle can still do');

-- A pin puts a company back and the rule never drops it.
create function pg_temp.pin(p_role integer, p_target uuid, p_pinned boolean, p_lock bigint)
returns text language plpgsql as $function$
declare caller text := current_user; edited record;
begin
  set local role provena_web;
  select * into edited from private.set_autonomous_sourcing_target_pin(
    pg_temp.tid(11), pg_temp.au(11), pg_temp.tid(p_role * 100), p_target, p_pinned, p_lock,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return edited.outcome || ':' || edited.pinned::text;
end
$function$;
grant execute on function pg_temp.pin(integer, uuid, boolean, bigint) to public;
create function pg_temp.lock_of(p_target uuid) returns bigint language sql as $function$
  select pg_temp.q(pg_catalog.format('select lock_version::text from app.autonomous_sourcing_target_companies where id = %L',
    p_target))::bigint
$function$;
grant execute on function pg_temp.lock_of(uuid) to public;
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Anthropic'), true, pg_temp.lock_of(pg_temp.tgn(1, 'Anthropic'))),
  'pinned:true', 'a Member pins Anthropic');
select is(pg_temp.ts(pg_temp.tgn(1, 'Anthropic')), 'queued:-:true', 'and it is queued again with no reason');
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_stage(%L)::text',
  pg_temp.tid(100))), '0', 'the rule leaves a pinned company alone');
select is(pg_temp.ts(pg_temp.tgn(1, 'Anthropic')), 'queued:-:true', 'it is still queued');
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Cognition'), true, pg_temp.lock_of(pg_temp.tgn(1, 'Cognition'))),
  'pinned:true', 'a Member pins Cognition too');
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Cognition'), false, pg_temp.lock_of(pg_temp.tgn(1, 'Cognition'))),
  'unpinned:false', 'and unpins it');
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_stage(%L)::text',
  pg_temp.tid(100))), '1', 'the rule drops the unpinned company again');
select is(pg_temp.ts(pg_temp.tgn(1, 'Cognition')), 'dropped:above_client:false', 'with its reason');

-- A held company whose facts arrive goes back to the queue, one whose reading changed takes the new reason.
select pg_temp.x($q$insert into app.autonomous_sourcing_company_stages (provider_company_id, lookup_status,
  headcount, facts_observed_at) values ('exa-held-co', 'found', 12, pg_catalog.now())$q$);
select pg_temp.x($q$update app.autonomous_sourcing_company_stages set growth_status = 'found',
  growth_basis_points = 1000, crust_company_id = 9, growth_observed_at = pg_catalog.now()
  where provider_company_id = 'exa-cursor'$q$);
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_stage(%L)::text',
  pg_temp.tid(100))), '0', 'the rule only requeues and relabels, it drops no new company');
select is(pg_temp.ts(pg_temp.tgn(1, 'Held Co')), 'queued:-:false', 'the held company is queued when its size is known and smaller');
select is(pg_temp.ts(pg_temp.tgn(1, 'Cursor')), 'queued:-:false',
  'Cursor is queued when its growth is read and is below the client''s');
select is(pg_temp.aud(pg_temp.tgn(1, 'Held Co'), 'autonomous_sourcing.target_requeued'), 1,
  'one audit row records the held company queued');
select pg_temp.x($q$update app.autonomous_sourcing_company_stages set growth_basis_points = 9000
  where provider_company_id = 'exa-cursor'$q$);
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_stage(%L)::text',
  pg_temp.tid(100))), '1', 'a company whose growth later passes the client''s is dropped again');
select is(pg_temp.ts(pg_temp.tgn(1, 'Cursor')), 'dropped:above_client:false', 'with the reason the new reading gives');

-- A removed company is not touched, and a Role with no client stage is not read at all.
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_target_stage_verdicts('00000000-0000-4000-8000-000003570200')$q$), '0',
  'a Role whose client has no stage has no verdict');

-- ---------------------------------------------------------------------------
-- The employers of found people.
-- ---------------------------------------------------------------------------

create function pg_temp.pj(p_target uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
grant execute on function pg_temp.pj(uuid) to public;

-- A cycle at its judge stage with one company searched, as production gets one there.
create function pg_temp.mk_cycle(p_role integer) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  cycle_ref uuid;
  target_id uuid;
  version_id uuid := pg_catalog.gen_random_uuid();
begin
  cycle_ref := pg_temp.open_cycle(p_role);
  set local role provena_migrator;
  select target_select.id into target_id
  from app.autonomous_sourcing_target_companies as target_select
  where target_select.role_id = pg_temp.tid(p_role * 100) and target_select.rank = 1;
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select version_id, brain_row.role_id, target_id, 1, 'human_edit', 1, pg_temp.pj(target_id),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  insert into app.autonomous_sourcing_searches (role_id, cycle_id, target_company_id,
    persona_version_id)
  values (pg_temp.tid(p_role * 100), cycle_ref, target_id, version_id);
  update app.autonomous_sourcing_cycles set personas_planned_at = pg_catalog.now(),
    searches_planned_at = pg_catalog.now(), status = 'searching'
  where id = cycle_ref;
  execute pg_catalog.format('set local role %I', caller);
  return cycle_ref;
end
$function$;
grant execute on function pg_temp.mk_cycle(integer) to public;

-- A person with a profile, a result the search of the Role's first company found, and, unless the status is
-- awaiting_judgement, the judgement that queued it. The profile's current employment is as given.
create function pg_temp.found(p_role integer, p_label text, p_employment jsonb,
  p_status text default 'awaiting_judgement') returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  cycle_ref uuid;
  person_ref uuid := pg_catalog.gen_random_uuid();
  snapshot_ref uuid := pg_catalog.gen_random_uuid();
  result_ref uuid := pg_catalog.gen_random_uuid();
  batch_ref uuid := pg_catalog.gen_random_uuid();
  search_row app.autonomous_sourcing_searches%rowtype;
begin
  cycle_ref := pg_temp.cyc(p_role);
  if cycle_ref is null then
    cycle_ref := pg_temp.mk_cycle(p_role);
  end if;
  set local role provena_migrator;
  select * into search_row from app.autonomous_sourcing_searches
  where autonomous_sourcing_searches.cycle_id = cycle_ref;
  insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || p_label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum,
    observed_at)
  values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || p_label, null, 'Engineer', null,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.',
      'currentEmployment', p_employment),
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status)
  values (result_ref, search_row.role_id, person_ref, snapshot_ref, cycle_ref, search_row.id,
    search_row.target_company_id, 'awaiting_judgement');
  if p_status <> 'awaiting_judgement' then
    insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
      status, result_ids, attempt_count, settled_at)
    select batch_ref, search_row.role_id, cycle_ref,
      coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1, 'persisted',
      array[result_ref], 1, pg_catalog.now()
    from app.autonomous_sourcing_judgement_batches as batch_row
    where batch_row.cycle_id = cycle_ref;
    insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version)
    select search_row.role_id, result_ref, cycle_ref, batch_ref, 1, 'judged', 'strong', 'strong',
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Led card payment systems.'),
        pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Managed a team of eight engineers.')),
      '[]'::jsonb, 'The profile fits the role as the Role Brain describes it.',
      (select prompt_row.id from app.ai_prompt_versions as prompt_row
        where prompt_row.capability = 'autonomous_sourcing_judgement'),
      brain_row.latest_approved_version_id, snapshot_ref, 1
    from app.role_brains as brain_row where brain_row.role_id = search_row.role_id;
    update app.autonomous_sourcing_results as result_update set status = p_status
    where result_update.id = result_ref;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return result_ref;
end
$function$;
grant execute on function pg_temp.found(integer, text, jsonb, text) to public;
create function pg_temp.job(p_id text, p_name text, p_start text default '2024-01') returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'employerName', p_name, 'providerCompanyId', p_id,
    'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', p_start),
    'endDate', null, 'location', null, 'title', 'Engineer'))
$function$;
grant execute on function pg_temp.job(text, text, text) to public;

select pg_temp.x($q$insert into app.autonomous_sourcing_company_stages (provider_company_id, lookup_status,
  headcount, growth_status, growth_basis_points, crust_company_id, growth_observed_at, facts_observed_at)
  values ('exa-big-co', 'found', 4000, 'found', 20000, 11, pg_catalog.now(), pg_catalog.now()),
    ('exa-small-co', 'found', 25, 'found', 100, 12, pg_catalog.now(), pg_catalog.now()),
    ('exa-pinned-big', 'found', 4000, 'found', 20000, 13, pg_catalog.now(), pg_catalog.now()),
    ('exa-needs-growth', 'found', 900, 'none', null, null, null, pg_catalog.now())$q$);
select pg_temp.x($q$insert into app.autonomous_sourcing_company_stages (provider_company_id, lookup_status,
  facts_observed_at) values ('exa-ghost', 'not_returned', pg_catalog.now())$q$);

-- Role 3's results, as awaiting judgement: the cycle that judges them plans only the clear ones.
select pg_temp.void(pg_temp.found(3, 'above', pg_temp.job('exa-big-co', 'Big Co')));
select pg_temp.void(pg_temp.found(3, 'small', pg_temp.job('exa-small-co', 'Small Co')));
select pg_temp.void(pg_temp.found(3, 'unlooked', pg_temp.job('exa-never-looked-up', 'Never Co')));
select pg_temp.void(pg_temp.found(3, 'ghost', pg_temp.job('exa-ghost', 'Ghost Co')));
select pg_temp.void(pg_temp.found(3, 'bare', '[]'::jsonb));
select pg_temp.void(pg_temp.found(3, 'nameless',
  '[{"providerCompanyId": "exa-nameless", "startDate": {"precision": "month", "value": "2024-01"}}]'::jsonb));
select pg_temp.void(pg_temp.found(3, 'growth', pg_temp.job('exa-needs-growth', 'Growth Co')));
select pg_temp.void(pg_temp.found(3, 'newer', pg_temp.job('exa-small-co', 'Small Co', '2024-06')
  || pg_temp.job('exa-big-co', 'Big Co', '2020-01')));
select pg_temp.void(pg_temp.found(3, 'older', pg_temp.job('exa-big-co', 'Big Co', '2024-09')
  || pg_temp.job('exa-small-co', 'Small Co', '2024-02')));
select pg_temp.void(pg_temp.found(3, 'undated', pg_temp.job('exa-big-co', 'Big Co', null)
  || pg_temp.job('exa-small-co', 'Small Co', '2022-01')));
select pg_temp.x($q$insert into app.autonomous_sourcing_target_companies (role_id, provider,
  provider_company_id, name, source_group, status, pinned, pinned_at, pinned_by_member_id,
  added_by_member_id) values ('00000000-0000-4000-8000-000003570300', 'exa', 'exa-pinned-big',
  'Pinned Big', 'member', 'queued', true, pg_catalog.now(), '00000000-0000-4000-8000-000003570011',
  '00000000-0000-4000-8000-000003570011')$q$);
select pg_temp.void(pg_temp.found(3, 'pinned', pg_temp.job('exa-pinned-big', 'Pinned Big')));

create function pg_temp.employer_states() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.string_agg(
      pg_catalog.replace(snapshot_row.full_name, 'Zed Quillfeather ', '') || '='
      || private.autonomous_sourcing_employer_state(result_row.role_id, snapshot_row.profile_json),
      ',' order by snapshot_row.full_name)
    from app.autonomous_sourcing_results as result_row
    join app.person_profile_snapshots as snapshot_row on snapshot_row.id = result_row.profile_snapshot_id
    where result_row.role_id = '00000000-0000-4000-8000-000003570300'$q$)
$function$;
grant execute on function pg_temp.employer_states() to public;
select is(pg_temp.employer_states(),
  'above=above,bare=clear,ghost=clear,growth=wait,nameless=clear,newer=clear,older=above,pinned=clear,small=clear,undated=clear,unlooked=wait',
  'the employer is read from the latest-starting current job: above, waiting, clear for no id, a miss or a pin');
select is(pg_temp.q($q$select pg_catalog.string_agg(employer.provider_company_id || '/' || employer.employer_name, ',')
  from private.autonomous_sourcing_profile_current_employer(
    '{"currentEmployment": [{"providerCompanyId": "a", "employerName": "A"}, {"providerCompanyId": "b", "employerName": "B", "startDate": {"value": "2024-01"}}, {"providerCompanyId": "c", "employerName": "C", "startDate": {"value": "2024-01"}}]}'::jsonb) as employer$q$),
  'b/B', 'an entry with no start date loses to one with a date, and a tie goes to the first listed');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_profile_current_employer('{"currentEmployment": "none"}'::jsonb)$q$), '0',
  'a profile whose current employment is not a list has no employer');

-- The judgement plan takes only the clear ones, whichever search found them.
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      pg_catalog.replace(snapshot_row.full_name, 'Zed Quillfeather ', ''), ',' order by snapshot_row.full_name)
    from private.plan_autonomous_sourcing_judgement_batches(%L, 32000, 8) as planned
    join app.autonomous_sourcing_results as result_row on result_row.id = planned.result_id
    join app.person_profile_snapshots as snapshot_row on snapshot_row.id = result_row.profile_snapshot_id$q$,
  pg_temp.cyc(3))), 'bare,ghost,nameless,newer,pinned,small,undated',
  'the plan holds the people of clear employers and not the one of a larger company or one still to look up');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(pending.kind || ':' || pending.provider_company_id, ','
  order by pending.provider_company_id)
  from private.autonomous_sourcing_stage_pending(%L) as pending where pending.scope = 'employers'$q$,
  pg_temp.cyc(3))), 'crust_growth:exa-needs-growth,exa_company:exa-never-looked-up',
  'the lookups a cycle makes for employers are the one never read and the one whose growth is not');

-- The people already queued and judged: a larger employer is not listed, not shown and not approvable.
create temporary table queued_results (label text primary key, result_id uuid not null) on commit drop;
grant all on queued_results to public;
insert into queued_results
select labels.label, pg_temp.found(4, labels.label, case labels.label
  when 'q-above' then pg_temp.job('exa-big-co', 'Big Co')
  when 'q-small' then pg_temp.job('exa-small-co', 'Small Co')
  else pg_temp.job('exa-never-looked-up', 'Never Co') end, 'queued')
from (values ('q-above'), ('q-small'), ('q-wait')) as labels(label);

create function pg_temp.queue_names() returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_review_queue_v2(pg_temp.tid(11), pg_temp.au(11),
    pg_temp.tid(400));
  execute pg_catalog.format('set local role %I', caller);
  return coalesce((select pg_catalog.string_agg(card.entry -> 'person' ->> 'fullName', ','
    order by card.entry -> 'person' ->> 'fullName')
    from pg_catalog.jsonb_array_elements(r.cards_json) as card(entry)), '-')
    || '/' || (r.summary_json ->> 'waitingCount');
end
$function$;
create function pg_temp.queue_names_v1() returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_review_queue(pg_temp.tid(11), pg_temp.au(11),
    pg_temp.tid(400));
  execute pg_catalog.format('set local role %I', caller);
  return coalesce((select pg_catalog.string_agg(card.entry -> 'person' ->> 'fullName', ','
    order by card.entry -> 'person' ->> 'fullName')
    from pg_catalog.jsonb_array_elements(r.cards_json) as card(entry)), '-')
    || '/' || (r.summary_json ->> 'waitingCount');
end
$function$;
grant execute on function pg_temp.queue_names(), pg_temp.queue_names_v1() to public;
select is(pg_temp.queue_names(), 'Zed Quillfeather q-small,Zed Quillfeather q-wait/2',
  'the review queue lists the people of a smaller employer and one not looked up, and not the larger one');
select is(pg_temp.queue_names_v1(), 'Zed Quillfeather q-small,Zed Quillfeather q-wait/2',
  'the first queue door agrees');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_waiting_results(%L, null)$q$, pg_temp.tid(400))), '2',
  'the count the engine waits on is the same two');

create function pg_temp.review(p_label text, p_door text) returns text language plpgsql as $function$
declare caller text := current_user; result_ref uuid; outcome text;
begin
  select entry.result_id into result_ref from pg_temp.queued_results as entry where entry.label = p_label;
  set local role provena_web;
  if p_door = 'approve' then
    select r.outcome into outcome from private.approve_autonomous_sourcing_result(pg_temp.tid(11),
      pg_temp.au(11), pg_temp.tid(400), result_ref, null, '{}', null, 4200,
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as r;
  elsif p_door = 'shown' then
    select r.outcome into outcome from private.record_autonomous_sourcing_result_shown(pg_temp.tid(11),
      pg_temp.au(11), pg_temp.tid(400), result_ref) as r;
  else
    select r.outcome into outcome from private.load_autonomous_sourcing_result_profile(pg_temp.tid(11),
      pg_temp.au(11), pg_temp.tid(400), result_ref) as r;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.review(text, text) to public;
select is(pg_temp.review('q-above', 'approve'), 'not_reviewable', 'a person of a larger employer is not approvable');
select is(pg_temp.review('q-above', 'shown'), 'not_reviewable', 'a view of that person is not recorded');
select is(pg_temp.review('q-above', 'profile'), 'not_found', 'their profile is not read');
select is(pg_temp.review('q-small', 'shown'), 'recorded', 'the person of a smaller employer is shown');
select is(pg_temp.review('q-small', 'profile'), 'loaded', 'and their profile is read');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_review_decisions$q$), '0',
  'no decision was written for the person the rule left out');

-- A pin exempts the people who work at the pinned company, and lifts them back into the queue.
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set provider_company_id = 'exa-big-co',
  name = 'Big Co Pin', pinned = true, pinned_at = pg_catalog.now(),
  pinned_by_member_id = %L where role_id = %L and name = 'Pinned Big'$q$, pg_temp.tid(11), pg_temp.tid(300)));
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_result_employer_state(%L, %L)$q$,
  pg_temp.tid(300), (select entry.result_id from pg_temp.queued_results as entry where entry.label = 'q-above'))),
  'clear', 'a pin on the company at Role 3 clears nobody of Role 4: the pin is the Role''s own');
select is(pg_temp.queue_names(), 'Zed Quillfeather q-small,Zed Quillfeather q-wait/2',
  'so the other Role''s queue is the same');

-- ---------------------------------------------------------------------------
-- A cluster of rejects as too strong.
-- ---------------------------------------------------------------------------

create function pg_temp.decision(p_role integer, p_label text, p_picks text[], p_employer text,
  p_supersedes uuid default null) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  result_ref uuid;
  decision_ref uuid := pg_catalog.gen_random_uuid();
begin
  result_ref := pg_temp.found(p_role, p_label, pg_temp.job(p_employer, p_employer), 'queued');
  set local role provena_migrator;
  update app.autonomous_sourcing_results set status = 'rejected' where id = result_ref;
  insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id,
    judgement_id, decision, quick_picks, decided_by_member_id, decided_at, supersedes_decision_id)
  select decision_ref, result_row.role_id, result_row.id, result_row.person_id,
    judgement_row.cycle_id, judgement_row.id, 'rejected', p_picks, pg_temp.tid(11),
    pg_catalog.now(), p_supersedes
  from app.autonomous_sourcing_results as result_row
  join app.autonomous_sourcing_judgements as judgement_row on judgement_row.result_id = result_row.id
  where result_row.id = result_ref;
  execute pg_catalog.format('set local role %I', caller);
  return decision_ref;
end
$function$;
grant execute on function pg_temp.decision(integer, text, text[], text, uuid) to public;

-- Role 4's first company is Reject Co A. Three people who work there now are rejected as too strong, one
-- person found by its search who works at another company says the same, and the rule counts only the three.
select pg_temp.void(pg_temp.decision(4, 'ts-1', array['company_too_strong'], 'exa-reject-co-a'));
select pg_temp.void(pg_temp.decision(4, 'ts-elsewhere', array['company_too_strong'], 'exa-other-co'));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_company_too_strong_clusters(%L, 3, 50)$q$, pg_temp.tid(400))), '0',
  'two rejects are under the policy''s minimum of three');
select pg_temp.void(pg_temp.decision(4, 'ts-2', array['company_too_strong', 'wrong_level'], 'exa-reject-co-a'));
select is(pg_temp.q(pg_catalog.format($q$select cluster_row.reject_count::text || '/' || cluster_row.total_rejects::text
  from private.autonomous_sourcing_company_too_strong_clusters(%L, 3, 50) as cluster_row
  where cluster_row.target_company_id = %L$q$, pg_temp.tid(400), pg_temp.tgn(4, 'Reject Co A'))), '2/3',
  'two of three rejects carry the pick at the company, the third a person who works elsewhere');
select pg_temp.void(pg_temp.decision(4, 'ts-3', array['location'], 'exa-reject-co-a'));
select is(pg_temp.q(pg_catalog.format($q$select cluster_row.reject_count::text || '/' || cluster_row.total_rejects::text
  from private.autonomous_sourcing_company_too_strong_clusters(%L, 3, 50) as cluster_row$q$,
  pg_temp.tid(400))), '2/4',
  'two of four, counting only the people who work at the company, are a cluster at half');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_company_too_strong_clusters(%L, 3, 75)$q$, pg_temp.tid(400))), '0',
  'and not at three quarters, which the pick of the person who works elsewhere would have reached');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_company_too_strong_clusters(%L, 5, 50)$q$, pg_temp.tid(400))), '0',
  'nor under a larger minimum');
select is(pg_temp.ts(pg_temp.tgn(4, 'Reject Co A')), 'queued:-:false', 'the company is queued before the plan reads the cluster');
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_approval(%L)::text',
  pg_temp.cyc(4))), '1', 'the plan''s drop step drops one company');
select is(pg_temp.ts(pg_temp.tgn(4, 'Reject Co A')), 'dropped:too_strong_rejects:false',
  'the company is out of the Role''s list with the reason that its people were rejected as too strong');
select is(pg_temp.ts(pg_temp.tgn(4, 'Reject Co B')), 'queued:-:false', 'the other company stays');
select is(pg_temp.aud(pg_temp.tgn(4, 'Reject Co A'), 'autonomous_sourcing.target_dropped'), 1,
  'one audit row records the drop');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.after_json ->> 'rejectCount' || '/' || (audit_row.after_json ->> 'ofRejects')
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.target_dropped'
  and audit_row.resource_id = %L$q$, pg_temp.tgn(4, 'Reject Co A'))), '2/4', 'with the counts it read');
select is(pg_temp.pin(4, pg_temp.tgn(4, 'Reject Co A'), true, pg_temp.lock_of(pg_temp.tgn(4, 'Reject Co A'))),
  'pinned:true', 'a Member pins the company');
select is(pg_temp.ts(pg_temp.tgn(4, 'Reject Co A')), 'queued:-:true', 'and it is queued again');
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_approval(%L)::text',
  pg_temp.cyc(4))), '0', 'the cluster no longer drops a pinned company');
select is(pg_temp.pin(4, pg_temp.tgn(4, 'Reject Co A'), false, pg_temp.lock_of(pg_temp.tgn(4, 'Reject Co A'))),
  'unpinned:false', 'unpinned');
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_approval(%L)::text',
  pg_temp.cyc(4))), '1', 'it is dropped again');
-- A later decision that supersedes one of the two ends the cluster.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_review_decisions (id, role_id,
    result_id, person_id, cycle_id, judgement_id, decision, quick_picks, decided_by_member_id, decided_at,
    supersedes_decision_id)
  select pg_catalog.gen_random_uuid(), decision_row.role_id, decision_row.result_id, decision_row.person_id,
    decision_row.cycle_id, decision_row.judgement_id, 'rejected', array['wrong_level'],
    decision_row.decided_by_member_id, pg_catalog.now(), decision_row.id
  from app.autonomous_sourcing_review_decisions as decision_row
  join app.autonomous_sourcing_results as result_row on result_row.id = decision_row.result_id
  join app.person_profile_snapshots as snapshot_row on snapshot_row.id = result_row.profile_snapshot_id
  where decision_row.role_id = %L and snapshot_row.full_name = 'Zed Quillfeather ts-2'$q$, pg_temp.tid(400)));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_company_too_strong_clusters(%L, 3, 50)$q$, pg_temp.tid(400))), '0',
  'a person whose decision was replaced no longer counts');
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_approval(%L)::text',
  pg_temp.cyc(4))), '0', 'the drop step drops nothing');
select is(pg_temp.ts(pg_temp.tgn(4, 'Reject Co A')), 'queued:-:false', 'and the company is back in the queue');
select is(pg_temp.aud(pg_temp.tgn(4, 'Reject Co A'), 'autonomous_sourcing.target_requeued'), 1,
  'with one audit row for the step that queued it');

-- ---------------------------------------------------------------------------
-- The paid lookups of a cycle, the fence before each and the record after it.
-- ---------------------------------------------------------------------------

create temporary table lookup_ids (label text primary key, lookup_id uuid not null) on commit drop;
grant all on lookup_ids to public;
create temporary table claim_tokens (scope text primary key, token uuid not null) on commit drop;
grant all on claim_tokens to public;

create function pg_temp.claim_stage(p_cycle uuid, p_scope text) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  select * into r from private.claim_autonomous_sourcing_stage_lookups(p_cycle, p_scope);
  execute pg_catalog.format('set local role %I', caller);
  if r.claim_token is not null then
    insert into pg_temp.claim_tokens values (p_scope, r.claim_token)
    on conflict (scope) do update set token = excluded.token;
  end if;
  return r.outcome || ':' || coalesce((select pg_catalog.string_agg(
      entry.value ->> 'kind' || '/' || (entry.value ->> 'providerCompanyId'), ',' order by entry.ordinal)
    from pg_catalog.jsonb_array_elements(coalesce(r.pending_json, '[]'::jsonb))
      with ordinality as entry(value, ordinal)), '-');
end
$function$;
create function pg_temp.begin_stage(p_label text, p_cycle uuid, p_kind text, p_company text,
  p_scope text default 'targets') returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  select * into r from private.begin_autonomous_sourcing_stage_lookup(p_cycle,
    (select token from pg_temp.claim_tokens where scope = p_scope), p_kind, p_company);
  execute pg_catalog.format('set local role %I', caller);
  if r.lookup_id is not null then
    insert into pg_temp.lookup_ids values (p_label, r.lookup_id)
    on conflict (label) do update set lookup_id = excluded.lookup_id;
  end if;
  return r.outcome || ':' || coalesce(r.query_text, '-') || ':' || coalesce(r.domain, '-');
end
$function$;
create function pg_temp.record_stage(p_label text, p_outcome text, p_company text default null,
  p_headcount integer default null, p_funding bigint default null, p_round text default null,
  p_growth integer default null, p_crust bigint default null, p_cost bigint default 7000,
  p_reported boolean default true, p_error text default null) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  select * into r from private.record_autonomous_sourcing_stage_lookup(
    (select lookup_id from pg_temp.lookup_ids where label = p_label), p_outcome, p_company,
    p_headcount, p_funding, p_round, null, p_growth, p_crust, p_cost, p_reported, p_error);
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome;
end
$function$;
grant execute on function pg_temp.claim_stage(uuid, text), pg_temp.begin_stage(text, uuid, text, text, text),
  pg_temp.record_stage(text, text, text, integer, bigint, text, integer, bigint, bigint, boolean, text) to public;
create function pg_temp.cycle_cost(p_role integer) returns bigint language sql as $function$
  select pg_temp.q(pg_catalog.format('select cost_micro_usd::text from app.autonomous_sourcing_cycles where id = %L',
    pg_temp.cyc(p_role)))::bigint
$function$;
create function pg_temp.stage_row(p_id text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select stage_row.lookup_status || ':' || coalesce(stage_row.headcount::text, '-')
    || ':' || coalesce(stage_row.latest_round, '-') || ':' || stage_row.growth_status || ':'
    || coalesce(stage_row.growth_basis_points::text, '-')
    from app.autonomous_sourcing_company_stages as stage_row where stage_row.provider_company_id = %L$q$, p_id)), 'none')
$function$;
create function pg_temp.lookup_row(p_label text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select lookup_row.status || ':' || lookup_row.cost_micro_usd::text || ':'
    || lookup_row.reserved_micro_usd::text || ':' || coalesce(lookup_row.error_code, '-')
    from app.autonomous_sourcing_stage_lookups as lookup_row
    where lookup_row.id = %L$q$, (select lookup_id from pg_temp.lookup_ids where label = p_label)))
$function$;
grant execute on function pg_temp.cycle_cost(integer), pg_temp.stage_row(text), pg_temp.lookup_row(text) to public;

select pg_temp.void(pg_temp.open_cycle(5));
select is(pg_temp.claim_stage(pg_temp.cyc(5), 'targets'),
  'claimed:exa_company/exa-lookup-co-a,exa_company/exa-lookup-co-b,exa_company/exa-lookup-co-c,exa_company/exa-lookup-co-d,exa_company/exa-lookup-co-e,exa_company/exa-lookup-co-f',
  'the claim lists every target with no facts, in the list''s order, each for an Exa lookup');
select is(pg_temp.claim_stage(pg_temp.cyc(5), 'employers'), 'busy:-', 'a second claim while the lease is live is busy');
select is(pg_temp.as_role('provena_worker', $q$select pg_catalog.count(*)::text from private.claim_autonomous_sourcing_stage_lookups(
  pg_catalog.gen_random_uuid(), 'targets') as r where r.outcome = 'not_found'$q$), '1', 'an unknown cycle is not found');
select is(pg_temp.as_role('provena_worker', $q$select pg_catalog.count(*)::text from private.claim_autonomous_sourcing_stage_lookups(
  pg_temp.cyc(5), 'sideways') as r where r.outcome = 'not_found'$q$), '1', 'an unknown group is not found');
select is(pg_temp.begin_stage('a', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-a'),
  'admitted:Lookup Co A:lookupcoa.example.test', 'a pending company is admitted, with its name and its domain');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_stage_lookups
  where status = 'dispatching')::text || ':' || private.autonomous_sourcing_role_inflight_micro_usd(%L)::text$q$,
  pg_temp.tid(500))), '1:7000', 'one dispatching lookup is written and holds the Exa price against the caps');
select is(pg_temp.begin_stage('a2', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-a'),
  'already_resolved:-:-', 'the same company is never admitted twice in a cycle');
select is(pg_temp.begin_stage('x', pg_temp.cyc(5), 'exa_company', 'exa-not-listed'),
  'already_resolved:-:-', 'a company no list holds is not pending');
select is(pg_temp.begin_stage('x', pg_temp.cyc(5), 'sideways', 'exa-lookup-co-b'),
  'invalid_request:-:-', 'an unknown kind is refused');
select is(pg_temp.as_role('provena_worker', $q$select pg_catalog.count(*)::text from private.begin_autonomous_sourcing_stage_lookup(
  pg_temp.cyc(5), pg_catalog.gen_random_uuid(), 'exa_company', 'exa-lookup-co-b') as r where r.outcome = 'stale'$q$), '1',
  'a claim token that is not the job''s is stale');
select is(pg_temp.record_stage('a', 'found', 'exa-lookup-co-a', 900, 90000000, 'series_c'), 'recorded',
  'the answer is recorded');
select is(pg_temp.lookup_row('a'), 'found:7000:7000:-', 'the lookup is settled at the reported cost');
select is(pg_temp.stage_row('exa-lookup-co-a'), 'found:900:series_c:none:-', 'the company''s facts are kept');
select is(pg_temp.cycle_cost(5), 7000::bigint, 'and the cost is on the cycle');
select is(pg_temp.record_stage('a', 'found', 'exa-lookup-co-a', 1, null, null), 'unchanged',
  'a second record of the same lookup changes nothing');
select is(pg_temp.stage_row('exa-lookup-co-a'), 'found:900:series_c:none:-', 'so the facts are the first answer');
select is(pg_temp.begin_stage('b', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-b'), 'admitted:Lookup Co B:lookupcob.example.test',
  'the next company is admitted');
select is(pg_temp.record_stage('b', 'found', 'exa-lookup-co-other', 5, null, null), 'invalid_request',
  'an answer for another company than the lookup was for is refused');
select is(pg_temp.record_stage('b', 'found', 'exa-lookup-co-b', 5, null, null, 100), 'invalid_request',
  'an Exa lookup that carries a growth is refused');
select is(pg_temp.record_stage('b', 'not_returned', 'exa-lookup-co-b'), 'invalid_request',
  'a miss that names a company is refused');
select is(pg_temp.record_stage('b', 'failed'), 'invalid_request', 'a failure with no code is refused');
select is(pg_temp.record_stage('b', 'not_returned'), 'recorded', 'a miss is recorded');
select is(pg_temp.stage_row('exa-lookup-co-b'), 'not_returned:-:-:none:-', 'and kept, so it is not paid for again');
select is(pg_temp.begin_stage('c', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-c'), 'admitted:Lookup Co C:lookupcoc.example.test',
  'a third company is admitted');
select is(pg_temp.record_stage('c', 'failed', null, null, null, null, null, null, 0, false, 'provider_unavailable'),
  'recorded', 'a failure is recorded at no cost');
select is(pg_temp.stage_row('exa-lookup-co-c'), 'none', 'and keeps no facts, so a later cycle tries again');
select is(pg_temp.begin_stage('c2', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-c'), 'already_resolved:-:-',
  'but not in this one');
select is(pg_temp.claim_stage(pg_temp.cyc(5), 'targets'), 'busy:-', 'the claim is still held');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp()
  - interval '1 second' where id = (select job_run_id from app.autonomous_sourcing_cycles where id = %L)$q$,
  pg_temp.cyc(5)));
select is(pg_temp.begin_stage('d', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-d'), 'stale:-:-',
  'a lookup cannot begin once the lease lapsed');
select is(pg_temp.claim_stage(pg_temp.cyc(5), 'targets'), 'claimed:crust_growth/exa-lookup-co-a,exa_company/exa-lookup-co-d,exa_company/exa-lookup-co-e,exa_company/exa-lookup-co-f',
  'the next claim lists what is left: a growth read for the larger company the lookup found and the three not looked up');
select is(pg_temp.begin_stage('d', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-d'), 'admitted:Lookup Co D:lookupcod.example.test',
  'a company is admitted and its call is lost');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp()
  - interval '1 second' where id = (select job_run_id from app.autonomous_sourcing_cycles where id = %L)$q$,
  pg_temp.cyc(5)));
select is(pg_temp.claim_stage(pg_temp.cyc(5), 'targets'), 'claimed:crust_growth/exa-lookup-co-a,exa_company/exa-lookup-co-e,exa_company/exa-lookup-co-f',
  'a claim after a lapsed lease settles the lost call');
select is(pg_temp.lookup_row('d'), 'interrupted:7000:7000:lookup_interrupted',
  'the lookup is interrupted and charged the reserve');
select is(pg_temp.cycle_cost(5), 21000::bigint, 'and the cycle is charged for it, on top of the two lookups it paid');
select is(pg_temp.record_stage('d', 'found', 'exa-lookup-co-d', 5, null, null, null, null, 6500, true), 'late_cost_recorded',
  'a cost the provider reports late replaces the reserve');
select is(pg_temp.cycle_cost(5), 20500::bigint, 'and the cycle takes the difference');
select is(pg_temp.stage_row('exa-lookup-co-d'), 'none', 'an interrupted lookup keeps no facts');
select is(pg_temp.begin_stage('d2', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-d'), 'already_resolved:-:-',
  'and the company is never sent again in the cycle');

-- Both caps count what is in flight.
select is(pg_temp.begin_stage('e', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-e'), 'admitted:Lookup Co E:lookupcoe.example.test',
  'one more is in flight');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 75000000 - 13999
  where id = %L$q$, pg_temp.cyc(5)));
select is(pg_temp.begin_stage('f', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-f'), 'cycle_cap_reached:-:-',
  'the cycle cap counts the cost and the call in flight');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 75000000 - 14000
  where id = %L$q$, pg_temp.cyc(5)));
select is(pg_temp.begin_stage('f', pg_temp.cyc(5), 'exa_company', 'exa-lookup-co-f'), 'admitted:Lookup Co F:lookupcof.example.test',
  'a lookup that fits exactly is admitted');
select is(pg_temp.record_stage('e', 'not_returned', null, null, null, null, null, null, 0, false), 'recorded', 'e is recorded');
select is(pg_temp.record_stage('f', 'not_returned', null, null, null, null, null, null, 0, false), 'recorded', 'f is recorded');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 0 where id = %L$q$,
  pg_temp.cyc(5)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 1000000
  where role_id = %L$q$, pg_temp.tid(500)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 990000
  where id = %L$q$, pg_temp.cyc(5)));
select is(pg_temp.claim_stage(pg_temp.cyc(5), 'targets'), 'busy:-', 'the claim is still held after the lookups');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp()
  - interval '1 second' where id = (select job_run_id from app.autonomous_sourcing_cycles where id = %L)$q$,
  pg_temp.cyc(5)));
select is(pg_temp.claim_stage(pg_temp.cyc(5), 'targets'), 'claimed:crust_growth/exa-lookup-co-a',
  'a larger company whose growth was never read is listed for a growth read once the client''s growth is known');
select is(pg_temp.begin_stage('ga', pg_temp.cyc(5), 'crust_growth', 'exa-lookup-co-a'), 'monthly_cap_reached:-:-',
  'the Role''s monthly cap counts the cost and the reserve of a growth read, which is dearer than a lookup');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = null
  where role_id = %L$q$, pg_temp.tid(500)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set cost_micro_usd = 0 where id = %L$q$,
  pg_temp.cyc(5)));
select is(pg_temp.begin_stage('ga', pg_temp.cyc(5), 'crust_growth', 'exa-lookup-co-a'), 'admitted:Lookup Co A:lookupcoa.example.test',
  'with room, the growth read is admitted');
select is(pg_temp.q(pg_catalog.format($q$select reserved_micro_usd::text from app.autonomous_sourcing_stage_lookups
  where id = %L$q$, (select lookup_id from pg_temp.lookup_ids where label = 'ga'))), '15000',
  'and holds 50 milli-credits at the policy''s credit price');
create function pg_temp.crust_call(p_label text, p_endpoint text) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  select * into r from private.admit_autonomous_sourcing_stage_crust_call(
    (select lookup_id from pg_temp.lookup_ids where label = p_label), p_endpoint);
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || (r.next_eligible_at is not null)::text;
end
$function$;
grant execute on function pg_temp.crust_call(text, text) to public;
select is(pg_temp.crust_call('ga', 'identify'), 'admitted:false', 'the identify is admitted at the account''s pacing');
select is(pg_temp.crust_call('ga', 'company_search'), 'waiting:true', 'the search that follows waits for its turn and says when');
select is(pg_temp.crust_call('ga', 'bogus'), 'invalid_request:false', 'an unknown endpoint is refused');
select is(pg_temp.crust_call('a', 'identify'), 'not_dispatching:false',
  'a lookup that is not a growth read admits no Crustdata call');
select is(pg_temp.record_stage('ga', 'found', 'exa-lookup-co-a', 900, null, null, 9000, 77, 15000, true), 'invalid_request',
  'a growth read that carries facts, or an Exa id, is refused');
select is(pg_temp.record_stage('ga', 'found', null, null, null, null, null, 77, 15000, true), 'invalid_request',
  'and one with no growth is refused');
select is(pg_temp.record_stage('ga', 'found', null, null, null, null, 9000, 77, 15000, true), 'recorded',
  'the growth read is recorded');
select is(pg_temp.stage_row('exa-lookup-co-a'), 'found:900:series_c:found:9000', 'the company''s growth is kept beside its facts');
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_stage(%L)::text', pg_temp.tid(500))),
  '6', 'the rule drops the company that grows faster than the client and holds the five with no facts');
select is(pg_temp.states(5), 'Lookup Co A=dropped:above_client,Lookup Co B=dropped:stage_unknown,Lookup Co C=dropped:stage_unknown,Lookup Co D=dropped:stage_unknown,Lookup Co E=dropped:stage_unknown,Lookup Co F=dropped:stage_unknown',
  'each with its reason: one is above, five are held');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from private.autonomous_sourcing_stage_pending(%L)$q$,
  pg_temp.cyc(5))), '0', 'and nothing is left to look up in the cycle');

-- A confirmation answer's facts are kept without a paid lookup.
create function pg_temp.facts(p_id text, p_headcount integer, p_funding bigint, p_round text) returns text
language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  select * into r from private.record_autonomous_sourcing_stage_facts(p_id, p_headcount, p_funding, p_round, null);
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome;
end
$function$;
grant execute on function pg_temp.facts(text, integer, bigint, text) to public;
select is(pg_temp.facts('exa-lookup-co-b', 300, 5000000, 'series_a'), 'recorded', 'facts of a listed company are recorded');
select is(pg_temp.stage_row('exa-lookup-co-b'), 'found:300:series_a:none:-', 'and replace a miss kept before');
select is(pg_temp.facts('exa-lookup-co-a', 950, 1, 'series_d'), 'recorded', 'a newer reading replaces an older one');
select is(pg_temp.stage_row('exa-lookup-co-a'), 'found:950:series_d:found:9000', 'and the growth already read is kept');
select is(pg_temp.facts('exa-nobody-lists-this', 5, null, null), 'not_found', 'a company no Role lists is not recorded');
select is(pg_temp.facts('exa-lookup-co-a', -5, null, null), 'invalid_request', 'a negative headcount is refused');
select is(pg_temp.facts('exa-lookup-co-a', 5, null, 'Series A'), 'invalid_request', 'a round that is not a token is refused');
select is(pg_temp.facts(null, 5, null, null), 'invalid_request', 'a missing id is refused');

-- ---------------------------------------------------------------------------
-- The client's own capture, made by the Company Brain job that just ran.
-- ---------------------------------------------------------------------------

create function pg_temp.mk_job(p_n integer, p_company integer) returns uuid language plpgsql as $function$
declare caller text := current_user; job_ref uuid := pg_temp.tid(700 + p_n);
begin
  set local role provena_migrator;
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (job_ref, 'generate-company-brain-v1', 'bulk', 'company_brain', pg_temp.tid(p_company + 20),
    'succeeded'::app.work_status, 1, 'stage-capture-' || p_n::text,
    pg_catalog.jsonb_build_object('companyId', pg_temp.tid(p_company)), pg_catalog.gen_random_uuid(),
    pg_catalog.now());
  execute pg_catalog.format('set local role %I', caller);
  return job_ref;
end
$function$;
create function pg_temp.begin_client(p_label text, p_job uuid, p_kind text) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  select * into r from private.begin_client_company_stage_lookup(p_job, p_kind);
  execute pg_catalog.format('set local role %I', caller);
  if r.lookup_id is not null then
    insert into pg_temp.lookup_ids values (p_label, r.lookup_id)
    on conflict (label) do update set lookup_id = excluded.lookup_id;
  end if;
  return r.outcome || ':' || coalesce(r.query_text, '-') || ':' || coalesce(r.domain, '-');
end
$function$;
create function pg_temp.client_row(p_company integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select client_row.source || ':' || coalesce(client_row.headcount::text, '-')
    || ':' || coalesce(client_row.growth_basis_points::text, '-') || ':' || coalesce(client_row.latest_round, '-')
    || ':' || client_row.lock_version::text from app.client_company_stages as client_row where client_row.company_id = %L$q$,
    pg_temp.tid(p_company))), 'none')
$function$;
grant execute on function pg_temp.mk_job(integer, integer), pg_temp.begin_client(text, uuid, text),
  pg_temp.client_row(integer) to public;
select pg_temp.void(pg_temp.mk_job(1, 23));
select pg_temp.void(pg_temp.mk_job(2, 23));
select pg_temp.void(pg_temp.mk_job(3, 23));
select pg_temp.void(pg_temp.mk_job(4, 23));
select is(pg_temp.client_row(23), 'none', 'a Company the Company Brain job has not captured has no row');
select is(pg_temp.begin_client('c0', pg_temp.tid(701), 'crust_growth'), 'not_needed:-:-',
  'a growth read waits for the capture''s headcount');
select is(pg_temp.as_role('provena_worker', $q$select pg_catalog.count(*)::text from private.begin_client_company_stage_lookup(
  pg_catalog.gen_random_uuid(), 'exa_company') as r where r.outcome = 'not_found'$q$), '1', 'an unknown job is not found');
select is(pg_temp.as_role('provena_worker', $q$select pg_catalog.count(*)::text from private.begin_client_company_stage_lookup(
  pg_temp.tid(701), 'sideways') as r where r.outcome = 'invalid_request'$q$), '1', 'an unknown kind is refused');
select is(pg_temp.begin_client('c1', pg_temp.tid(701), 'exa_company'), 'admitted:Switch Client:switch.example.test',
  'the capture of the job is admitted with the Company''s name and website');
select is(pg_temp.begin_client('c1b', pg_temp.tid(701), 'exa_company'), 'already_dispatched:-:-',
  'and is never admitted twice for one job');
select pg_temp.x($q$update app.autonomous_sourcing_stage_lookups set dispatched_at = pg_catalog.now() - interval '16 minutes'
  where scope = 'client'$q$);
select is(pg_temp.begin_client('c2', pg_temp.tid(702), 'exa_company'), 'admitted:Switch Client:switch.example.test',
  'a later job is admitted and settles what a crash left dispatching for more than fifteen minutes');
select is(pg_temp.lookup_row('c1'), 'interrupted:7000:7000:lookup_interrupted', 'the lost call is interrupted at the reserve');
select is(pg_temp.record_stage('c2', 'found', 'exa-switch-client', 25, 5000000, 'series_a'), 'recorded',
  'the capture''s answer is recorded');
select is(pg_temp.client_row(23), 'provider:25:-:series_a:1', 'and the Company has a stage of its own at lock version 1');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events
  where action = 'autonomous_sourcing.client_stage_captured' and resource_id = %L$q$, pg_temp.tid(23))), '1',
  'one audit row says it was captured');
select is(pg_temp.q(pg_catalog.format('select private.client_company_stage_known(%L)::text', pg_temp.tid(23))), 'true',
  'and the Company''s stage is known');
select is(pg_temp.begin_client('c3', pg_temp.tid(702), 'crust_growth'), 'admitted:Switch Client:switch.example.test',
  'the growth read follows, for the same job');
select is(pg_temp.record_stage('c3', 'found', null, null, null, null, 3000, 55, 15000, true), 'recorded', 'and is recorded');
select is(pg_temp.client_row(23), 'provider:25:3000:series_a:2', 'the client''s growth is kept with the figures');
select is(pg_temp.begin_client('c4', pg_temp.tid(703), 'exa_company'), 'admitted:Switch Client:switch.example.test',
  'a later capture is admitted');
select is(pg_temp.record_stage('c4', 'found', 'exa-switch-client', 31, 6000000, 'series_a'), 'recorded', 'its answer is recorded');
select is(pg_temp.client_row(23), 'provider:31:3000:series_a:3', 'it renews the figures and keeps the growth read before');
select is(pg_temp.begin_client('c5', pg_temp.tid(704), 'exa_company'), 'admitted:Switch Client:switch.example.test',
  'a capture is in flight when a Member enters the figures');
select is(pg_temp.set_stage(23, 3, pg_catalog.gen_random_uuid(), 40, 1000, 'series_b', null), 'saved:4:false',
  'the Member saves their own');
select is(pg_temp.record_stage('c5', 'found', 'exa-switch-client', 99, 1, 'seed'), 'recorded', 'the late answer is recorded as a lookup');
select is(pg_temp.client_row(23), 'member:40:1000:series_b:4', 'and does not change the Member''s figures');

-- ---------------------------------------------------------------------------
-- The Companies tab: the doors a deployed build calls leave the new reasons out.
-- ---------------------------------------------------------------------------

create function pg_temp.list_read(p_door integer, p_name text) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  if p_door = 3 then
    select * into r from private.load_autonomous_sourcing_target_list_v3(pg_temp.tid(11), pg_temp.au(11), pg_temp.tid(100));
  elsif p_door = 2 then
    select * into r from private.load_autonomous_sourcing_target_list_v2(pg_temp.tid(11), pg_temp.au(11), pg_temp.tid(100));
  else
    select * into r from private.load_autonomous_sourcing_target_list(pg_temp.tid(11), pg_temp.au(11), pg_temp.tid(100));
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return coalesce((select company.entry ->> 'status' || ':' || coalesce(company.entry ->> 'statusReason', '-') || ':'
      || coalesce(company.entry -> 'stage' ->> 'headcount', '-') || ':'
      || coalesce(company.entry -> 'stage' ->> 'growthBasisPoints', '-')
    from pg_catalog.jsonb_array_elements(r.companies_json) as company(entry)
    where company.entry ->> 'name' = p_name), 'absent');
end
$function$;
create function pg_temp.list_client(p_door integer) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_target_list_v3(pg_temp.tid(11), pg_temp.au(11), pg_temp.tid(100));
  execute pg_catalog.format('set local role %I', caller);
  return (r.list_json ->> 'clientName') || ':' || (r.list_json -> 'clientStage' ->> 'headcount') || ':'
    || (r.list_json -> 'clientStage' ->> 'growthBasisPoints') || ':' || (r.list_json -> 'clientStage' ->> 'latestRound');
end
$function$;
grant execute on function pg_temp.list_read(integer, text), pg_temp.list_client(integer) to public;
select is(pg_temp.list_read(3, 'Cognition'), 'dropped:above_client:350:50000',
  'the third door shows the reason a company was left out and the figures that decided it');
select is(pg_temp.list_read(3, 'Held Co'), 'queued:-:12:-', 'and a company with a size and no growth');
select is(pg_temp.list_read(3, 'Anthropic'), 'queued:-:3500:18000', 'and a pinned company, queued with its figures');
select is(pg_temp.list_read(2, 'Cognition'), 'dropped:-:-:-', 'the second door leaves the reason out for a build that does not know it');
select is(pg_temp.list_read(1, 'Cognition'), 'dropped:-:-:-', 'and so does the first');
select is(pg_temp.list_client(3), 'Warp Client:60:4000:series_b', 'the third door names the client and its stage');

-- The first door of a deployed build reads the engine's new reasons for a build that fails to start.
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_target_companies
  where role_id = %L and status = 'dropped' and status_reason in ('above_client', 'stage_unknown')$q$, pg_temp.tid(100))),
  '2', 'the engine wrote the new reasons that the first doors leave out');

-- ---------------------------------------------------------------------------
-- A build that ends cannot open the first cycle for a client with no stage, and the old doors say so softly.
-- ---------------------------------------------------------------------------

create temporary table build_ids (label text primary key, build_id uuid not null, token uuid) on commit drop;
grant all on build_ids to public;
create function pg_temp.switch_on(p_role integer, p_label text) returns text language plpgsql as $function$
declare caller text := current_user; r record; build_ref uuid; claimed record;
begin
  set local role provena_web;
  select * into r from private.set_autonomous_sourcing(pg_temp.tid(11), pg_temp.au(11), pg_temp.tid(p_role * 100),
    true, 0, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  set local role provena_migrator;
  select build_row.id into build_ref from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.role_id = pg_temp.tid(p_role * 100) order by build_row.created_at desc limit 1;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_target_list_build(build_ref);
  insert into pg_temp.build_ids values (p_label, build_ref, claimed.claim_token);
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || claimed.outcome;
end
$function$;
grant execute on function pg_temp.switch_on(integer, text) to public;
-- Company 23 has a stage by now: the Member's own is taken away so that its two Roles start without one.
select pg_temp.x($q$delete from app.client_company_stages where company_id = '00000000-0000-4000-8000-000003570023'$q$);
select is(pg_temp.switch_on(7, 'new'), 'enabled:claimed', 'a Member switches a Role of a Company with no stage on, and its build is claimed');
select is(pg_temp.switch_on(8, 'old'), 'enabled:claimed', 'and another');
create function pg_temp.fail_build(p_label text, p_door integer) returns text language plpgsql as $function$
declare caller text := current_user; r record; entry record;
begin
  select * into entry from pg_temp.build_ids where label = p_label;
  set local role provena_worker;
  if p_door = 2 then
    select * into r from private.fail_autonomous_sourcing_target_list_build_v2(entry.build_id, entry.token, 'prompt_unavailable');
  else
    select * into r from private.fail_autonomous_sourcing_target_list_build(entry.build_id, entry.token, 'prompt_unavailable');
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || coalesce(r.cycle_start_outcome, '-');
end
$function$;
create function pg_temp.build_read(p_role integer, p_door integer) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  if p_door = 2 then
    select * into r from private.load_autonomous_sourcing_target_list_build_v2(pg_temp.tid(11), pg_temp.au(11), pg_temp.tid(p_role * 100));
  else
    select * into r from private.load_autonomous_sourcing_target_list_build(pg_temp.tid(11), pg_temp.au(11), pg_temp.tid(p_role * 100));
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || coalesce(r.build_json ->> 'cycleStartOutcome', '-');
end
$function$;
grant execute on function pg_temp.fail_build(text, integer), pg_temp.build_read(integer, integer) to public;
select is(pg_temp.fail_build('new', 2), 'failed:client_stage_unknown', 'a build that ends reports that no cycle could start for want of the stage');
select is(pg_temp.fail_build('old', 1), 'failed:company_brain_missing', 'the door a deployed worker calls reads it as the nearest code it knows');
select is(pg_temp.q($q$select pg_catalog.string_agg(build_row.cycle_start_outcome, ',' order by build_row.role_id)
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.role_id in ('00000000-0000-4000-8000-000003570700', '00000000-0000-4000-8000-000003570800')$q$),
  'client_stage_unknown,client_stage_unknown', 'both builds stored the real outcome');
select is(pg_temp.build_read(7, 2), 'loaded:client_stage_unknown', 'the Companies page of the new build reads it as it is');
select is(pg_temp.build_read(7, 1), 'loaded:company_brain_missing', 'and a deployed build reads the nearest code it knows');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles
  where role_id in ('00000000-0000-4000-8000-000003570700', '00000000-0000-4000-8000-000003570800')$q$), '0',
  'and no cycle was opened');
select is(pg_temp.as_role('provena_worker', $q$select r.outcome from private.complete_autonomous_sourcing_target_list_build(
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as r$q$), pg_temp.as_role('provena_worker',
  $q$select r.outcome from private.complete_autonomous_sourcing_target_list_build_v2(pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid()) as r$q$), 'the completing door and its wrapper answer a build they do not know alike');

-- ---------------------------------------------------------------------------
-- The new quick pick.
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select private.autonomous_sourcing_review_picks_valid('rejected', array['company_too_strong'])::text$q$), 'true',
  'a Member can reject with the pick that the company is too strong');
select is(pg_temp.q($q$select private.autonomous_sourcing_review_picks_valid('rejected', array['company_too_strong', 'wrong_level'])::text$q$), 'true',
  'beside another pick');
select is(pg_temp.q($q$select private.autonomous_sourcing_review_picks_valid('rejected', array['company_too_strong', 'company_too_strong'])::text$q$), 'false',
  'but not twice');
select is(pg_temp.q($q$select private.autonomous_sourcing_review_picks_valid('approved', array['company_too_strong'])::text$q$), 'false',
  'and an approval cannot carry it');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_review_decisions (role_id, result_id, person_id, cycle_id,
    judgement_id, decision, quick_picks, decided_by_member_id)
  select result_row.role_id, result_row.id, result_row.person_id, judgement_row.cycle_id, judgement_row.id,
    'rejected', array['company_too_strong'], '00000000-0000-4000-8000-000003570011'
  from app.autonomous_sourcing_results as result_row
  join app.autonomous_sourcing_judgements as judgement_row on judgement_row.result_id = result_row.id
  where result_row.id = (select result_id from pg_temp.queued_results where label = 'q-small')$q$), 'ok',
  'the decision table accepts a rejection with the pick');
select is(pg_temp.trap($q$insert into app.autonomous_sourcing_review_decisions (role_id, result_id, person_id, cycle_id,
    judgement_id, decision, quick_picks, decided_by_member_id)
  select result_row.role_id, result_row.id, result_row.person_id, judgement_row.cycle_id, judgement_row.id,
    'rejected', array['company_too_weak'], '00000000-0000-4000-8000-000003570011'
  from app.autonomous_sourcing_results as result_row
  join app.autonomous_sourcing_judgements as judgement_row on judgement_row.result_id = result_row.id
  where result_row.id = (select result_id from pg_temp.queued_results where label = 'q-small')$q$),
  'autonomous_sourcing_review_decisions_picks_check', 'and no pick the lists do not hold');
select is(pg_temp.trap($q$update app.autonomous_sourcing_target_companies set status = 'dropped', status_reason = 'too_strong_rejects'
  where id = (select id from app.autonomous_sourcing_target_companies limit 1)$q$), 'ok',
  'the table accepts the reason that a cluster of rejects writes');
select is(pg_temp.trap($q$update app.autonomous_sourcing_target_companies set status = 'dropped', status_reason = 'too_weak'
  where id = (select id from app.autonomous_sourcing_target_companies limit 1)$q$),
  'autonomous_sourcing_target_companies_status_reason_check', 'and no other reason');

-- ---------------------------------------------------------------------------
-- A cycle that was queued when the client's stage was lost, and a client with no stage at all, plan and
-- search nothing.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(24), 'Lost Stage Client', 'stage-lost', 'lost.example.test', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source, observed_at)
values (pg_temp.tid(24), 60, 'provider', pg_catalog.now());
insert into app.company_brains (id, company_id) values (pg_temp.tid(44), pg_temp.tid(24));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(54), pg_temp.tid(44), 1, 'human_edit', 1, 'stage-fixture-4', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(54) where id = pg_temp.tid(44);
select pg_temp.mk_role(9, 24, array['Quiet Co A', 'Quiet Co B']);
select pg_temp.mk_role(10, 21, array['Failing Co', 'Unsent Co', 'Refused Co']);
select pg_temp.mk_role(11, 21, array['Older Co']);
reset role;

select pg_temp.void(pg_temp.open_cycle(9));
select is(pg_temp.states(9), 'Quiet Co A=queued:-,Quiet Co B=queued:-',
  'a cycle is open with its companies queued while the client has a stage');
select pg_temp.x(pg_catalog.format($q$delete from app.client_company_stages where company_id = %L$q$,
  pg_temp.tid(24)));
select is(pg_temp.pclaim(pg_temp.cyc(9)), 'claimed', 'the persona claim of that cycle runs');
select is(pg_temp.states(9),
  'Quiet Co A=dropped:stage_unknown,Quiet Co B=dropped:stage_unknown',
  'and holds every company that is not pinned, because nothing can be shown to be weaker');
select is(pg_temp.plan(pg_temp.cyc(9)), '-', 'so no company is planned for a persona');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_searches where cycle_id = %L$q$, pg_temp.cyc(9))), '0',
  'and no search is planned, so nothing is paid for');
select is(pg_temp.aud(pg_temp.tgn(9, 'Quiet Co A'), 'autonomous_sourcing.target_dropped'), 1,
  'one audit row records each hold');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_stage_pending(%L)$q$, pg_temp.cyc(9))), '0',
  'and nothing is looked up while the client has no stage');
select pg_temp.x(pg_catalog.format($q$insert into app.client_company_stages (company_id, headcount, source,
  observed_at) values (%L, 60, 'provider', pg_catalog.now())$q$, pg_temp.tid(24)));
select is(pg_temp.q(pg_catalog.format('select private.apply_autonomous_sourcing_company_stage(%L)::text',
  pg_temp.tid(900))), '0', 'once the stage is known the held companies are read against it again');
select is(pg_temp.states(9), 'Quiet Co A=dropped:stage_unknown,Quiet Co B=dropped:stage_unknown',
  'and, with no size known for them yet, stay held until a lookup answers');

-- ---------------------------------------------------------------------------
-- What the cycle gate waits for is what a cycle can fetch.
-- ---------------------------------------------------------------------------

create function pg_temp.pending(p_cycle uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(pending.kind || '/'
      || pending.provider_company_id, ',' order by pending.list_position)
    from private.autonomous_sourcing_stage_pending(%L) as pending$q$, p_cycle)), '-')
$function$;
create function pg_temp.awaiting(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_targets_awaiting_stage(%L)::text',
    pg_temp.tid(p_role * 100)))
$function$;
-- Settled lookups of one company by the cycles of other Roles, as a run of cycles would have left them.
create function pg_temp.settle_lookups(p_company text, p_status text, p_skip integer, p_count integer)
returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_stage_lookups (scope, kind,
      company_id, role_id, cycle_id, job_run_id, provider_company_id, query_text, status, error_code,
      reserved_micro_usd, settled_at)
    select 'cycle', 'exa_company', role_row.company_id, cycle_row.role_id, cycle_row.id,
      cycle_row.job_run_id, %L, 'Lookup', %L,
      case %L when 'failed' then 'provider_unavailable' else null end, 7000, pg_catalog.now()
    from (select cycle_row.* from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.role_id not in (%L, %L, %L)
      order by cycle_row.id offset %s limit %s) as cycle_row
    join app.roles as role_row on role_row.id = cycle_row.role_id$q$,
    p_company, p_status, p_status, pg_temp.tid(900), pg_temp.tid(1000), pg_temp.tid(1100), p_skip, p_count))
$function$;
grant execute on function pg_temp.pending(uuid), pg_temp.awaiting(integer),
  pg_temp.settle_lookups(text, text, integer, integer) to public;

select pg_temp.void(pg_temp.open_cycle(10));
select is(pg_temp.claim_stage(pg_temp.cyc(10), 'targets'),
  'claimed:exa_company/exa-failing-co,exa_company/exa-unsent-co,exa_company/exa-refused-co',
  'a cycle looks up each company that has no facts');
select is(pg_temp.awaiting(10), 'true', 'and the gate waits for them');
-- A name the code refuses to send is settled as a miss at no cost.
select is(pg_temp.begin_stage('refused', pg_temp.cyc(10), 'exa_company', 'exa-refused-co'),
  'admitted:Refused Co:refusedco.example.test', 'the intent for the refused name is written');
select is(pg_temp.record_stage('refused', 'not_returned', null, null, null, null, null, null, 0, false),
  'recorded', 'and settled as a miss that cost nothing');
select is(pg_temp.stage_row('exa-refused-co'), 'not_returned:-:-:none:-', 'the miss is the company''s stage row');
select is(pg_temp.pending(pg_temp.cyc(10)), 'exa_company/exa-failing-co,exa_company/exa-unsent-co',
  'so the refused name is no longer fetched');
select is(pg_temp.awaiting(10), 'true', 'while the other two can still be fetched the gate waits');
-- Failed lookups are tried again by the next cycle, but not for ever.
select pg_temp.settle_lookups('exa-failing-co', 'failed', 0, 2);
select is(pg_temp.pending(pg_temp.cyc(10)), 'exa_company/exa-failing-co,exa_company/exa-unsent-co',
  'two failed lookups of a company are tried a third time');
select pg_temp.settle_lookups('exa-failing-co', 'failed', 2, 1);
select is(pg_temp.pending(pg_temp.cyc(10)), 'exa_company/exa-unsent-co',
  'a company whose lookups failed three times is given up on, held as unknown');
select pg_temp.settle_lookups('exa-unsent-co', 'not_sent', 0, 2);
select is(pg_temp.pending(pg_temp.cyc(10)), 'exa_company/exa-unsent-co',
  'two lookups that were never sent are tried again');
select pg_temp.settle_lookups('exa-unsent-co', 'not_sent', 2, 1);
select is(pg_temp.pending(pg_temp.cyc(10)), '-', 'and three that were never sent are given up on too');
select is(pg_temp.awaiting(10), 'false',
  'so the gate no longer waits for companies a cycle cannot fetch, and the Role''s targets can be exhausted');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_targets_exhausted(%L)::text',
  pg_temp.tid(1000))), 'false',
  'the targets are not exhausted while the companies are still queued for the plan');

-- A company only an older Role Brain version named is not planned, so it is not waited for.
select pg_temp.void(pg_temp.open_cycle(11));
select is(pg_temp.awaiting(11), 'true', 'a company the approved version named is waited for');
select pg_temp.x(pg_catalog.format($q$with new_version as (
    insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
      content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
    select pg_catalog.gen_random_uuid(), brain_row.id, 2, 'human_edit', 1, 'stage-role-11-v2',
      '{}'::jsonb, %L, '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
    from app.role_brains as brain_row where brain_row.role_id = %L
    returning id, role_brain_id)
  update app.role_brains as brain_row set current_version_id = new_version.id,
    latest_approved_version_id = new_version.id
  from new_version where brain_row.id = new_version.role_brain_id$q$,
  pg_temp.tid(11), pg_temp.tid(1100)));
select is(pg_temp.awaiting(11), 'false',
  'once a newer version is approved, the older version''s company is not waited for');
select is(pg_temp.pending(pg_temp.cyc(11)), 'exa_company/exa-older-co',
  'while the cycle pinned to the older version still looks it up');

-- ---------------------------------------------------------------------------
-- The quick pick as a deployed build reads it.
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select private.autonomous_sourcing_pick_codes_for_deployed_build(
  '["company_too_strong"]'::jsonb)::text$q$), '["wrong_company_type"]',
  'a rejection that carried only the new pick keeps a pick the old build knows');
select is(pg_temp.q($q$select private.autonomous_sourcing_pick_codes_for_deployed_build(
  '["wrong_level", "company_too_strong", "wrong_company_type"]'::jsonb)::text$q$),
  '["wrong_level", "wrong_company_type"]', 'a person is never given the same pick twice');
select is(pg_temp.q($q$select private.autonomous_sourcing_pick_codes_for_deployed_build(
  '["location", "other"]'::jsonb)::text$q$), '["location", "other"]', 'and the other picks are as they were');
select is(pg_temp.q($q$select private.autonomous_sourcing_document_for_deployed_build(
  '{"examples": [{"kind": "rejected", "quickPicks": ["company_too_strong"]}],
    "decisions": [{"decision": "rejected", "quickPicks": ["company_too_strong", "job_hopper"],
      "note": "company_too_strong stays in a note"}], "lines": ["company_too_strong"]}'::jsonb)::text$q$),
  '{"lines": ["company_too_strong"], "examples": [{"kind": "rejected", "quickPicks": ["wrong_company_type"]}], "decisions": [{"note": "company_too_strong stays in a note", "decision": "rejected", "quickPicks": ["wrong_company_type", "job_hopper"]}]}',
  'a document is mapped in every quickPicks list at any depth and nowhere else');
select is(pg_temp.q($q$select private.autonomous_sourcing_document_for_deployed_build('null'::jsonb)::text$q$),
  'null', 'a document that is JSON null stays null');
select is(pg_temp.q($q$select coalesce(private.autonomous_sourcing_document_for_deployed_build(null)::text, 'none')$q$),
  'none', 'and one that is no document stays none');

create function pg_temp.queue_picks(p_door text) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  if p_door = 'old' then
    select * into r from private.load_autonomous_sourcing_review_queue_v2(pg_temp.tid(11), pg_temp.au(11),
      pg_temp.tid(400));
  else
    select * into r from private.load_autonomous_sourcing_review_queue_v3(pg_temp.tid(11), pg_temp.au(11),
      pg_temp.tid(400));
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return (select coalesce(pg_catalog.string_agg(pick.code, ',' order by pick.code), '-')
    from pg_catalog.jsonb_array_elements(r.decided_json) as decided(entry)
    cross join lateral pg_catalog.jsonb_array_elements_text(decided.entry -> 'quickPicks') as pick(code));
end
$function$;
grant execute on function pg_temp.queue_picks(text) to public;
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_review_decisions
  where 'company_too_strong' = any (quick_picks)$q$), '3',
  'three stored decisions carry the new pick');
select ok(pg_temp.queue_picks('new') like '%company_too_strong%',
  'the review queue of the new build reads the pick as stored');
select ok(pg_temp.queue_picks('old') is not null and pg_temp.queue_picks('old') not like '%company_too_strong%'
  and pg_temp.queue_picks('old') like '%wrong_company_type%',
  'the review queue a deployed build calls never returns it, and says wrong_company_type instead');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
  where namespace_row.nspname = 'private'
    and proc_row.proname in ('begin_autonomous_sourcing_judgement_batch_v2',
      'begin_autonomous_sourcing_learning_attempt', 'load_autonomous_sourcing_learnings',
      'load_autonomous_sourcing_review_queue_v2', 'load_autonomous_sourcing_role_brain_suggestions')
    and proc_row.prosrc like '%autonomous_sourcing_document_for_deployed_build%'
    and proc_row.prosrc not like '%quick_picks%'), 5,
  'each of the five doors a deployed build reads picks from maps its document and holds no picks of its own');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
  where namespace_row.nspname = 'private'
    and proc_row.proname in ('begin_autonomous_sourcing_judgement_batch_v3',
      'begin_autonomous_sourcing_learning_attempt_v2', 'load_autonomous_sourcing_learnings_v2',
      'load_autonomous_sourcing_review_queue_v3', 'load_autonomous_sourcing_role_brain_suggestions_v2')
    and proc_row.prosrc not like '%autonomous_sourcing_document_for_deployed_build%'), 5,
  'and the five doors the new build calls do not map it');

select * from finish();
rollback;
