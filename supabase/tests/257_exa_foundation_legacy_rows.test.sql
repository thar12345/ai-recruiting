-- PRO-481 migration 20261031000100 rewrites populated tables: it backfills every
-- app.person_profile_snapshots row under a 120 second statement budget, widens
-- the snapshot checks, retypes the company fact keys, and revalidates the
-- candidate_evaluations kind check against every row. The seeds hold no
-- snapshots, so the migration itself has only ever run on empty tables. This
-- suite stores rows in the shapes the deployed build wrote before the migration
-- and proves that the live constraints admit them and that the backfill
-- statement, replayed over them, gives the value each shape must end up with. It
-- also proves that provider is held immutable like the other provenance columns
-- and that redaction still works.
--
-- It cannot run the migration's own UPDATE: pgTAP runs after every migration,
-- so the statement below is a copy and must be kept equal to the migration's
-- section 5. The timed run over a populated database, which executes the real
-- migration file, is scripts/database/rehearse-exa-foundation.ts.
begin;

select plan(37);

-- ---------------------------------------------------------------------------
-- The migration leaves the immutability guard enabled.
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.count(*)::integer
   from pg_catalog.pg_trigger as trigger_row
   where trigger_row.tgrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
     and trigger_row.tgname = 'person_profile_snapshots_immutable'
     and trigger_row.tgenabled = 'O'),
  1,
  'the snapshot immutability trigger is enabled once the backfill has run'
);

-- ---------------------------------------------------------------------------
-- Snapshots written before the provider column existed.
-- ---------------------------------------------------------------------------

set local role provena_migrator;

insert into app.people (id, full_name)
values ('00000000-0000-4000-8000-000000025701', 'Legacy Snapshot Person');

select lives_ok(
  $sql$
    insert into app.person_profile_snapshots (
      id, person_id, profile_schema_version, full_name, profile_json,
      content_checksum, observed_at, evidence_scope, profile_redacted_at
    ) values
      ('00000000-0000-4000-8000-000000025711', '00000000-0000-4000-8000-000000025701',
       3, 'Legacy Search', '{"schemaVersion":3}', 'a-search', '2026-10-01T00:00:00Z',
       'search', null),
      ('00000000-0000-4000-8000-000000025712', '00000000-0000-4000-8000-000000025701',
       4, 'Legacy Enrich', '{"schemaVersion":4}', 'b-enrich', '2026-10-01T00:00:00Z',
       'profile_enrich', null),
      ('00000000-0000-4000-8000-000000025713', '00000000-0000-4000-8000-000000025701',
       2, 'Legacy Import', '{"schemaVersion":2}', 'c-import', '2026-10-01T00:00:00Z',
       'import', null),
      ('00000000-0000-4000-8000-000000025714', '00000000-0000-4000-8000-000000025701',
       3, 'Legacy Redacted', '{"redacted":true}', 'd-redacted', '2026-10-01T00:00:00Z',
       'search', '2026-10-15T00:00:00Z')
  $sql$,
  'a snapshot written before the provider column, in every pre-migration evidence scope and redacted, passes the widened checks'
);

select lives_ok(
  $sql$
    insert into app.person_profile_snapshots (
      id, person_id, profile_schema_version, full_name, profile_json,
      content_checksum, observed_at, evidence_scope, provider
    ) values
      ('00000000-0000-4000-8000-000000025715', '00000000-0000-4000-8000-000000025701',
       5, 'Written By Exa', '{"schemaVersion":5}', 'e-exa', '2026-10-31T00:00:00Z',
       'exa_search', 'exa')
  $sql$,
  'a snapshot written after the migration, by Exa, passes the same checks'
);

select is(
  (select pg_catalog.count(*)::integer
   from app.person_profile_snapshots as snapshot_row
   where snapshot_row.person_id = '00000000-0000-4000-8000-000000025701'
     and snapshot_row.provider is null),
  4,
  'the four pre-migration snapshots carry no provider until the backfill reaches them'
);

