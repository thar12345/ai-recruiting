-- PRO-583: the three web-only read doors behind the agent's sourcing tools, on
-- synthetic Members, Companies, Roles, checklist runs, results and Brains.
begin;

select plan(63);

grant provena_web, provena_worker to postgres with inherit false, set true;

-- 1. The revision row. Nothing deployed calls the doors, so the floor holds.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113230700'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the agent sourcing reads revision keeps the previous runtime floor');

-- 2. The doors exist with exactly the signatures callers use.
select has_function('private', 'load_agent_sourcing_packs',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer'], 'the packs door exists');
select has_function('private', 'load_agent_sourcing_results',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]'], 'the results door exists');
select has_function('private', 'load_agent_role_brief',
  array['uuid', 'uuid', 'uuid'], 'the Role brief door exists');

-- 3. EXECUTE for the web runtime and for no other role.
select function_privs_are('private', 'load_agent_sourcing_packs',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer'], 'provena_web',
  array['EXECUTE'], 'the web runtime can read packs');
select function_privs_are('private', 'load_agent_sourcing_results',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]'], 'provena_web',
  array['EXECUTE'], 'the web runtime can read pack results');
select function_privs_are('private', 'load_agent_role_brief',
  array['uuid', 'uuid', 'uuid'], 'provena_web',
  array['EXECUTE'], 'the web runtime can read a Role brief');
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.load_agent_sourcing_packs(uuid,uuid,uuid,uuid,integer)',
      'private.load_agent_sourcing_results(uuid,uuid,uuid,uuid,uuid[])',
      'private.load_agent_role_brief(uuid,uuid,uuid)']) as door(signature)
    cross join pg_catalog.unnest(array[
      'public', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_worker', 'provena_release_operator',
      'provena_backup']) as grantee(name)
    where pg_catalog.has_function_privilege(grantee.name, door.signature, 'EXECUTE')
  ),
  0,
  'no other role executes any of the three doors');

-- 4. Fixtures, as the owner role.
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000028101'),
  ('00000000-0000-4000-8000-000000028102');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
   'agent-reads-active@example.test', 'Agent Reader', 'active', null),
  ('00000000-0000-4000-8000-000000028112', '00000000-0000-4000-8000-000000028102',
   'agent-reads-revoked@example.test', 'Agent Revoked', 'revoked',
   '2026-10-01 00:00:00+00');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028121', 'Agent Reads Co', 'agent-reads-co',
   'America/Toronto', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028122', 'Agent Reads Archived Co',
   'agent-reads-archived-co', 'America/Toronto',
   '00000000-0000-4000-8000-000000028111');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id,
  hiring_manager_name, hiring_manager_email, scheduling_url) values
  ('00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-000000028121',
   'Agent Reads Role', 'active', 'America/Toronto',
   '00000000-0000-4000-8000-000000028111',
   'Hiring Manager Canary', 'hiring-manager-canary@example.test',
   'https://scheduling.example.test/canary'),
  ('00000000-0000-4000-8000-000000028132', '00000000-0000-4000-8000-000000028121',
   'Agent Reads Other Role', 'active', 'America/Toronto',
   '00000000-0000-4000-8000-000000028111', null, null, null),
  ('00000000-0000-4000-8000-000000028133', '00000000-0000-4000-8000-000000028122',
   'Agent Reads Archived Role', 'active', 'America/Toronto',
   '00000000-0000-4000-8000-000000028111', null, null, null);
update app.companies
set status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000028122';

-- The Role Brain of the first Role: version 1 approved, 82 must-have items so
-- the item cap shows, one of them far over the text cap.
insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000028141', '00000000-0000-4000-8000-000000028131'),
  ('00000000-0000-4000-8000-000000028142', '00000000-0000-4000-8000-000000028132');
insert into app.role_brain_versions (id, role_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028151', '00000000-0000-4000-8000-000000028141',
   1, 'human_edit', 1, 'agent-reads-brain-1', '{}', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028152', '00000000-0000-4000-8000-000000028141',
   2, 'human_edit', 1, 'agent-reads-brain-2', '{}', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028153', '00000000-0000-4000-8000-000000028142',
   1, 'human_edit', 1, 'agent-reads-brain-3', '{}', '00000000-0000-4000-8000-000000028111');
insert into app.role_brain_items (role_brain_version_id, stable_key, section,
  display_text, ordinal, origin_kind, created_by_member_id)
select '00000000-0000-4000-8000-000000028151', 'must-' || item_number, 'must_have',
  case item_number
    when 0 then pg_catalog.repeat('m', 900)
    when 1 then pg_catalog.repeat(pg_catalog.chr(128640), 857)
    when 2 then pg_catalog.repeat('e', 700)
    else 'Must have item ' || item_number end,
  item_number, 'human_authored', '00000000-0000-4000-8000-000000028111'
