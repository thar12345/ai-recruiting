-- PRO-527: a Member can change a decided candidate between rejected and
-- approved. A switch is a new app.review_actions row that supersedes the
-- earlier one (supersedes_review_action_id); no earlier row is touched. The
-- fixture uses the real request, claim, persist, judgement-settle and
-- completion doors and the real decide doors.
begin;

select plan(177);

-- ---------------------------------------------------------------------------
-- Structure and privileges.
-- ---------------------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261118161009'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the switch revision keeps the ledger floor of its predecessor');
select has_column('app', 'review_actions', 'supersedes_review_action_id', 'review_actions names the action a switch supersedes');
select col_is_null('app', 'review_actions', 'supersedes_review_action_id', 'the supersedes column is nullable');
select has_index('app', 'review_actions', 'review_actions_one_terminal_idx', 'the one-terminal index keeps its name');
select ok((select pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid)
    like '%supersedes_review_action_id IS NULL%'
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.review_actions_one_terminal_idx'::pg_catalog.regclass),
  'the one-terminal index covers original decisions only');
select has_index('app', 'review_actions', 'review_actions_one_successor_idx', 'a unique successor index makes the supersedes links a chain');
select has_index('app', 'review_actions', 'review_actions_id_candidacy_key', 'the composite key the supersedes foreign key targets exists');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.review_actions'::pg_catalog.regclass
    and constraint_row.conname = 'review_actions_supersedes_fkey'
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'
    and not constraint_row.condeferrable),
  'the supersedes foreign key restricts deletes and is checked at once');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.review_actions'::pg_catalog.regclass
    and constraint_row.conname = 'review_actions_supersedes_check' and constraint_row.contype = 'c'),
  'a supersedes check constraint exists');
select ok(pg_catalog.has_column_privilege('provena_dataset_reader', 'app.review_actions', 'supersedes_review_action_id', 'select'),
  'the dataset reader can read the supersedes column');
select ok(not pg_catalog.has_column_privilege('provena_web', 'app.review_actions', 'supersedes_review_action_id', 'select'),
  'the web runtime cannot read the table directly');

select has_function('private', 'switch_reviewed_candidate_to_approved',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','uuid','uuid','uuid','jsonb','text[]','integer','text','jsonb'],
  'the switch-to-approved door exists');
select has_function('private', 'switch_reviewed_candidate_to_rejected',
  array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','uuid','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb','jsonb'],
  'the switch-to-rejected door exists');
select has_function('private', 'load_candidate_decision_switches',
  array['uuid','uuid','uuid','uuid','uuid[]'], 'the switch read exists');
select is((select pg_catalog.count(*)::integer
  from (values
    ('private.switch_reviewed_candidate_to_approved(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb,text[],integer,text,jsonb)'),
    ('private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)'),
    ('private.load_candidate_decision_switches(uuid,uuid,uuid,uuid,uuid[])')) as f(signature),
  (values ('provena_web')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')),
  3, 'the web runtime can execute the three new doors');
select is((select pg_catalog.count(*)::integer
  from (values
    ('private.switch_reviewed_candidate_to_approved(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb,text[],integer,text,jsonb)'),
    ('private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)'),
    ('private.load_candidate_decision_switches(uuid,uuid,uuid,uuid,uuid[])')) as f(signature),
  (values ('provena_worker'),('provena_backup'),('provena_release_operator'),('provena_dataset_reader'),('authenticated'),('anon'),('service_role')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')),
  0, 'no other role can execute the new doors');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname in ('switch_reviewed_candidate_to_approved', 'switch_reviewed_candidate_to_rejected', 'load_candidate_decision_switches')
    and (p.proacl is null or exists (select 1 from pg_catalog.aclexplode(p.proacl) as a where a.grantee = 0))
    or (n.nspname = 'private'
      and p.proname in ('switch_reviewed_candidate_to_approved', 'switch_reviewed_candidate_to_rejected', 'load_candidate_decision_switches')
      and not p.prosecdef)),
  0, 'the doors are security definer and not executable by PUBLIC');
select ok((select pg_catalog.bool_and(pg_catalog.array_to_string(p.proconfig, ',') = 'search_path=""')
  from pg_catalog.pg_proc as p join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname in ('switch_reviewed_candidate_to_approved', 'switch_reviewed_candidate_to_rejected', 'load_candidate_decision_switches')),
  'the doors pin an empty search path');

set local role provena_migrator;
select ok(private.candidate_transition_is_legal('cpl_approved', 'cpl_rejected'), 'approved to rejected is a legal edge');
select ok(private.candidate_transition_is_legal('cpl_rejected', 'cpl_approved'), 'rejected to approved is a legal edge');
select ok(not private.candidate_transition_is_legal('published', 'cpl_rejected'), 'published never returns to rejected');
select ok(not private.candidate_transition_is_legal('published', 'cpl_approved'), 'published never returns to approved');
select ok(not private.candidate_transition_is_legal('in_sequence', 'cpl_rejected'), 'a later state never returns to rejected');
select ok(not private.candidate_transition_is_legal('cpl_rejected', 'published'), 'a rejected Candidacy cannot publish');
select ok(not private.candidate_transition_is_legal('cpl_rejected', 'surfaced'), 'a rejected Candidacy cannot return to surfaced');

-- ---------------------------------------------------------------------------
-- Fixture L: one Role, an approved Role Brain with one anti-pattern, one thread.
-- ---------------------------------------------------------------------------

reset role;
grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000052701');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', 'switch-527@example.test', 'Switch Reviewer');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052721', 'Switch 527 Co', 'switch-527-co', 'UTC', '00000000-0000-4000-8000-000000052711');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052731', '00000000-0000-4000-8000-000000052721', 'Switch Role', 'active', 'UTC', '00000000-0000-4000-8000-000000052711');
insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000052741', '00000000-0000-4000-8000-000000052731');
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052751', '00000000-0000-4000-8000-000000052741', 1, 'human_edit', 1, 'switch-527', '{}', '00000000-0000-4000-8000-000000052711');
insert into app.role_brain_items (id, role_brain_version_id, stable_key, section, display_text, ordinal, origin_kind, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052752', '00000000-0000-4000-8000-000000052751', 'moves_too_often', 'anti_pattern', 'Moves too often for this team', 0, 'human_authored', '00000000-0000-4000-8000-000000052711');
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000052751', latest_approved_version_id = '00000000-0000-4000-8000-000000052751'
where id = '00000000-0000-4000-8000-000000052741';
insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id) values
  ('00000000-0000-4000-8000-000000052761', '00000000-0000-4000-8000-000000052731', 'Switch thread',
   '00000000-0000-4000-8000-000000052771', '00000000-0000-4000-8000-000000052771');
insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052771', '00000000-0000-4000-8000-000000052761', 1, 'human_edit', '00000000-0000-4000-8000-000000052751',
   '{"filters":[{"field":"current_title","mode":"include","values":["SDR"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'SDR', 'No ranking criteria', 'PRO-527 synthetic thread', '00000000-0000-4000-8000-000000052711');

create function pg_temp.pro527_rows(p_ids text[])
returns jsonb
language sql
as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank', ordinal, 'providerPersonId', provider_id,
    'linkedinUrl', null, 'firstName', null, 'lastName', null,
    'fullName', 'Person ' || provider_id, 'headline', null,
    'currentTitle', 'SDR', 'currentCompanyName', 'Ramp', 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object(
      'schemaVersion', 2, 'fullName', 'Person ' || provider_id,
      'currentEmployment', '[]'::jsonb, 'currentCompanyName', 'Ramp'),
    'contentChecksum', pg_catalog.md5(provider_id) || pg_catalog.md5(provider_id || 'x'),
    'matchRank', ordinal, 'matchScore', 60,
    'signalScores', pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'criteria', '[]'::jsonb, 'judgementPending', 0,
      'facts', pg_catalog.jsonb_build_object(
        'tenure', pg_catalog.jsonb_build_object('averageMonths', null, 'currentMonths', null, 'employers', 0),
        'trajectory', pg_catalog.jsonb_build_object('label', 'unknown', 'promotions', 0, 'spanMonths', null))))
    order by ordinal)
  from pg_catalog.unnest(p_ids) with ordinality as ids(provider_id, ordinal);
$function$;

-- The row of a captured array for one result id.
create function pg_temp.pro527_row(p_rows jsonb, p_result_id uuid)
returns jsonb
language sql
as $function$
  select row_value from pg_catalog.jsonb_array_elements(p_rows) as row_value
  where row_value ->> 'resultId' = p_result_id::text;
$function$;

-- Table reads for the web-role calls below; security definer because the web
-- runtime holds no table privilege.
create function pg_temp.pro527_lock(p_candidacy uuid)
returns text
language sql
security definer
as $function$
  select lock_version::text from app.candidacies where id = p_candidacy;
$function$;

-- The Candidacy's current decision: its approve or reject action nothing supersedes.
create function pg_temp.pro527_current(p_candidacy uuid)
returns uuid
language sql
security definer
as $function$
  select action.id from app.review_actions as action
  where action.candidacy_id = p_candidacy and action.action in ('approve', 'reject')
    and not exists (select 1 from app.review_actions as successor where successor.supersedes_review_action_id = action.id);
$function$;

-- A switch to approved in fixture L, fenced to the live lock version and current decision unless told otherwise.
create function pg_temp.pro527_to_approved(
  p_run uuid, p_result uuid, p_candidacy uuid, p_snapshot uuid, p_key uuid,
  p_codes text[] default array['strong_trajectory'], p_text text default null,
  p_corrections jsonb default null, p_lock text default null, p_action uuid default null,
  p_catalog integer default 2, p_context jsonb default null)
