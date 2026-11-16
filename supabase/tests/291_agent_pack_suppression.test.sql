-- PRO-587: the web-only read behind the pack side panel's suppression labels
-- and its outreach suggestion, on synthetic Members, Companies, Roles, runs and
-- results. Decided results are read too, which the review facets door is not.
begin;

select plan(30);

grant provena_web, provena_worker to postgres with inherit false, set true;

-- 1. The revision row. Nothing deployed calls the door, so the floor holds.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261116100600'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the pack review revision keeps the previous runtime floor');

-- 2. The door exists with exactly the signature callers use, security definer
-- and stable, with no grant to anyone but the web runtime.
select has_function('private', 'load_agent_pack_suppression',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]'], 'the suppression door exists');
select function_privs_are('private', 'load_agent_pack_suppression',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]'], 'provena_web',
  array['EXECUTE'], 'the web runtime can read pack suppression');
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'public', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_worker', 'provena_release_operator',
      'provena_backup']) as grantee(name)
    where pg_catalog.has_function_privilege(grantee.name,
      'private.load_agent_pack_suppression(uuid,uuid,uuid,uuid,uuid[])', 'EXECUTE')
  ),
  0,
  'no other role executes the door');
select is(
  (select pg_catalog.array_agg(setting order by setting)
   from (
     select proc.prosecdef::text as setting
     from pg_catalog.pg_proc as proc
     where proc.oid = 'private.load_agent_pack_suppression(uuid,uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure
     union all
     select proc.provolatile::text
     from pg_catalog.pg_proc as proc
     where proc.oid = 'private.load_agent_pack_suppression(uuid,uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure
     union all
     select pg_catalog.array_to_string(proc.proconfig, ',')
     from pg_catalog.pg_proc as proc
     where proc.oid = 'private.load_agent_pack_suppression(uuid,uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure
   ) as settings(setting)),
  array['s', 'search_path=""', 'true'],
  'the door is stable, security definer and pins an empty search path');
select is(
  (select pg_catalog.array_agg(proc.proargnames[position.index] order by position.index)
   from pg_catalog.pg_proc as proc
   cross join lateral pg_catalog.generate_subscripts(proc.proargnames, 1) as position(index)
   where proc.oid = 'private.load_agent_pack_suppression(uuid,uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure
     and proc.proargmodes[position.index] = 't'),
  array['outcome', 'suppressed_result_ids', 'approved_count', 'approved_suppressed_count'],
  'the door returns an outcome, the suppressed result ids and two counts, and no person id');

-- 3. Fixtures, as the owner role.
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000029101'),
  ('00000000-0000-4000-8000-000000029102');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
   'pack-suppression-active@example.test', 'Pack Reviewer', 'active', null),
  ('00000000-0000-4000-8000-000000029112', '00000000-0000-4000-8000-000000029102',
   'pack-suppression-revoked@example.test', 'Pack Revoked', 'revoked',
   '2026-10-01 00:00:00+00');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029121', 'Pack Suppression Co', 'pack-suppression-co',
   'America/Toronto', '00000000-0000-4000-8000-000000029111'),
  ('00000000-0000-4000-8000-000000029122', 'Pack Suppression Other Co',
   'pack-suppression-other-co', 'America/Toronto',
   '00000000-0000-4000-8000-000000029111'),
  ('00000000-0000-4000-8000-000000029123', 'Pack Suppression Archived Co',
   'pack-suppression-archived-co', 'America/Toronto',
   '00000000-0000-4000-8000-000000029111');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-000000029121',
   'Pack Suppression Role', 'active', 'America/Toronto',
   '00000000-0000-4000-8000-000000029111'),
  ('00000000-0000-4000-8000-000000029132', '00000000-0000-4000-8000-000000029121',
   'Pack Suppression Other Role', 'active', 'America/Toronto',
   '00000000-0000-4000-8000-000000029111'),
  ('00000000-0000-4000-8000-000000029133', '00000000-0000-4000-8000-000000029123',
   'Pack Suppression Archived Role', 'active', 'America/Toronto',
   '00000000-0000-4000-8000-000000029111');
