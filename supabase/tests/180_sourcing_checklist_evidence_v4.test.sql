-- T1 (PRO-308): checklist evidence schema v4. The evaluation constraint and
-- the two judgement functions that check the evidence version admit v4 beside
-- the in-flight v3, and nothing wider. M1 (PRO-316) later admitted v5; the
-- catalogue assertions state the current definitions.
begin;

select plan(10);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261003000000'
      and revision.minimum_runtime_revision = '20261003000000'
      and revision.release_sha is null
  ),
  'the evidence v4 revision raises the runtime floor to itself'
);

select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%ARRAY[1, 2, 3, 4, 5, 6, 7]%'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%ANY (ARRAY[3, 4, 5, 6, 7])%'
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.candidate_evaluations'::regclass
      and constraint_row.conname = 'candidate_evaluations_kind_check'
  ),
  'the evaluation constraint admits schema versions 1 to 7 and ties a judged AI run to v3 to v7'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::regprocedure
  ) like '%schemaVersion%not in (3, 4, 5, 6, 7)%'
  and pg_catalog.pg_get_functiondef(
    'private.sourcing_run_evaluation_completeness(uuid,uuid)'::regprocedure
  ) like '%in (''3'',''4'',''5'',''6'',''7'')%',
  'the settle door and the completeness check both accept evidence v3 to v7'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one active Role with a checklist strategy version
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000018001');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000018002',
  '00000000-0000-4000-8000-000000018001',
  'checklist-evidence-v4-fixture@example.com',
  'Checklist Evidence V4 CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000018003',
  'Checklist Evidence V4 Fixture',
  'checklist-evidence-v4-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000018002'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000018004',
  '00000000-0000-4000-8000-000000018003',
  'Checklist Role',
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000018002'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000018005',
  '00000000-0000-4000-8000-000000018004'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000018006',
  '00000000-0000-4000-8000-000000018005',
  1, 'human_edit'::app.brain_version_source, 1,
  'checklist-evidence-v4-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000018002'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000018006',
  latest_approved_version_id = '00000000-0000-4000-8000-000000018006'
where id = '00000000-0000-4000-8000-000000018005';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000018007',
  '00000000-0000-4000-8000-000000018004',
  '00000000-0000-4000-8000-000000018008',
  '00000000-0000-4000-8000-000000018008'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000018008',
  '00000000-0000-4000-8000-000000018007',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000018006',
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme',
  'No preferences yet',
  'Synthetic S1 checklist fixture.',
  '00000000-0000-4000-8000-000000018002'
);

select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018002', '00000000-0000-4000-8000-000000018001',
  '00000000-0000-4000-8000-000000018004', '00000000-0000-4000-8000-000000018008',
  0, 100, null, 'r-checklist-evidence-v4', pg_catalog.gen_random_uuid(),
  50, 30000
) \gset request_

select claim_token, run_id, page_id
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 1)
\gset claim_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid
) \gset dispatch_

select outcome, persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid,
  ('[' ||
    '{"providerRank":1,"providerPersonId":"crust-v4-1","linkedinUrl":null,"firstName":"Four","lastName":"Candidate","fullName":"Four Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Four Candidate"},"contentChecksum":"f111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":90,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":4,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":24,"promotions":1,"truncated":false,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null,"years":null,"estimatedAge":null,"graduationYear":null,"companyHeadcount":null,"ageBasis":null,"inferredGender":null,"companyStage":null,"stageMeasured":null},"judgement":null}]}},' ||
    '{"providerRank":2,"providerPersonId":"crust-v3-1","linkedinUrl":null,"firstName":"Three","lastName":"Candidate","fullName":"Three Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Three Candidate"},"contentChecksum":"t222222222222222222222222222222222222222222222222222222222222222","matchRank":2,"matchScore":80,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":12,"promotions":0,"truncated":false,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}}' ||
  ']')::jsonb
) \gset chunk_

select is(
  :'chunk_outcome'::text || ':' || :'chunk_persisted_count'::integer || ':'
    || :'chunk_identity_conflict_count'::integer,
  'persisted:2:0',
  'a v4 match row and an in-flight v3 match row both persist'
);

select id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 1
\gset four_

select id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 2
\gset three_

select is(
  (
    select (checklist_evidence_json ->> 'schemaVersion') || ':' || (ai_run_id is null)::text
      || ':' || (checklist_evidence_json -> 'requirements' -> 0 -> 'evidence' ? 'estimatedAge')::text
    from app.candidate_evaluations
    where sourcing_run_result_id = :'four_id'::uuid
  ),
  '4:true:true',
  'the v4 row is stored as v4 with its new evidence keys and no AI run'
);

select is(
  (
    select (checklist_evidence_json ->> 'schemaVersion') || ':' || (ai_run_id is null)::text
    from app.candidate_evaluations
    where sourcing_run_result_id = :'three_id'::uuid
  ),
  '3:true',
  'the in-flight v3 row is stored unchanged as v3'
);

-- The immutability trigger and the constraint are separate guards; replica
-- mode disables the trigger so these prove the constraint itself.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;

select throws_ok(
  format($sql$update app.candidate_evaluations
    set checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{schemaVersion}', '7')
    where sourcing_run_result_id = %L$sql$, :'four_id'),
  '23514',
  null,
  'a schemaVersion 7 evaluation is refused by the constraint'
);

select throws_ok(
  format($sql$update app.candidate_evaluations
    set checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"complete"')
    where sourcing_run_result_id = %L$sql$, :'four_id'),
  '23514',
  null,
  'a v4 evaluation claiming a complete judgement with no AI run is refused'
);

-- A judgement ranking criterion makes the completeness check require a judged
-- or "not fully scored" evaluation. strategy_versions is immutable, so this
-- edit also runs in replica mode.
update app.strategy_versions
set filters_json = pg_catalog.jsonb_set(
  filters_json, '{ranking}',
  '[{"kind":"judgement","signal":null,"text":"mentors other engineers","weight":"low","values":null,"companyIds":null,"min":null,"max":null}]'::jsonb
)
where id = '00000000-0000-4000-8000-000000018008';

reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'four_id'::uuid), false,
  'a v4 code-only evaluation (judgement state none) on a judgement version reads incomplete'
);

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations
set checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"unavailable"')
where sourcing_run_result_id = :'four_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'four_id'::uuid), true,
  'a v4 "not fully scored" evaluation (no AI run, state unavailable) reads complete'
);

select * from finish();
rollback;