returns table (outcome text, receipt_json jsonb)
language sql
as $function$
  select * from private.switch_reviewed_candidate_to_approved(
    '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
    '00000000-0000-4000-8000-000000052731', p_run, p_result, p_candidacy, p_snapshot,
    '00000000-0000-4000-8000-000000052771',
    coalesce(p_lock, pg_temp.pro527_lock(p_candidacy))::bigint,
    coalesce(p_action, pg_temp.pro527_current(p_candidacy)),
    p_key, pg_catalog.gen_random_uuid(), p_context, p_codes, p_catalog, p_text, p_corrections);
$function$;

create function pg_temp.pro527_to_rejected(
  p_run uuid, p_result uuid, p_candidacy uuid, p_snapshot uuid, p_key uuid,
  p_kind text default 'standard', p_code text default 'too_senior', p_catalog integer default 1,
  p_item uuid default null, p_version uuid default null, p_text text default null,
  p_corrections jsonb default null, p_lock text default null, p_action uuid default null,
  p_context jsonb default null)
returns table (outcome text, receipt_json jsonb)
language sql
as $function$
  select * from private.switch_reviewed_candidate_to_rejected(
    '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
    '00000000-0000-4000-8000-000000052731', p_run, p_result, p_candidacy, p_snapshot,
    '00000000-0000-4000-8000-000000052771',
    coalesce(p_lock, pg_temp.pro527_lock(p_candidacy))::bigint,
    coalesce(p_action, pg_temp.pro527_current(p_candidacy)),
    p_key, pg_catalog.gen_random_uuid(), p_kind, p_code, p_catalog, p_item, p_version, p_text,
    p_context, p_corrections);
$function$;

grant execute on function pg_temp.pro527_rows(text[]) to provena_web;
grant execute on function pg_temp.pro527_row(jsonb, uuid) to provena_web;
grant execute on function pg_temp.pro527_lock(uuid) to provena_web;
grant execute on function pg_temp.pro527_current(uuid) to provena_web;
grant execute on function pg_temp.pro527_to_approved(uuid, uuid, uuid, uuid, uuid, text[], text, jsonb, text, uuid, integer, jsonb) to provena_web;
grant execute on function pg_temp.pro527_to_rejected(uuid, uuid, uuid, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, text, uuid, jsonb) to provena_web;

select job_id, run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', '00000000-0000-4000-8000-000000052771',
  null, 100, null, 'switch-run-1', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000052761'
) \gset one_
select claim_token from private.claim_sourcing_run(:'one_job_id'::uuid) \gset one_claim_
select outcome from private.persist_sourcing_run_chunk(
  :'one_job_id'::uuid, :'one_claim_claim_token'::uuid,
  pg_temp.pro527_rows(array['sw-p1', 'sw-p2', 'sw-p3', 'sw-p4', 'sw-p5', 'sw-p6', 'sw-p7', 'sw-p8'])
) \gset one_chunk_
select outcome from private.complete_sourcing_run(
  :'one_job_id'::uuid, :'one_claim_claim_token'::uuid, 8, 8, null
) \gset one_done_

select id r1, candidacy_id c1, profile_snapshot_id p1 from app.sourcing_run_results where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 1 \gset
select id r2, candidacy_id c2, profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 2 \gset
select id r3, candidacy_id c3, profile_snapshot_id p3 from app.sourcing_run_results where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 3 \gset
select id r4, candidacy_id c4, profile_snapshot_id p4, person_id person4 from app.sourcing_run_results where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 4 \gset
select id r5, candidacy_id c5, profile_snapshot_id p5, person_id person5 from app.sourcing_run_results where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 5 \gset
select id r6, candidacy_id c6, profile_snapshot_id p6 from app.sourcing_run_results where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 6 \gset
select id r7, candidacy_id c7, profile_snapshot_id p7 from app.sourcing_run_results where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 7 \gset
select id r8, candidacy_id c8, profile_snapshot_id p8 from app.sourcing_run_results where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 8 \gset

select is(:'one_done_outcome'::text, 'completed', 'run 1 is a completed run of eight people');

-- Original decisions through the real decide doors. r1 and r4 are rejected;
-- r2, r3, r5, r6 and r7 are approved; r8 stays undecided.
set local role provena_web;
select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-000000052771', 0, 'pending', '00000000-0000-4000-8000-000000052781', pg_catalog.gen_random_uuid(),
  'standard', 'too_junior', 1, null, null, 'First note', null::jsonb, null::jsonb
) \gset d1_
select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r4'::uuid, :'c4'::uuid, :'p4'::uuid,
  '00000000-0000-4000-8000-000000052771', 0, 'pending', '00000000-0000-4000-8000-000000052784', pg_catalog.gen_random_uuid(),
  'standard', 'too_senior', 1, null, null, null, null::jsonb, null::jsonb
) \gset d4_
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-000000052771', 0, 'pending', '00000000-0000-4000-8000-000000052782', pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb
) \gset d2_
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r3'::uuid, :'c3'::uuid, :'p3'::uuid,
  '00000000-0000-4000-8000-000000052771', 0, 'pending', '00000000-0000-4000-8000-000000052783', pg_catalog.gen_random_uuid(),
  null::jsonb, array['exact_skill_match'], 2, null, null::jsonb
) \gset d3_
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r5'::uuid, :'c5'::uuid, :'p5'::uuid,
  '00000000-0000-4000-8000-000000052771', 0, 'pending', '00000000-0000-4000-8000-000000052785', pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb
) \gset d5_
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r6'::uuid, :'c6'::uuid, :'p6'::uuid,
  '00000000-0000-4000-8000-000000052771', 0, 'pending', '00000000-0000-4000-8000-000000052786', pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb
) \gset d6_
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r7'::uuid, :'c7'::uuid, :'p7'::uuid,
  '00000000-0000-4000-8000-000000052771', 0, 'pending', '00000000-0000-4000-8000-000000052787', pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb
) \gset d7_
select is(
  :'d1_outcome'::text || ':' || :'d4_outcome'::text || ':' || :'d2_outcome'::text || ':' || :'d3_outcome'::text || ':'
    || :'d5_outcome'::text || ':' || :'d6_outcome'::text || ':' || :'d7_outcome'::text,
  'rejected:rejected:approved:approved:approved:approved:approved',
  'the original decisions are stored by the real doors');

-- ---------------------------------------------------------------------------
-- The decide doors still refuse a decided row.
-- ---------------------------------------------------------------------------

select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-000000052771', 1, 'pending', pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb)),
  'state_conflict', 'approving a rejected row is still refused by the decide door');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-000000052771', 1, 'pending', pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  'standard', 'too_senior', 1, null, null, null, null::jsonb, null::jsonb)),
  'state_conflict', 'rejecting an approved row is still refused by the decide door');

-- ---------------------------------------------------------------------------
-- Request shape and actor refusals.
-- ---------------------------------------------------------------------------

select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid, null)),
  'invalid_request', 'a missing idempotency key is invalid');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527a1', p_context => '{"schemaVersion":99}'::jsonb)),
  'invalid_request', 'a decision context that is not valid is invalid');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527a1',
  p_context => '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000527d1","turnId":"00000000-0000-4000-8000-0000000527d2","toolCallId":"00000000-0000-4000-8000-0000000527d3","promptVersionId":"00000000-0000-4000-8000-0000000527d4","cardOrdinal":1,"cardsShown":3,"band":"match","dwellMs":1200,"dialogOpenMs":800,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'::jsonb
    || '{"view":"agent_batch","source":"agent_proposal","proposedActionId":"00000000-0000-4000-8000-0000000527d5"}'::jsonb)),
  'invalid_request', 'a switch to approved refuses a confirmed agent proposal''s context');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527a1',
  p_context => '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000527d1","turnId":"00000000-0000-4000-8000-0000000527d2","toolCallId":"00000000-0000-4000-8000-0000000527d3","promptVersionId":"00000000-0000-4000-8000-0000000527d4","cardOrdinal":1,"cardsShown":3,"band":"match","dwellMs":1200,"dialogOpenMs":800,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'::jsonb
    || '{"view":"agent_batch","source":"agent_proposal","proposedActionId":"00000000-0000-4000-8000-0000000527d5"}'::jsonb)),
  'invalid_request', 'a switch to rejected refuses a confirmed agent proposal''s context');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527a1', p_corrections => '{"not":"a list"}'::jsonb)),
  'invalid_request', 'corrections that are not a list are invalid');
select is((select outcome from private.switch_reviewed_candidate_to_approved(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-0000000527ff',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-000000052771', pg_temp.pro527_lock(:'c1'::uuid)::bigint, pg_temp.pro527_current(:'c1'::uuid),
  '00000000-0000-4000-8000-0000000527a2', pg_catalog.gen_random_uuid(), null, array['strong_trajectory'], 2, null, null)),
  'actor_forbidden', 'a wrong authenticated user is forbidden');
select is((select outcome from private.switch_reviewed_candidate_to_approved(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-0000000527fe', :'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-000000052771', pg_temp.pro527_lock(:'c1'::uuid)::bigint, pg_temp.pro527_current(:'c1'::uuid),
  '00000000-0000-4000-8000-0000000527a3', pg_catalog.gen_random_uuid(), null, array['strong_trajectory'], 2, null, null)),
  'not_found', 'an unknown Role is not found');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527a4', p_kind => 'bogus')),
  'invalid_request', 'an unknown rejection reason kind is invalid');

-- ---------------------------------------------------------------------------
-- Reasons (refused before any write).
-- ---------------------------------------------------------------------------