update app.companies
set status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000029123';

insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000029141', '00000000-0000-4000-8000-000000029131'),
  ('00000000-0000-4000-8000-000000029142', '00000000-0000-4000-8000-000000029132');
insert into app.role_brain_versions (id, role_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029151', '00000000-0000-4000-8000-000000029141',
   1, 'human_edit', 1, 'pack-suppression-brain-1', '{}', '00000000-0000-4000-8000-000000029111'),
  ('00000000-0000-4000-8000-000000029152', '00000000-0000-4000-8000-000000029142',
   1, 'human_edit', 1, 'pack-suppression-brain-2', '{}', '00000000-0000-4000-8000-000000029111');
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000029151',
  latest_approved_version_id = '00000000-0000-4000-8000-000000029151'
where id = '00000000-0000-4000-8000-000000029141';
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000029152',
  latest_approved_version_id = '00000000-0000-4000-8000-000000029152'
where id = '00000000-0000-4000-8000-000000029142';

insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000029191', '00000000-0000-4000-8000-000000029131',
   'Pack thread', '00000000-0000-4000-8000-0000000291a1',
   '00000000-0000-4000-8000-0000000291a1'),
  ('00000000-0000-4000-8000-000000029192', '00000000-0000-4000-8000-000000029132',
   'Other pack thread', '00000000-0000-4000-8000-0000000291a2',
   '00000000-0000-4000-8000-0000000291a2');
insert into app.strategy_versions (id, strategy_id, version_number, source,
  role_brain_version_id, filters_json, filters_display_text, criteria_display_text,
  change_reason, created_by_member_id) values
  ('00000000-0000-4000-8000-0000000291a1', '00000000-0000-4000-8000-000000029191',
   1, 'human_edit', '00000000-0000-4000-8000-000000029151',
   '{"kind":"checklist","schemaVersion":1,"filters":[],"ranking":[],"requirements":[
      {"id":"held-the-role","label":"Held the role","allowance":{"min":null,"max":null},
       "rule":{"kind":"role_tenure_months","min":24,"max":null}}]}',
   'Checklist', 'Checklist', 'PRO-587 synthetic checklist',
   '00000000-0000-4000-8000-000000029111'),
  ('00000000-0000-4000-8000-0000000291a2', '00000000-0000-4000-8000-000000029192',
   1, 'human_edit', '00000000-0000-4000-8000-000000029152',
   '{"kind":"checklist","schemaVersion":1,"filters":[],"ranking":[],"requirements":[
      {"id":"held-the-role","label":"Held the role","allowance":{"min":null,"max":null},
       "rule":{"kind":"role_tenure_months","min":24,"max":null}}]}',
   'Checklist', 'Checklist', 'PRO-587 synthetic other checklist',
   '00000000-0000-4000-8000-000000029111');

-- Runs. Run 1 is the pack: an Exa search of the first Role. Run 2 is cancelled,
-- run 3 is a LinkedIn import, and run 4 searches the other Role.
insert into app.imports (id, type, company_id, role_id, status, row_count,
  created_by_member_id, completed_at) values
  ('00000000-0000-4000-8000-0000000291e3', 'linkedin_urls',
   '00000000-0000-4000-8000-000000029121', '00000000-0000-4000-8000-000000029131',
   'succeeded', 0, '00000000-0000-4000-8000-000000029111',
   pg_catalog.transaction_timestamp());
insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id,
  status, attempt_number, idempotency_key, input_json, correlation_id, completed_at)
