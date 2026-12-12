-- PRO-518: a rejection carries several reasons and an optional note. The
-- 16-argument door takes a list of picks in pick order (catalogue version 1
-- standards and current Role Brain anti-patterns, in any mix and any number
-- up to the distinct options there are) and writes one schemaVersion 2
-- feedback event; the 20-, 19- and 18-argument signatures stay as wrappers and
-- share an idempotency request with it up to one reason. The fixture uses the
-- real request, claim, persist and completion doors.
begin;

select plan(155);

grant provena_web to postgres with inherit false, set true;

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000311' || pg_catalog.lpad($1::text, 2, '0'))::uuid $$;
create function pg_temp.key(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-00000031' || pg_catalog.lpad($1::text, 4, '0'))::uuid $$;
-- Role Brain items carry hex letters so a case-insensitive repeat is testable.
create function pg_temp.item(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000311a' || $1::text)::uuid $$;
create function pg_temp.std(code text) returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_build_object('kind', 'standard', 'code', $1, 'catalogVersion', 1,
    'itemId', null, 'versionId', null) $$;
create function pg_temp.brn(item uuid, version uuid default pg_temp.fid(51)) returns jsonb
language sql immutable as $$
  select pg_catalog.jsonb_build_object('kind', 'brain', 'code', null, 'catalogVersion', null,
    'itemId', $1, 'versionId', $2) $$;
create function pg_temp.call16(res uuid, cand uuid, snap uuid, k uuid, reasons jsonb, note text,
  corrections jsonb default null, auth uuid default pg_temp.fid(1)) returns jsonb
language sql as $$
  select pg_catalog.to_jsonb(door) from private.reject_reviewed_candidate(
    pg_temp.fid(11), $8, pg_temp.fid(31), pg_catalog.current_setting('t311.run')::uuid,
    $1, $2, $3, pg_temp.fid(71), 0, 'pending', $4, pg_catalog.gen_random_uuid(),
    $5, $6, null, $7) as door $$;
create function pg_temp.out16(res uuid, cand uuid, snap uuid, k uuid, reasons jsonb, note text,
  corrections jsonb default null) returns text language sql as $$
  select pg_temp.call16($1, $2, $3, $4, $5, $6, $7)->>'outcome' $$;
create function pg_temp.out20(res uuid, cand uuid, snap uuid, k uuid, kind text, code text,
  catalog integer, item uuid, version uuid, note text) returns text language sql as $$
  select outcome from private.reject_reviewed_candidate(
    pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), pg_catalog.current_setting('t311.run')::uuid,
    $1, $2, $3, pg_temp.fid(71), 0, 'pending', $4, pg_catalog.gen_random_uuid(),
    $5, $6, $7, $8, $9, $10, null, null) $$;
-- PRO-527 switches. approve() makes a candidate approved and returns the receipt;
-- the switch helpers fence to the decision it made.
create function pg_temp.approve(res uuid, cand uuid, snap uuid, k uuid) returns jsonb
language sql as $$
  select pg_catalog.to_jsonb(door) from private.approve_reviewed_candidate(
    pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), pg_catalog.current_setting('t311.run')::uuid,
    $1, $2, $3, pg_temp.fid(71), 0, 'pending', $4, pg_catalog.gen_random_uuid(),
    null, array['strong_trajectory'], 2, null, null) as door $$;
create function pg_temp.switch16(res uuid, cand uuid, snap uuid, k uuid, approved jsonb, reasons jsonb,
  note text) returns jsonb language sql as $$
  select pg_catalog.to_jsonb(door) from private.switch_reviewed_candidate_to_rejected(
    pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), pg_catalog.current_setting('t311.run')::uuid,
    $1, $2, $3, pg_temp.fid(71), (($5 -> 'receipt_json' ->> 'resultingLockVersion'))::bigint,
    ($5 -> 'receipt_json' ->> 'reviewActionId')::uuid, $4, pg_catalog.gen_random_uuid(),
    $6, $7, null, null) as door $$;
create function pg_temp.switch20(res uuid, cand uuid, snap uuid, k uuid, approved jsonb, kind text, code text,
  note text) returns text language sql as $$
  select outcome from private.switch_reviewed_candidate_to_rejected(
    pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), pg_catalog.current_setting('t311.run')::uuid,
    $1, $2, $3, pg_temp.fid(71), (($5 -> 'receipt_json' ->> 'resultingLockVersion'))::bigint,
    ($5 -> 'receipt_json' ->> 'reviewActionId')::uuid, $4, pg_catalog.gen_random_uuid(),
    $6, $7, case when $6 = 'standard' then 1 end, null, null, $8, null, null) $$;
create function pg_temp.feedback_of(j jsonb) returns jsonb language sql stable as $$
  select event.structured_feedback_json from app.feedback_events as event
  where event.id = ($1 -> 'receipt_json' ->> 'feedbackEventId')::uuid $$;
create function pg_temp.denied(statement text) returns boolean language plpgsql as $$
begin
  execute statement;
  return false;
exception when insufficient_privilege then
  return true;
end
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261118161124'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the runtime floor of its predecessor: the web minimum moves in code, not in the ledger');

select has_function('private', 'reject_reviewed_candidate',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text','jsonb','jsonb'],
  'the 16-argument rejection exists');
select has_function('private', 'reject_reviewed_candidate',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb','jsonb'],
  'the 20-argument wrapper exists');
select has_function('private', 'reject_reviewed_candidate',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb'],
  'the 19-argument wrapper exists');
select has_function('private', 'reject_reviewed_candidate',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'],
  'the 18-argument wrapper exists');
select function_privs_are('private', 'reject_reviewed_candidate',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text','jsonb','jsonb'],
  'provena_web', array['EXECUTE'], 'the web runtime can execute the 16-argument rejection');
select function_privs_are('private', 'reject_reviewed_candidate',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb','jsonb'],
  'provena_web', array['EXECUTE'], 'the web runtime can still execute the 20-argument wrapper');
select is((
  select pg_catalog.count(*)::integer
  from (values
    ('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text,jsonb,jsonb)'),
    ('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)'),
    ('private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)')) as door(signature)
  cross join (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('authenticated'), ('anon'), ('service_role'), ('authenticator'), ('supabase_auth_admin')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')),
  0, 'no other role can execute the rejection doors or the feedback read');
select is((
  select pg_catalog.count(*)::integer
  from (values ('private.rejection_reasons_v1_valid(jsonb)'),
    ('private.cpl_rejection_snapshot_v2_valid(jsonb)')) as helper(signature)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('authenticated'), ('anon'), ('service_role')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, helper.signature, 'EXECUTE')),
  0, 'no application role can call a validator');
select is((
  select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname in ('rejection_reasons_v1_valid', 'cpl_rejection_snapshot_v2_valid')
    and (p.proacl is null or exists (select 1 from pg_catalog.aclexplode(p.proacl) as a where a.grantee = 0))),
  0, 'no validator is executable by PUBLIC');
select ok(exists (select 1 from pg_catalog.pg_constraint as c
  where c.conrelid = 'app.feedback_events'::pg_catalog.regclass
    and c.conname = 'feedback_events_cpl_rejection_v2_shape_check'),
  'the version 2 rejection shape check exists');

-- 2. The validators, as the owner ---------------------------------------------

set local role provena_migrator;
select is(private.rejection_reasons_v1_valid('[]'), true, 'an empty list is structurally valid');
select is(private.rejection_reasons_v1_valid(pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.brn(pg_temp.item(1)))),
  true, 'a standard and a brain pick are structurally valid');