from pg_catalog.generate_series(0, 81) as item_number;
insert into app.role_brain_items (role_brain_version_id, stable_key, section,
  display_text, ordinal, origin_kind, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028151', 'anti-0', 'anti_pattern',
   'Avoid agencies', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028152', 'unapproved-0', 'must_have',
   'Unapproved draft item', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028153', 'other-0', 'must_have',
   'Other Role item', 0, 'human_authored', '00000000-0000-4000-8000-000000028111');
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000028151',
  latest_approved_version_id = '00000000-0000-4000-8000-000000028151'
where id = '00000000-0000-4000-8000-000000028141';
-- The other Role has a Brain version that was never approved.
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000028153'
where id = '00000000-0000-4000-8000-000000028142';

-- A transcript whose text must never reach the brief.
insert into app.intake_transcripts (id, role_id, version_number, source_kind,
  raw_text, captured_at, content_checksum, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028161', '00000000-0000-4000-8000-000000028131',
   1, 'granola_paste', 'TRANSCRIPT-CANARY', pg_catalog.transaction_timestamp(),
   'agent-reads-transcript', '00000000-0000-4000-8000-000000028111');
insert into app.transcript_lines (transcript_id, line_number, speaker_label,
  text, content_checksum) values
  ('00000000-0000-4000-8000-000000028161', 1, 'SPEAKER-CANARY',
   'TRANSCRIPT-CANARY line', 'agent-reads-line-1');

-- The Company Brain.
insert into app.company_brains (id, company_id) values
  ('00000000-0000-4000-8000-000000028171', '00000000-0000-4000-8000-000000028121');
insert into app.company_brain_versions (id, company_brain_id, version_number,
  source, schema_version, content_checksum, section_coverage_json,
  created_by_member_id)
select '00000000-0000-4000-8000-000000028172', '00000000-0000-4000-8000-000000028171',
  1, 'human_edit', 3, pg_catalog.repeat('a', 64),
  pg_catalog.jsonb_object_agg(section_name,
    pg_catalog.jsonb_build_object('coverage', 'supported',
      'provenance', 'legacy_unverified', 'researched_at', null,
      'human_edit_reason', null)),
  '00000000-0000-4000-8000-000000028111'
from pg_catalog.unnest(array['what_they_do', 'customers_and_business_model',
  'competitor', 'technology_and_engineering', 'stage_and_funding',
  'growth_and_momentum', 'founders_and_team', 'selling_point',
  'talent_source']) as section_name;
-- The nine live sections, inserted out of order; the Company Brain is read in
-- the order of the product's own section list.
insert into app.company_brain_items (company_brain_version_id, stable_key,
  section, display_text, ordinal, origin_kind, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028172', 'selling-0', 'selling_point', 'Selling point one', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'talent-0', 'talent_source', 'Talent source one', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'founders-1', 'founders_and_team', 'Founders and team one', 1, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'founders-0', 'founders_and_team', 'Founders and team zero', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'growth-0', 'growth_and_momentum', 'Growth one', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'tech-0', 'technology_and_engineering', 'Technology one', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'stage-0', 'stage_and_funding', 'Series B', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'competitor-0', 'competitor', 'Competitor one', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'customers-0', 'customers_and_business_model', 'Customers one', 0, 'human_authored', '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-000000028172', 'what-0', 'what_they_do', 'Builds payments tools', 0, 'human_authored', '00000000-0000-4000-8000-000000028111');
update app.company_brains
set current_version_id = '00000000-0000-4000-8000-000000028172'
where id = '00000000-0000-4000-8000-000000028171';

-- The job description: 8,300 characters, from a URL the brief must not return.
insert into app.job_description_versions (id, role_id, version_number,
  source_kind, source_url, effective_text, fetch_status, fetched_at,
  content_checksum, created_by_member_id) values
  ('00000000-0000-4000-8000-000000028181', '00000000-0000-4000-8000-000000028131',
   1, 'url', 'https://jobs.example.test/source-canary',
   pg_catalog.repeat('j', 8300), 'succeeded', pg_catalog.transaction_timestamp(),
   'agent-reads-job-description', '00000000-0000-4000-8000-000000028111');
update app.roles
set current_job_description_id = '00000000-0000-4000-8000-000000028181'
where id = '00000000-0000-4000-8000-000000028131';

-- Threads and versions: a checklist version with a nested protected rule, a
-- legacy version, and the other Role's checklist version.
insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000028191', '00000000-0000-4000-8000-000000028131',
   'Pack thread', '00000000-0000-4000-8000-0000000281a1',
   '00000000-0000-4000-8000-0000000281a1'),
  ('00000000-0000-4000-8000-000000028192', '00000000-0000-4000-8000-000000028132',
   'Other pack thread', '00000000-0000-4000-8000-0000000281a3',
   '00000000-0000-4000-8000-0000000281a3');