select pg_catalog.format('00000000-0000-4000-8000-0000000291c%s', run_index)::uuid,
  'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
  pg_catalog.format('00000000-0000-4000-8000-0000000291d%s', run_index)::uuid,
  'succeeded'::app.work_status, 1,
  pg_catalog.format('pack-suppression-run-job-%s', run_index), '{}'::jsonb,
  pg_catalog.format('00000000-0000-4000-8000-0000000291f%s', run_index)::uuid,
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 4) as run_index;
insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
  source_import_id, strategy_version_id, role_brain_version_id,
  requested_batch_size, status, requested_by_member_id, job_run_id,
  correlation_id, completed_at, cost_cap_micro_usd, query_variant_cap)
select pg_catalog.format('00000000-0000-4000-8000-0000000291d%s', run_index)::uuid,
  case run_index when 4 then '00000000-0000-4000-8000-000000029132'::uuid
    else '00000000-0000-4000-8000-000000029131'::uuid end,
  case run_index when 4 then '00000000-0000-4000-8000-000000029192'::uuid
    else '00000000-0000-4000-8000-000000029191'::uuid end,
  case run_index when 4 then 1 else run_index end,
  case run_index when 3 then 'linkedin_url_import' else 'exa_search' end::app.run_source,
  case run_index when 3 then '00000000-0000-4000-8000-0000000291e3'::uuid end,
  case run_index when 4 then '00000000-0000-4000-8000-0000000291a2'::uuid
    else '00000000-0000-4000-8000-0000000291a1'::uuid end,
  case run_index when 4 then '00000000-0000-4000-8000-000000029152'::uuid
    else '00000000-0000-4000-8000-000000029151'::uuid end,
  100,
  case run_index when 2 then 'cancelled' else 'completed' end::app.run_status,
  '00000000-0000-4000-8000-000000029111',
  pg_catalog.format('00000000-0000-4000-8000-0000000291c%s', run_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-0000000291f%s', run_index)::uuid,
  pg_catalog.transaction_timestamp(),
  case run_index when 3 then null else 1000000 end,
  case run_index when 3 then null else 5 end
from pg_catalog.generate_series(1, 4) as run_index;

-- People 1 to 7 with a snapshot each.
insert into app.people (id, full_name)
select pg_catalog.format('00000000-0000-4000-8000-0000000291b%s', person_index)::uuid,
  'Synthetic Suppression Person ' || person_index
from pg_catalog.generate_series(1, 7) as person_index;
insert into app.person_profile_snapshots (id, person_id, profile_schema_version,
  full_name, profile_json, content_checksum, observed_at)
select pg_catalog.format('00000000-0000-4000-8000-00000002920%s', person_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-0000000291b%s', person_index)::uuid,
  2, 'Synthetic Suppression Person ' || person_index, '{"schemaVersion":2}'::jsonb,
  pg_catalog.repeat(person_index::text, 64), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 7) as person_index;

-- Every eligible result holds a Candidacy. The state event and the Candidacy
-- point at each other, so the foreign key is checked at commit.
set constraints all deferred;
insert into app.candidacies (id, role_id, person_id, current_pipeline_state,
  current_state_event_id, surfaced_at)
select pg_catalog.format('00000000-0000-4000-8000-00000002930%s', person_index)::uuid,
  case person_index when 8 then '00000000-0000-4000-8000-000000029132'::uuid
    else '00000000-0000-4000-8000-000000029131'::uuid end,
  pg_catalog.format('00000000-0000-4000-8000-0000000291b%s',
    case person_index when 8 then 1 else person_index end)::uuid,
  'surfaced'::app.candidate_pipeline_state,
  pg_catalog.format('00000000-0000-4000-8000-00000002940%s', person_index)::uuid,
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 8) as person_index;
insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id,
  company_id, from_state, to_state, actor_kind, actor_member_id, source_type,
  occurred_at)
select pg_catalog.format('00000000-0000-4000-8000-00000002940%s', person_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000002930%s', person_index)::uuid,
  1,
  case person_index when 8 then '00000000-0000-4000-8000-000000029132'::uuid
    else '00000000-0000-4000-8000-000000029131'::uuid end,
  '00000000-0000-4000-8000-000000029121', null,
  'surfaced'::app.candidate_pipeline_state, 'member'::app.actor_kind,
  '00000000-0000-4000-8000-000000029111', 'pack_suppression_fixture',
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 8) as person_index;