select is(private.rejection_reasons_v1_valid(pg_catalog.jsonb_build_array(pg_temp.std('too_senior') || '{"note":"x"}')),
  false, 'a pick with an extra key is refused');
select is(private.rejection_reasons_v1_valid(pg_catalog.jsonb_build_array(pg_temp.std('too_senior') - 'versionId')),
  false, 'a pick with a missing key is refused');
select is(private.rejection_reasons_v1_valid('{}'), false, 'an object is not a list');
select is(private.rejection_reasons_v1_valid('["too_senior"]'), false, 'a pick that is not an object is refused');
select is(private.rejection_reasons_v1_valid(pg_catalog.jsonb_build_array(pg_temp.std('Too Senior'))),
  false, 'an upper-case code is refused');
select is(private.cpl_rejection_snapshot_v2_valid(
  '{"schemaVersion":2,"sourceKind":"custom","sourceCode":"custom","reasons":[]}'), true,
  'a custom snapshot with no reasons is valid');
select is(private.cpl_rejection_snapshot_v2_valid(
  '{"schemaVersion":2,"sourceKind":"standard","sourceCode":"too_senior","reasons":[]}'), false,
  'a standard snapshot with no reasons is refused');
select is(private.cpl_rejection_snapshot_v2_valid(
  '{"schemaVersion":2,"sourceKind":"standard","sourceCode":"too_junior","reasons":[{"kind":"standard","code":"too_senior"}]}'), false,
  'a first reason that disagrees with the top-level code is refused');

-- 3. Fixture ------------------------------------------------------------------

reset role;
insert into auth.users (id) values (pg_temp.fid(1));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  (pg_temp.fid(11), pg_temp.fid(1), 'multi-reason@example.test', 'Multi Reason');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.fid(21), 'Multi Reason Co', 'multi-reason-co', 'UTC', pg_temp.fid(11));
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.fid(31), pg_temp.fid(21), 'Multi Reason Role', 'active', 'UTC', pg_temp.fid(11));
insert into app.role_brains (id, role_id) values (pg_temp.fid(41), pg_temp.fid(31));
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.fid(51), pg_temp.fid(41), 1, 'human_edit', 1, 'multi-v1', '{}', pg_temp.fid(11));
insert into app.role_brain_items (id, role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind, created_by_member_id) values
  (pg_temp.item(1), pg_temp.fid(51), 'moves_too_often', 'anti_pattern', 'Moves too often for this team', 0, 'human_authored', pg_temp.fid(11)),
  (pg_temp.item(2), pg_temp.fid(51), 'agency_only', 'anti_pattern', 'Agency only background', 1, 'human_authored', pg_temp.fid(11)),
  (pg_temp.item(3), pg_temp.fid(51), 'needs_python', 'must_have', 'Needs Python', 0, 'human_authored', pg_temp.fid(11));
update app.role_brains set current_version_id = pg_temp.fid(51), latest_approved_version_id = pg_temp.fid(51)
where id = pg_temp.fid(41);
insert into app.strategies (id, role_id) values (pg_temp.fid(61), pg_temp.fid(31));
insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id) values
  (pg_temp.fid(71), pg_temp.fid(61), 1, 'human_edit', pg_temp.fid(51),
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer', 'None', 'Multi reason fixture', pg_temp.fid(11));
update app.strategies set current_version_id = pg_temp.fid(71), latest_approved_version_id = pg_temp.fid(71)
where id = pg_temp.fid(61);
select job_id, run_id from private.request_sourcing_run(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), pg_temp.fid(71),
  null, 300, null, 'multi-reason-run', pg_catalog.gen_random_uuid()) \gset mr_
select claim_token from private.claim_sourcing_run(:'mr_job_id'::uuid) \gset mr_claim_
select outcome from private.persist_sourcing_run_chunk(:'mr_job_id'::uuid, :'mr_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank', n, 'providerPersonId', 'multi-person-' || n,
    'linkedinUrl', 'https://www.linkedin.com/in/multi-' || n,
    'firstName', 'Multi', 'lastName', n::text, 'fullName', 'Multi ' || n, 'headline', 'Engineer',
    'currentTitle', 'Engineer', 'currentCompanyName', 'Fixture', 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 2, 'fullName', 'Multi ' || n,
      'linkedinUrl', 'https://www.linkedin.com/in/multi-' || n, 'currentEmployment', '[]'::jsonb,
      'pastEmployment', '[]'::jsonb, 'schools', '[]'::jsonb),
    'contentChecksum', pg_catalog.md5('multi-' || n), 'matchRank', n, 'matchScore', 90 - n,
    'signalScores', pg_catalog.jsonb_build_object('schemaVersion', 1, 'criteria', '[]'::jsonb,
      'judgementPending', 0, 'facts', pg_catalog.jsonb_build_object(
        'tenure', pg_catalog.jsonb_build_object('averageMonths', null, 'currentMonths', null, 'employers', 0),
        'trajectory', pg_catalog.jsonb_build_object('label', 'unknown', 'promotions', 0, 'spanMonths', null)))) order by n)
   from pg_catalog.generate_series(1, 20) as n));
select outcome from private.complete_sourcing_run(:'mr_job_id'::uuid, :'mr_claim_claim_token'::uuid, 20, 20, null);
select is((select eligible_count::text || ':' || scored_count::text || ':' || missing_count::text
  from private.sourcing_run_evaluation_coverage(:'mr_run_id'::uuid)),
  '20:20:0', 'the fixture is a fully evaluated completed run');
select id r1, candidacy_id c1, profile_snapshot_id p1 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 1 \gset
select id r2, candidacy_id c2, profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 2 \gset
select id r3, candidacy_id c3, profile_snapshot_id p3 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 3 \gset
select id r4, candidacy_id c4, profile_snapshot_id p4 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 4 \gset
select id r5, candidacy_id c5, profile_snapshot_id p5 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 5 \gset
select id r6, candidacy_id c6, profile_snapshot_id p6 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 6 \gset
select id r7, candidacy_id c7, profile_snapshot_id p7 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 7 \gset
select id r8, candidacy_id c8, profile_snapshot_id p8 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 8 \gset
select id r9, candidacy_id c9, profile_snapshot_id p9 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 9 \gset
select id r10, candidacy_id c10, profile_snapshot_id p10 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 10 \gset
select id r11, candidacy_id c11, profile_snapshot_id p11, person_id person11 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 11 \gset
select id r12, candidacy_id c12, profile_snapshot_id p12 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 12 \gset
select id r13, candidacy_id c13, profile_snapshot_id p13 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 13 \gset
select id r14, candidacy_id c14, profile_snapshot_id p14 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 14 \gset
select id r15, candidacy_id c15, profile_snapshot_id p15 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 15 \gset
select id r16, candidacy_id c16, profile_snapshot_id p16 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 16 \gset
select id r17, candidacy_id c17, profile_snapshot_id p17 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 17 \gset
select id r18, candidacy_id c18, profile_snapshot_id p18 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 18 \gset
select id r19, candidacy_id c19, profile_snapshot_id p19 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 19 \gset
select id r20, candidacy_id c20, profile_snapshot_id p20 from app.sourcing_run_results where sourcing_run_id = :'mr_run_id'::uuid and match_rank = 20 \gset
select set_config('t311.run', :'mr_run_id', true);
select pg_catalog.count(*) as outbox_before from app.outbox_events \gset
select pg_catalog.count(*) as suppressions_before from app.company_suppressions \gset
set local role provena_web;

-- 4. A rejection with several reasons and a note -------------------------------