insert into app.strategy_versions (id, strategy_id, version_number, source,
  role_brain_version_id, filters_json, filters_display_text, criteria_display_text,
  change_reason, created_by_member_id) values
  ('00000000-0000-4000-8000-0000000281a1', '00000000-0000-4000-8000-000000028191',
   1, 'human_edit', '00000000-0000-4000-8000-000000028151',
   '{"kind":"checklist","schemaVersion":1,"filters":[],"ranking":[],"requirements":[
      {"id":"held-the-role","label":"Held the role for two years","allowance":{"min":null,"max":null},
       "rule":{"kind":"role_tenure_months","min":24,"max":null}},
      {"id":"early-career","label":"Early career builder","allowance":{"min":null,"max":null},
       "rule":{"kind":"group","op":"and","children":[
         {"kind":"title_held","values":["Engineer"],"scope":"any"},
         {"kind":"group","op":"or","children":[{"kind":"estimated_age","min":null,"max":35}]}]}},
      {"id":"gender-mix","label":"Inferred gender","allowance":{"min":null,"max":null},
       "rule":{"kind":"inferred_gender","value":"female"}},
      {"id":"graduated-recently","label":"Graduated recently","allowance":{"min":null,"max":null},
       "rule":{"kind":"years_since_graduation","min":null,"max":8}},
      {"id":"label-trap","label":"estimated_age","allowance":{"min":null,"max":null},
       "rule":{"kind":"promotion_count","min":1,"max":null}}]}',
   'Checklist', 'Checklist', 'PRO-583 synthetic checklist',
   '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-0000000281a2', '00000000-0000-4000-8000-000000028191',
   2, 'human_edit', '00000000-0000-4000-8000-000000028151',
   '{"filters":[],"ranking":[],"sort":"stable"}',
   'Legacy', 'Legacy', 'PRO-583 synthetic legacy version',
   '00000000-0000-4000-8000-000000028111'),
  ('00000000-0000-4000-8000-0000000281a3', '00000000-0000-4000-8000-000000028192',
   1, 'human_edit', '00000000-0000-4000-8000-000000028153',
   '{"kind":"checklist","schemaVersion":1,"filters":[],"ranking":[],"requirements":[
      {"id":"other-role","label":"Other Role requirement","allowance":{"min":null,"max":null},
       "rule":{"kind":"promotion_count","min":1,"max":null}}]}',
   'Checklist', 'Checklist', 'PRO-583 synthetic other checklist',
   '00000000-0000-4000-8000-000000028111');

-- Runs of the first Role. Run numbers are Role-wide:
--   1 completed (readable), 2 cancelled, 3 failed scoring incomplete (readable),
--   4 failed otherwise, 5 completed on the legacy version, 6 completed Exa
--   search, 7 LinkedIn import. The other Role has run 1.
insert into app.imports (id, type, company_id, role_id, status, row_count,
  created_by_member_id, completed_at) values
  ('00000000-0000-4000-8000-0000000281e7', 'linkedin_urls',
   '00000000-0000-4000-8000-000000028121', '00000000-0000-4000-8000-000000028131',
   'succeeded', 0, '00000000-0000-4000-8000-000000028111',
   pg_catalog.transaction_timestamp());
insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id,
  status, attempt_number, idempotency_key, input_json, correlation_id, completed_at)
select pg_catalog.format('00000000-0000-4000-8000-0000000281c%s', run_index)::uuid,
  'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
  pg_catalog.format('00000000-0000-4000-8000-0000000281d%s', run_index)::uuid,
  'succeeded'::app.work_status, 1,
  pg_catalog.format('agent-reads-run-job-%s', run_index), '{}'::jsonb,
  pg_catalog.format('00000000-0000-4000-8000-0000000281f%s', run_index)::uuid,
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 8) as run_index;
insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
  source_import_id, strategy_version_id, role_brain_version_id,
  requested_batch_size, status, failure_code, requested_by_member_id, job_run_id,
  correlation_id, completed_at, cost_cap_micro_usd, query_variant_cap)