select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527b1', p_codes => null)),
  'reason_required', 'a switch to approved without tags is refused');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527b1', p_codes => array[]::text[])),
  'reason_required', 'an empty tag list is refused');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527b1', p_codes => array['other'])),
  'reason_required', 'the other tag without a note is refused');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527b1', p_codes => array['invented'])),
  'reason_invalid', 'a tag outside the catalogue is refused');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527b1', p_catalog => 1)),
  'reason_invalid', 'a catalogue version other than 2 is refused');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527b1', p_codes => array['other'], p_text => pg_catalog.repeat('x', 2001))),
  'reason_too_long', 'a note over 2000 characters is refused');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527b2', p_code => 'invented')),
  'reason_invalid', 'a standard code outside the catalogue is refused');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527b2', p_catalog => 2)),
  'reason_invalid', 'a rejection standards version other than 1 is refused');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527b2', p_kind => 'custom', p_code => null, p_catalog => null)),
  'reason_required', 'a custom rejection without wording is refused');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527b2', p_kind => 'custom', p_code => null, p_catalog => null, p_text => pg_catalog.repeat('x', 2001))),
  'reason_too_long', 'custom wording over 2000 characters is refused');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527b2', p_kind => 'brain', p_code => null, p_catalog => null,
  p_item => '00000000-0000-4000-8000-0000000527ee', p_version => '00000000-0000-4000-8000-000000052751')),
  'reason_stale', 'a Role Brain item that is not an anti-pattern of the current version is stale');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527b2', p_kind => 'brain', p_code => null, p_catalog => null)),
  'reason_invalid', 'a Role Brain reason without an item is invalid');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where supersedes_review_action_id is not null)
    + (select pg_catalog.count(*)::integer from app.idempotency_records
        where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000052711'
          and idempotency_key in ('00000000-0000-4000-8000-0000000527b1', '00000000-0000-4000-8000-0000000527b2', '00000000-0000-4000-8000-0000000527a1'))
    + (select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id in (:'c1'::uuid, :'c2'::uuid) and kind in ('cpl_approval', 'cpl_rejection')
        and source_id not in (select id from app.review_actions)),
  0, 'the refused switches left no action, idempotency record or feedback event');

-- ---------------------------------------------------------------------------
-- Reject to approve (r1), with the original rows captured first.
-- ---------------------------------------------------------------------------

select id old1_action, feedback_event_id old1_feedback from app.review_actions where sourcing_run_result_id = :'r1'::uuid \gset
select pg_catalog.jsonb_build_object('action', action, 'occurred_at', occurred_at, 'context', decision_context_json, 'supersedes', supersedes_review_action_id)::text old1_row
  from app.review_actions where id = :'old1_action'::uuid \gset
select pg_catalog.to_jsonb(feedback)::text old1_feedback_row from app.feedback_events as feedback where id = :'old1_feedback'::uuid \gset
select count(*) old1_events from app.candidate_state_events where candidacy_id = :'c1'::uuid \gset

set local role provena_web;
select outcome, receipt_json from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527c1', p_codes => array['strong_trajectory', 'exact_skill_match'],
  p_context => '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000527d1","turnId":"00000000-0000-4000-8000-0000000527d2","toolCallId":"00000000-0000-4000-8000-0000000527d3","promptVersionId":"00000000-0000-4000-8000-0000000527d4","cardOrdinal":1,"cardsShown":3,"band":"match","dwellMs":1200,"dialogOpenMs":800,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'::jsonb) \gset sw1_
select is(:'sw1_outcome'::text, 'approved', 'a rejected row switches to approved');

set local role provena_migrator;
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(:'sw1_receipt_json'::jsonb) as key),
  array['actorMemberId','auditEventId','candidacyId','criterionCorrectionCount','feedbackEventId','occurredAt','profileSnapshotId','resultId','resultingLockVersion','reviewActionId','roleId','runId','stateEventId','strategyVersionId','supersededReviewActionId'],
  'the receipt carries the decide receipt keys and the superseded action');
select is(:'sw1_receipt_json'::jsonb ->> 'supersededReviewActionId', :'old1_action', 'the receipt names the rejection it superseded');
select is((select pg_catalog.count(*)::integer from app.review_actions where candidacy_id = :'c1'::uuid), 2, 'the Candidacy now has two review actions');
select is((select action::text || ':' || (supersedes_review_action_id = :'old1_action'::uuid)::text from app.review_actions where id = (:'sw1_receipt_json'::jsonb ->> 'reviewActionId')::uuid),
  'approve:true', 'the new action is an approve that supersedes the rejection');
select is((select pg_catalog.jsonb_build_object('action', action, 'occurred_at', occurred_at, 'context', decision_context_json, 'supersedes', supersedes_review_action_id)::text
    from app.review_actions where id = :'old1_action'::uuid), :'old1_row', 'the superseded review action is unchanged');
select is((select pg_catalog.to_jsonb(feedback)::text from app.feedback_events as feedback where id = :'old1_feedback'::uuid), :'old1_feedback_row', 'the rejection feedback event is unchanged');
select is((select feedback.kind::text || ':' || feedback.reason_code || ':' || (feedback.structured_feedback_json ->> 'sourceText') || ':' || feedback.source_type
    from app.feedback_events as feedback where feedback.id = (:'sw1_receipt_json'::jsonb ->> 'feedbackEventId')::uuid),
  'cpl_approval:strong_trajectory:Strong trajectory, Exact skill match:review_action', 'the switch wrote a new cpl_approval event with the reasons');
select is((select review.feedback_event_id::text from app.review_actions as review where review.id = (:'sw1_receipt_json'::jsonb ->> 'reviewActionId')::uuid),
  :'sw1_receipt_json'::jsonb ->> 'feedbackEventId', 'the new action links the new feedback event');
select is((select review.decision_context_json ->> 'view' from app.review_actions as review where review.id = (:'sw1_receipt_json'::jsonb ->> 'reviewActionId')::uuid),
  'pack_panel', 'the switch stores the decision context it was made in');
select is((select current_pipeline_state::text || ':' || lock_version::text from app.candidacies where id = :'c1'::uuid),
  'cpl_approved:' || (:'sw1_receipt_json'::jsonb ->> 'resultingLockVersion'), 'the Candidacy moved to approved and the receipt reports its lock version');
select is((select pg_catalog.count(*)::integer from app.candidate_state_events where candidacy_id = :'c1'::uuid), :'old1_events'::integer + 1,
  'one state event was appended');
select is((select event.from_state::text || '>' || event.to_state::text || ':' || event.source_type || ':' || (event.source_id = (:'sw1_receipt_json'::jsonb ->> 'reviewActionId')::uuid)::text
    from app.candidate_state_events as event where event.id = (:'sw1_receipt_json'::jsonb ->> 'stateEventId')::uuid),
  'cpl_rejected>cpl_approved:review_action:true', 'the state event names the rejected to approved move and the new review action');
select is((select review_disposition || ':' || (reviewed_at is not null)::text from app.sourcing_run_results where id = :'r1'::uuid),
  'approved:true', 'the result is approved');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'candidate_review.switched_to_approved' and resource_id = :'r1'::uuid
    and after_json ->> 'supersededReviewActionId' = :'old1_action'
    and after_json ->> 'reviewActionId' = :'sw1_receipt_json'::jsonb ->> 'reviewActionId'
    and not (after_json ? 'reasonText') and not (after_json ? 'note')),
  1, 'the audit event holds identifiers only');

-- Replay and idempotency, before any state gate.
set local role provena_web;
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527c1', p_codes => array['strong_trajectory', 'exact_skill_match'],
  p_lock => '0', p_action => pg_catalog.gen_random_uuid(),
  p_context => '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000527d1","turnId":"00000000-0000-4000-8000-0000000527d2","toolCallId":"00000000-0000-4000-8000-0000000527d3","promptVersionId":"00000000-0000-4000-8000-0000000527d4","cardOrdinal":1,"cardsShown":3,"band":"match","dwellMs":9999,"dialogOpenMs":1,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'::jsonb)),
  'idempotency_conflict', 'the same key with a different fence is a conflict, not a replay');
select is((select outcome from private.switch_reviewed_candidate_to_approved(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-000000052771', 1, :'old1_action'::uuid,
  '00000000-0000-4000-8000-0000000527c1', pg_catalog.gen_random_uuid(),
  '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000527d1","turnId":"00000000-0000-4000-8000-0000000527d2","toolCallId":"00000000-0000-4000-8000-0000000527d3","promptVersionId":"00000000-0000-4000-8000-0000000527d4","cardOrdinal":1,"cardsShown":3,"band":"match","dwellMs":9999,"dialogOpenMs":1,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'::jsonb,
  array['strong_trajectory', 'exact_skill_match'], 2, null, null)),
  'replayed', 'the same request replays its receipt even after the state moved on, whatever the dwell time');
select is((select receipt_json from private.switch_reviewed_candidate_to_approved(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-000000052771', 1, :'old1_action'::uuid,
  '00000000-0000-4000-8000-0000000527c1', pg_catalog.gen_random_uuid(),
  '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000527d1","turnId":"00000000-0000-4000-8000-0000000527d2","toolCallId":"00000000-0000-4000-8000-0000000527d3","promptVersionId":"00000000-0000-4000-8000-0000000527d4","cardOrdinal":1,"cardsShown":3,"band":"match","dwellMs":9999,"dialogOpenMs":1,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'::jsonb,
  array['strong_trajectory', 'exact_skill_match'], 2, null, null)),
  :'sw1_receipt_json'::jsonb, 'a replay returns the stored receipt');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527c1')),
  'idempotency_conflict', 'a key used for a switch to approved cannot name a switch to rejected');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r8'::uuid, :'c8'::uuid, :'p8'::uuid,
  '00000000-0000-4000-8000-000000052771', 0, 'pending', '00000000-0000-4000-8000-0000000527c1', pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb)),
  'idempotency_conflict', 'the decide doors share the scope, so the key cannot name a decision either');

-- Stale fences.
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527c2')),
  'state_conflict', 'a switch to approved on an approved Candidacy is a state conflict');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527c3', p_action => :'old1_action'::uuid)),
  'state_conflict', 'a stale expected review action is a state conflict');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527c4', p_lock => '1')),
  'state_conflict', 'a stale lock version is a state conflict');

