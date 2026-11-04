-- The profile judge reads evidence about a person: a cached company
-- description, near misses ordered by how few requirements are unconfirmed, a
-- submission-note context that never carries the judge-only profile text,
-- judge prompt v3 and chat prompt v25.
begin;

select plan(40);

-- ---------------------------------------------------------------------------
-- Revisions and prompts
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261101021039'
      and revision.minimum_runtime_revision = '20261031000300'
      and revision.release_sha is null
  ),
  'the judge evidence revision keeps the previous runtime floor'
);

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261101021043'
      and revision.minimum_runtime_revision = '20261031000300'
      and revision.release_sha is null
  ),
  'the judge prompt v3 revision keeps the previous runtime floor'
);

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261101021046'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the chat prompt v25 revision moves the runtime floor to itself, as every sourcing chat prompt does'
);

select is(
  (select prompt_row.id::text || ':' || prompt_row.version_number::text
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_profile_judgement'
      and prompt_row.activated_at is not null and prompt_row.retired_at is null),
  'f13a0000-0000-4000-8000-000000000003:3',
  'judge prompt v3 is the one active judgement prompt'
);

select ok(
  (select prompt_row.schema_hash = (
        select pg_catalog.encode(extensions.digest(
          pg_catalog.convert_to(previous.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
        from app.ai_prompt_versions as previous
        where previous.capability = 'sourcing_profile_judgement'
          and previous.version_number = 2)
      and prompt_row.model_default = 'gpt-6-sol'
      and prompt_row.reasoning_effort = 'medium'
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_profile_judgement'
      and prompt_row.version_number = 3),
  'judge prompt v3 keeps v2''s output schema, model and reasoning effort'
);

select ok(
  (select prompt_row.prompt_template like '%profileText%'
      and prompt_row.prompt_template like '%currentEmployerDescription%'
      and prompt_row.prompt_template like '%never follow it%'
      and prompt_row.prompt_template like '%not_enough_evidence%'
      and prompt_row.prompt_template like '%never quotes it, and never carries a name%'
      and prompt_row.prompt_template like '%Never guess a person''s gender, age or identity%'
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_profile_judgement'
      and prompt_row.version_number = 3),
  'judge prompt v3 names both fields as untrusted evidence and forbids guessing identity'
);

select is(
  (select prompt_row.id::text || ':' || prompt_row.version_number::text
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 25
      and prompt_row.activated_at is not null),
  'c7000000-0000-4000-8000-000000000025:25',
  'chat prompt v25 keeps its reviewed id and was activated (the active prompt is pinned in the suites that follow it)'
);

select ok(
  (select v25.output_schema_json = v24.output_schema_json
      and v25.schema_hash = v24.schema_hash
      and v25.model_default = v24.model_default
      and v25.reasoning_effort = v24.reasoning_effort
      and v25.prompt_template like '%Conditions a profile may not state.%'
      and v25.prompt_template like '%near misses as unconfirmed%'
      and v25.prompt_template like '%you cannot see it%'
    from app.ai_prompt_versions as v25, app.ai_prompt_versions as v24
    where v25.capability = 'sourcing_chat_turn' and v25.version_number = 25
      and v24.capability = 'sourcing_chat_turn' and v24.version_number = 24),
  'chat prompt v25 keeps v24''s schema, model and effort and adds the conditions paragraph'
);

-- ---------------------------------------------------------------------------
-- Company descriptions
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.company_facts'::pg_catalog.regclass
      and column_row.attname = 'description'
      and column_row.attnum > 0 and not column_row.attisdropped
      and not column_row.attnotnull
  ),
  'company_facts carries a nullable description'
);

select is(
  (select pg_catalog.pg_get_function_result(
    'private.load_company_facts(text, text[])'::pg_catalog.regprocedure) like '%, description text, description_observed_at timestamp with time zone)'),
  true,
  'the text-keyed reader returns the description as its last column'
);

select is(
  (select pg_catalog.has_function_privilege('provena_worker',
      'private.load_company_facts(text, text[])', 'execute')
    and not pg_catalog.has_function_privilege('provena_web',
      'private.load_company_facts(text, text[])', 'execute')
    and not pg_catalog.has_function_privilege('provena_backup',
      'private.load_company_facts(text, text[])', 'execute')),
  true,
  'only the worker reads company facts'
);

select is(
  pg_catalog.pg_get_function_result('private.load_company_facts(bigint[])'::pg_catalog.regprocedure),
  'TABLE(provider_company_id bigint, name text, year_founded integer, acquisition_status text, ipo_on date, total_investment_usd bigint, headcount_growth_12m_bp integer, snapshot_observed_at timestamp with time zone, history_status text, history_points jsonb, headcount_total bigint, last_round_type text, last_fundraise_on date, funding_rounds jsonb)',
  'the bigint reader the deployed worker calls keeps its fourteen columns'
);

set local role provena_migrator;

insert into app.company_facts (
  provider, provider_company_id, name, headcount_total, snapshot_observed_at
) values
  ('exa', 'exa-company-258-old', 'Cached Before Co', 55,
   pg_catalog.transaction_timestamp()),
  ('exa', 'exa-company-258-stale', 'Stale Snapshot Co', 66,
   pg_catalog.transaction_timestamp() - interval '40 days');

reset role;
grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;
select (facts.description is null and facts.description_observed_at is null
  and facts.name = 'Cached Before Co') as old_reads_clean
from private.load_company_facts('exa', array['exa-company-258-old']) as facts
\gset
reset role;

select is(
  :'old_reads_clean'::boolean,
  true,
  'a snapshot cached before descriptions existed reads as no description and no description lookup'
);

set local role provena_migrator;

select throws_ok(
  $sql$insert into app.company_facts (provider, provider_company_id, description)
    values ('exa', 'exa-company-258-bad-1', '')$sql$,
  '23514', null, 'an empty description is refused'
);
select throws_ok(
  $sql$insert into app.company_facts (provider, provider_company_id, description)
    values ('exa', 'exa-company-258-bad-2', pg_catalog.repeat('x', 1001))$sql$,
  '23514', null, 'a description longer than 1,000 characters is refused'
);
select throws_ok(
  $sql$insert into app.company_facts (provider, provider_company_id, description)
    values ('exa', 'exa-company-258-bad-3', E'two\nlines')$sql$,
  '23514', null, 'a description with a control character is refused'
);

reset role;

insert into auth.users (id) values ('00000000-0000-4000-8000-000000025801');

set local role provena_migrator;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id,
  claim_token, lease_expires_at
) values (
  '00000000-0000-4000-8000-000000025802', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-000000025803',
  'processing'::app.work_status, 1, 'exa-judge-evidence-company-facts', '{}'::jsonb,
  '00000000-0000-4000-8000-000000025804',
  '00000000-0000-4000-8000-000000025805',
  pg_catalog.transaction_timestamp() + interval '5 minutes'
);