select throws_ok(
  $sql$
    insert into app.person_profile_snapshots (
      id, person_id, profile_schema_version, full_name, profile_json,
      content_checksum, observed_at, evidence_scope
    ) values (
      '00000000-0000-4000-8000-000000025716', '00000000-0000-4000-8000-000000025701',
      3, 'Bad Scope', '{}', 'f-bad-scope', '2026-10-01T00:00:00Z', 'unknown_scope'
    )
  $sql$,
  '23514',
  null,
  'the widened evidence scope check still refuses an unknown scope'
);

select throws_ok(
  $sql$
    insert into app.person_profile_snapshots (
      id, person_id, profile_schema_version, full_name, profile_json,
      content_checksum, observed_at, provider
    ) values (
      '00000000-0000-4000-8000-000000025717', '00000000-0000-4000-8000-000000025701',
      3, 'Bad Provider', '{}', 'g-bad-provider', '2026-10-01T00:00:00Z', 'clay'
    )
  $sql$,
  '23514',
  null,
  'the provider check refuses a provider outside crust, exa and import'
);

-- Without the guard switched off, the backfill cannot reach any snapshot: it
-- refuses a redacted row outright and, since provider is held like the other
-- provenance columns, an unredacted row too. The refused statements change
-- nothing: the migration therefore has to disable the guard for this one
-- statement, as its section 5 does, and re-create the guard afterwards.
select throws_ok(
  $sql$
    update app.person_profile_snapshots
    set provider = case evidence_scope when 'import' then 'import' else 'crust' end
    where provider is null and profile_redacted_at is not null
  $sql$,
  '55000',
  'A redacted person profile snapshot cannot be changed again.',
  'the immutability guard refuses a backfill that reaches a redacted snapshot'
);

select throws_ok(
  $sql$
    update app.person_profile_snapshots
    set provider = case evidence_scope when 'import' then 'import' else 'crust' end
    where provider is null and profile_redacted_at is null
  $sql$,
  '55000',
  'Person profile snapshot content is immutable.',
  'the immutability guard refuses a backfill that reaches an unredacted snapshot'
);

select is(
  (select pg_catalog.count(*)::integer
   from app.person_profile_snapshots as snapshot_row
   where snapshot_row.person_id = '00000000-0000-4000-8000-000000025701'
     and snapshot_row.provider is null),
  4,
  'the refused statement left every snapshot as it was'
);

-- Copy of the migration's section 5. Keep it equal to the migration.
alter table app.person_profile_snapshots
  disable trigger person_profile_snapshots_immutable;

update app.person_profile_snapshots
set provider = case evidence_scope when 'import' then 'import' else 'crust' end
where provider is null;

alter table app.person_profile_snapshots
  enable trigger person_profile_snapshots_immutable;

select is(
  (select pg_catalog.string_agg(
     snapshot_row.evidence_scope || '=' || snapshot_row.provider,
     ',' order by snapshot_row.content_checksum)
   from app.person_profile_snapshots as snapshot_row
   where snapshot_row.person_id = '00000000-0000-4000-8000-000000025701'),
  'search=crust,profile_enrich=crust,import=import,search=crust,exa_search=exa',
  'search and profile_enrich snapshots end up crust, import ends up import, and the row Exa wrote is untouched'
);

select is(
  (select pg_catalog.count(*)::integer
   from app.person_profile_snapshots as snapshot_row
   where snapshot_row.provider is null),
  0,
  'no snapshot is left without a provider'
);

select is(
  (select snapshot_row.provider
     || ':' || (snapshot_row.profile_json = '{"redacted":true}'::pg_catalog.jsonb)::pg_catalog.text
     || ':' || (snapshot_row.profile_redacted_at is not null)::pg_catalog.text
   from app.person_profile_snapshots as snapshot_row
   where snapshot_row.id = '00000000-0000-4000-8000-000000025714'),
  'crust:true:true',
  'the redacted snapshot got its provider and is still redacted'
);