-- ---------------------------------------------------------------------------
-- Approve to reject (r2) and back again: a chain of three.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select id old2_action from app.review_actions where sourcing_run_result_id = :'r2'::uuid \gset
select pg_catalog.to_jsonb(feedback)::text old2_feedback_row from app.feedback_events as feedback
  where id = (select feedback_event_id from app.review_actions where id = :'old2_action'::uuid) \gset

set local role provena_web;
select outcome, receipt_json from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527e1', p_kind => 'custom', p_code => null, p_catalog => null, p_text => 'Changed my mind after the call.') \gset sw2_
select is(:'sw2_outcome'::text, 'rejected', 'an approved row switches to rejected');

set local role provena_migrator;
select is((select action::text || ':' || (supersedes_review_action_id = :'old2_action'::uuid)::text from app.review_actions where id = (:'sw2_receipt_json'::jsonb ->> 'reviewActionId')::uuid),
  'reject:true', 'the new action is a reject that supersedes the approval');
select is((select pg_catalog.to_jsonb(feedback)::text from app.feedback_events as feedback
    where id = (select feedback_event_id from app.review_actions where id = :'old2_action'::uuid)), :'old2_feedback_row', 'the approval feedback event is unchanged');
select is((select feedback.kind::text || ':' || feedback.reason_code || ':' || (feedback.structured_feedback_json ->> 'sourceKind') || ':' || feedback.reason_text
    from app.feedback_events as feedback where feedback.id = (:'sw2_receipt_json'::jsonb ->> 'feedbackEventId')::uuid),
  'cpl_rejection:custom:custom:Changed my mind after the call.', 'the switch wrote a new cpl_rejection event with the custom wording');
select is((select current_pipeline_state::text || ':' || (select event.reason from app.candidate_state_events as event where event.id = (:'sw2_receipt_json'::jsonb ->> 'stateEventId')::uuid)
    from app.candidacies where id = :'c2'::uuid),
  'cpl_rejected:Changed my mind after the call.', 'the Candidacy is rejected and the state event carries the reason');
select is((select review_disposition from app.sourcing_run_results where id = :'r2'::uuid), 'rejected', 'the result is rejected');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'candidate_review.switched_to_rejected' and resource_id = :'r2'::uuid), 1, 'the switch to rejected is audited');

set local role provena_web;
select outcome, receipt_json from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527e2', p_codes => array['near_miss_worth_a_look']) \gset sw3_
select is(:'sw3_outcome'::text, 'approved', 'the rejected row switches to approved again on the same result');
select outcome, receipt_json from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527e3', p_kind => 'brain', p_code => null, p_catalog => null,
  p_item => '00000000-0000-4000-8000-000000052752', p_version => '00000000-0000-4000-8000-000000052751', p_text => 'Seen twice.') \gset sw4_
select is(:'sw4_outcome'::text, 'rejected', 'and to rejected once more with a Role Brain reason');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where candidacy_id = :'c2'::uuid), 4, 'four actions form the chain');
select is((select pg_catalog.count(*)::integer from app.review_actions as head
    where head.candidacy_id = :'c2'::uuid and head.supersedes_review_action_id is null), 1, 'exactly one action is original');
select is((select pg_catalog.count(*)::integer from app.review_actions as head
    where head.candidacy_id = :'c2'::uuid and head.action in ('approve', 'reject')
      and not exists (select 1 from app.review_actions as successor where successor.supersedes_review_action_id = head.id)),
  1, 'exactly one action stands as the current decision');
select is((select pg_catalog.count(*)::integer from app.candidate_state_events where candidacy_id = :'c2'::uuid), 5, 'the Candidacy history keeps every move: surfaced, approved, rejected, approved, rejected');
select is((select event.reason from app.candidate_state_events as event where event.id = (:'sw4_receipt_json'::jsonb ->> 'stateEventId')::uuid),
  'Moves too often for this team' || E'\n\n' || 'Seen twice.', 'a Role Brain rejection carries the item text and note as the reason');


-- ---------------------------------------------------------------------------
-- The facets and the read show the decision that stands.
-- ---------------------------------------------------------------------------

set local role provena_web;
select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid,
  array[:'r1'::uuid, :'r2'::uuid, :'r4'::uuid], false, false) as f \gset facets_
select is((select pg_catalog.concat_ws(':', row_value ->> 'unavailableReason', row_value #>> '{decision,action}',
    row_value #>> '{decision,feedback,sourceText}', row_value ->> 'reviewDisposition')
  from (select pg_temp.pro527_row(:'facets_rows'::jsonb, :'r1'::uuid) as row_value) as picked),
  'already_decided:approve:Strong trajectory, Exact skill match:approved',
  'a switched row reads the decision that stands, with its new reasons');
select is((select pg_catalog.concat_ws(':', row_value #>> '{decision,action}', row_value #>> '{decision,feedback,sourceKind}', row_value #>> '{decision,feedback,note}')
  from (select pg_temp.pro527_row(:'facets_rows'::jsonb, :'r2'::uuid) as row_value) as picked),
  'reject:brain:Seen twice.', 'a row switched three times reads its last decision');
select is((select row_value #>> '{decision,action}'
  from (select pg_temp.pro527_row(:'facets_rows'::jsonb, :'r4'::uuid) as row_value) as picked),
  'reject', 'an unswitched decision reads as before');

select pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null) -> 0 as run
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid,
  array[:'r1'::uuid], false, false) as f \gset facets_
set local role provena_migrator;
select is(
  (:'facets_run'::jsonb ->> 'approvedCount') || ':' || (:'facets_run'::jsonb ->> 'rejectedCount') || ':' || (:'facets_run'::jsonb ->> 'readyCount'),
  (select pg_catalog.count(*) filter (where result.review_disposition = 'approved')::text || ':'
      || pg_catalog.count(*) filter (where result.review_disposition = 'rejected')::text || ':'
      || pg_catalog.count(distinct result.candidacy_id) filter (where candidacy.current_pipeline_state = 'cpl_approved')::text
    from app.sourcing_run_results as result join app.candidacies as candidacy on candidacy.id = result.candidacy_id
    where result.sourcing_run_id = :'one_run_id'::uuid),
  'the run counts agree with the Candidacy states after switches');
select is(:'facets_run'::jsonb ->> 'approvedCount', '5', 'five rows are approved after the switches');

set local role provena_web;
select pg_catalog.jsonb_agg(s.row_json) filter (where s.row_json is not null) as rows,
  pg_catalog.count(*) filter (where s.row_json is null) as markers
from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid,
  array[:'r1'::uuid, :'r2'::uuid, :'r4'::uuid, :'r8'::uuid]) as s \gset sws_
select is(:'sws_markers'::integer, 1, 'the read opens with one loaded marker');
select is(pg_catalog.jsonb_array_length(:'sws_rows'::jsonb), 3, 'an undecided result has no row');
select is((select pg_catalog.concat_ws(':', row_value ->> 'action', row_value ->> 'switchable', (row_value -> 'unavailableReason' = 'null'::jsonb)::text,
    row_value ->> 'candidacyLockVersion', ((row_value ->> 'reviewActionId')::uuid = pg_temp.pro527_current(:'c1'::uuid))::text)
  from (select pg_temp.pro527_row(:'sws_rows'::jsonb, :'r1'::uuid) as row_value) as picked),
  'approve:true:true:' || pg_temp.pro527_lock(:'c1'::uuid) || ':true', 'an approved row can be switched and names its current decision and lock version');
select is((select pg_catalog.concat_ws(':', row_value ->> 'action', row_value ->> 'switchable')
  from (select pg_temp.pro527_row(:'sws_rows'::jsonb, :'r2'::uuid) as row_value) as picked),
  'reject:true', 'a rejected row can be switched');
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(pg_temp.pro527_row(:'sws_rows'::jsonb, :'r1'::uuid)) as key),
  array['action','candidacyLockVersion','resultId','reviewActionId','switchable','unavailableReason'], 'a switch row has exactly its six keys');
select is((select (pg_catalog.count(*) filter (where s.row_json is null))::text || ':' || (pg_catalog.count(*) filter (where s.row_json is not null))::text
  from private.load_candidate_decision_switches(
    '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
    '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[]::uuid[]) as s),
  '1:0', 'an empty list loads no rows');

-- Read refusals.
select is((select s.outcome || ':' || (s.row_json is null)::text from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-0000000527ff',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[:'r1'::uuid]) as s),
  'actor_forbidden:true', 'a wrong authenticated user is forbidden');
select is((select s.outcome from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-0000000527fe', :'one_run_id'::uuid, array[:'r1'::uuid]) as s),
  'role_not_found', 'an unknown Role is not found');
select is((select s.outcome from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', '00000000-0000-4000-8000-0000000527fd', array[:'r1'::uuid]) as s),
  'run_not_found', 'an unknown run is not found');
select is((select s.outcome from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, null) as s),
  'invalid_request', 'a null id list is invalid');
select is((select s.outcome from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[:'r1'::uuid, null]) as s),
  'invalid_request', 'a null id in the list is invalid');
select is((select s.outcome from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid,
  (select pg_catalog.array_agg(pg_catalog.gen_random_uuid()) from pg_catalog.generate_series(1, 101))) as s),
  'invalid_request', 'more than 100 ids are invalid');

-- ---------------------------------------------------------------------------
-- Evidence, run state and the Member.
-- ---------------------------------------------------------------------------

select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p2'::uuid,
  '00000000-0000-4000-8000-0000000527f1')),
  'evidence_conflict', 'a profile snapshot that is not the result''s is an evidence conflict');