select pg_catalog.format('00000000-0000-4000-8000-0000000281d%s', run_index)::uuid,
  case run_index when 8 then '00000000-0000-4000-8000-000000028132'::uuid
    else '00000000-0000-4000-8000-000000028131'::uuid end,
  case run_index when 8 then '00000000-0000-4000-8000-000000028192'::uuid
    else '00000000-0000-4000-8000-000000028191'::uuid end,
  case run_index when 8 then 1 else run_index end,
  case run_index when 6 then 'exa_search' when 7 then 'linkedin_url_import'
    else 'crust_search' end::app.run_source,
  case run_index when 7 then '00000000-0000-4000-8000-0000000281e7'::uuid end,
  case run_index when 5 then '00000000-0000-4000-8000-0000000281a2'::uuid
    when 8 then '00000000-0000-4000-8000-0000000281a3'::uuid
    else '00000000-0000-4000-8000-0000000281a1'::uuid end,
  case run_index when 8 then '00000000-0000-4000-8000-000000028153'::uuid
    else '00000000-0000-4000-8000-000000028151'::uuid end,
  100,
  case run_index when 2 then 'cancelled' when 3 then 'failed' when 4 then 'failed'
    else 'completed' end::app.run_status,
  case run_index when 3 then 'sourcing_scoring_incomplete'
    when 4 then 'provider_unavailable' end,
  '00000000-0000-4000-8000-000000028111',
  pg_catalog.format('00000000-0000-4000-8000-0000000281c%s', run_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-0000000281f%s', run_index)::uuid,
  pg_catalog.transaction_timestamp(),
  case run_index when 6 then 1000000 end,
  case run_index when 6 then 5 end
from pg_catalog.generate_series(1, 8) as run_index;

-- People, snapshots and Candidacies.
insert into app.people (id, full_name)
select pg_catalog.format('00000000-0000-4000-8000-0000000281b%s', person_index)::uuid,
  'Synthetic Pack Person ' || person_index
from pg_catalog.generate_series(1, 7) as person_index;
insert into app.person_profile_snapshots (id, person_id, profile_schema_version,
  full_name, profile_json, content_checksum, observed_at)
select pg_catalog.format('00000000-0000-4000-8000-00000002820%s', person_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-0000000281b%s', person_index)::uuid,
  2, 'Synthetic Pack Person ' || person_index, '{"schemaVersion":2}'::jsonb,
  pg_catalog.repeat(person_index::text, 64), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 7) as person_index;

-- Persons 1, 3 and 7 are Candidacies of the first Role. Person 1's and 7's
-- sit in the pipeline already surfaced and approved; person 3's stays
-- surfaced. The state event and the Candidacy point at each other, so the
-- event is written first and the foreign key is checked at commit.
set constraints all deferred;
insert into app.candidacies (id, role_id, person_id, current_pipeline_state,
  current_state_event_id, surfaced_at)
select pg_catalog.format('00000000-0000-4000-8000-00000002830%s', person_index)::uuid,
  '00000000-0000-4000-8000-000000028131',
  pg_catalog.format('00000000-0000-4000-8000-0000000281b%s', person_index)::uuid,
  case person_index when 3 then 'surfaced' else 'cpl_approved' end
    ::app.candidate_pipeline_state,
  pg_catalog.format('00000000-0000-4000-8000-00000002840%s', person_index)::uuid,
  pg_catalog.transaction_timestamp()
from pg_catalog.unnest(array[1, 3, 7]) as person_index;
insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id,
  company_id, from_state, to_state, actor_kind, actor_member_id, source_type,
  occurred_at)