select pg_temp.call16(:'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.key(1),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.brn(pg_temp.item(1)), pg_temp.std('wrong_industry')),
  '  Context  ') as multi \gset
select is(:'multi'::jsonb ->> 'outcome', 'rejected', 'two standards and a Role Brain anti-pattern reject the candidate in one decision');
reset role;
select is(pg_temp.feedback_of(:'multi'::jsonb) - 'reasons',
  pg_catalog.jsonb_build_object('schemaVersion', 2, 'sourceKind', 'standard', 'sourceCode', 'too_senior',
    'sourceCatalogVersion', 1, 'sourceItemId', null, 'sourceVersionId', null, 'sourceStableKey', null,
    'sourceText', 'Too senior; Moves too often for this team; Wrong industry', 'note', 'Context'),
  'the snapshot is schemaVersion 2 and its top-level keys describe the first pick, with every label joined in pick order');
select is(pg_temp.feedback_of(:'multi'::jsonb) -> 'reasons',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('kind', 'standard', 'code', 'too_senior', 'catalogVersion', 1, 'itemId', null,
      'versionId', null, 'stableKey', null, 'text', 'Too senior'),
    pg_catalog.jsonb_build_object('kind', 'brain', 'code', null, 'catalogVersion', null, 'itemId', pg_temp.item(1),
      'versionId', pg_temp.fid(51), 'stableKey', 'moves_too_often', 'text', 'Moves too often for this team'),
    pg_catalog.jsonb_build_object('kind', 'standard', 'code', 'wrong_industry', 'catalogVersion', 1, 'itemId', null,
      'versionId', null, 'stableKey', null, 'text', 'Wrong industry')),
  'the snapshot lists every reason in pick order with its stable identity and exact text');
select is((select event.kind::text || ':' || event.reason_code || ':' || event.reason_text
  from app.feedback_events as event where event.id = (:'multi'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid),
  'cpl_rejection:too_senior:Context', 'reason_code is the first pick and reason_text is the note');
select is((select reason from app.candidate_state_events
  where id = (:'multi'::jsonb -> 'receipt_json' ->> 'stateEventId')::uuid),
  E'Too senior; Moves too often for this team; Wrong industry\n\nContext',
  'the state event carries every label and the note');
select is((select action::text || ':' || (feedback_event_id = (:'multi'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid)::text
  from app.review_actions where id = (:'multi'::jsonb -> 'receipt_json' ->> 'reviewActionId')::uuid),
  'reject:true', 'the review action links the one feedback event');
select is((select after_json ->> 'feedbackEventId' from app.audit_events
  where id = (:'multi'::jsonb -> 'receipt_json' ->> 'auditEventId')::uuid),
  :'multi'::jsonb -> 'receipt_json' ->> 'feedbackEventId', 'the audit row links the feedback event and carries no reason text');
select is((select current_pipeline_state::text || ':' || lock_version from app.candidacies where id = :'c1'::uuid),
  'cpl_rejected:1', 'the candidacy transitions once');
select is((select count(*)::integer from app.feedback_events where candidacy_id = :'c1'::uuid and kind = 'cpl_rejection'),
  1, 'one feedback event is written however many reasons are cited');
select is((select response_json from app.idempotency_records
  where scope = 'candidate-review-approve:' || pg_temp.fid(11)::text and idempotency_key = pg_temp.key(1)::text),
  :'multi'::jsonb -> 'receipt_json', 'the durable receipt stores the exact response');
set local role provena_web;

-- 5. A Role Brain pick first, every option at once -------------------------------

select pg_temp.call16(:'r2'::uuid, :'c2'::uuid, :'p2'::uuid, pg_temp.key(2),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(2)), pg_temp.std('too_senior'), pg_temp.std('too_junior'),
    pg_temp.std('wrong_industry'), pg_temp.std('tenure_too_long'), pg_temp.std('already_done_exact_role'),
    pg_temp.brn(pg_temp.item(1))), null) as bound \gset
select is(:'bound'::jsonb ->> 'outcome', 'rejected',
  'all five standards and every current anti-pattern are accepted together, with no note');