select is((select outcome from pg_temp.pro527_to_rejected('00000000-0000-4000-8000-0000000527fd', :'r1'::uuid, :'c1'::uuid, :'p1'::uuid,
  '00000000-0000-4000-8000-0000000527f2')),
  'not_found', 'a run of another Role or none is not found');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r5'::uuid, :'c5'::uuid, :'p5'::uuid,
  '00000000-0000-4000-8000-0000000527f3', p_corrections => '[{"criterionEvaluationId":"00000000-0000-4000-8000-0000000527f9","humanVerdict":"met","note":null}]'::jsonb,
  p_lock => '0')),
  'state_conflict', 'a state conflict is answered before the corrections are read');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r5'::uuid, :'c5'::uuid, :'p5'::uuid,
  '00000000-0000-4000-8000-0000000527f4', p_corrections => '[{"criterionEvaluationId":"00000000-0000-4000-8000-0000000527f9","humanVerdict":"met","note":null}]'::jsonb)),
  'evidence_conflict', 'a correction that names a criterion the result was not judged on is an evidence conflict');

-- Role and Brain state.
set local role provena_migrator;
update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = '00000000-0000-4000-8000-000000052731';
set local role provena_web;
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r5'::uuid, :'c5'::uuid, :'p5'::uuid, '00000000-0000-4000-8000-0000000527f6')),
  'role_inactive', 'an archived Role refuses a switch to rejected');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r4'::uuid, :'c4'::uuid, :'p4'::uuid, '00000000-0000-4000-8000-0000000527f7')),
  'role_inactive', 'an archived Role refuses a switch to approved');
select pg_catalog.jsonb_agg(s.row_json) filter (where s.row_json is not null) as rows
from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[:'r4'::uuid, :'r5'::uuid]) as s \gset inactive_
select is((pg_temp.pro527_row(:'inactive_rows'::jsonb, :'r5'::uuid) ->> 'unavailableReason') || ':' || (pg_temp.pro527_row(:'inactive_rows'::jsonb, :'r4'::uuid) ->> 'unavailableReason'),
  'role_inactive:role_inactive', 'the read reports role_inactive for both directions');
set local role provena_migrator;
update app.roles set status = 'active', archived_at = null where id = '00000000-0000-4000-8000-000000052731';
update app.role_brains set latest_approved_version_id = null where id = '00000000-0000-4000-8000-000000052741';
set local role provena_web;
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r5'::uuid, :'c5'::uuid, :'p5'::uuid, '00000000-0000-4000-8000-0000000527f8')),
  'role_brain_not_approved', 'an unapproved Role Brain refuses a switch to rejected');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r4'::uuid, :'c4'::uuid, :'p4'::uuid, '00000000-0000-4000-8000-0000000527f9')),
  'role_brain_not_approved', 'an unapproved Role Brain refuses a switch to approved');
select pg_catalog.jsonb_agg(s.row_json) filter (where s.row_json is not null) as rows
from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[:'r4'::uuid, :'r5'::uuid]) as s \gset brain_
select is((pg_temp.pro527_row(:'brain_rows'::jsonb, :'r5'::uuid) ->> 'unavailableReason') || ':' || (pg_temp.pro527_row(:'brain_rows'::jsonb, :'r4'::uuid) ->> 'unavailableReason'),
  'role_brain_not_approved:role_brain_not_approved', 'the read reports role_brain_not_approved for both directions');
set local role provena_migrator;
update app.role_brains set latest_approved_version_id = '00000000-0000-4000-8000-000000052751' where id = '00000000-0000-4000-8000-000000052741';

-- ---------------------------------------------------------------------------
-- Published and suppressed.
-- ---------------------------------------------------------------------------

update app.candidacies
set current_pipeline_state = 'published'::app.candidate_pipeline_state, lock_version = lock_version + 1
where id = :'c3'::uuid;
select count(*) published_actions_before from app.review_actions where candidacy_id = :'c3'::uuid \gset
set local role provena_web;
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r3'::uuid, :'c3'::uuid, :'p3'::uuid, '00000000-0000-4000-8000-0000000527fa')),
  'candidate_published', 'a published Candidacy cannot be switched to rejected');
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r3'::uuid, :'c3'::uuid, :'p3'::uuid, '00000000-0000-4000-8000-0000000527fb',
  p_lock => '0', p_action => pg_catalog.gen_random_uuid())),
  'candidate_published', 'candidate_published is answered before any stale fence');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r3'::uuid, :'c3'::uuid, :'p3'::uuid, '00000000-0000-4000-8000-0000000527fc')),
  'state_conflict', 'a published Candidacy is not rejected, so a switch to approved is a state conflict');
select pg_catalog.jsonb_agg(s.row_json) filter (where s.row_json is not null) as rows
from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[:'r3'::uuid]) as s \gset published_
select is((pg_temp.pro527_row(:'published_rows'::jsonb, :'r3'::uuid) ->> 'switchable') || ':' || (pg_temp.pro527_row(:'published_rows'::jsonb, :'r3'::uuid) ->> 'unavailableReason'),
  'false:candidate_published', 'the read hides the switch for a published Candidacy');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where candidacy_id = :'c3'::uuid), :'published_actions_before'::integer,
  'the refused switch wrote no action');

insert into app.company_suppressions (id, company_id, person_id, display_name, reason, source_type, created_by_actor_kind) values
  ('00000000-0000-4000-8000-0000000527a9', '00000000-0000-4000-8000-000000052721', :'person5'::uuid, 'Switch 5', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-0000000527aa', '00000000-0000-4000-8000-000000052721', :'person4'::uuid, 'Switch 4', 'manual', 'test', 'system');
set local role provena_web;
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r5'::uuid, :'c5'::uuid, :'p5'::uuid, '00000000-0000-4000-8000-0000000527fd')),
  'suppressed', 'a suppressed person cannot be switched to rejected');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r4'::uuid, :'c4'::uuid, :'p4'::uuid, '00000000-0000-4000-8000-0000000527fe')),
  'suppressed', 'a suppressed person cannot be switched to approved');
select pg_catalog.jsonb_agg(s.row_json) filter (where s.row_json is not null) as rows
from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[:'r4'::uuid, :'r5'::uuid]) as s \gset suppressed_
select is((pg_temp.pro527_row(:'suppressed_rows'::jsonb, :'r5'::uuid) ->> 'unavailableReason') || ':' || (pg_temp.pro527_row(:'suppressed_rows'::jsonb, :'r4'::uuid) ->> 'unavailableReason'),
  'suppressed:suppressed', 'the read reports suppression in both directions');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id = :'c5'::uuid) || ':' || (select current_pipeline_state::text from app.candidacies where id = :'c4'::uuid),
  'cpl_approved:cpl_rejected', 'the suppressed Candidacies kept their states');
select is((select pg_catalog.count(*)::integer from app.contact_safety_subjects where company_id = '00000000-0000-4000-8000-000000052721' and subject_kind = 'person' and subject_key in (:'person4'::text, :'person5'::text)),
  2, 'refused switches leave no contact-safety subject behind that a decision would not have created');

-- ---------------------------------------------------------------------------
-- Another Member, and a Member who is no longer active.
-- ---------------------------------------------------------------------------

reset role;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000052702');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000052712', '00000000-0000-4000-8000-000000052702', 'switch-527-second@example.test', 'Second Reviewer');
set local role provena_web;
select outcome, receipt_json from private.switch_reviewed_candidate_to_rejected(
  '00000000-0000-4000-8000-000000052712', '00000000-0000-4000-8000-000000052702',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r7'::uuid, :'c7'::uuid, :'p7'::uuid,
  '00000000-0000-4000-8000-000000052771', pg_temp.pro527_lock(:'c7'::uuid)::bigint, pg_temp.pro527_current(:'c7'::uuid),
  '00000000-0000-4000-8000-0000000527ab', pg_catalog.gen_random_uuid(),
  'standard', 'wrong_industry', 1, null, null, null, null, null) \gset other_
select is(:'other_outcome'::text, 'rejected', 'any active Member with access to the Role can switch a decision another Member made');
set local role provena_migrator;
select is((select review.actor_member_id::text || ':' || (select earlier.actor_member_id::text from app.review_actions as earlier where earlier.id = review.supersedes_review_action_id)
    from app.review_actions as review where review.id = (:'other_receipt_json'::jsonb ->> 'reviewActionId')::uuid),
  '00000000-0000-4000-8000-000000052712:00000000-0000-4000-8000-000000052711', 'the switch is attributed to the Member who made it');
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = '00000000-0000-4000-8000-000000052712';
set local role provena_web;
select is((select outcome from private.switch_reviewed_candidate_to_approved(
  '00000000-0000-4000-8000-000000052712', '00000000-0000-4000-8000-000000052702',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, :'r7'::uuid, :'c7'::uuid, :'p7'::uuid,
  '00000000-0000-4000-8000-000000052771', pg_temp.pro527_lock(:'c7'::uuid)::bigint, pg_temp.pro527_current(:'c7'::uuid),
  '00000000-0000-4000-8000-0000000527ac', pg_catalog.gen_random_uuid(), null, array['strong_trajectory'], 2, null, null)),
  'actor_forbidden', 'a revoked Member cannot switch');

-- ---------------------------------------------------------------------------
-- A carried row: a switch on the tip's row updates the parent's row too.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select job_id two_job, run_id two_run from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', '00000000-0000-4000-8000-000000052771',
  null, 100, null, 'switch-run-2', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000052761'
) \gset
select claim_token from private.claim_sourcing_run(:'two_job'::uuid) \gset two_claim_
select outcome from private.persist_sourcing_run_chunk(:'two_job'::uuid, :'two_claim_claim_token'::uuid,
  pg_temp.pro527_rows(array['sw-p6', 'sw-p9'])) \gset two_chunk_
select outcome from private.complete_sourcing_run(:'two_job'::uuid, :'two_claim_claim_token'::uuid, 2, 1, null) \gset two_done_
select id dup6 from app.sourcing_run_results where sourcing_run_id = :'two_run'::uuid and provider_rank = 1 \gset
create temp table carried_row as select * from app.sourcing_run_results where id = :'r6'::uuid;
delete from app.sourcing_run_results where id = :'dup6'::uuid;
update carried_row set id = pg_catalog.gen_random_uuid(), sourcing_run_id = :'two_run'::uuid, carried_from_result_id = :'r6'::uuid;
insert into app.sourcing_run_results select * from carried_row;
select id carried6 from carried_row \gset
select is(:'two_done_outcome'::text, 'completed', 'run 2, which carries a row of run 1, completes');