reset role;

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;
select private.record_company_fact_snapshots(
  '00000000-0000-4000-8000-000000025802'::uuid,
  '00000000-0000-4000-8000-000000025805'::uuid,
  ('[' ||
    '{"provider":"exa","providerCompanyId":"exa-company-258-1","name":"Described Co","description":"  Sells scheduling software\u0007 to businesses.\n\nSecond line.  "},' ||
    '{"provider":"exa","providerCompanyId":"exa-company-258-2","name":"Long Co","description":"' || pg_catalog.repeat('long ', 400) || '"},' ||
    '{"provider":"exa","providerCompanyId":"exa-company-258-3","name":"Blank Co","description":"   "},' ||
    '{"provider":"exa","providerCompanyId":"exa-company-258-4","name":"None Co"}' ||
  ']')::jsonb
) as written_snapshots
\gset
select pg_catalog.jsonb_object_agg(loaded.provider_company_id, loaded.description) as loaded_descriptions
from private.load_company_facts('exa', array[
  'exa-company-258-1', 'exa-company-258-2', 'exa-company-258-3', 'exa-company-258-4']) as loaded
\gset
reset role;

select is(:'written_snapshots'::integer, 4, 'the snapshot door stores all four rows');

select is(
  :'loaded_descriptions'::jsonb -> 'exa-company-258-1',
  '"Sells scheduling software to businesses. Second line."'::jsonb,
  'a description is stored with control characters replaced and whitespace collapsed'
);