reset role;
select is((select event.reason_code || ':' || coalesce(event.reason_text, 'null') || ':' ||
    (event.structured_feedback_json ->> 'sourceKind') || ':' || (event.structured_feedback_json ->> 'sourceItemId') || ':' ||
    (event.structured_feedback_json ->> 'sourceStableKey') || ':' ||
    pg_catalog.jsonb_array_length(event.structured_feedback_json -> 'reasons')::text
  from app.feedback_events as event where event.id = (:'bound'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid),
  'role_brain_anti_pattern:null:brain:' || pg_temp.item(2)::text || ':agency_only:7',
  'a Role Brain first pick makes the code role_brain_anti_pattern and its item the top-level source; no note leaves reason_text null');
select is((select structured_feedback_json ->> 'sourceText' from app.feedback_events
  where id = (:'bound'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid),
  'Agency only background; Too senior; Too junior; Wrong industry; Tenure too long; Already done this exact role; Moves too often for this team',
  'every label is joined with a semicolon and a space');
select is((select reason from app.candidate_state_events
  where id = (:'bound'::jsonb -> 'receipt_json' ->> 'stateEventId')::uuid),
  'Agency only background; Too senior; Too junior; Wrong industry; Tenure too long; Already done this exact role; Moves too often for this team',
  'with no note the state event reason is the labels alone');
set local role provena_web;

-- 6. A custom reason, text with no pick -----------------------------------------

select pg_temp.call16(:'r3'::uuid, :'c3'::uuid, :'p3'::uuid, pg_temp.key(3), '[]', '  Not enough hands-on ownership  ') as custom \gset
select is(:'custom'::jsonb ->> 'outcome', 'rejected', 'text with no pick is a custom reason');
reset role;
select is(pg_temp.feedback_of(:'custom'::jsonb),
  pg_catalog.jsonb_build_object('schemaVersion', 2, 'sourceKind', 'custom', 'sourceCode', 'custom',
    'sourceCatalogVersion', null, 'sourceItemId', null, 'sourceVersionId', null, 'sourceStableKey', null,
    'sourceText', 'Not enough hands-on ownership', 'note', null, 'reasons', '[]'::jsonb),
  'a custom snapshot has no reasons and keeps the text as sourceText');
select is((select event.reason_code || ':' || event.reason_text from app.feedback_events as event
  where event.id = (:'custom'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid),
  'custom:Not enough hands-on ownership', 'a custom reason has reason_code custom and the text as reason_text');
set local role provena_web;

-- 7. Idempotency ----------------------------------------------------------------

select is(pg_temp.out16(:'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.key(1),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.brn(pg_temp.item(1)), pg_temp.std('wrong_industry')),
  '  Context  '), 'replayed', 'the same reasons and note replay their receipt');
select is(pg_temp.out16(:'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.key(1),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.brn(pg_temp.item(1)), pg_temp.std('wrong_industry'),
    pg_temp.std('too_junior')), 'Context'), 'idempotency_conflict', 'a reason added under the same key is a conflict');
select is(pg_temp.out16(:'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.key(1),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.brn(pg_temp.item(1))), 'Context'),
  'idempotency_conflict', 'a reason removed under the same key is a conflict');
select is(pg_temp.out16(:'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.key(1),
  pg_catalog.jsonb_build_array(pg_temp.std('wrong_industry'), pg_temp.brn(pg_temp.item(1)), pg_temp.std('too_senior')),
  'Context'), 'idempotency_conflict', 'the same reasons in another order are a conflict');
select is(pg_temp.out16(:'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.key(1),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.brn(pg_temp.item(1)), pg_temp.std('wrong_industry')),
  'Another note'), 'idempotency_conflict', 'a changed note is a conflict');
select is(pg_temp.out16(:'r3'::uuid, :'c3'::uuid, :'p3'::uuid, pg_temp.key(3), '[]', '  Not enough hands-on ownership  '),
  'replayed', 'a custom reason replays');
select is(pg_temp.out16(:'r3'::uuid, :'c3'::uuid, :'p3'::uuid, pg_temp.key(3),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), 'Not enough hands-on ownership'),
  'idempotency_conflict', 'a pick added to a custom reason under the same key is a conflict');
select is(pg_temp.out16(:'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.key(101),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null), 'state_conflict',
  'a candidate that is already rejected is a state conflict under a new key');
select is(pg_temp.out16(:'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.key(2),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null), 'idempotency_conflict',
  'one key cannot name two different candidates');
reset role;
select is((select count(*)::integer from app.review_actions where sourcing_run_result_id = :'r1'::uuid), 1,
  'the retries and conflicts wrote nothing more for the candidate');
select is((select count(*)::integer from app.idempotency_records
  where scope = 'candidate-review-approve:' || pg_temp.fid(11)::text and idempotency_key = pg_temp.key(101)::text),
  0, 'a refused retry leaves no idempotency row');
set local role provena_web;

-- 8. The single-reason signatures share one request with the new door -------------

select is(pg_temp.out16(:'r4'::uuid, :'c4'::uuid, :'p4'::uuid, pg_temp.key(4),
  pg_catalog.jsonb_build_array(pg_temp.std('too_junior')), 'Short stints'), 'rejected', 'one reason through the new door rejects');
select is(pg_temp.out20(:'r4'::uuid, :'c4'::uuid, :'p4'::uuid, pg_temp.key(4), 'standard', 'too_junior', 1, null, null, 'Short stints'),
  'replayed', 'the same single reason through the 20-argument signature replays');
select is(pg_temp.out20(:'r5'::uuid, :'c5'::uuid, :'p5'::uuid, pg_temp.key(5), 'standard', 'too_senior', 1, null, null, null),
  'rejected', 'one reason through the 20-argument signature rejects');
select is(pg_temp.out16(:'r5'::uuid, :'c5'::uuid, :'p5'::uuid, pg_temp.key(5),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null), 'replayed',
  'the same single reason through the new door replays');
select is(pg_temp.out20(:'r6'::uuid, :'c6'::uuid, :'p6'::uuid, pg_temp.key(6), 'custom', null, null, null, null, 'Custom through the wrapper'),
  'rejected', 'a custom reason through the 20-argument signature rejects');
select is(pg_temp.out16(:'r6'::uuid, :'c6'::uuid, :'p6'::uuid, pg_temp.key(6), '[]', 'Custom through the wrapper'),
  'replayed', 'the same custom reason through the new door replays');
select is(pg_temp.out16(:'r7'::uuid, :'c7'::uuid, :'p7'::uuid, pg_temp.key(7), '[]', 'Custom through the door'),
  'rejected', 'a custom reason through the new door rejects');
select is(pg_temp.out20(:'r7'::uuid, :'c7'::uuid, :'p7'::uuid, pg_temp.key(7), 'custom', null, null, null, null, 'Custom through the door'),
  'replayed', 'the same custom reason through the 20-argument signature replays');
select is(pg_temp.out16(:'r8'::uuid, :'c8'::uuid, :'p8'::uuid, pg_temp.key(8),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(1))), 'A note'), 'rejected', 'a Role Brain pick through the new door rejects');
select is(pg_temp.out20(:'r8'::uuid, :'c8'::uuid, :'p8'::uuid, pg_temp.key(8), 'brain', null, null, pg_temp.item(1), pg_temp.fid(51), 'A note'),
  'replayed', 'the same Role Brain pick through the 20-argument signature replays');
select is(pg_temp.out20(:'r8'::uuid, :'c8'::uuid, :'p8'::uuid, pg_temp.key(8), 'brain', null, null, pg_temp.item(2), pg_temp.fid(51), 'A note'),
  'idempotency_conflict', 'a different Role Brain pick under the same key is a conflict');
select outcome from private.reject_reviewed_candidate(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), :'mr_run_id'::uuid, :'r9'::uuid, :'c9'::uuid, :'p9'::uuid, pg_temp.fid(71),
  0, 'pending', pg_temp.key(9), pg_catalog.gen_random_uuid(), 'standard', 'wrong_industry', 1, null, null, null, null::jsonb) \gset nineteen_
select is(:'nineteen_outcome'::text, 'rejected', 'the 19-argument wrapper still rejects');
reset role;
select is((select structured_feedback_json ->> 'schemaVersion' || ':' || (structured_feedback_json ->> 'sourceText') || ':' ||
    pg_catalog.jsonb_array_length(structured_feedback_json -> 'reasons')::text
  from app.feedback_events where candidacy_id = :'c9'::uuid and kind = 'cpl_rejection'),
  '2:Wrong industry:1', 'a rejection through a wrapper is written as a version 2 snapshot with one reason');
set local role provena_web;

-- 9. Refusals leave nothing behind (r10 stays pending throughout) -------------------

select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), '[]', null),
  'reason_required', 'no reason and no text is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), '[]', '   '),
  'reason_required', 'no reason and blank text is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), '[]', U&'\FEFF'),
  'reason_required', 'a byte order mark is not text');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), '[]', pg_catalog.repeat('x', 2001)),
  'reason_too_long', 'a custom reason over 2,000 characters is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), pg_catalog.repeat('x', 2001)),
  'reason_too_long', 'a note over 2,000 characters is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.std('too_senior')), null),
  'reason_invalid', 'a repeated standard is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(1)), pg_temp.brn(pg_temp.item(1))), null),
  'reason_invalid', 'a repeated Role Brain item is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(1)), pg_temp.brn(pg_temp.item(1)) || pg_catalog.jsonb_build_object('itemId', pg_catalog.upper(pg_temp.item(1)::text))), null),
  'reason_invalid', 'a Role Brain item repeated in another letter case is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('wrong_location')), null),
  'reason_invalid', 'an unknown standard is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior') || pg_catalog.jsonb_build_object('catalogVersion', 2)), null),
  'reason_invalid', 'catalogue version 2 is not a rejection standard version');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior') || pg_catalog.jsonb_build_object('itemId', pg_temp.item(1))), null),
  'reason_invalid', 'a standard that names a Role Brain item is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(1)) || pg_catalog.jsonb_build_object('code', 'too_senior')), null),
  'reason_invalid', 'a Role Brain pick that names a code is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior') || pg_catalog.jsonb_build_object('code', null)), null),
  'reason_invalid', 'a standard with no code is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior') || pg_catalog.jsonb_build_object('kind', 'custom')), null),
  'reason_invalid', 'custom is not a pick kind');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior') || pg_catalog.jsonb_build_object('kind', 'other')), null),
  'reason_invalid', 'an unknown kind is refused');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.std('too_junior'), pg_temp.std('wrong_industry'),
    pg_temp.std('tenure_too_long'), pg_temp.std('already_done_exact_role'), pg_temp.brn(pg_temp.item(1)),
    pg_temp.brn(pg_temp.item(3))), null),
  'reason_stale', 'a Role Brain item that is not an anti-pattern is refused as stale even among valid picks');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.brn(pg_temp.item(3))), null),
  'reason_stale', 'a must-have item is not a rejection reason');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(1), pg_temp.fid(55))), null),
  'reason_stale', 'an item under another version id is refused as stale');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.std('too_junior'), pg_temp.std('wrong_industry'),
    pg_temp.std('tenure_too_long'), pg_temp.std('already_done_exact_role'), pg_temp.brn(pg_temp.item(1)),
    pg_temp.brn(pg_temp.item(2)), pg_catalog.jsonb_build_object('kind', 'brain', 'code', null, 'catalogVersion', null,
      'itemId', pg_catalog.gen_random_uuid(), 'versionId', pg_temp.fid(51))), null),
  'reason_invalid', 'more picks than the standards and anti-patterns there are is refused before any lookup');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null,
  '[{"criterionEvaluationId":"00000000-0000-4000-8000-000000031199","humanVerdict":"met","note":null}]'),
  'evidence_conflict', 'corrections that name no criterion of the evaluation refuse the whole rejection');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), null, null),
  'invalid_request', 'a missing reason list is invalid');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), '{}', null),
  'invalid_request', 'a reason list that is not an array is invalid');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), '["too_senior"]', null),
  'invalid_request', 'a pick that is not an object is invalid');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior') || '{"note":"x"}'), null),
  'invalid_request', 'a pick with an extra key is invalid');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior') - 'catalogVersion'), null),
  'invalid_request', 'a pick with a missing key is invalid');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior') || pg_catalog.jsonb_build_object('catalogVersion', '1')), null),
  'invalid_request', 'a catalogue version that is not a number is invalid');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(1)) || pg_catalog.jsonb_build_object('itemId', 'not-an-id')), null),
  'invalid_request', 'an item id that is not a uuid is invalid');