select is(
  (select pg_catalog.count(*)::integer
   from pg_catalog.pg_trigger as trigger_row
   where trigger_row.tgrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
     and trigger_row.tgname = 'person_profile_snapshots_immutable'
     and trigger_row.tgenabled = 'O'),
  1,
  'the guard is enabled again after the backfill'
);

select throws_ok(
  $sql$
    update app.person_profile_snapshots
    set full_name = 'Rewritten'
    where id = '00000000-0000-4000-8000-000000025711'
  $sql$,
  '55000',
  'Person profile snapshot content is immutable.',
  'a snapshot''s content is immutable again after the backfill'
);

select throws_ok(
  $sql$
    update app.person_profile_snapshots
    set provider = 'exa'
    where id = '00000000-0000-4000-8000-000000025711'
  $sql$,
  '55000',
  'Person profile snapshot content is immutable.',
  'the provider of an unredacted snapshot cannot be changed'
);

select lives_ok(
  $sql$
    update app.person_profile_snapshots
    set profile_json = '{"redacted":true}'::pg_catalog.jsonb,
        profile_redacted_at = '2026-10-31T00:00:00Z'
    where id = '00000000-0000-4000-8000-000000025712'
  $sql$,
  'redaction still moves only the profile and its timestamp on a snapshot that has a provider'
);

select is(
  (select snapshot_row.provider
     || ':' || (snapshot_row.profile_json = '{"redacted":true}'::pg_catalog.jsonb)::pg_catalog.text
   from app.person_profile_snapshots as snapshot_row
   where snapshot_row.id = '00000000-0000-4000-8000-000000025712'),
  'crust:true',
  'the redacted snapshot keeps its provider'
);

select throws_ok(
  $sql$
    update app.person_profile_snapshots
    set provider = 'exa'
    where id = '00000000-0000-4000-8000-000000025714'
  $sql$,
  '55000',
  'A redacted person profile snapshot cannot be changed again.',
  'a redacted snapshot cannot be changed again after the backfill'
);

-- ---------------------------------------------------------------------------
-- Evaluations written before evidence version 7. The rows are stored under
-- session_replication_role = replica because their parents are not the subject.
-- Only the check constraints, which replica mode does not disable, are.
-- ---------------------------------------------------------------------------

reset role;
set local session_replication_role = replica;
set local role provena_migrator;

select lives_ok(
  $sql$
    insert into app.candidate_evaluations (
      id, sourcing_run_result_id, role_id, person_id, strategy_version_id,
      profile_snapshot_id, ai_run_id, score, tier, ranking_reason,
      thresholds_version, evaluation_kind, checklist_evidence_json
    )
    select
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-000000025702', pg_catalog.gen_random_uuid(),
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
      case when shape.with_ai then pg_catalog.gen_random_uuid() end,
      shape.score, shape.tier, shape.reason, 1, shape.kind,
      shape.evidence::pg_catalog.jsonb
    from (values
      ('judgement', 70::numeric, 2::smallint, 'ranked by judgement', null::text, true),
      ('deterministic', 60, 2, 'signal_criteria_only', null, false),
      ('not_ranked', null, null, 'no_scorable_ranking_criteria', null, false),
      ('checklist', 95, 1, 'checklist_match', '{"schemaVersion":1}', false),
      ('checklist', null, 2, 'checklist_near_miss', '{"schemaVersion":2}', false),
      ('checklist', 90, 1, 'checklist_match',
        '{"schemaVersion":3,"judgement":{"state":"complete"}}', true),
      ('checklist', 80, 1, 'checklist_match',
        '{"schemaVersion":4,"judgement":{"state":"none"}}', false),
      ('checklist', 75, 2, 'checklist_near_miss',
        '{"schemaVersion":5,"judgement":{"state":"complete"}}', true),
      ('checklist', 85, 1, 'checklist_match',
        '{"schemaVersion":6,"evaluatorVersion":1,"judgement":{"state":"complete"}}', true),
      ('checklist', 85, 1, 'checklist_match',
        '{"schemaVersion":6,"evaluatorVersion":1,"judgement":{"state":"none"}}', false),
      ('checklist', 88, 1, 'checklist_match',
        '{"schemaVersion":7,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"complete"}}', true)
    ) as shape(kind, score, tier, reason, evidence, with_ai)
  $sql$,
  'every evaluation shape stored before evidence version 7, and a version 7 row, passes the revised kind check'
);

reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer
   from app.candidate_evaluations as evaluation_row
   where evaluation_row.role_id = '00000000-0000-4000-8000-000000025702'),
  11,
  'all eleven evaluation shapes are stored'
);

select throws_ok(
  $sql$
    insert into app.candidate_evaluations (
      sourcing_run_result_id, role_id, person_id, strategy_version_id,
      profile_snapshot_id, ai_run_id, score, tier, ranking_reason,
      thresholds_version, evaluation_kind, checklist_evidence_json
    ) values (
      '00000000-0000-4000-8000-000000025721', '00000000-0000-4000-8000-000000025702',
      '00000000-0000-4000-8000-000000025701', '00000000-0000-4000-8000-000000025722',
      '00000000-0000-4000-8000-000000025711', null, 80, 1, 'checklist_match',
      1, 'checklist',
      '{"schemaVersion":7,"evaluatorVersion":2,"judgement":{"state":"none"}}'
    )
  $sql$,
  '23514',
  null,
  'evidence version 7 without a provider and profile schema version is refused'
);

select throws_ok(
  $sql$
    insert into app.candidate_evaluations (
      sourcing_run_result_id, role_id, person_id, strategy_version_id,
      profile_snapshot_id, ai_run_id, score, tier, ranking_reason,
      thresholds_version, evaluation_kind, checklist_evidence_json
    ) values (
      '00000000-0000-4000-8000-000000025723', '00000000-0000-4000-8000-000000025702',
      '00000000-0000-4000-8000-000000025701', '00000000-0000-4000-8000-000000025724',
      '00000000-0000-4000-8000-000000025711', null, 80, 1, 'checklist_match',
      1, 'checklist',
      '{"schemaVersion":8,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"}}'
    )
  $sql$,
  '23514',
  null,
  'evidence version 8 is refused'
);

select throws_ok(
  $sql$
    insert into app.candidate_evaluations (
      sourcing_run_result_id, role_id, person_id, strategy_version_id,
      profile_snapshot_id, ai_run_id, score, tier, ranking_reason,
      thresholds_version, evaluation_kind, checklist_evidence_json
    ) values (
      '00000000-0000-4000-8000-000000025725', '00000000-0000-4000-8000-000000025702',
      '00000000-0000-4000-8000-000000025701', '00000000-0000-4000-8000-000000025726',
      '00000000-0000-4000-8000-000000025711', null, 80, 1, 'checklist_match',
      1, 'checklist',
      '{"schemaVersion":6,"judgement":{"state":"none"}}'
    )
  $sql$,
  '23514',
  null,
  'evidence version 6 without an evaluator version is still refused'
);

-- ---------------------------------------------------------------------------
-- Company facts written before the key became (provider, text id).
-- ---------------------------------------------------------------------------

select lives_ok(
  $sql$
    insert into app.company_facts (provider_company_id, name)
    values ('24301', 'Legacy Company'), ('9007199254740991', 'Largest Crust Id')
  $sql$,
  'a Crust company fact written without a provider, with a numeric id as text, passes the key check'
);

select lives_ok(
  $sql$
    insert into app.company_headcount_history (provider_company_id, observed_on, headcount)
    values ('24301', '2026-01-01', 10), ('24301', '2026-02-01', 12)
  $sql$,
  'headcount rows written without a provider join their company fact on (provider, id)'
);