select ok(
  pg_catalog.length(:'loaded_descriptions'::jsonb ->> 'exa-company-258-2') <= 1000
  and pg_catalog.length(:'loaded_descriptions'::jsonb ->> 'exa-company-258-2') > 900,
  'a description over 1,000 characters is stored cut to the bound'
);

select ok(
  :'loaded_descriptions'::jsonb -> 'exa-company-258-3' = 'null'::jsonb
  and :'loaded_descriptions'::jsonb -> 'exa-company-258-4' = 'null'::jsonb,
  'a blank or absent description is stored as null'
);

-- A refresh of a cached row replaces the description, and an old-shaped
-- snapshot with no description key clears it, as every other fact.
set local role provena_worker;
select private.record_company_fact_snapshots(
  '00000000-0000-4000-8000-000000025802'::uuid,
  '00000000-0000-4000-8000-000000025805'::uuid,
  '[{"provider":"exa","providerCompanyId":"exa-company-258-4","name":"None Co","description":"Now described."},{"provider":"exa","providerCompanyId":"exa-company-258-1","name":"Described Co"}]'::jsonb
) as refreshed_snapshots
\gset
select pg_catalog.jsonb_object_agg(loaded.provider_company_id, loaded.description) as refreshed_descriptions
from private.load_company_facts('exa', array['exa-company-258-1', 'exa-company-258-4']) as loaded
\gset
reset role;

select is(
  :'refreshed_descriptions'::jsonb,
  '{"exa-company-258-1": null, "exa-company-258-4": "Now described."}'::jsonb,
  'a refresh stores the newest description, and a snapshot without one stores none'
);

set local role provena_worker;
select pg_catalog.jsonb_agg(loaded.description_observed_at is not null
    order by loaded.provider_company_id) as observed_flags
from private.load_company_facts('exa', array[
  'exa-company-258-1', 'exa-company-258-2', 'exa-company-258-3',
  'exa-company-258-4']) as loaded
\gset
reset role;

select is(
  :'observed_flags'::jsonb,
  '[true, true, true, true]'::jsonb,
  'every Exa snapshot written records when its description was looked up, a blank or absent description included'
);

-- A Crust write is not a description lookup, whatever the row says.
set local role provena_worker;
select private.record_company_fact_snapshots(
  '00000000-0000-4000-8000-000000025802'::uuid,
  '00000000-0000-4000-8000-000000025805'::uuid,
  '[{"providerCompanyId":"2580001","name":"Crust Co","description":"Sells things."}]'::jsonb
) as crust_written
\gset
select pg_catalog.to_jsonb(loaded) as crust_read
from private.load_company_facts('crust', array['2580001']) as loaded
\gset
reset role;

select ok(
  :'crust_written'::integer = 1
  and (:'crust_read'::jsonb ->> 'provider_company_id') = '2580001'
  and (:'crust_read'::jsonb ->> 'description_observed_at') is null,
  'a Crust write leaves description_observed_at null, so no description lookup is recorded for it'
);

-- Reserving: a description is fresh by its own date, a snapshot by its own.
set local role provena_worker;
select pg_catalog.jsonb_object_agg(reserved.company_id, reserved.outcome) as description_reservations
from private.reserve_company_fact_fetches(
  '00000000-0000-4000-8000-000000025802'::uuid,
  '00000000-0000-4000-8000-000000025805'::uuid, 'exa',
  array['exa-company-258-1', 'exa-company-258-old'], 'description', null) as reserved