set local role provena_web;
select outcome, receipt_json from pg_temp.pro527_to_rejected(:'two_run'::uuid, :'carried6'::uuid, :'c6'::uuid, :'p6'::uuid,
  '00000000-0000-4000-8000-0000000527ad', p_kind => 'standard', p_code => 'tenure_too_long') \gset carried_
select is(:'carried_outcome'::text, 'rejected', 'a switch made on the tip''s carried row succeeds');
set local role provena_migrator;
select is((select pg_catalog.string_agg(review_disposition, ',' order by sourcing_run_id = :'one_run_id'::uuid desc) from app.sourcing_run_results where candidacy_id = :'c6'::uuid),
  'rejected,rejected', 'the parent''s row and the carried row are both rejected');
select is((select review.sourcing_run_result_id::text from app.review_actions as review where review.id = (:'carried_receipt_json'::jsonb ->> 'reviewActionId')::uuid),
  :'carried6', 'the new action is recorded on the row the switch was made on');
set local role provena_web;
select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[:'r6'::uuid], false, false) as f \gset parent_
select is((select pg_catalog.concat_ws(':', row_value ->> 'reviewDisposition', row_value #>> '{decision,action}', row_value #>> '{decision,feedback,sourceText}')
  from (select pg_temp.pro527_row(:'parent_rows'::jsonb, :'r6'::uuid) as row_value) as picked),
  'rejected:reject:Tenure too long', 'the parent row''s facets show the new rejection and not the superseded approval');
select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'two_run'::uuid, array[:'carried6'::uuid], false, false) as f \gset tip_
select is((select pg_catalog.concat_ws(':', row_value ->> 'reviewDisposition', row_value #>> '{decision,action}')
  from (select pg_temp.pro527_row(:'tip_rows'::jsonb, :'carried6'::uuid) as row_value) as picked),
  'rejected:reject', 'the tip row''s facets agree');
select is((select (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null) -> 0 ->> 'rejectedCount')
  from private.load_sourcing_run_review_facets(
    '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
    '00000000-0000-4000-8000-000000052731', :'two_run'::uuid, array[:'carried6'::uuid], false, false) as f),
  '1', 'the tip run counts the carried row once as rejected');
select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r6'::uuid, :'c6'::uuid, :'p6'::uuid,
  '00000000-0000-4000-8000-0000000527ae') \gset carried_back_
select is(:'carried_back_outcome'::text, 'approved', 'the same Candidacy switches back through the parent run''s row while it is a tip');
set local role provena_migrator;
select is((select pg_catalog.string_agg(review_disposition, ',') from app.sourcing_run_results where candidacy_id = :'c6'::uuid), 'approved,approved',
  'both rows are approved again');

-- A superseded run refuses a switch, and the read says so.
update app.sourcing_runs set parent_run_id = :'one_run_id'::uuid, lineage_kind = 'rescore', lineage_root_run_id = :'one_run_id'::uuid
where id = :'two_run'::uuid;
set local role provena_web;
select is((select outcome from pg_temp.pro527_to_rejected(:'one_run_id'::uuid, :'r6'::uuid, :'c6'::uuid, :'p6'::uuid, '00000000-0000-4000-8000-0000000527af')),
  'run_superseded', 'a run with a completed child refuses a switch to rejected');
select is((select outcome from pg_temp.pro527_to_approved(:'one_run_id'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid, '00000000-0000-4000-8000-0000000527b0')),
  'run_superseded', 'and a switch to approved');
select pg_catalog.jsonb_agg(s.row_json) filter (where s.row_json is not null) as rows
from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'one_run_id'::uuid, array[:'r6'::uuid, :'r2'::uuid]) as s \gset superseded_
select is((pg_temp.pro527_row(:'superseded_rows'::jsonb, :'r6'::uuid) ->> 'unavailableReason') || ':' || (pg_temp.pro527_row(:'superseded_rows'::jsonb, :'r2'::uuid) ->> 'unavailableReason'),
  'run_superseded:run_superseded', 'the read reports run_superseded so the button is hidden');
select pg_catalog.jsonb_agg(s.row_json) filter (where s.row_json is not null) as rows
from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'two_run'::uuid, array[:'carried6'::uuid]) as s \gset tip2_
select is(pg_temp.pro527_row(:'tip2_rows'::jsonb, :'carried6'::uuid) ->> 'switchable', 'true', 'the tip''s carried row stays switchable');

-- A run that has not finished offers no switch.
set local role provena_migrator;
select job_id three_job, run_id three_run from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', '00000000-0000-4000-8000-000000052771',
  null, 100, null, 'switch-run-3', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000052761'
) \gset
set local role provena_web;
select is((select outcome from pg_temp.pro527_to_rejected(:'three_run'::uuid, :'r5'::uuid, :'c5'::uuid, :'p5'::uuid,
  '00000000-0000-4000-8000-0000000527f5')),
  'run_not_finished', 'a run that has not finished offers no switch');
select is((select s.outcome from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'three_run'::uuid, array[:'r5'::uuid]) as s limit 1),
  'loaded', 'the read answers for a run that is still running with no switchable row');
select is((select pg_catalog.count(*)::integer from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701',
  '00000000-0000-4000-8000-000000052731', :'three_run'::uuid, array[:'r5'::uuid]) as s where s.row_json is not null),
  0, 'a result of another run is not reported');

-- ---------------------------------------------------------------------------
-- The transition guard and the chain constraints.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select id c7_original from app.review_actions where candidacy_id = :'c7'::uuid and supersedes_review_action_id is null \gset
select (:'sw1_receipt_json'::jsonb ->> 'reviewActionId') c1_switch \gset
select (:'sw3_receipt_json'::jsonb ->> 'reviewActionId') c2_switch \gset
select (:'other_receipt_json'::jsonb ->> 'reviewActionId') c7_switch \gset
select current_pipeline_state::text c7_state, lock_version c7_lock from app.candidacies where id = :'c7'::uuid \gset
select current_pipeline_state::text c1_state, lock_version c1_lock from app.candidacies where id = :'c1'::uuid \gset
set local role provena_web;
select is((select t.outcome from private.transition_candidate(:'c1'::uuid, 'cpl_rejected', 'member', '00000000-0000-4000-8000-000000052711',
    null, null, null, 'review_action', pg_catalog.gen_random_uuid(), 'No such action.', :'c1_lock'::bigint, null, pg_catalog.gen_random_uuid(), null, '{}'::jsonb) as t),
  'source_conflict', 'the move to rejected needs a review action that exists');
select is((select t.outcome from private.transition_candidate(:'c1'::uuid, 'cpl_rejected', 'member', '00000000-0000-4000-8000-000000052711',
    null, null, null, 'manual', :'c1_switch'::uuid, 'Wrong source type.', :'c1_lock'::bigint, null, pg_catalog.gen_random_uuid(), null, '{}'::jsonb) as t),
  'source_conflict', 'the source type must be review_action');
select is((select t.outcome from private.transition_candidate(:'c1'::uuid, 'cpl_rejected', 'member', '00000000-0000-4000-8000-000000052711',
    null, null, null, 'review_action', null, 'No source.', :'c1_lock'::bigint, null, pg_catalog.gen_random_uuid(), null, '{}'::jsonb) as t),
  'source_conflict', 'the source id is required');
select is((select t.outcome from private.transition_candidate(:'c1'::uuid, 'cpl_rejected', 'member', '00000000-0000-4000-8000-000000052711',
    null, null, null, 'review_action', :'c1_switch'::uuid, 'An approval is not a rejection.', :'c1_lock'::bigint, null, pg_catalog.gen_random_uuid(), null, '{}'::jsonb) as t),
  'source_conflict', 'the review action must record the target decision');
select is((select t.outcome from private.transition_candidate(:'c7'::uuid, 'cpl_rejected', 'member', '00000000-0000-4000-8000-000000052711',
    null, null, null, 'review_action', pg_catalog.gen_random_uuid(), 'Already rejected.', :'c7_lock'::bigint, null, pg_catalog.gen_random_uuid(), null, '{}'::jsonb) as t),
  'illegal_transition', 'rejected to rejected is no edge');
select is((select t.outcome from private.transition_candidate(:'c1'::uuid, 'cpl_rejected', 'member', '00000000-0000-4000-8000-000000052711',
    null, null, null, 'review_action', :'c2_switch'::uuid, 'Another Candidacy''s action.', :'c1_lock'::bigint, null, pg_catalog.gen_random_uuid(), null, '{}'::jsonb) as t),
  'source_conflict', 'the review action must belong to the Candidacy');
select is((select t.outcome from private.transition_candidate(:'c3'::uuid, 'cpl_rejected', 'member', '00000000-0000-4000-8000-000000052711',
    null, null, null, 'review_action', :'c1_switch'::uuid, 'Published cannot be rejected.', null, null, pg_catalog.gen_random_uuid(), null, '{}'::jsonb) as t),
  'illegal_transition', 'a published Candidacy has no edge to rejected');
select is((select t.outcome from private.transition_candidate(:'c7'::uuid, 'cpl_approved', 'member', '00000000-0000-4000-8000-000000052711',
    null, null, null, 'review_action', :'c7_original'::uuid, null, :'c7_lock'::bigint, null, pg_catalog.gen_random_uuid(), null, '{}'::jsonb) as t),
  'source_conflict', 'an original decision cannot be the source of a move back to approved');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id = :'c1'::uuid) || ':' || (select lock_version::text from app.candidacies where id = :'c1'::uuid),
  :'c1_state' || ':' || :'c1_lock', 'the refused moves changed nothing');