select pg_catalog.format('00000000-0000-4000-8000-00000002840%s', person_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000002830%s', person_index)::uuid,
  1, '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-000000028121',
  null, 'surfaced'::app.candidate_pipeline_state, 'member'::app.actor_kind,
  '00000000-0000-4000-8000-000000028111', 'agent_reads_fixture',
  pg_catalog.transaction_timestamp()
from pg_catalog.unnest(array[1, 3, 7]) as person_index;

-- Run 1's results:
--   a1 match, eligible, evaluated (person 1)
--   a2 match, awaiting judgement (person 2)
--   a3 near miss, duplicate of a surfaced Candidacy (person 3), still listed
--   a4 near miss, eligible with evidence in the not-fully-scored form... (person 4)
--   a5 hidden, filtered (person 5)
--   a6 match, duplicate decided before it was found (person 7)
insert into app.sourcing_run_results (id, sourcing_run_id, role_id,
  strategy_version_id, person_id, candidacy_id, profile_snapshot_id,
  provider_rank, is_net_new, eligibility, exclusion_reason, review_disposition,
  band, match_rank, match_score, signal_scores_json, code_checklist_evidence_json)
values
  ('00000000-0000-4000-8000-0000000282a1', '00000000-0000-4000-8000-0000000281d1',
   '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281a1',
   '00000000-0000-4000-8000-0000000281b1', '00000000-0000-4000-8000-000000028301',
   '00000000-0000-4000-8000-000000028201', 1, true, 'eligible', null, 'pending',
   'match', 1, 80, '{}'::jsonb, null),
  ('00000000-0000-4000-8000-0000000282a2', '00000000-0000-4000-8000-0000000281d1',
   '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281a1',
   '00000000-0000-4000-8000-0000000281b2', null,
   '00000000-0000-4000-8000-000000028202', 2, true, 'awaiting_judgement', null,
   'not_reviewable', 'match', 2, 70, '{}'::jsonb, '{"schemaVersion":3}'::jsonb),
  ('00000000-0000-4000-8000-0000000282a3', '00000000-0000-4000-8000-0000000281d1',
   '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281a1',
   '00000000-0000-4000-8000-0000000281b3', null,
   '00000000-0000-4000-8000-000000028203', 3, false, 'duplicate',
   'existing_candidacy', 'not_reviewable', 'near_miss', 3, 50, '{}'::jsonb, null),
  ('00000000-0000-4000-8000-0000000282a4', '00000000-0000-4000-8000-0000000281d1',
   '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281a1',
   '00000000-0000-4000-8000-0000000281b4', null,
   '00000000-0000-4000-8000-000000028204', 4, true, 'awaiting_judgement', null,
   'not_reviewable', 'near_miss', 4, 40, '{}'::jsonb, '{"schemaVersion":3}'::jsonb),
  ('00000000-0000-4000-8000-0000000282a5', '00000000-0000-4000-8000-0000000281d1',
   '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281a1',
   '00000000-0000-4000-8000-0000000281b5', null,
   '00000000-0000-4000-8000-000000028205', 5, false, 'filtered',
   'checklist_hidden', 'not_reviewable', 'hidden', null, null, '{}'::jsonb, null),
  ('00000000-0000-4000-8000-0000000282a6', '00000000-0000-4000-8000-0000000281d1',
   '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281a1',
   '00000000-0000-4000-8000-0000000281b7', null,
   '00000000-0000-4000-8000-000000028207', 6, false, 'duplicate',
   'existing_candidacy', 'not_reviewable', 'match', 6, 90, '{}'::jsonb, null);
-- A result of run 3 (listed, readable) and of the legacy run 5 (never a pack).
insert into app.sourcing_run_results (id, sourcing_run_id, role_id,
  strategy_version_id, person_id, candidacy_id, profile_snapshot_id,
  provider_rank, is_net_new, eligibility, review_disposition, band, match_rank,
  match_score, signal_scores_json, code_checklist_evidence_json)
values
  ('00000000-0000-4000-8000-0000000282b1', '00000000-0000-4000-8000-0000000281d3',
   '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281a1',
   '00000000-0000-4000-8000-0000000281b2', null,
   '00000000-0000-4000-8000-000000028202', 1, true, 'awaiting_judgement',
   'not_reviewable', 'near_miss', 1, 30, '{}'::jsonb, '{"schemaVersion":3}'::jsonb),
  ('00000000-0000-4000-8000-0000000282b2', '00000000-0000-4000-8000-0000000281d5',
   '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281a2',
   '00000000-0000-4000-8000-0000000281b2', null,
   '00000000-0000-4000-8000-000000028202', 1, true, 'awaiting_judgement',
   'not_reviewable', 'match', 1, 30, '{}'::jsonb, '{"schemaVersion":3}'::jsonb);

-- The evaluated row of run 1 carries v7 evidence with one judged requirement.
insert into app.candidate_evaluations (id, sourcing_run_result_id, role_id,
  person_id, candidacy_id, strategy_version_id, profile_snapshot_id, ai_run_id,
  score, tier, ranking_reason, thresholds_version, evaluation_kind,
  checklist_evidence_json)
values ('00000000-0000-4000-8000-0000000282c1',
  '00000000-0000-4000-8000-0000000282a1', '00000000-0000-4000-8000-000000028131',
  '00000000-0000-4000-8000-0000000281b1', '00000000-0000-4000-8000-000000028301',
  '00000000-0000-4000-8000-0000000281a1', '00000000-0000-4000-8000-000000028201',
  null, 80, 1, 'checklist_match', 1, 'checklist',
  '{"schemaVersion":7,"closeness":1,"evaluatorVersion":2,"provider":"exa",
    "profileSchemaVersion":2,"judgement":{"state":"none"},
    "requirements":[
      {"id":"held-the-role","status":"pass","closeness":1,"judgement":null,
       "evidence":{"employer":null,"months":30,"promotions":null,"truncated":null,
         "growthPctPerYear":null,"growthMeasured":null,"definitionId":null,
         "years":null,"estimatedAge":null,"graduationYear":null,
         "companyHeadcount":null,"ageBasis":null,"inferredGender":null,
         "companyStage":null,"stageMeasured":null,"companyRoundOn":null}}]}'::jsonb);

-- 5. The packs door, as the web runtime.
reset role;
set local role provena_web;

select is(
  (select pg_catalog.jsonb_agg(pack.outcome)
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', null, 20) as pack),
  '["loaded"]'::jsonb,
  'the packs door answers one row');
select is(
  (select pack.total_count
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', null, 20) as pack),
  4,
  'the Role has four packs: not the cancelled run, the legacy run or the import');
select is(
  (select pg_catalog.jsonb_agg(pack_item ->> 'runNumber' order by ordinal)
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', null, 20) as pack
    cross join lateral pg_catalog.jsonb_array_elements(pack.packs_json)
      with ordinality as pack_entry(pack_item, ordinal)),
  '["6", "4", "3", "1"]'::jsonb,
  'the packs are newest run first');
select is(
  (select pg_catalog.jsonb_array_length(pack.packs_json)
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', null, 2) as pack),
  2,
  'the limit bounds the list and the total still counts every pack');
select is(
  (select pack.total_count
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', null, 2) as pack),
  4,
  'a limited list reports the full total');
select is(
  (select pg_catalog.jsonb_agg(pack_item -> 'readable' order by ordinal)
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', null, 20) as pack
    cross join lateral pg_catalog.jsonb_array_elements(pack.packs_json)
      with ordinality as pack_entry(pack_item, ordinal)),
  '[true, false, true, true]'::jsonb,
  'a pack is readable when the results page can read its run');
select is(
  (select pack_item - 'createdAt' - 'requirements'
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', null, 20) as pack
    cross join lateral pg_catalog.jsonb_array_elements(pack.packs_json) as pack_entry(pack_item)
    where pack_item ->> 'runNumber' = '1'),
  '{
    "runId": "00000000-0000-4000-8000-0000000281d1",
    "strategyId": "00000000-0000-4000-8000-000000028191",
    "threadNumber": 1,
    "strategyVersionId": "00000000-0000-4000-8000-0000000281a1",
    "runNumber": 1,
    "source": "crust_search",
    "status": "completed",
    "readable": true,
    "matchCount": 2,
    "nearMissCount": 2
  }'::jsonb,
  'run 1 counts what the results page lists: two Matches, two Near misses, no hidden or decided duplicate row');
select is(
  (select pack_item -> 'requirements'
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', null, 20) as pack
    cross join lateral pg_catalog.jsonb_array_elements(pack.packs_json) as pack_entry(pack_item)
    where pack_item ->> 'runNumber' = '1'),
  'null'::jsonb,
  'the list carries no requirements');
select is(
  (select pack.total_count
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028132', null, 20) as pack),
  1,
  'another Role lists only its own pack');

select is(
  (select pg_catalog.jsonb_agg(requirement_item order by ordinal)
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131',
      '00000000-0000-4000-8000-0000000281d1', 1) as pack
    cross join lateral pg_catalog.jsonb_array_elements(
      pack.packs_json -> 0 -> 'requirements')
      with ordinality as requirement_entry(requirement_item, ordinal)),
  '[
    {"id": "held-the-role", "label": "Held the role for two years", "protected": false},
    {"id": "early-career", "label": "Early career builder", "protected": true},
    {"id": "gender-mix", "label": "Inferred gender", "protected": true},
    {"id": "graduated-recently", "label": "Graduated recently", "protected": true},
    {"id": "label-trap", "label": "estimated_age", "protected": false}
  ]'::jsonb,
  'one run reads its requirements in order, protected by rule kind even nested in a group and never by label');
select is(
  (select pg_catalog.jsonb_array_length(pack.packs_json)
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131',
      '00000000-0000-4000-8000-0000000281d6', 20) as pack),
  1,
  'one run is the whole list, whatever the limit');

select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028112', '00000000-0000-4000-8000-000000028102',
    '00000000-0000-4000-8000-000000028131', null, 20) as pack),
  'actor_forbidden', 'a revoked Member is forbidden');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028102',
    '00000000-0000-4000-8000-000000028131', null, 20) as pack),
  'actor_forbidden', 'a Member id with another Member''s login is forbidden');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028133', null, 20) as pack),
  'role_not_found', 'a Role of an archived Company is not found');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028199', null, 20) as pack),
  'role_not_found', 'an unknown Role is not found');