select is(pg_temp.out16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('Too Senior')), null),
  'invalid_request', 'an upper-case code is invalid');
select is(pg_temp.out20(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), 'other', null, null, null, null, 'x'),
  'invalid_request', 'the 20-argument signature refuses an unknown kind');
select is(pg_temp.out20(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), null, null, null, null, null, 'x'),
  'invalid_request', 'the 20-argument signature refuses a missing kind');
select is(pg_temp.out20(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), 'custom', 'too_senior', null, null, null, 'x'),
  'reason_invalid', 'the 20-argument signature still refuses a custom reason with a stray code');
select is(pg_temp.out20(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10), 'standard', null, 1, null, null, null),
  'reason_invalid', 'the 20-argument signature still refuses a standard with no code');
select is(pg_temp.call16(:'r10'::uuid, :'c10'::uuid, :'p10'::uuid, pg_temp.key(10),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null, null, pg_catalog.gen_random_uuid()) ->> 'outcome',
  'actor_forbidden', 'an auth user that is not the Member''s is forbidden');
reset role;
select is((select count(*)::integer from app.feedback_events where candidacy_id = :'c10'::uuid), 0,
  'no refusal wrote a feedback event');
select is((select count(*)::integer from app.review_actions where sourcing_run_result_id = :'r10'::uuid), 0,
  'no refusal wrote a review action');
select is((select count(*)::integer from app.criterion_verdict_corrections as correction
  join app.review_actions as action on action.id = correction.review_action_id
  where action.candidacy_id = :'c10'::uuid), 0, 'no refusal wrote a correction');
select is((select count(*)::integer from app.idempotency_records
  where scope = 'candidate-review-approve:' || pg_temp.fid(11)::text and idempotency_key = pg_temp.key(10)::text),
  0, 'no refusal left an idempotency row');
select is((select current_pipeline_state::text || ':' || lock_version from app.candidacies where id = :'c10'::uuid),
  'surfaced:0', 'a refused rejection leaves the candidacy untouched');

-- 10. Fences --------------------------------------------------------------------

set local role provena_migrator;
insert into app.company_suppressions (id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id)
values (pg_temp.fid(91), pg_temp.fid(21), :'person11'::uuid, 'client_dnc', 'cpl_manual', true, 'member', pg_temp.fid(11));
set local role provena_web;
select is(pg_temp.out16(:'r11'::uuid, :'c11'::uuid, :'p11'::uuid, pg_temp.key(11),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.std('too_junior')), 'Note'),
  'suppressed', 'a suppressed person is refused, however many reasons come with it');
reset role;
select is((select count(*)::integer from app.feedback_events where candidacy_id = :'c11'::uuid), 0,
  'a suppression refusal writes no feedback event');
select is((select count(*)::integer from app.idempotency_records
  where scope = 'candidate-review-approve:' || pg_temp.fid(11)::text and idempotency_key = pg_temp.key(11)::text),
  0, 'a suppression refusal leaves no idempotency row');
select is((select count(*) from app.outbox_events), :'outbox_before'::bigint,
  'no rejection created an outbox event');
select is((select count(*) from app.company_suppressions), :'suppressions_before'::bigint + 1,
  'no rejection changed suppression');

-- 10b. A stored sourceText stays within the limit a web build reads it under ---

set local role provena_migrator;
insert into app.role_brain_items (id, role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind, created_by_member_id) values
  (pg_temp.item(4), pg_temp.fid(51), 'long_a', 'anti_pattern', pg_catalog.repeat('a', 1500), 2, 'human_authored', pg_temp.fid(11)),
  (pg_temp.item(5), pg_temp.fid(51), 'long_b', 'anti_pattern', pg_catalog.repeat('b', 1500), 3, 'human_authored', pg_temp.fid(11)),
  (pg_temp.item(6), pg_temp.fid(51), 'long_emoji', 'anti_pattern', pg_catalog.repeat(U&'\+01F600', 1500), 4, 'human_authored', pg_temp.fid(11));