-- Run 1's results, a1 to a7 for people 1 to 7:
--   a1 approved, suppressed by person        a2 approved, by a LinkedIn identifier
--   a3 approved, by an email                 a4 approved, suppressed in the other Company only
--   a5 approved, its suppression was revoked a6 undecided, suppressed by person
--   a7 rejected, never suppressed
-- Run 4's a8 is person 1 again, approved, on the other Role.
insert into app.sourcing_run_results (id, sourcing_run_id, role_id,
  strategy_version_id, person_id, candidacy_id, profile_snapshot_id, provider_rank,
  is_net_new, eligibility, review_disposition, band, match_rank, match_score,
  signal_scores_json, code_checklist_evidence_json)
select pg_catalog.format('00000000-0000-4000-8000-0000000291a%s', person_index)::uuid,
  '00000000-0000-4000-8000-0000000291d1',
  '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291a1',
  pg_catalog.format('00000000-0000-4000-8000-0000000291b%s', person_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000002930%s', person_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000002920%s', person_index)::uuid,
  person_index, true, 'eligible',
  case person_index when 6 then 'pending' when 7 then 'rejected' else 'approved' end,
  'match', person_index, 90 - person_index, '{}'::jsonb, null
from pg_catalog.generate_series(1, 7) as person_index;
insert into app.sourcing_run_results (id, sourcing_run_id, role_id,
  strategy_version_id, person_id, candidacy_id, profile_snapshot_id, provider_rank,
  is_net_new, eligibility, review_disposition, band, match_rank, match_score,
  signal_scores_json, code_checklist_evidence_json)
values ('00000000-0000-4000-8000-0000000291a8', '00000000-0000-4000-8000-0000000291d4',
  '00000000-0000-4000-8000-000000029132', '00000000-0000-4000-8000-0000000291a2',
  '00000000-0000-4000-8000-0000000291b1', '00000000-0000-4000-8000-000000029308',
  '00000000-0000-4000-8000-000000029201',
  1, true, 'eligible', 'approved', 'match', 1, 80, '{}'::jsonb, null);

insert into app.person_identifiers (person_id, kind, raw_value, normalized_value,
  first_seen_at, last_seen_at) values
  ('00000000-0000-4000-8000-0000000291b2', 'linkedin_url',
   'https://www.linkedin.com/in/Pack-Suppression-Two/?x=1',
   'linkedin.com/in/pack-suppression-two',
   pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp());
insert into app.contact_methods (person_id, kind, classification, value,
  normalized_value, verification_status, first_seen_at, last_seen_at) values
  ('00000000-0000-4000-8000-0000000291b3', 'email', 'personal',
   'Pack.Suppression+Three@Example.TEST', 'pack.suppression.three@example.test',
   'unverified', pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()),
  ('00000000-0000-4000-8000-0000000291b4', 'email', 'personal',
   'pack.suppression.four@example.test', 'pack.suppression.four@example.test',
   'unverified', pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp());
insert into app.company_suppressions (id, company_id, person_id, display_name,
  reason, source_type, created_by_actor_kind) values
  ('00000000-0000-4000-8000-000000029161', '00000000-0000-4000-8000-000000029121',
   '00000000-0000-4000-8000-0000000291b1', 'Pack suppression one', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000029162', '00000000-0000-4000-8000-000000029121',
   null, 'Pack suppression two', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000029163', '00000000-0000-4000-8000-000000029121',
   null, 'Pack suppression three', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000029164', '00000000-0000-4000-8000-000000029122',
   null, 'Pack suppression four', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000029165', '00000000-0000-4000-8000-000000029121',
   '00000000-0000-4000-8000-0000000291b5', 'Pack suppression five', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000029166', '00000000-0000-4000-8000-000000029121',
   '00000000-0000-4000-8000-0000000291b6', 'Pack suppression six', 'manual', 'test', 'system');