select is(
  (select pg_catalog.jsonb_agg(pack.outcome)
    from private.load_agent_sourcing_packs(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131',
      '00000000-0000-4000-8000-0000000281d8', 20) as pack),
  '["run_not_found"]'::jsonb,
  'a run of another Role is not found');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131',
    '00000000-0000-4000-8000-0000000281d2', 20) as pack),
  'run_not_found', 'a cancelled run is not a pack');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131',
    '00000000-0000-4000-8000-0000000281d5', 20) as pack),
  'run_not_found', 'a run on a legacy version is not a pack');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131',
    '00000000-0000-4000-8000-0000000281d7', 20) as pack),
  'run_not_found', 'a LinkedIn import is not a pack');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', null, 0) as pack),
  'invalid_request', 'a limit of zero is invalid');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', null, 21) as pack),
  'invalid_request', 'a limit above twenty is invalid');
select is(
  (select pack.outcome from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', null, null) as pack),
  'invalid_request', 'a missing limit is invalid');

-- 6. The results door.
select is(
  (select pg_catalog.jsonb_agg(entry.outcome)
    from private.load_agent_sourcing_results(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
      array['00000000-0000-4000-8000-0000000282a1']::uuid[]) as entry),
  '["loaded", "loaded"]'::jsonb,
  'a read leads with a loaded marker, then the row');
select is(
  (select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_array(entry.result_id, entry.person_id, entry.band)
      order by entry.result_id)
    from private.load_agent_sourcing_results(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
      array[
        '00000000-0000-4000-8000-0000000282a1', '00000000-0000-4000-8000-0000000282a2',
        '00000000-0000-4000-8000-0000000282a3', '00000000-0000-4000-8000-0000000282a4',
        '00000000-0000-4000-8000-0000000282a5', '00000000-0000-4000-8000-0000000282a6',
        '00000000-0000-4000-8000-0000000282b1']::uuid[]) as entry
    where entry.result_id is not null),
  '[
    ["00000000-0000-4000-8000-0000000282a1", "00000000-0000-4000-8000-0000000281b1", "match"],
    ["00000000-0000-4000-8000-0000000282a2", "00000000-0000-4000-8000-0000000281b2", "match"],
    ["00000000-0000-4000-8000-0000000282a3", "00000000-0000-4000-8000-0000000281b3", "near_miss"],
    ["00000000-0000-4000-8000-0000000282a4", "00000000-0000-4000-8000-0000000281b4", "near_miss"]
  ]'::jsonb,
  'only the rows the results page lists come back, with their people: not the hidden row, the decided duplicate or another run''s result');