set local role provena_web;
select pg_temp.call16(:'r14'::uuid, :'c14'::uuid, :'p14'::uuid, pg_temp.key(14),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(4)), pg_temp.brn(pg_temp.item(5))), 'Note') as clipped \gset
select is(:'clipped'::jsonb ->> 'outcome', 'rejected', 'several long Role Brain reasons are accepted');
select pg_temp.call16(:'r15'::uuid, :'c15'::uuid, :'p15'::uuid, pg_temp.key(15),
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(6))), null) as clipped_emoji \gset
select is(:'clipped_emoji'::jsonb ->> 'outcome', 'rejected', 'a Role Brain reason of astral characters is accepted');
reset role;
select is((select pg_catalog.char_length(structured_feedback_json ->> 'sourceText') || ':' ||
    pg_catalog.left(structured_feedback_json ->> 'sourceText', 3) || ':' ||
    pg_catalog.right(structured_feedback_json ->> 'sourceText', 1)
  from app.feedback_events where id = (:'clipped'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid),
  '2000:aaa:' || U&'\2026', 'the stored sourceText is cut to 2,000 characters and ends with an ellipsis');
select is((select array(select pg_catalog.char_length(reason ->> 'text')
    from pg_catalog.jsonb_array_elements(structured_feedback_json -> 'reasons') as r(reason))
  from app.feedback_events where id = (:'clipped'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid),
  array[1500, 1500], 'the full label of each reason stays in reasons');
select is((select pg_catalog.char_length(reason) from app.candidate_state_events
  where id = (:'clipped'::jsonb -> 'receipt_json' ->> 'stateEventId')::uuid),
  1500 + 2 + 1500 + 2 + 4, 'the state event keeps the whole joined text and the note');
select ok((select pg_catalog.char_length(sourcetext) + pg_catalog.char_length(pg_catalog.regexp_replace(sourcetext, '[^\U00010000-\U0010FFFF]', '', 'g')) <= 2000
    and pg_catalog.right(sourcetext, 1) = U&'\2026'
  from (select structured_feedback_json ->> 'sourceText' as sourcetext from app.feedback_events
    where id = (:'clipped_emoji'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid) as stored),
  'a text of astral characters is cut to 2,000 UTF-16 units and ends with an ellipsis');
select is((select pg_catalog.char_length(structured_feedback_json -> 'reasons' -> 0 ->> 'text')
  from app.feedback_events where id = (:'clipped_emoji'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid),
  1500, 'the astral label stays whole in reasons');
set local role provena_web;

-- 11. A newer Role Brain version makes the older item stale -----------------------

set local role provena_migrator;
insert into app.role_brain_versions (id, role_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.fid(55), pg_temp.fid(41), 2, pg_temp.fid(51), 'human_edit', 1, 'multi-v2', '{}', pg_temp.fid(11));
update app.role_brains set current_version_id = pg_temp.fid(55), latest_approved_version_id = pg_temp.fid(55)
where id = pg_temp.fid(41);
set local role provena_web;
select is(pg_temp.out16(:'r12'::uuid, :'c12'::uuid, :'p12'::uuid, pg_temp.key(12),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.brn(pg_temp.item(1))), null),
  'reason_stale', 'an anti-pattern of a superseded Role Brain version is refused');
select is(pg_temp.out16(:'r12'::uuid, :'c12'::uuid, :'p12'::uuid, pg_temp.key(13),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null),
  'rejected', 'standards need no Role Brain item and reject against the newer version');

-- 12. The version 2 shape check -------------------------------------------------------

reset role;
set local role provena_migrator;
select throws_ok($$insert into app.feedback_events (company_id, role_id, candidacy_id, strategy_version_id, kind,
    reason_code, structured_feedback_json, actor_kind, actor_member_id, occurred_at, source_type, source_id)
  values ('00000000-0000-4000-8000-000000031121', '00000000-0000-4000-8000-000000031131',
    (select candidacy_id from app.sourcing_run_results where sourcing_run_id = pg_catalog.current_setting('t311.run')::uuid and match_rank = 10),
    '00000000-0000-4000-8000-000000031171', 'cpl_rejection', 'too_senior',
    '{"schemaVersion":2,"sourceKind":"standard","sourceCode":"too_senior","reasons":[{"kind":"standard","code":"too_senior"},{"kind":"standard","code":"too_senior"}]}',
    'member', '00000000-0000-4000-8000-000000031111', pg_catalog.transaction_timestamp(), 'review_action', gen_random_uuid())$$,
  '23514', null, 'a version 2 rejection that cites a standard twice is refused by the table');
select throws_ok($$insert into app.feedback_events (company_id, role_id, candidacy_id, strategy_version_id, kind,
    reason_code, structured_feedback_json, actor_kind, actor_member_id, occurred_at, source_type, source_id)
  values ('00000000-0000-4000-8000-000000031121', '00000000-0000-4000-8000-000000031131',
    (select candidacy_id from app.sourcing_run_results where sourcing_run_id = pg_catalog.current_setting('t311.run')::uuid and match_rank = 10),
    '00000000-0000-4000-8000-000000031171', 'cpl_rejection', 'too_senior',
    '{"schemaVersion":2,"sourceKind":"custom","sourceCode":"custom","reasons":[{"kind":"standard","code":"too_senior"}]}',
    'member', '00000000-0000-4000-8000-000000031111', pg_catalog.transaction_timestamp(), 'review_action', gen_random_uuid())$$,
  '23514', null, 'a version 2 custom rejection that lists a reason is refused by the table');
select throws_ok($$insert into app.feedback_events (company_id, role_id, candidacy_id, strategy_version_id, kind,
    reason_code, structured_feedback_json, actor_kind, actor_member_id, occurred_at, source_type, source_id)
  values ('00000000-0000-4000-8000-000000031121', '00000000-0000-4000-8000-000000031131',
    (select candidacy_id from app.sourcing_run_results where sourcing_run_id = pg_catalog.current_setting('t311.run')::uuid and match_rank = 10),
    '00000000-0000-4000-8000-000000031171', 'cpl_rejection', 'too_senior',
    '{"schemaVersion":2,"sourceKind":"standard","sourceCode":"too_senior","reasons":"none"}',
    'member', '00000000-0000-4000-8000-000000031111', pg_catalog.transaction_timestamp(), 'review_action', gen_random_uuid())$$,
  '23514', null, 'a version 2 rejection whose reasons are not a list is refused by the table');
select lives_ok($$insert into app.feedback_events (company_id, role_id, candidacy_id, strategy_version_id, kind,
    reason_code, structured_feedback_json, actor_kind, actor_member_id, occurred_at, source_type, source_id)
  values ('00000000-0000-4000-8000-000000031121', '00000000-0000-4000-8000-000000031131',
    (select candidacy_id from app.sourcing_run_results where sourcing_run_id = pg_catalog.current_setting('t311.run')::uuid and match_rank = 10),
    '00000000-0000-4000-8000-000000031171', 'cpl_rejection', 'too_senior',
    '{"schemaVersion":1,"sourceKind":"standard","sourceCode":"too_senior","sourceText":"Too senior"}',
    'member', '00000000-0000-4000-8000-000000031111', pg_catalog.transaction_timestamp(), 'review_action', gen_random_uuid())$$,
  'a version 1 rejection snapshot is not constrained');

-- 13. Facets and Find more ---------------------------------------------------------------

set local role provena_web;
select is((select row_json -> 'decision' -> 'feedback' ->> 'sourceText'
  from private.load_sourcing_run_review_facets(pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), :'mr_run_id'::uuid,
    array[:'r1'::uuid], false) where row_json is not null),
  'Too senior; Moves too often for this team; Wrong industry',
  'the review facets read the joined labels of a multi-reason rejection');
select is((select array(select pg_catalog.jsonb_object_keys(row_json -> 'decision' -> 'feedback') order by 1)
  from private.load_sourcing_run_review_facets(pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), :'mr_run_id'::uuid,
    array[:'r1'::uuid], false) where row_json is not null),
  array['note', 'sourceKind', 'sourceText'],
  'the facets read projects the three keys an older web build decodes, and no more');

-- A chat whose thread holds the run, and one earlier rejection written as a
-- version 1 snapshot, as every rejection was before this change.
set local role provena_migrator;
insert into app.agent_conversations (id, owner_member_id, company_id, role_id, focus_source)
values (pg_temp.fid(81), pg_temp.fid(11), pg_temp.fid(21), pg_temp.fid(31), 'member');
update app.strategies set agent_conversation_id = pg_temp.fid(81) where id = pg_temp.fid(61);
insert into app.feedback_events (id, company_id, role_id, candidacy_id, strategy_version_id, kind, reason_code,
  reason_text, structured_feedback_json, actor_kind, actor_member_id, occurred_at, source_type, source_id)
values (pg_temp.fid(92), pg_temp.fid(21), pg_temp.fid(31), :'c13'::uuid, pg_temp.fid(71), 'cpl_rejection', 'too_senior',
  null, '{"schemaVersion":1,"sourceKind":"standard","sourceCode":"too_senior","sourceText":"Too senior","note":null}',
  'member', pg_temp.fid(11), pg_catalog.transaction_timestamp(), 'review_action', pg_temp.fid(93));
insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id,
  feedback_event_id, occurred_at)
values (pg_temp.fid(93), :'r13'::uuid, :'c13'::uuid, 'reject', pg_temp.fid(11), pg_temp.fid(92),
  pg_catalog.transaction_timestamp());
set local role provena_web;