update app.company_suppressions
set is_active = false, revoked_at = pg_catalog.transaction_timestamp(),
  revoked_by_member_id = '00000000-0000-4000-8000-000000029111'
where id = '00000000-0000-4000-8000-000000029165';
insert into app.company_suppression_identifiers (suppression_id, company_id, kind,
  raw_value, normalized_value) values
  ('00000000-0000-4000-8000-000000029162', '00000000-0000-4000-8000-000000029121',
   'linkedin_url', 'http://linkedin.com/in/PACK-SUPPRESSION-TWO',
   'linkedin.com/in/pack-suppression-two'),
  ('00000000-0000-4000-8000-000000029163', '00000000-0000-4000-8000-000000029121',
   'email', 'pack.suppression@example.test', 'pack.suppression@example.test'),
  ('00000000-0000-4000-8000-000000029164', '00000000-0000-4000-8000-000000029122',
   'email', 'pack.suppression.four@example.test', 'pack.suppression.four@example.test');

-- 4. The door, as the web runtime.
reset role;
set local role provena_web;

select is(
  (select pg_catalog.to_jsonb(door) from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    array['00000000-0000-4000-8000-0000000291a1', '00000000-0000-4000-8000-0000000291a2',
      '00000000-0000-4000-8000-0000000291a3', '00000000-0000-4000-8000-0000000291a4',
      '00000000-0000-4000-8000-0000000291a5', '00000000-0000-4000-8000-0000000291a6',
      '00000000-0000-4000-8000-0000000291a7']::uuid[]) as door),
  '{"outcome":"loaded","approved_count":5,"approved_suppressed_count":3,
    "suppressed_result_ids":["00000000-0000-4000-8000-0000000291a1",
      "00000000-0000-4000-8000-0000000291a2","00000000-0000-4000-8000-0000000291a3",
      "00000000-0000-4000-8000-0000000291a6"]}'::jsonb,
  'suppression by person, by LinkedIn identifier and by email is reported for the shown results, an undecided one included');

select is(
  (select pg_catalog.to_jsonb(door) from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    array['00000000-0000-4000-8000-0000000291a4', '00000000-0000-4000-8000-0000000291a5',
      '00000000-0000-4000-8000-0000000291a7']::uuid[]) as door),
  '{"outcome":"loaded","approved_count":5,"approved_suppressed_count":3,
    "suppressed_result_ids":[]}'::jsonb,
  'another Company''s suppression, a revoked suppression and a clean person are not reported');

select is(
  (select pg_catalog.to_jsonb(door) from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    '{}'::uuid[]) as door),
  '{"outcome":"loaded","approved_count":5,"approved_suppressed_count":3,
    "suppressed_result_ids":[]}'::jsonb,
  'no shown results still answers the run''s approved counts');

select is(
  (select pg_catalog.to_jsonb(door) from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    array['00000000-0000-4000-8000-0000000291a8',
      pg_catalog.gen_random_uuid()]::uuid[]) as door),
  '{"outcome":"loaded","approved_count":5,"approved_suppressed_count":3,
    "suppressed_result_ids":[]}'::jsonb,
  'a result of another run or Role, or an unknown one, is never reported and never counted');

select is(
  (select pg_catalog.to_jsonb(door) from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029132', '00000000-0000-4000-8000-0000000291d4',
    array['00000000-0000-4000-8000-0000000291a8']::uuid[]) as door),
  '{"outcome":"loaded","approved_count":1,"approved_suppressed_count":1,
    "suppressed_result_ids":["00000000-0000-4000-8000-0000000291a8"]}'::jsonb,
  'the other Role''s run reads its own approved result, suppressed in its own Company');

select is(
  (select pg_catalog.count(*)::integer from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    '{}'::uuid[])),
  1, 'the door answers one row');