select is(
  (select entry.checklist_evidence -> 'requirements' -> 0 ->> 'status'
    from private.load_agent_sourcing_results(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
      array['00000000-0000-4000-8000-0000000282a1']::uuid[]) as entry
    where entry.result_id is not null),
  'pass',
  'a completely scored row carries its stored evidence');
select is(
  (select entry.checklist_evidence
    from private.load_agent_sourcing_results(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
      array['00000000-0000-4000-8000-0000000282a2']::uuid[]) as entry
    where entry.result_id is not null),
  null,
  'a row still awaiting judgement carries no evidence, as the page shows it');
select is(
  (select pg_catalog.jsonb_agg(entry.outcome)
    from private.load_agent_sourcing_results(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
      array['00000000-0000-4000-8000-0000000282ff']::uuid[]) as entry),
  '["loaded"]'::jsonb,
  'a request that matches no row is the marker alone');
select is(
  (select entry.outcome from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028112', '00000000-0000-4000-8000-000000028102',
    '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
    array['00000000-0000-4000-8000-0000000282a1']::uuid[]) as entry),
  'actor_forbidden', 'a revoked Member is forbidden from the results');
select is(
  (select entry.outcome from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028133', '00000000-0000-4000-8000-0000000281d1',
    array['00000000-0000-4000-8000-0000000282a1']::uuid[]) as entry),
  'role_not_found', 'a Role of an archived Company has no results');
select is(
  (select entry.outcome from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028132', '00000000-0000-4000-8000-0000000281d1',
    array['00000000-0000-4000-8000-0000000282a1']::uuid[]) as entry),
  'run_not_found', 'a run of another Role is not found');
select is(
  (select entry.outcome from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d2',
    array['00000000-0000-4000-8000-0000000282a1']::uuid[]) as entry),
  'run_not_found', 'a cancelled run is not found');
select is(
  (select entry.outcome from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d7',
    array['00000000-0000-4000-8000-0000000282a1']::uuid[]) as entry),
  'run_not_found', 'a LinkedIn import is not found');
select is(
  (select entry.outcome from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
    array[]::uuid[]) as entry),
  'invalid_request', 'an empty id list is invalid');
select is(
  (select entry.outcome from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
    array['00000000-0000-4000-8000-0000000282a1', null]::uuid[]) as entry),
  'invalid_request', 'a null id is invalid');
select is(
  (select entry.outcome from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
    (select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
      from pg_catalog.generate_series(1, 101))) as entry),
  'invalid_request', 'more than one hundred ids is invalid');
select is(
  (select pg_catalog.count(*)::integer
    from private.load_agent_sourcing_results(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
      (select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
        from pg_catalog.generate_series(1, 100))) as entry),
  1,
  'exactly one hundred ids is accepted');