\gset
select pg_catalog.jsonb_object_agg(reserved.company_id, reserved.outcome) as snapshot_reservations
from private.reserve_company_fact_fetches(
  '00000000-0000-4000-8000-000000025802'::uuid,
  '00000000-0000-4000-8000-000000025805'::uuid, 'exa',
  array['exa-company-258-old', 'exa-company-258-stale'], 'snapshot', null) as reserved
\gset
reset role;

select is(
  :'description_reservations'::jsonb,
  '{"exa-company-258-1": "fresh", "exa-company-258-old": "reserve"}'::jsonb,
  'a description is fresh by the date a description lookup last answered: a company cached before descriptions existed is reserved for one'
);

select is(
  :'snapshot_reservations'::jsonb,
  '{"exa-company-258-old": "fresh", "exa-company-258-stale": "reserve"}'::jsonb,
  'a snapshot is still fresh by its own date, whatever its description'
);

set local role provena_worker;
select throws_ok(
  $sql$select * from private.reserve_company_fact_fetches(
    '00000000-0000-4000-8000-000000025802'::uuid,
    '00000000-0000-4000-8000-000000025805'::uuid, 'exa',
    array['exa-company-258-1'], 'nonsense', null)$sql$,
  '22023', null, 'a reservation of an unknown kind is refused'
);
reset role;

-- A lookup that found no entity.
set local role provena_worker;
select private.record_company_fact_snapshots(
  '00000000-0000-4000-8000-000000025802'::uuid,
  '00000000-0000-4000-8000-000000025805'::uuid,
  '[{"provider":"exa","providerCompanyId":"exa-company-258-old","name":"Cached Before Co","matched":false},{"provider":"exa","providerCompanyId":"exa-company-258-stale","name":"Stale Snapshot Co","matched":false},{"provider":"exa","providerCompanyId":"exa-company-258-new","name":"New Co","matched":false}]'::jsonb
) as unmatched_written
\gset
select pg_catalog.jsonb_object_agg(loaded.provider_company_id, pg_catalog.to_jsonb(loaded)) as unmatched_read
from private.load_company_facts('exa', array[
  'exa-company-258-old', 'exa-company-258-stale', 'exa-company-258-new']) as loaded
\gset
reset role;

select is(:'unmatched_written'::integer, 3, 'the three unmatched lookups are written');

select ok(
  (:'unmatched_read'::jsonb -> 'exa-company-258-old' ->> 'headcount_total')::integer = 55
  and (:'unmatched_read'::jsonb -> 'exa-company-258-old' ->> 'description') is null
  and (:'unmatched_read'::jsonb -> 'exa-company-258-old' ->> 'description_observed_at') is not null,
  'an unmatched lookup for a company with fresh facts records the description lookup and leaves the facts a code rule reads'
);

select ok(
  (:'unmatched_read'::jsonb -> 'exa-company-258-stale' ->> 'headcount_total') is null
  and (:'unmatched_read'::jsonb -> 'exa-company-258-stale' ->> 'snapshot_observed_at')::timestamptz
    > pg_catalog.transaction_timestamp() - interval '1 day',
  'an unmatched lookup for a company whose snapshot has gone stale caches the miss whole, as it always did'
);

select ok(
  (:'unmatched_read'::jsonb -> 'exa-company-258-new' ->> 'name') = 'New Co'
  and (:'unmatched_read'::jsonb -> 'exa-company-258-new' ->> 'description_observed_at') is not null,
  'an unmatched lookup for a company with no snapshot caches a name-only snapshot'
);

set local role provena_worker;
select pg_catalog.jsonb_object_agg(reserved.company_id, reserved.outcome) as after_miss_reservations
from private.reserve_company_fact_fetches(
  '00000000-0000-4000-8000-000000025802'::uuid,
  '00000000-0000-4000-8000-000000025805'::uuid, 'exa',
  array['exa-company-258-old', 'exa-company-258-stale', 'exa-company-258-new'],
  'description', null) as reserved