select lives_ok(
  $sql$
    insert into app.company_funding_rounds (provider_company_id, announced_on, round_type, amount_usd)
    values ('24301', '2026-03-01', 'seed', 1000000)
  $sql$,
  'a funding round written without a provider joins its company fact on (provider, id)'
);

select is(
  (select pg_catalog.string_agg(fact_row.provider, ',' order by fact_row.provider_company_id)
   from app.company_facts as fact_row
   where fact_row.provider_company_id in ('24301', '9007199254740991')),
  'crust,crust',
  'a company fact written without a provider is a Crust fact'
);

select is(
  (select pg_catalog.count(*)::integer
   from app.company_headcount_history as history_row
   where history_row.provider = 'crust' and history_row.provider_company_id = '24301')
  + (select pg_catalog.count(*)::integer
     from app.company_funding_rounds as round_row
     where round_row.provider = 'crust' and round_row.provider_company_id = '24301'),
  3,
  'history and funding rows written without a provider are Crust rows'
);

select throws_ok(
  $sql$
    insert into app.company_facts (provider_company_id, name)
    values ('9007199254740992', 'Above The Largest Crust Id')
  $sql$,
  '23514',
  null,
  'a Crust id above the largest integer a JavaScript number holds is refused'
);

select throws_ok(
  $sql$
    insert into app.company_facts (provider_company_id, name)
    values ('0', 'Zero')
  $sql$,
  '23514',
  null,
  'a Crust id of zero is refused'
);

select throws_ok(
  $sql$
    insert into app.company_facts (provider_company_id, name)
    values ('007', 'Leading Zeros')
  $sql$,
  '23514',
  null,
  'a Crust id with leading zeros is refused'
);

select throws_ok(
  $sql$
    insert into app.company_headcount_history (provider_company_id, observed_on, headcount)
    values ('99999', '2026-01-01', 1)
  $sql$,
  '23503',
  null,
  'a headcount row for a company fact that does not exist is refused'
);

select throws_ok(
  $sql$
    delete from app.company_facts where provider_company_id = '24301'
  $sql$,
  '23503',
  null,
  'a company fact with history cannot be deleted'
);

select is(
  (select pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod)
   from pg_catalog.pg_attribute as attribute_row
   where attribute_row.attrelid = 'app.company_facts'::pg_catalog.regclass
     and attribute_row.attname = 'provider_company_id'),
  'text',
  'the company id is stored as text'
);

select is(
  (select pg_catalog.string_agg(
     constraint_row.conname, ',' order by constraint_row.conname)
   from pg_catalog.pg_constraint as constraint_row
   where constraint_row.conrelid = 'app.company_headcount_history'::pg_catalog.regclass
     and constraint_row.contype in ('p', 'f')),
  'company_headcount_history_pkey,company_headcount_history_provider_company_id_fkey',
  'headcount history keeps its key and its foreign key to the company fact'
);

select is(
  (select pg_catalog.string_agg(
     constraint_row.conname, ',' order by constraint_row.conname)
   from pg_catalog.pg_constraint as constraint_row
   where constraint_row.conrelid = 'app.company_funding_rounds'::pg_catalog.regclass
     and constraint_row.contype in ('p', 'f')),
  'company_funding_rounds_pkey,company_funding_rounds_provider_company_id_fkey',
  'funding rounds keep their key and their foreign key to the company fact'
);

select is(
  (select pg_catalog.count(*)::integer
   from pg_catalog.pg_constraint as constraint_row
   where constraint_row.conrelid in (
       'app.company_facts'::pg_catalog.regclass,
       'app.company_headcount_history'::pg_catalog.regclass,
       'app.company_funding_rounds'::pg_catalog.regclass,
       'app.person_profile_snapshots'::pg_catalog.regclass,
       'app.candidate_evaluations'::pg_catalog.regclass)
     and not constraint_row.convalidated),
  0,
  'every constraint on the rewritten tables is validated, none was added NOT VALID'
);

select * from finish();
rollback;