select throws_ok(
  pg_catalog.format($sql$insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id, feedback_event_id, occurred_at, supersedes_review_action_id)
    values (pg_catalog.gen_random_uuid(), %L, %L, 'approve', '00000000-0000-4000-8000-000000052711', %L, pg_catalog.now(), %L)$sql$,
    :'r1', :'c1', (select feedback_event_id from app.review_actions where id = :'c1_switch'::uuid), :'old1_action'),
  '23505', null, 'an action cannot be superseded twice');
select throws_ok(
  pg_catalog.format($sql$insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id, feedback_event_id, occurred_at)
    values (pg_catalog.gen_random_uuid(), %L, %L, 'approve', '00000000-0000-4000-8000-000000052711', %L, pg_catalog.now())$sql$,
    :'r1', :'c1', (select feedback_event_id from app.review_actions where id = :'c1_switch'::uuid)),
  '23505', null, 'a result still has only one original decision');
select throws_ok(
  $sql$insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at, supersedes_review_action_id)
    values ('00000000-0000-4000-8000-0000000527b9', (select id from app.sourcing_run_results where candidacy_id = (select candidacy_id from app.sourcing_run_results where id = (select id from app.sourcing_run_results limit 1)) limit 1),
      (select candidacy_id from app.sourcing_run_results where id = (select id from app.sourcing_run_results limit 1)), 'skip',
      '00000000-0000-4000-8000-000000052711', pg_catalog.now(), '00000000-0000-4000-8000-0000000527b9')$sql$,
  '23514', null, 'only an approve or reject action supersedes another');
select throws_ok(
  pg_catalog.format($sql$insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at, supersedes_review_action_id)
    values (pg_catalog.gen_random_uuid(), %L, %L, 'approve', '00000000-0000-4000-8000-000000052711', pg_catalog.now(), %L)$sql$,
    :'r8', :'c8', :'c1_switch'),
  '23503', null, 'a superseded action must belong to the same Candidacy');
select throws_ok(
  pg_catalog.format($sql$update app.review_actions set action = 'approve' where id = %L$sql$, :'c1_switch'),
  '55000', null, 'review actions stay immutable');
select throws_ok(
  pg_catalog.format($sql$delete from app.review_actions where id = %L$sql$, :'c1_switch'),
  '55000', null, 'and undeletable');

select is((select pg_catalog.count(*)::integer from app.review_actions as head
    where head.action in ('approve', 'reject') and head.supersedes_review_action_id is null
      and head.sourcing_run_result_id in (select id from app.sourcing_run_results where role_id = '00000000-0000-4000-8000-000000052731')),
  7, 'seven original decisions remain, one per decided candidate');
select is((select pg_catalog.count(*)::integer from (
    select head.candidacy_id from app.review_actions as head
    where head.action in ('approve', 'reject')
      and not exists (select 1 from app.review_actions as successor where successor.supersedes_review_action_id = head.id)
    group by head.candidacy_id having pg_catalog.count(*) <> 1) as broken),
  0, 'every decided Candidacy has exactly one standing decision');


-- ---------------------------------------------------------------------------
-- Fixture C: a checklist run whose results carry judged criteria, so a switch
-- can store criterion verdict corrections.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052821', 'Switch 527 Checklist Co', 'switch-527-checklist-co', 'UTC', '00000000-0000-4000-8000-000000052711');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052831', '00000000-0000-4000-8000-000000052821', 'Checklist Role', 'active', 'UTC', '00000000-0000-4000-8000-000000052711');
insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000052841', '00000000-0000-4000-8000-000000052831');
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052851', '00000000-0000-4000-8000-000000052841', 1, 'human_edit', 1, 'switch-527-checklist', '{}', '00000000-0000-4000-8000-000000052711');
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000052851', latest_approved_version_id = '00000000-0000-4000-8000-000000052851'
where id = '00000000-0000-4000-8000-000000052841';
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id) values
  ('00000000-0000-4000-8000-000000052861', '00000000-0000-4000-8000-000000052831',
   '00000000-0000-4000-8000-000000052871', '00000000-0000-4000-8000-000000052871');
insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id) values
  ('00000000-0000-4000-8000-000000052871', '00000000-0000-4000-8000-000000052861', 1, 'human_edit', '00000000-0000-4000-8000-000000052851',
   ('{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],"requirements":[{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}')::jsonb,
   'Employer Acme plus payments infra judgement', 'One judgement preference', 'Synthetic PRO-527 checklist fixture.', '00000000-0000-4000-8000-000000052711');

create function pg_temp.pro527_checklist_evidence(p_judged boolean)
returns text
language sql
as $function$
  select pg_catalog.format('{"schemaVersion":3,"closeness":1,"judgement":{"state":"%s"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"%s","closeness":%s,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":%s}]}',
    case when p_judged then 'complete' else 'none' end,
    case when p_judged then 'pass' else 'pending_judgement' end,
    case when p_judged then '1' else 'null' end,
    case when p_judged then '{"verdict":"met","explanation":"Owned the payments roadmap."}' else 'null' end);
$function$;

create function pg_temp.pro527_checklist_rows(p_count integer)
returns jsonb
language sql
as $function$
  select pg_catalog.jsonb_agg(pg_catalog.format('{"providerRank":%1$s,"providerPersonId":"c-%1$s","linkedinUrl":null,"firstName":"Pat","lastName":"N%1$s","fullName":"Pat N%1$s","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat N%1$s"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":%1$s,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":%2$s}',
    series.n, pg_temp.pro527_checklist_evidence(false))::pg_catalog.jsonb order by series.n)
  from pg_catalog.generate_series(1, p_count) as series(n);
$function$;

select outcome, run_id, job_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  '00000000-0000-4000-8000-000000052871', (select lock_version from app.strategies where id = '00000000-0000-4000-8000-000000052861'),
  100, null, 'switch-checklist-run', pg_catalog.gen_random_uuid(), 50, 3500) \gset ck_request_
select is(:'ck_request_outcome'::text, 'created', 'a checklist run is requested');
select claim_token, run_id, page_id from private.claim_sourcing_run_page(:'ck_request_job_id'::uuid, 1) \gset ck_claim_
select outcome from private.mark_sourcing_run_page_dispatched(:'ck_request_job_id'::uuid, :'ck_claim_claim_token'::uuid, :'ck_claim_page_id'::uuid) \gset ck_dispatch_
select outcome, persisted_count from private.persist_sourcing_run_chunk(:'ck_request_job_id'::uuid, :'ck_claim_claim_token'::uuid, pg_temp.pro527_checklist_rows(3)) \gset ck_chunk_
select outcome from private.settle_sourcing_run_page(:'ck_request_job_id'::uuid, :'ck_claim_claim_token'::uuid, :'ck_claim_page_id'::uuid, 'persisted', 100, 1500, 'cursor-1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":3},{"id":"payments-infra","passedCount":0}]'::jsonb) \gset ck_settle_page_
select outcome, stop_reason, claim_token from private.claim_sourcing_run_page(:'ck_request_job_id'::uuid, 2) \gset ck_stop_
select outcome, run_id from private.complete_sourcing_run(:'ck_request_job_id'::uuid, :'ck_stop_claim_token'::uuid, 0, 0, null, :'ck_stop_stop_reason'::text) \gset ck_completed_
select id as evaluation_job_id from app.job_runs where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'ck_completed_run_id'::uuid \gset ck_eval_
select outcome from private.begin_sourcing_run_evaluation(:'ck_eval_evaluation_job_id'::uuid) \gset ck_begin_
select outcome, ai_run_id, claim_token, criteria_json from private.begin_sourcing_judgement_batch(:'ck_eval_evaluation_job_id'::uuid, 0) \gset ck_batch_
select criterion.value ->> 'strategyCriterionId' as requirement_id from pg_catalog.jsonb_array_elements(:'ck_batch_criteria_json'::jsonb) criterion(value) where criterion.value ->> 'role' = 'requirement' \gset ck_crit_
select criterion.value ->> 'strategyCriterionId' as preference_id from pg_catalog.jsonb_array_elements(:'ck_batch_criteria_json'::jsonb) criterion(value) where criterion.value ->> 'role' = 'preference' \gset ck_crit_
select id k1 from app.sourcing_run_results where sourcing_run_id = :'ck_completed_run_id'::uuid and provider_rank = 1 \gset
select id k2 from app.sourcing_run_results where sourcing_run_id = :'ck_completed_run_id'::uuid and provider_rank = 2 \gset
select id k3 from app.sourcing_run_results where sourcing_run_id = :'ck_completed_run_id'::uuid and provider_rank = 3 \gset

select outcome, scored_count from private.settle_sourcing_judgement_batch(
  :'ck_eval_evaluation_job_id'::uuid, 0, :'ck_batch_ai_run_id'::uuid, :'ck_batch_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":%s,"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"%s","scoreContribution":100,"explanation":"Ambition judged."}]}',
      picked.id, pg_temp.pro527_checklist_evidence(true), :'ck_crit_requirement_id', :'ck_crit_preference_id', picked.preference_outcome)::pg_catalog.jsonb)
   from (values (:'k1'::uuid, 'matched'), (:'k2'::uuid, 'unknown'), (:'k3'::uuid, 'matched')) as picked(id, preference_outcome)),
  '{"expectedCount":3,"validCount":3,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 900, 400, 0) \gset ck_settle_
select outcome from private.finalize_sourcing_run_evaluation(:'ck_eval_evaluation_job_id'::uuid) \gset ck_finalize_
select candidacy_id kc1, profile_snapshot_id kp1 from app.sourcing_run_results where id = :'k1'::uuid \gset
select candidacy_id kc2, profile_snapshot_id kp2 from app.sourcing_run_results where id = :'k2'::uuid \gset
select candidacy_id kc3, profile_snapshot_id kp3 from app.sourcing_run_results where id = :'k3'::uuid \gset
select is(:'ck_settle_outcome'::text || ':' || :'ck_settle_scored_count'::text || ':' || :'ck_finalize_outcome'::text, 'settled:3:completed', 'the judge verdicts settle and the checklist run completes');

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as k1_req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as k1_pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id where ev.sourcing_run_result_id = :'k1'::uuid \gset
select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as k2_req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as k2_pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id where ev.sourcing_run_result_id = :'k2'::uuid \gset
select max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as k3_pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id where ev.sourcing_run_result_id = :'k3'::uuid \gset