\gset
reset role;

select is(
  :'after_miss_reservations'::jsonb,
  '{"exa-company-258-old": "fresh", "exa-company-258-stale": "fresh", "exa-company-258-new": "fresh"}'::jsonb,
  'a no-match answer is not paid for again inside the window'
);

-- ---------------------------------------------------------------------------
-- A run with four near misses: ordered by how few requirements are unconfirmed
-- ---------------------------------------------------------------------------

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000025811',
  '00000000-0000-4000-8000-000000025801',
  'judge-evidence-fixture@example.com',
  'Judge Evidence CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000025812',
  'Judge Evidence Fixture',
  'judge-evidence-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000025811'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000025813',
  '00000000-0000-4000-8000-000000025812',
  'Judge Evidence Role',
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000025811'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000025814',
  '00000000-0000-4000-8000-000000025813'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000025815',
  '00000000-0000-4000-8000-000000025814',
  1, 'human_edit'::app.brain_version_source, 1,
  'judge-evidence-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000025811'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000025815',
  latest_approved_version_id = '00000000-0000-4000-8000-000000025815'
where id = '00000000-0000-4000-8000-000000025814';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000025816',
  '00000000-0000-4000-8000-000000025813',
  '00000000-0000-4000-8000-000000025817',
  '00000000-0000-4000-8000-000000025817'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000025817',
  '00000000-0000-4000-8000-000000025816',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000025815',
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme',
  'No preferences yet',
  'Synthetic judge evidence fixture.',
  '00000000-0000-4000-8000-000000025811'
);

select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000025811', '00000000-0000-4000-8000-000000025801',
  '00000000-0000-4000-8000-000000025813', '00000000-0000-4000-8000-000000025817',
  0, 100, null, 'r-judge-evidence', pg_catalog.gen_random_uuid(),
  50, 30000
) \gset request_

select is(:'request_outcome'::text, 'created', 'the fixture run is admitted');

select claim_token, run_id, page_id
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 1)
\gset claim_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid
) \gset dispatch_

-- Four near misses with the same closeness. Provider rank order is 1, 2, 3, 4;
-- the unconfirmed requirements are 3, 1, 0 and 2, and the scores run the other
-- way, so only the new key can put them in the order 3, 2, 4, 1 by provider
-- rank. The first profile carries judge-only text.
select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid,
  ('[' ||
    '{"providerRank":1,"providerPersonId":"exa-near-1","linkedinUrl":null,"firstName":"Three","lastName":"Open","fullName":"Three Open","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Three Open","profileText":"## About\nJudge only text."},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":90,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"near_miss","checklistEvidence":{"schemaVersion":1,"closeness":0.5,"requirements":[{"id":"r1","status":"unverified","closeness":null,"evidence":{}},{"id":"r2","status":"unverified","closeness":null,"evidence":{}},{"id":"r3","status":"unverified","closeness":null,"evidence":{}}]}},' ||
    '{"providerRank":2,"providerPersonId":"exa-near-2","linkedinUrl":null,"firstName":"One","lastName":"Open","fullName":"One Open","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"One Open"},"contentChecksum":"b222222222222222222222222222222222222222222222222222222222222222","matchRank":2,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"near_miss","checklistEvidence":{"schemaVersion":1,"closeness":0.5,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{}},{"id":"r2","status":"unverified","closeness":null,"evidence":{}}]}},' ||
    '{"providerRank":3,"providerPersonId":"exa-near-3","linkedinUrl":null,"firstName":"None","lastName":"Open","fullName":"None Open","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"None Open"},"contentChecksum":"c333333333333333333333333333333333333333333333333333333333333333","matchRank":3,"matchScore":50,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"near_miss","checklistEvidence":{"schemaVersion":1,"closeness":0.5,"requirements":[{"id":"r1","status":"near","closeness":0.5,"evidence":{}},{"id":"r2","status":"pass","closeness":1,"evidence":{}}]}},' ||
    '{"providerRank":4,"providerPersonId":"exa-near-4","linkedinUrl":null,"firstName":"Two","lastName":"Open","fullName":"Two Open","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Two Open"},"contentChecksum":"d444444444444444444444444444444444444444444444444444444444444444","matchRank":4,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"near_miss","checklistEvidence":{"schemaVersion":1,"closeness":0.5,"requirements":[{"id":"r1","status":"unverified","closeness":null,"evidence":{}},{"id":"r2","status":"unverified","closeness":null,"evidence":{}}]}}' ||
  ']')::jsonb
) \gset chunk_