-- Thirteen rejections: eleven and the retried r12 through this change's doors, one
-- version 1 row, and r10 and r11 refused. Each decision counts once and each
-- reason a decision cites counts once.
select is((select feedback_json from private.load_agent_sourcing_feedback(
    pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(81), pg_temp.fid(31), :'mr_run_id'::uuid)),
  pg_catalog.jsonb_build_object(
    'packId', :'mr_run_id'::uuid,
    'runCount', 1,
    'decided', '{"approved": {"agentBatch": 0, "oneByOne": 0}, "rejected": {"agentBatch": 0, "oneByOne": 13}}'::jsonb,
    'standardReasons', '[{"code": "too_senior", "counts": {"agentBatch": 0, "oneByOne": 5}},
                         {"code": "wrong_industry", "counts": {"agentBatch": 0, "oneByOne": 3}},
                         {"code": "too_junior", "counts": {"agentBatch": 0, "oneByOne": 2}},
                         {"code": "already_done_exact_role", "counts": {"agentBatch": 0, "oneByOne": 1}},
                         {"code": "tenure_too_long", "counts": {"agentBatch": 0, "oneByOne": 1}}]'::jsonb,
    'brainReasons', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(1), 'text', 'Moves too often for this team',
        'counts', '{"agentBatch": 0, "oneByOne": 3}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(2), 'text', 'Agency only background',
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(4), 'text', pg_catalog.repeat('a', 200),
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(5), 'text', pg_catalog.repeat('b', 200),
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(6), 'text', pg_catalog.repeat(U&'\+01F600', 200),
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb)),
    'customCounts', '{"agentBatch": 0, "oneByOne": 3}'::jsonb),
  'Find more counts each reason a rejection cites once and each decision once, and a version 1 row still counts');

-- 14. A switch between approved and rejected ---------------------------------------
-- PRO-527 switches a decided candidate; PRO-518 gives a switch to rejected the
-- reject door's list of reasons, and Find more counts only the decision that stands.

set local role provena_migrator;
insert into app.role_brain_items (id, role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind, created_by_member_id) values
  (pg_temp.item(7), pg_temp.fid(55), 'newer_anti_pattern', 'anti_pattern', 'Newer version anti-pattern', 0, 'human_authored', pg_temp.fid(11));
set local role provena_web;
select feedback_json as before_switch from private.load_agent_sourcing_feedback(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(81), pg_temp.fid(31), :'mr_run_id'::uuid) \gset

-- A rejection that cites two reasons, then switched to approved, counts as an
-- approval only: its reasons are not counted.
select pg_temp.call16(:'r16'::uuid, :'c16'::uuid, :'p16'::uuid, pg_temp.key(16),
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.std('wrong_industry')), null) as r16_rejected \gset
select is(:'r16_rejected'::jsonb ->> 'outcome', 'rejected', 'a rejection citing two reasons is made before it is switched');
select is((select feedback_json from private.load_agent_sourcing_feedback(
    pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(81), pg_temp.fid(31), :'mr_run_id'::uuid)) #>> '{decided,rejected,oneByOne}',
  '14', 'before the switch the rejection counts');
select outcome, receipt_json from private.switch_reviewed_candidate_to_approved(
  pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(31), :'mr_run_id'::uuid, :'r16'::uuid, :'c16'::uuid, :'p16'::uuid, pg_temp.fid(71),
  (:'r16_rejected'::jsonb -> 'receipt_json' ->> 'resultingLockVersion')::bigint,
  (:'r16_rejected'::jsonb -> 'receipt_json' ->> 'reviewActionId')::uuid, pg_temp.key(116), pg_catalog.gen_random_uuid(),
  null, array['strong_trajectory'], 2, null, null) \gset r16_switch_
select is(:'r16_switch_outcome'::text, 'approved', 'the rejection is switched to approved');
select is((select feedback_json from private.load_agent_sourcing_feedback(
    pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(81), pg_temp.fid(31), :'mr_run_id'::uuid)),
  pg_catalog.jsonb_set(:'before_switch'::jsonb, '{decided,approved,oneByOne}', '1'),
  'after the switch the person counts as approved once and the superseded rejection''s reasons are not counted');

-- A switch to rejected with several reasons and a note.
select pg_temp.approve(:'r17'::uuid, :'c17'::uuid, :'p17'::uuid, pg_temp.key(17)) as r17_approved \gset
select pg_temp.switch16(:'r17'::uuid, :'c17'::uuid, :'p17'::uuid, pg_temp.key(117), :'r17_approved'::jsonb,
  pg_catalog.jsonb_build_array(pg_temp.std('too_junior'), pg_temp.brn(pg_temp.item(7), pg_temp.fid(55))), ' Switch note ') as r17_switch \gset
select is(:'r17_switch'::jsonb ->> 'outcome', 'rejected', 'an approval is switched to rejected with a standard and a Role Brain reason');
reset role;
select is(pg_temp.feedback_of(:'r17_switch'::jsonb) - 'reasons',
  pg_catalog.jsonb_build_object('schemaVersion', 2, 'sourceKind', 'standard', 'sourceCode', 'too_junior',
    'sourceCatalogVersion', 1, 'sourceItemId', null, 'sourceVersionId', null, 'sourceStableKey', null,
    'sourceText', 'Too junior; Newer version anti-pattern', 'note', 'Switch note'),
  'a switch to rejected writes the same version 2 snapshot as a rejection');
select is(pg_temp.feedback_of(:'r17_switch'::jsonb) -> 'reasons',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('kind', 'standard', 'code', 'too_junior', 'catalogVersion', 1, 'itemId', null,
      'versionId', null, 'stableKey', null, 'text', 'Too junior'),
    pg_catalog.jsonb_build_object('kind', 'brain', 'code', null, 'catalogVersion', null, 'itemId', pg_temp.item(7),
      'versionId', pg_temp.fid(55), 'stableKey', 'newer_anti_pattern', 'text', 'Newer version anti-pattern')),
  'the switch lists its reasons in pick order');
select is((select event.reason_code || ':' || event.reason_text from app.feedback_events as event
  where event.id = (:'r17_switch'::jsonb -> 'receipt_json' ->> 'feedbackEventId')::uuid),
  'too_junior:Switch note', 'reason_code is the first pick and reason_text the note');
select is((select superseded.id = (:'r17_approved'::jsonb -> 'receipt_json' ->> 'reviewActionId')::uuid
    and switched.action = 'reject'
  from app.review_actions as switched
  join app.review_actions as superseded on superseded.id = switched.supersedes_review_action_id
  where switched.id = (:'r17_switch'::jsonb -> 'receipt_json' ->> 'reviewActionId')::uuid),
  true, 'the new rejection supersedes the approval');
select is((select reason from app.candidate_state_events
  where id = (:'r17_switch'::jsonb -> 'receipt_json' ->> 'stateEventId')::uuid),
  E'Too junior; Newer version anti-pattern\n\nSwitch note', 'the state event carries every label and the note');
select is((select current_pipeline_state::text || ':' || (select review_disposition from app.sourcing_run_results where id = :'r17'::uuid)
  from app.candidacies where id = :'c17'::uuid), 'cpl_rejected:rejected', 'the Candidacy and its result are rejected');
select is((select action from app.audit_events where id = (:'r17_switch'::jsonb -> 'receipt_json' ->> 'auditEventId')::uuid),
  'candidate_review.switched_to_rejected', 'the audit row names the switch');
set local role provena_web;