-- 7. The Role brief.
select is(
  (select brief.outcome from private.load_agent_role_brief(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131') as brief),
  'loaded', 'the Role brief loads');
select is(
  (select brief.brief_json #>> '{roleBrain,state}'
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  'approved', 'an approved Role Brain reads as approved');
select is(
  (select brief.brief_json #>> '{roleBrain,state}'
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028132') as brief),
  'not_approved', 'a Role Brain that was never approved reads as not_approved');
select is(
  (select pg_catalog.jsonb_build_array(
      brief.brief_json #> '{roleBrain,versionNumber}',
      brief.brief_json #> '{roleBrain,itemCount}',
      pg_catalog.jsonb_array_length(brief.brief_json #> '{roleBrain,items}'),
      pg_catalog.char_length(brief.brief_json #>> '{roleBrain,items,0,text}'),
      brief.brief_json #> '{roleBrain,items,0,truncated}')
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  '[1, 83, 80, 856, true]'::jsonb,
  'the approved version''s items are counted in full, capped at 80 and read to 856 characters, saying so when cut');
select is(
  (select pg_catalog.jsonb_build_array(
      pg_catalog.char_length(brief.brief_json #>> '{roleBrain,items,1,text}'),
      brief.brief_json #> '{roleBrain,items,1,truncated}',
      pg_catalog.char_length(brief.brief_json #>> '{roleBrain,items,2,text}'),
      brief.brief_json #> '{roleBrain,items,2,truncated}')
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  '[856, true, 700, false]'::jsonb,
  'item text is cut by characters, not UTF-16 units, and an item inside the margin is whole');
select is(
  (select brief.brief_json #>> '{roleBrain,items,80,section}'
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  null,
  'the 81st item is left out');
select is(
  (select brief.brief_json #>> '{roleBrain,items,0,section}'
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  'must_have', 'items come in section order');
select is(
  (select pg_catalog.jsonb_build_array(
      brief.brief_json #> '{companyBrain,itemCount}',
      (select pg_catalog.jsonb_agg(item ->> 'text')
        from pg_catalog.jsonb_array_elements(
          brief.brief_json #> '{companyBrain,items}') as item))
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  '[10, ["Builds payments tools", "Customers one", "Competitor one", "Technology one", "Series B", "Growth one", "Founders and team zero", "Founders and team one", "Selling point one", "Talent source one"]]'::jsonb,
  'the Company Brain''s items come in the live section order, ordinal within a section');
select is(
  (select pg_catalog.jsonb_build_array(
      brief.brief_json #> '{jobDescription,characterCount}',
      pg_catalog.char_length(brief.brief_json #>> '{jobDescription,text}'),
      brief.brief_json #> '{jobDescription,truncated}',
      brief.brief_json #>> '{jobDescription,sourceKind}')
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  '[8300, 8256, true, "url"]'::jsonb,
  'the job description is read to 8,256 characters and says so when cut');
select is(
  (select brief.brief_json -> 'jobDescription'
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028132') as brief),
  'null'::jsonb,
  'a Role without a job description reads null');
select ok(
  (select brief.brief_json::text !~ 'TRANSCRIPT-CANARY|SPEAKER-CANARY|source-canary|canary@example|Hiring Manager Canary|scheduling.example'
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  'the brief holds no transcript, speaker, source URL, hiring manager or scheduling link');
select ok(
  (select brief.brief_json::text !~ 'Unapproved draft item'
    from private.load_agent_role_brief(
      '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
      '00000000-0000-4000-8000-000000028131') as brief),
  'the approved version is read, not the current draft');
select is(
  (select brief.outcome from private.load_agent_role_brief(
    '00000000-0000-4000-8000-000000028112', '00000000-0000-4000-8000-000000028102',
    '00000000-0000-4000-8000-000000028131') as brief),
  'actor_forbidden', 'a revoked Member is forbidden from the brief');
select is(
  (select brief.outcome from private.load_agent_role_brief(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028133') as brief),
  'role_not_found', 'a Role of an archived Company has no brief');
select is(
  (select brief.outcome from private.load_agent_role_brief(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028199') as brief),
  'role_not_found', 'an unknown Role has no brief');
select is(
  (select brief.outcome from private.load_agent_role_brief(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    null) as brief),
  'invalid_request', 'a missing Role id is invalid');

-- 8. A runtime that is not the web runtime cannot call any door.
reset role;
set local role provena_worker;
select throws_ok(
  $$select * from private.load_agent_sourcing_packs(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', null, 20)$$,
  '42501', null, 'the worker runtime cannot read packs');
select throws_ok(
  $$select * from private.load_agent_sourcing_results(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131', '00000000-0000-4000-8000-0000000281d1',
    array['00000000-0000-4000-8000-0000000282a1']::uuid[])$$,
  '42501', null, 'the worker runtime cannot read pack results');
select throws_ok(
  $$select * from private.load_agent_role_brief(
    '00000000-0000-4000-8000-000000028111', '00000000-0000-4000-8000-000000028101',
    '00000000-0000-4000-8000-000000028131')$$,
  '42501', null, 'the worker runtime cannot read a Role brief');

select * from finish();
rollback;