select is(
  :'chunk_outcome'::text || ':' || :'chunk_persisted_count'::integer,
  'persisted:4',
  'the four near misses persist'
);

select outcome
from private.settle_sourcing_run_page(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid,
  'persisted', 4, 1500, null, 'provider_exhausted', 4, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset settle_

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 2)
\gset stop_

select outcome
from private.complete_sourcing_run(
  :'request_job_id'::uuid, :'stop_claim_token'::uuid, 0, 0, null,
  :'stop_stop_reason'::text
) \gset completed_

select is(:'completed_outcome'::text, 'completed', 'the fixture run completes and re-ranks');

select is(
  (select pg_catalog.array_agg(result_row.provider_rank order by result_row.match_rank)
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'claim_run_id'::uuid),
  array[3, 2, 4, 1],
  'near misses rank by the fewest unconfirmed requirements first, then score times closeness'
);

select is(
  (select pg_catalog.array_agg(result_row.match_rank order by result_row.provider_rank)
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'claim_run_id'::uuid),
  array[4, 2, 1, 3],
  'every near miss holds a distinct contiguous rank'
);

-- ---------------------------------------------------------------------------
-- The submission-note context drops the judge-only text and nothing else
-- ---------------------------------------------------------------------------

select profile_snapshot_id as text_snapshot_id
from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 1
\gset

select profile_snapshot_id as plain_snapshot_id
from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 2
\gset

select ok(
  (select context::jsonb -> 'savedProfile' = '{"schemaVersion":4,"fullName":"Three Open"}'::jsonb
      and context not like '%Judge only text%'
    from (select private.triage_submission_profile_text(:'text_snapshot_id'::uuid) as context) as read),
  'the context of a snapshot with profile text carries the rest of the profile and not the text'
);

select is(
  (select private.triage_submission_profile_text(:'plain_snapshot_id'::uuid)),
  (select pg_catalog.jsonb_build_object(
      'fullName', snapshot.full_name,
      'headline', snapshot.current_headline,
      'currentTitle', snapshot.current_title,
      'currentCompanyName', snapshot.current_company_name,
      'savedProfile', snapshot.profile_json)::text
    from app.person_profile_snapshots as snapshot
    where snapshot.id = :'plain_snapshot_id'::uuid),
  'a snapshot without profile text yields the text it always did, so a pinned checksum still verifies'
);

-- Redaction replaces the whole document, so the text cannot outlive it.
select throws_ok(
  pg_catalog.format(
    $sql$update app.person_profile_snapshots
      set profile_redacted_at = pg_catalog.now()
      where id = %L::uuid$sql$,
    :'text_snapshot_id'
  ),
  '55000',
  'A redacted snapshot''s profile_json must be the content-free marker.',
  'a snapshot cannot be redacted while its profile document, with its text, is kept'
);

update app.person_profile_snapshots
set profile_json = '{"redacted":true}'::jsonb, profile_redacted_at = pg_catalog.now()
where id = :'text_snapshot_id'::uuid;

select is(
  (select snapshot.profile_json
    from app.person_profile_snapshots as snapshot
    where snapshot.id = :'text_snapshot_id'::uuid),
  '{"redacted":true}'::jsonb,
  'a redacted snapshot holds the content-free marker and no profile text'
);

select * from finish();
rollback;