-- Refusals.
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029112', '00000000-0000-4000-8000-000000029102',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    '{}'::uuid[])),
  'actor_forbidden', 'a revoked Member is forbidden');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', pg_catalog.gen_random_uuid(),
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    '{}'::uuid[])),
  'actor_forbidden', 'a Member with another auth user is forbidden');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029133', '00000000-0000-4000-8000-0000000291d1',
    '{}'::uuid[])),
  'role_not_found', 'a Role of an archived Company is not found');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-0000000291d1',
    '{}'::uuid[])),
  'role_not_found', 'an unknown Role is not found');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d4',
    '{}'::uuid[])),
  'run_not_found', 'another Role''s run is not found');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d2',
    '{}'::uuid[])),
  'run_not_found', 'a cancelled run is not found');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d3',
    '{}'::uuid[])),
  'run_not_found', 'an import is not found');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', pg_catalog.gen_random_uuid(),
    '{}'::uuid[])),
  'run_not_found', 'an unknown run is not found');
select is(
  (select outcome from private.load_agent_pack_suppression(
    null, '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    '{}'::uuid[])),
  'invalid_request', 'a missing Member is an invalid request');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    null, '00000000-0000-4000-8000-0000000291d1', '{}'::uuid[])),
  'invalid_request', 'a missing Role is an invalid request');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', null, '{}'::uuid[])),
  'invalid_request', 'a missing run is an invalid request');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    null)),
  'invalid_request', 'a missing id list is an invalid request');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    array['00000000-0000-4000-8000-0000000291a1', null]::uuid[])),
  'invalid_request', 'a null result id is an invalid request');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    (select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
     from pg_catalog.generate_series(1, 101)))),
  'invalid_request', 'more than 100 ids is an invalid request');
select is(
  (select outcome from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    (select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
     from pg_catalog.generate_series(1, 100)))),
  'loaded', 'exactly 100 ids are read');
select is(
  (select pg_catalog.count(*)::integer from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d2',
    '{}'::uuid[]) as refusal where refusal.suppressed_result_ids is not null
      or refusal.approved_count is not null or refusal.approved_suppressed_count is not null),
  0, 'a refusal carries no ids and no counts');

-- 5. Suppression is read live, and a revoked suppression stops counting.
set local role provena_migrator;
update app.company_suppressions
set is_active = false, revoked_at = pg_catalog.transaction_timestamp(),
  revoked_by_member_id = '00000000-0000-4000-8000-000000029111'
where id = '00000000-0000-4000-8000-000000029161';
insert into app.company_suppressions (id, company_id, person_id, display_name,
  reason, source_type, created_by_actor_kind) values
  ('00000000-0000-4000-8000-000000029167', '00000000-0000-4000-8000-000000029121',
   '00000000-0000-4000-8000-0000000291b7', 'Pack suppression seven', 'manual', 'test', 'system');
reset role;
set local role provena_web;
select is(
  (select pg_catalog.to_jsonb(door) from private.load_agent_pack_suppression(
    '00000000-0000-4000-8000-000000029111', '00000000-0000-4000-8000-000000029101',
    '00000000-0000-4000-8000-000000029131', '00000000-0000-4000-8000-0000000291d1',
    array['00000000-0000-4000-8000-0000000291a1', '00000000-0000-4000-8000-0000000291a7']::uuid[]) as door),
  '{"outcome":"loaded","approved_count":5,"approved_suppressed_count":2,
    "suppressed_result_ids":["00000000-0000-4000-8000-0000000291a7"]}'::jsonb,
  'revoking a person''s suppression frees an approved result, and suppressing a rejected one labels it without touching the approved count');

-- 6. The door reads and writes nothing.
set local role provena_migrator;
select is(
  (select pg_catalog.count(*)::integer from app.audit_events
   where resource_id in ('00000000-0000-4000-8000-0000000291d1')),
  0, 'the door writes no audit event');

select * from finish();
rollback;