-- Find more counts the standing decisions and their reasons.
select is((select feedback_json from private.load_agent_sourcing_feedback(
    pg_temp.fid(11), pg_temp.fid(1), pg_temp.fid(81), pg_temp.fid(31), :'mr_run_id'::uuid)),
  pg_catalog.jsonb_build_object(
    'packId', :'mr_run_id'::uuid, 'runCount', 1,
    'decided', '{"approved": {"agentBatch": 0, "oneByOne": 1}, "rejected": {"agentBatch": 0, "oneByOne": 14}}'::jsonb,
    'standardReasons', '[{"code": "too_senior", "counts": {"agentBatch": 0, "oneByOne": 5}},
                         {"code": "too_junior", "counts": {"agentBatch": 0, "oneByOne": 3}},
                         {"code": "wrong_industry", "counts": {"agentBatch": 0, "oneByOne": 3}},
                         {"code": "already_done_exact_role", "counts": {"agentBatch": 0, "oneByOne": 1}},
                         {"code": "tenure_too_long", "counts": {"agentBatch": 0, "oneByOne": 1}}]'::jsonb,
    'brainReasons', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(1), 'text', 'Moves too often for this team',
        'counts', '{"agentBatch": 0, "oneByOne": 3}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(2), 'text', 'Agency only background',
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(4), 'text', pg_catalog.repeat('a', 200),
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(5), 'text', pg_catalog.repeat('b', 200),
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(6), 'text', pg_catalog.repeat(U&'\+01F600', 200),
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb),
      pg_catalog.jsonb_build_object('itemId', pg_temp.item(7), 'text', 'Newer version anti-pattern',
        'counts', '{"agentBatch": 0, "oneByOne": 1}'::jsonb)),
    'customCounts', '{"agentBatch": 0, "oneByOne": 3}'::jsonb),
  'a switch to rejected counts its reasons once and its superseded approval not at all');

-- Refusals of a switch to rejected leave nothing behind (r19 stays approved).
select pg_temp.approve(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(19)) as r19_approved \gset
select is(pg_temp.switch16(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(119), :'r19_approved'::jsonb,
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.std('too_senior')), null) ->> 'outcome',
  'reason_invalid', 'a repeated reason is refused on a switch');
select is(pg_temp.switch16(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(119), :'r19_approved'::jsonb,
  pg_catalog.jsonb_build_array(pg_temp.brn(pg_temp.item(1), pg_temp.fid(51))), null) ->> 'outcome',
  'reason_stale', 'a Role Brain reason of a superseded version is refused on a switch');
select is(pg_temp.switch16(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(119), :'r19_approved'::jsonb,
  '[]', '  ') ->> 'outcome', 'reason_required', 'no reason and no text is refused on a switch');
select is(pg_temp.switch16(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(119), :'r19_approved'::jsonb,
  '[]', pg_catalog.repeat('x', 2001)) ->> 'outcome', 'reason_too_long', 'text over 2,000 characters is refused on a switch');
select is(pg_temp.switch16(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(119), :'r19_approved'::jsonb,
  '{}', null) ->> 'outcome', 'invalid_request', 'a list that is not an array is invalid on a switch');
select is(pg_temp.switch16(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(119), :'r19_approved'::jsonb,
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null) ->> 'outcome', 'rejected',
  'the same candidate then switches with a valid list under the same key');
select is(pg_temp.switch16(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(119), :'r19_approved'::jsonb,
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior'), pg_temp.std('too_junior')), null) ->> 'outcome',
  'idempotency_conflict', 'another list under the same key is a conflict');
select is(pg_temp.switch16(:'r19'::uuid, :'c19'::uuid, :'p19'::uuid, pg_temp.key(119), :'r19_approved'::jsonb,
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null) ->> 'outcome', 'replayed',
  'the same list under the same key replays');

-- The single-reason signature shares one request with the list signature.
select pg_temp.approve(:'r18'::uuid, :'c18'::uuid, :'p18'::uuid, pg_temp.key(18)) as r18_approved \gset
select is(pg_temp.switch20(:'r18'::uuid, :'c18'::uuid, :'p18'::uuid, pg_temp.key(118), :'r18_approved'::jsonb,
  'standard', 'wrong_industry', 'Wrapper note'), 'rejected', 'the single-reason signature switches to rejected');
select is(pg_temp.switch16(:'r18'::uuid, :'c18'::uuid, :'p18'::uuid, pg_temp.key(118), :'r18_approved'::jsonb,
  pg_catalog.jsonb_build_array(pg_temp.std('wrong_industry')), 'Wrapper note') ->> 'outcome', 'replayed',
  'the list signature replays the single-reason one');
select is(pg_temp.switch20(:'r18'::uuid, :'c18'::uuid, :'p18'::uuid, pg_temp.key(118), :'r18_approved'::jsonb,
  'standard', 'too_senior', 'Wrapper note'), 'idempotency_conflict', 'another reason under the same key is a conflict');
select is(pg_temp.switch20(:'r18'::uuid, :'c18'::uuid, :'p18'::uuid, pg_temp.key(118), :'r18_approved'::jsonb,
  'other', null, 'x'), 'invalid_request', 'the single-reason signature refuses an unknown kind');
reset role;
select is((select structured_feedback_json ->> 'schemaVersion' || ':' || (structured_feedback_json ->> 'sourceText')
  from app.feedback_events where candidacy_id = :'c18'::uuid and kind = 'cpl_rejection'
  order by recorded_at desc, id desc limit 1), '2:Wrong industry', 'a switch through the wrapper is written as a version 2 snapshot');
select is((select count(*)::integer from app.feedback_events where candidacy_id = :'c19'::uuid and kind = 'cpl_rejection'), 1,
  'the refusals wrote no feedback event beyond the switch that was accepted');

-- A published Candidacy is never switched to rejected.
set local role provena_web;
select pg_temp.approve(:'r20'::uuid, :'c20'::uuid, :'p20'::uuid, pg_temp.key(20)) as r20_approved \gset
set local role provena_migrator;
update app.candidacies set current_pipeline_state = 'published'::app.candidate_pipeline_state, lock_version = lock_version + 1
where id = :'c20'::uuid;
set local role provena_web;
select is(pg_temp.switch16(:'r20'::uuid, :'c20'::uuid, :'p20'::uuid, pg_temp.key(120), :'r20_approved'::jsonb,
  pg_catalog.jsonb_build_array(pg_temp.std('too_senior')), null) ->> 'outcome', 'candidate_published',
  'a published Candidacy is refused with a list of reasons');
select is(pg_temp.switch20(:'r20'::uuid, :'c20'::uuid, :'p20'::uuid, pg_temp.key(121), :'r20_approved'::jsonb,
  'standard', 'too_senior', null), 'candidate_published', 'and with the single-reason signature');

-- Structure of the new door.
select has_function('private', 'switch_reviewed_candidate_to_rejected',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','uuid','uuid','uuid','jsonb','text','jsonb','jsonb'],
  'the list signature of the switch to rejected exists');
select function_privs_are('private', 'switch_reviewed_candidate_to_rejected',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','uuid','uuid','uuid','jsonb','text','jsonb','jsonb'],
  'provena_web', array['EXECUTE'], 'the web runtime can execute the list switch door');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'), ('provena_dataset_reader'),
    ('authenticated'), ('anon'), ('service_role')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name,
    'private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb,text,jsonb,jsonb)', 'execute')),
  0, 'no other role can execute the list switch door');
select ok(pg_catalog.pg_get_functiondef(
    'private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure)
  like '%successor.supersedes_review_action_id = action_row.id%',
  'the Find more read still skips a decision a later switch supersedes');

select * from finish();
rollback;