-- k1 is rejected with a correction, k2 is approved, and k3 is approved.
set local role provena_web;
select outcome, receipt_json from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, :'k1'::uuid, :'kc1'::uuid, :'kp1'::uuid, '00000000-0000-4000-8000-000000052871',
  pg_temp.pro527_lock(:'kc1'::uuid)::bigint, 'pending', '00000000-0000-4000-8000-000000052881', pg_catalog.gen_random_uuid(),
  'standard', 'wrong_industry', 1, null, null, null, null::jsonb,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('criterionEvaluationId', :'k1_pref', 'humanVerdict', 'not', 'note', 'Looked weaker at first.'))) \gset kd1_
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, :'k2'::uuid, :'kc2'::uuid, :'kp2'::uuid, '00000000-0000-4000-8000-000000052871',
  pg_temp.pro527_lock(:'kc2'::uuid)::bigint, 'pending', '00000000-0000-4000-8000-000000052882', pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb) \gset kd2_
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, :'k3'::uuid, :'kc3'::uuid, :'kp3'::uuid, '00000000-0000-4000-8000-000000052871',
  pg_temp.pro527_lock(:'kc3'::uuid)::bigint, 'pending', '00000000-0000-4000-8000-000000052883', pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb) \gset kd3_
select is(:'kd1_outcome'::text || ':' || :'kd2_outcome'::text || ':' || :'kd3_outcome'::text, 'rejected:approved:approved', 'the checklist decisions are stored by the real doors');

-- Refused corrections.
select is((select outcome from private.switch_reviewed_candidate_to_approved(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, :'k1'::uuid, :'kc1'::uuid, :'kp1'::uuid, '00000000-0000-4000-8000-000000052871',
  pg_temp.pro527_lock(:'kc1'::uuid)::bigint, pg_temp.pro527_current(:'kc1'::uuid), '00000000-0000-4000-8000-000000052891', pg_catalog.gen_random_uuid(),
  null, array['strong_trajectory'], 2, null,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('criterionEvaluationId', :'k1_pref', 'humanVerdict', 'met', 'note', null)))),
  'invalid_request', 'a correction that agrees with the judge is refused');
select is((select outcome from private.switch_reviewed_candidate_to_approved(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, :'k1'::uuid, :'kc1'::uuid, :'kp1'::uuid, '00000000-0000-4000-8000-000000052871',
  pg_temp.pro527_lock(:'kc1'::uuid)::bigint, pg_temp.pro527_current(:'kc1'::uuid), '00000000-0000-4000-8000-000000052892', pg_catalog.gen_random_uuid(),
  null, array['strong_trajectory'], 2, null,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('criterionEvaluationId', :'k3_pref', 'humanVerdict', 'not', 'note', null)))),
  'evidence_conflict', 'a correction that names another result''s criterion is an evidence conflict');
select is((select outcome from private.switch_reviewed_candidate_to_rejected(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, :'k2'::uuid, :'kc2'::uuid, :'kp2'::uuid, '00000000-0000-4000-8000-000000052871',
  pg_temp.pro527_lock(:'kc2'::uuid)::bigint, pg_temp.pro527_current(:'kc2'::uuid), '00000000-0000-4000-8000-000000052893', pg_catalog.gen_random_uuid(),
  'standard', 'too_senior', 1, null, null, null, null,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('criterionEvaluationId', :'k2_pref', 'humanVerdict', 'not_enough_evidence', 'note', null)))),
  'invalid_request', 'a rejection correction that agrees with the judge is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where review_action_id in (select id from app.review_actions where candidacy_id in (:'kc1'::uuid, :'kc2'::uuid))), 1,
  'the refused switches stored no correction beyond the original one');

-- k1: approved with no corrections, so the standing decision carries none.
set local role provena_web;
select outcome, receipt_json from private.switch_reviewed_candidate_to_approved(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, :'k1'::uuid, :'kc1'::uuid, :'kp1'::uuid, '00000000-0000-4000-8000-000000052871',
  pg_temp.pro527_lock(:'kc1'::uuid)::bigint, pg_temp.pro527_current(:'kc1'::uuid), '00000000-0000-4000-8000-000000052894', pg_catalog.gen_random_uuid(),
  null, array['strong_trajectory'], 2, null, null) \gset kswa_
select is(:'kswa_outcome'::text || ':' || (:'kswa_receipt_json'::jsonb ->> 'criterionCorrectionCount'), 'approved:0', 'a switch to approved stores no correction when none is sent');
select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, array[:'k1'::uuid, :'k2'::uuid], false, true) as f \gset kfacets_
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.pro527_row(:'kfacets_rows'::jsonb, :'k1'::uuid) -> 'criteria') as criterion(value)
    where criterion.value -> 'correction' <> 'null'::jsonb),
  0, 'the standing decision carries no correction, though the superseded one did');

-- k2: rejected with a correction, which the standing decision now carries.
select outcome, receipt_json from private.switch_reviewed_candidate_to_rejected(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, :'k2'::uuid, :'kc2'::uuid, :'kp2'::uuid, '00000000-0000-4000-8000-000000052871',
  pg_temp.pro527_lock(:'kc2'::uuid)::bigint, pg_temp.pro527_current(:'kc2'::uuid), '00000000-0000-4000-8000-000000052895', pg_catalog.gen_random_uuid(),
  'standard', 'too_senior', 1, null, null, null, null,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('criterionEvaluationId', :'k2_pref', 'humanVerdict', 'met', 'note', 'Clearly ambitious.'),
    pg_catalog.jsonb_build_object('criterionEvaluationId', :'k2_req', 'humanVerdict', 'partly', 'note', null))) \gset kswr_
select is(:'kswr_outcome'::text || ':' || (:'kswr_receipt_json'::jsonb ->> 'criterionCorrectionCount'), 'rejected:2', 'a switch to rejected stores the corrections it was sent');
set local role provena_migrator;
select is((select pg_catalog.string_agg(correction.human_verdict || ':' || correction.judge_outcome || ':' || coalesce(correction.note, '-'), ',' order by correction.human_verdict)
    from app.criterion_verdict_corrections as correction where correction.review_action_id = (:'kswr_receipt_json'::jsonb ->> 'reviewActionId')::uuid),
  'met:unknown:Clearly ambitious.,partly:matched:-', 'the corrections are stored with the new action and the judge''s outcome');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections as correction
    where correction.review_action_id = (:'kd1_receipt_json'::jsonb ->> 'reviewActionId')::uuid), 1,
  'the superseded action keeps its own correction');
set local role provena_web;
select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, array[:'k2'::uuid], false, true) as f \gset kfacets2_
select is((select pg_catalog.string_agg(criterion.value ->> 'judgeOutcome' || ':' || coalesce(criterion.value #>> '{correction,humanVerdict}', '-'), ',' order by criterion.value ->> 'judgeOutcome')
    from pg_catalog.jsonb_array_elements(pg_temp.pro527_row(:'kfacets2_rows'::jsonb, :'k2'::uuid) -> 'criteria') as criterion(value)),
  'matched:partly,unknown:met', 'the facets show the standing decision''s corrections');
select is((select pg_catalog.count(*)::integer from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, array[:'k1'::uuid, :'k2'::uuid, :'k3'::uuid]) as s where s.row_json is not null),
  3, 'the read lists all three decided checklist results');
select is((select pg_catalog.count(*)::integer from private.load_candidate_decision_switches(
  '00000000-0000-4000-8000-000000052711', '00000000-0000-4000-8000-000000052701', '00000000-0000-4000-8000-000000052831',
  :'ck_completed_run_id'::uuid, array[:'k1'::uuid, :'k2'::uuid, :'k3'::uuid]) as s
  where s.row_json is not null and (s.row_json ->> 'switchable')::boolean), 3, 'and every one is switchable');

-- A switch is not a fresh decision for the duplicate predicate. Every row of
-- this transaction shares one timestamp, so a switch dated an hour later stands
-- in for a switch made after a later run found the person. The predicate reads
-- only the timestamp and the supersedes link, so the row is an approve, which
-- needs no feedback event.
set local role provena_migrator;
select original.id as dup_original, original.candidacy_id as dup_candidacy,
  original.sourcing_run_result_id as dup_result, original.actor_member_id as dup_member,
  original.occurred_at as dup_at, candidacy.person_id as dup_person, candidacy.role_id as dup_role
from app.review_actions as original
join app.candidacies as candidacy on candidacy.id = original.candidacy_id
where original.candidacy_id = :'kc3'::uuid
  and original.action in ('approve', 'reject')
  and not exists (select 1 from app.review_actions as successor where successor.supersedes_review_action_id = original.id)
\gset
select is(private.sourcing_duplicate_decided_before_found(:'dup_role'::uuid, :'dup_person'::uuid,
    'duplicate', 'existing_candidacy', :'dup_at'::timestamptz + interval '1 minute'),
  true, 'a Candidacy decided before a run found the person hides the duplicate');
insert into app.review_actions (sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at, supersedes_review_action_id)
values (:'dup_result'::uuid, :'dup_candidacy'::uuid, 'approve', :'dup_member'::uuid,
  :'dup_at'::timestamptz + interval '1 hour', :'dup_original'::uuid);
select is(private.sourcing_duplicate_decided_before_found(:'dup_role'::uuid, :'dup_person'::uuid,
    'duplicate', 'existing_candidacy', :'dup_at'::timestamptz + interval '1 minute'),
  true, 'switching that decision after the run found the person keeps the duplicate hidden');

select * from finish();
rollback;
