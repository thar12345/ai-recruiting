-- PRO-345: private.load_candidate_decision_lineage follows each terminal review
-- decision to its outcome and returns identifiers only. The sourcing fixture
-- uses the real request, claim, persist and completion doors and the real
-- Approve and Reject doors, as suites 186 and 185 do. Downstream rows (state
-- chain, replies, label events, submissions, client decision, feedback) are
-- written directly as the owner role, because the doors that write them need
-- providers and Slack. Every free-text field carries the word "zephyr" so the
-- canary below can prove none of it reaches the output.
begin;

select plan(59);

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $fn$
  select ('00000000-0000-4000-8000-0000000189' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid;
$fn$;

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012150200'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null),
  'the lineage revision is additive and keeps the runtime floor');

select has_function('private', 'load_candidate_decision_lineage',
  array['uuid', 'uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'the lineage door exists');
select function_privs_are('private', 'load_candidate_decision_lineage',
  array['uuid', 'uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_worker', array['EXECUTE'], 'the worker runtime can read the lineage');
select function_privs_are('private', 'load_candidate_decision_lineage',
  array['uuid', 'uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_web', array[]::text[], 'the web runtime cannot read the lineage');
select function_privs_are('private', 'load_candidate_decision_lineage',
  array['uuid', 'uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_backup', array[]::text[], 'the backup role cannot call the lineage');
select function_privs_are('private', 'load_candidate_decision_lineage',
  array['uuid', 'uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'authenticated', array[]::text[], 'the browser role cannot call the lineage');
select function_privs_are('private', 'load_candidate_decision_lineage',
  array['uuid', 'uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'anon', array[]::text[], 'the anonymous role cannot call the lineage');
select function_privs_are('private', 'load_candidate_decision_lineage',
  array['uuid', 'uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'service_role', array[]::text[], 'the service role cannot call the lineage');
select ok((select proc.proowner = 'provena_migrator'::pg_catalog.regrole and proc.prosecdef
    and proc.provolatile = 's' and proc.proconfig = array['search_path=""']
  from pg_catalog.pg_proc as proc
  where proc.oid = 'private.load_candidate_decision_lineage(uuid,uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure),
  'the lineage is a stable security definer with an empty search path, owned by the migrator');

-- The output is identifiers, enum values, timestamps and one closed text
-- column; no json, jsonb, citext or bytea can carry free text out.
select is((select pg_catalog.array_agg(distinct pg_catalog.format_type(proc.proallargtypes[position], null))
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargmodes, 1) as position
  where proc.oid = 'private.load_candidate_decision_lineage(uuid,uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position] = 't'),
  array['app.reply_label', 'app.review_action', 'text', 'text[]', 'timestamp with time zone', 'uuid'],
  'the lineage returns only ids, two enums, text, timestamps and the reply label source');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargmodes, 1) as position
  where proc.oid = 'private.load_candidate_decision_lineage(uuid,uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position] = 't'
    and proc.proallargtypes[position] in (
      'app.feedback_kind'::pg_catalog.regtype, 'app.feedback_kind[]'::pg_catalog.regtype,
      'app.candidate_pipeline_state'::pg_catalog.regtype, 'app.candidate_pipeline_state[]'::pg_catalog.regtype)),
  0, 'no lineage column names an enum that later migrations drop and recreate');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargmodes, 1) as position
  where proc.oid = 'private.load_candidate_decision_lineage(uuid,uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position] = 't'),
  37, 'the lineage returns its 37 columns');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values (pg_temp.tid(1));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'lineage-zephyr@example.test', 'Zephyr Lineage Member');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(21), 'Zephyr Lineage Co', 'zephyr-lineage-co', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Zephyr Other Co', 'zephyr-other-co', 'UTC', pg_temp.tid(11));

-- One decided run per Role: slot 1 is Role A, slot 2 is Role B (same company),
-- slot 3 is Role C (another company). Slot k owns ids 40 + 5k .. 43 + 5k:
-- Role Brain, its version, the strategy and its version.
create function pg_temp.lineage_run(p_slot integer, p_company uuid, p_role uuid) returns uuid
language plpgsql as $fn$
declare
  base integer := 40 + p_slot * 5;
  job uuid;
  run uuid;
  claim uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (p_role, p_company, 'Lineage Role ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
  insert into app.role_brains(id, role_id) values (pg_temp.tid(base), p_role);
  insert into app.role_brain_versions(id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
    values (pg_temp.tid(base + 1), pg_temp.tid(base), 1, 'human_edit', 1, 'lineage-v1-' || p_slot, '{}',
      pg_temp.tid(11));
  update app.role_brains set current_version_id = pg_temp.tid(base + 1),
    latest_approved_version_id = pg_temp.tid(base + 1) where id = pg_temp.tid(base);
  insert into app.strategies(id, role_id) values (pg_temp.tid(base + 2), p_role);
  insert into app.strategy_versions(id, strategy_id, version_number, source, role_brain_version_id,
    filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
    values (pg_temp.tid(base + 3), pg_temp.tid(base + 2), 1, 'human_edit', pg_temp.tid(base + 1),
      '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
      'Engineer', 'None', 'Lineage fixture', pg_temp.tid(11));
  update app.strategies set current_version_id = pg_temp.tid(base + 3),
    latest_approved_version_id = pg_temp.tid(base + 3) where id = pg_temp.tid(base + 2);
  select requested.job_id, requested.run_id into job, run
  from private.request_sourcing_run(pg_temp.tid(11), pg_temp.tid(1), p_role, pg_temp.tid(base + 3),
    null, 300, null, 'lineage-run-' || p_slot, pg_catalog.gen_random_uuid()) as requested;
  select claimed.claim_token into claim from private.claim_sourcing_run(job) as claimed;
  perform private.persist_sourcing_run_chunk(job, claim,
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'providerRank', n, 'providerPersonId', 'lineage-person-' || p_slot || '-' || n,
      'linkedinUrl', 'https://www.linkedin.com/in/zephyr-' || p_slot || '-' || n,
      'firstName', 'Zephyr', 'lastName', n::text, 'fullName', 'Zephyr Person ' || p_slot || '-' || n,
      'headline', 'Zephyr Engineer', 'currentTitle', 'Engineer', 'currentCompanyName', 'Zephyr Fixture',
      'photoUrl', null,
      'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 2,
        'fullName', 'Zephyr Person ' || p_slot || '-' || n,
        'linkedinUrl', 'https://www.linkedin.com/in/zephyr-' || p_slot || '-' || n,
        'currentEmployment', '[]'::jsonb, 'pastEmployment', '[]'::jsonb, 'schools', '[]'::jsonb),
      'contentChecksum', pg_catalog.md5('lineage-' || p_slot || '-' || n), 'matchRank', n,
      'matchScore', 90 - n,
      'signalScores', pg_catalog.jsonb_build_object('schemaVersion', 1, 'criteria', '[]'::jsonb,
        'judgementPending', 0,
        'facts', pg_catalog.jsonb_build_object(
          'tenure', pg_catalog.jsonb_build_object('averageMonths', null, 'currentMonths', null, 'employers', 0),
          'trajectory', pg_catalog.jsonb_build_object('label', 'unknown', 'promotions', 0, 'spanMonths', null))))
      order by n)
     from pg_catalog.generate_series(1, 3) as n));
  perform private.complete_sourcing_run(job, claim, 3, 3, null);
  return run;
end
$fn$;

select pg_temp.lineage_run(1, pg_temp.tid(21), pg_temp.tid(31)) as run_a \gset
select pg_temp.lineage_run(2, pg_temp.tid(21), pg_temp.tid(32)) as run_b \gset
select pg_temp.lineage_run(3, pg_temp.tid(22), pg_temp.tid(33)) as run_c \gset

select id as a1, candidacy_id as ca1, profile_snapshot_id as pa1 from app.sourcing_run_results where sourcing_run_id = :'run_a'::uuid and match_rank = 1 \gset
select id as a2, candidacy_id as ca2, profile_snapshot_id as pa2 from app.sourcing_run_results where sourcing_run_id = :'run_a'::uuid and match_rank = 2 \gset
select id as a3, candidacy_id as ca3 from app.sourcing_run_results where sourcing_run_id = :'run_a'::uuid and match_rank = 3 \gset
select id as b1, candidacy_id as cb1, profile_snapshot_id as pb1 from app.sourcing_run_results where sourcing_run_id = :'run_b'::uuid and match_rank = 1 \gset
select id as b2, candidacy_id as cb2, profile_snapshot_id as pb2 from app.sourcing_run_results where sourcing_run_id = :'run_b'::uuid and match_rank = 2 \gset
select id as c1, candidacy_id as cc1, profile_snapshot_id as pc1 from app.sourcing_run_results where sourcing_run_id = :'run_c'::uuid and match_rank = 1 \gset

-- A historical Skip beside the later Approve on result a1, and a Skip alone on
-- result a3: stored history the report must not count as a decision.
insert into app.review_actions(sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at)
values (:'a1'::uuid, :'ca1'::uuid, 'skip', pg_temp.tid(11), pg_catalog.now() - interval '10 days'),
  (:'a3'::uuid, :'ca3'::uuid, 'skip', pg_temp.tid(11), pg_catalog.now() - interval '10 days');

set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(31), :'run_a'::uuid, :'a1'::uuid, :'ca1'::uuid, :'pa1'::uuid, pg_temp.tid(48), 0, 'pending',
  pg_temp.tid(81), pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'approved', 'Role A result 1 is approved');
select is((select outcome from private.reject_reviewed_candidate(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(31), :'run_a'::uuid, :'a2'::uuid, :'ca2'::uuid, :'pa2'::uuid, pg_temp.tid(48), 0, 'pending',
  pg_temp.tid(82), pg_catalog.gen_random_uuid(), 'custom', null, null, null, null,
  'Zephyr reason for the rejection')), 'rejected', 'Role A result 2 is rejected');
select is((select outcome from private.approve_reviewed_candidate(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(32), :'run_b'::uuid, :'b1'::uuid, :'cb1'::uuid, :'pb1'::uuid, pg_temp.tid(53), 0, 'pending',
  pg_temp.tid(83), pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'approved', 'Role B result 1 is approved');
select is((select outcome from private.reject_reviewed_candidate(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(32), :'run_b'::uuid, :'b2'::uuid, :'cb2'::uuid, :'pb2'::uuid, pg_temp.tid(53), 0, 'pending',
  pg_temp.tid(84), pg_catalog.gen_random_uuid(), 'custom', null, null, null, null,
  'Zephyr second reason')), 'rejected', 'Role B result 2 is rejected');
select is((select outcome from private.approve_reviewed_candidate(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(33), :'run_c'::uuid, :'c1'::uuid, :'cc1'::uuid, :'pc1'::uuid, pg_temp.tid(58), 0, 'pending',
  pg_temp.tid(85), pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'approved', 'Role C result 1 is approved in another company');
set local role provena_migrator;

-- The doors stamp one transaction time on every decision, so spread them to
-- make the order and the p_since bound observable: a1, a2, b1, b2, c1 in turn.
-- Review actions are immutable history, so this rolled-back suite lifts the
-- guard for the one update, as suite 141 does for prompt versions.
alter table app.review_actions disable trigger review_actions_immutable;
update app.review_actions as review set occurred_at = pg_catalog.now() - spread.age
from (values (:'a1'::uuid, interval '5 days'), (:'a2'::uuid, interval '4 days'),
  (:'b1'::uuid, interval '3 days'), (:'b2'::uuid, interval '2 days'),
  (:'c1'::uuid, interval '1 day')) as spread(result_id, age)
where review.sourcing_run_result_id = spread.result_id and review.action in ('approve', 'reject');
alter table app.review_actions enable trigger review_actions_immutable;

-- A judge run for result a1's evaluation, on an existing prompt version.
select id as prompt_version_id from app.ai_prompt_versions order by created_at, id limit 1 \gset
insert into app.ai_runs(id, capability, prompt_version_id, provider, model, status, idempotency_key,
  input_manifest_json, started_at, completed_at) values
  (pg_temp.tid(60), 'sourcing_judgement', :'prompt_version_id'::uuid, 'openai', 'zephyr-model', 'succeeded',
   'lineage-judge-a1', '{}', pg_catalog.now(), pg_catalog.now());
-- Evaluations are immutable history; this rolled-back suite turns a1's into a
-- judgement evaluation, which is what carries a judge run.
alter table app.candidate_evaluations disable trigger candidate_evaluations_immutable;
update app.candidate_evaluations set evaluation_kind = 'judgement', ai_run_id = pg_temp.tid(60), score = 80,
  tier = 1, ranking_reason = 'Zephyr ranking reason', checklist_evidence_json = null
where sourcing_run_result_id = :'a1'::uuid;
alter table app.candidate_evaluations enable trigger candidate_evaluations_immutable;
select id as a1_evaluation_id from app.candidate_evaluations where sourcing_run_result_id = :'a1'::uuid \gset

-- Downstream of result a1. Publication is a campaign membership's fact, so
-- the state chain starts from a published membership.
select person_id as a1_person_id from app.candidacies where id = :'ca1'::uuid \gset
insert into app.campaigns(id, company_id, role_id, created_by_member_id)
values (pg_temp.tid(75), pg_temp.tid(21), pg_temp.tid(31), pg_temp.tid(11));
insert into app.campaign_versions(id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash)
values (pg_temp.tid(76), pg_temp.tid(75), pg_temp.tid(21), 1, 1, pg_temp.tid(11), 'cpl_edited',
  pg_catalog.repeat('c', 64));
insert into app.campaign_steps(campaign_version_id, position, day_offset, subject_template, body_template,
  template_variables_json)
values (pg_temp.tid(76), 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]');
update app.campaigns set current_version_id = pg_temp.tid(76) where id = pg_temp.tid(75);
insert into app.contact_methods(id, person_id, classification, value, normalized_value, verification_status,
  verified_at, first_seen_at, last_seen_at)
values (pg_temp.tid(77), :'a1_person_id'::uuid, 'personal', 'lineage-zephyr-person@example.test',
  private.normalize_email('lineage-zephyr-person@example.test'), 'verified',
  pg_catalog.now() - interval '2 hours', pg_catalog.now() - interval '3 hours', pg_catalog.now() - interval '2 hours');
insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id, published_by_member_id,
  idempotency_key, confirmed_at, request_hash)
values (pg_temp.tid(78), pg_temp.tid(75), pg_temp.tid(76), pg_temp.tid(11), 'lineage-publication',
  pg_catalog.now() - interval '2 hours', private.campaign_publication_request_hash(array[:'ca1'::uuid]));
insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
  role_id, person_id, status, published_at, selected_contact_method_id)
values (pg_temp.tid(79), pg_temp.tid(75), pg_temp.tid(76), pg_temp.tid(78), :'ca1'::uuid, pg_temp.tid(31),
  :'a1_person_id'::uuid, 'email_eligible', pg_catalog.now() - interval '2 hours', pg_temp.tid(77));

create function pg_temp.walk(p_candidacy uuid) returns text[]
language plpgsql as $fn$
declare
  state_name text;
  outcomes text[] := '{}';
begin
  foreach state_name in array array['published', 'replied', 'submitted', 'client_approved', 'introduced', 'scheduled']
  loop
    outcomes := outcomes || (
      select transition.outcome
      from private.transition_candidate(p_candidacy, state_name::app.candidate_pipeline_state, 'member',
        pg_temp.tid(11), null, null, null,
        case when state_name = 'published' then 'campaign_membership' else 'lineage_fixture' end,
        case when state_name = 'published' then pg_temp.tid(79) else pg_catalog.gen_random_uuid() end,
        'Zephyr transition reason', null, pg_catalog.now(), null, null, null) as transition);
  end loop;
  return outcomes;
end
$fn$;
select pg_temp.walk(:'ca1'::uuid) as chain_outcomes \gset

-- Two replies: the newer one carries the label the lineage must report.
insert into app.provider_connections(id, provider, scope_type, scope_key, display_name, status,
  connected_at, config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(61), 'instantly', 'global', 'global', 'Zephyr sending', 'connected', pg_catalog.now(),
  '{}', '{}', null, pg_temp.tid(11));
insert into app.conversations(id, company_id, role_id, candidacy_id, channel, provider_connection_id, status)
values (pg_temp.tid(62), pg_temp.tid(21), pg_temp.tid(31), :'ca1'::uuid, 'email', pg_temp.tid(61), 'open');
insert into app.messages(id, conversation_id, company_id, role_id, candidacy_id, person_id, channel, direction,
  sender_actor_kind, sender_person_id, subject, body_text, provider_connection_id, delivery_status, occurred_at)
values
  (pg_temp.tid(63), pg_temp.tid(62), pg_temp.tid(21), pg_temp.tid(31), :'ca1'::uuid, :'a1_person_id'::uuid,
   'email', 'inbound', 'person', :'a1_person_id'::uuid, 'Zephyr subject',
   'Zephyr first reply, call +1 415 555 0199 or zephyr.canary@example.test', pg_temp.tid(61), 'received',
   pg_catalog.now() - interval '2 days'),
  (pg_temp.tid(64), pg_temp.tid(62), pg_temp.tid(21), pg_temp.tid(31), :'ca1'::uuid, :'a1_person_id'::uuid,
   'email', 'inbound', 'person', :'a1_person_id'::uuid, 'Zephyr subject',
   'Zephyr second reply, https://www.linkedin.com/in/zephyr-canary', pg_temp.tid(61), 'received',
   pg_catalog.now() - interval '1 day');
insert into app.replies(message_id, match_status, predicted_label, current_label, current_label_source,
  triage_status, received_at, last_activity_at, address_differs, classification_state)
values
  (pg_temp.tid(63), 'matched', 'not_interested', 'not_interested', 'member', 'open',
   pg_catalog.now() - interval '2 days', pg_catalog.now() - interval '2 days', false, 'labelled'),
  (pg_temp.tid(64), 'manually_matched', 'interested', 'interested', 'member', 'open',
   pg_catalog.now() - interval '1 day', pg_catalog.now() - interval '1 day', false, 'labelled');
insert into app.reply_label_events(id, reply_message_id, from_label, to_label, source, ai_run_id, member_id,
  reason, occurred_at)
values
  (pg_temp.tid(65), pg_temp.tid(64), null, 'interested', 'ai', pg_temp.tid(60), null, null,
   pg_catalog.now() - interval '1 day'),
  (pg_temp.tid(66), pg_temp.tid(64), 'interested', 'interested', 'member', null, pg_temp.tid(11),
   'Zephyr label reason', pg_catalog.now() - interval '20 hours'),
  (pg_temp.tid(67), pg_temp.tid(63), null, 'not_interested', 'member', null, pg_temp.tid(11), null,
   pg_catalog.now() - interval '2 days');

-- Two attempts; the lineage reports the latest, its bypass decision and the
-- newest of two corrections.
insert into app.submissions(id, candidacy_id, attempt_number, role_id, company_id, review_mode,
  role_brain_version_id, status, note_text, submitted_by_member_id, post_requested_at, decided_at)
values
  (pg_temp.tid(68), :'ca1'::uuid, 1, pg_temp.tid(31), pg_temp.tid(21), 'required', pg_temp.tid(46),
   'post_failed', 'Zephyr first attempt note', pg_temp.tid(11), pg_catalog.now() - interval '20 hours', null),
  (pg_temp.tid(69), :'ca1'::uuid, 2, pg_temp.tid(31), pg_temp.tid(21), 'bypassed', pg_temp.tid(46),
   'bypassed', 'Zephyr second attempt note', pg_temp.tid(11), pg_catalog.now() - interval '10 hours',
   pg_catalog.now() - interval '10 hours');
insert into app.submission_decisions(id, submission_id, decision, decision_source, note_text, actor_kind,
  occurred_at)
values (pg_temp.tid(70), pg_temp.tid(69), 'bypass', 'system_bypass', 'Zephyr decision note', 'system',
  pg_catalog.now() - interval '10 hours');
insert into app.submission_decision_corrections(id, submission_id, original_decision_id, role_id, company_id,
  decision, note_text, actor_member_id, submission_lock_version, idempotency_key, request_hash, correlation_id)
values
  (pg_temp.tid(71), pg_temp.tid(69), pg_temp.tid(70), pg_temp.tid(31), pg_temp.tid(21), 'approve',
   'Zephyr first correction', pg_temp.tid(11), 1, pg_temp.tid(91), pg_catalog.repeat('a', 64), pg_temp.tid(92)),
  (pg_temp.tid(72), pg_temp.tid(69), pg_temp.tid(70), pg_temp.tid(31), pg_temp.tid(21), 'pass',
   'Zephyr second correction', pg_temp.tid(11), 2, pg_temp.tid(93), pg_catalog.repeat('b', 64), pg_temp.tid(94));

-- Feedback on the Candidacy besides the rejection door's own event.
insert into app.feedback_events(id, company_id, role_id, candidacy_id, kind, reason_text, actor_kind,
  actor_member_id, actor_person_id, occurred_at, source_type, source_id)
values
  (pg_temp.tid(73), pg_temp.tid(21), pg_temp.tid(31), :'ca1'::uuid, 'manual_note', 'Zephyr note',
   'member', pg_temp.tid(11), null, pg_catalog.now() - interval '3 days', 'fixture', pg_temp.tid(95)),
  (pg_temp.tid(74), pg_temp.tid(21), pg_temp.tid(31), :'ca1'::uuid, 'candidate_not_interested',
   'Zephyr declined', 'person', null, :'a1_person_id'::uuid, pg_catalog.now() - interval '2 days',
   'fixture', pg_temp.tid(96));

select is(:'chain_outcomes'::text, '{transitioned,transitioned,transitioned,transitioned,transitioned,transitioned}', 'the fixture walks the Candidacy to scheduled');

-- ---------------------------------------------------------------------------
-- Reads, as the worker runtime. Each page is captured as json so the
-- assertions can run as the owner role, which can read the tables.
-- ---------------------------------------------------------------------------
set local role provena_worker;
select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality) as lin_a
from private.load_candidate_decision_lineage(pg_temp.tid(31), null, null, 500, null) with ordinality as l \gset
select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality) as lin_b
from private.load_candidate_decision_lineage(pg_temp.tid(32), null, null, 500, null) with ordinality as l \gset
select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality) as lin_company_a
from private.load_candidate_decision_lineage(null, pg_temp.tid(21), null, 500, null) with ordinality as l \gset
select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality) as lin_company_b
from private.load_candidate_decision_lineage(null, pg_temp.tid(22), null, 500, null) with ordinality as l \gset
select pg_catalog.count(*) as lin_unknown_role
from private.load_candidate_decision_lineage(pg_catalog.gen_random_uuid(), null, null, 10, null) \gset
select pg_catalog.count(*) as lin_unknown_company
from private.load_candidate_decision_lineage(null, pg_catalog.gen_random_uuid(), null, 10, null) \gset
select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality) as lin_since
from private.load_candidate_decision_lineage(null, pg_temp.tid(21), pg_catalog.now() - interval '4 days 12 hours',
  500, null) with ordinality as l \gset
select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality) as lin_page_1
from private.load_candidate_decision_lineage(null, pg_temp.tid(21), null, 1, null) with ordinality as l \gset
select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality) as lin_page_2
from private.load_candidate_decision_lineage(null, pg_temp.tid(21), null, 2,
  (:'lin_page_1'::jsonb -> 0 ->> 'review_action_id')::uuid) with ordinality as l \gset
select pg_catalog.count(*) as lin_past_end
from private.load_candidate_decision_lineage(null, pg_temp.tid(21), null, 10,
  (:'lin_company_a'::jsonb -> 3 ->> 'review_action_id')::uuid) \gset

select throws_ok($$select * from private.load_candidate_decision_lineage(null, null, null, 10, null)$$,
  '22023', 'Invalid candidate decision lineage page.', 'a page names a Role or a Company');
select throws_ok(format($$select * from private.load_candidate_decision_lineage(%L, %L, null, 10, null)$$,
  pg_temp.tid(31), pg_temp.tid(21)),
  '22023', 'Invalid candidate decision lineage page.', 'a page cannot name both a Role and a Company');
select throws_ok(format($$select * from private.load_candidate_decision_lineage(%L, null, null, 0, null)$$, pg_temp.tid(31)),
  '22023', 'Invalid candidate decision lineage page.', 'a page of zero rows is refused');
select throws_ok(format($$select * from private.load_candidate_decision_lineage(%L, null, null, 501, null)$$, pg_temp.tid(31)),
  '22023', 'Invalid candidate decision lineage page.', 'a page over 500 rows is refused');
select throws_ok(format($$select * from private.load_candidate_decision_lineage(%L, null, null, null, null)$$, pg_temp.tid(31)),
  '22023', 'Invalid candidate decision lineage page.', 'a page without a limit is refused');
select throws_ok(format($$select * from private.load_candidate_decision_lineage(%L, null, null, 10, %L)$$,
  pg_temp.tid(31), pg_catalog.gen_random_uuid()),
  '22023', 'Invalid candidate decision lineage page.', 'an unknown cursor is refused');
set local role provena_web;
select throws_ok(format($$select * from private.load_candidate_decision_lineage(%L, null, null, 10, null)$$, pg_temp.tid(31)),
  '42501', null, 'the web runtime cannot call the lineage');
set local role provena_migrator;
select throws_ok(format($$select * from private.load_candidate_decision_lineage(%L, null, null, 10, %L)$$,
  pg_temp.tid(31), (select review.id from app.review_actions as review where review.action = 'skip' limit 1)),
  '22023', 'Invalid candidate decision lineage page.', 'a stored skip is not a cursor');

-- ---------------------------------------------------------------------------
-- Scope, order and one row per decision
-- ---------------------------------------------------------------------------
select is((select pg_catalog.array_agg(row_value ->> 'sourcing_run_result_id' order by ordinality)
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)),
  array[:'a1', :'a2'], 'a Role page holds its two decisions in decision order');
select is((select pg_catalog.array_agg(row_value ->> 'action' order by ordinality)
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)),
  array['approve', 'reject'], 'a Role page holds the Approve and the Reject');
select is((select pg_catalog.array_agg(row_value ->> 'sourcing_run_result_id' order by ordinality)
  from pg_catalog.jsonb_array_elements(:'lin_b'::jsonb) with ordinality as page(row_value, ordinality)),
  array[:'b1', :'b2'], 'a second Role of the same Company has its own page');
select is((select pg_catalog.array_agg(row_value ->> 'sourcing_run_result_id' order by ordinality)
  from pg_catalog.jsonb_array_elements(:'lin_company_a'::jsonb) with ordinality as page(row_value, ordinality)),
  array[:'a1', :'a2', :'b1', :'b2'], 'a Company page holds every Role of the Company in decision order');
select is((select pg_catalog.array_agg(row_value ->> 'sourcing_run_result_id' order by ordinality)
  from pg_catalog.jsonb_array_elements(:'lin_company_b'::jsonb) with ordinality as page(row_value, ordinality)),
  array[:'c1'], 'another Company sees only its own decision');
select is(:'lin_unknown_role'::integer, 0, 'an unknown Role returns no rows');
select is(:'lin_unknown_company'::integer, 0, 'an unknown Company returns no rows');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(:'lin_company_a'::jsonb) as page(row_value)
  where row_value ->> 'sourcing_run_result_id' = :'a3'), 0,
  'a result with only a stored skip has no row');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(:'lin_company_a'::jsonb) as page(row_value)
  where row_value ->> 'sourcing_run_result_id' = :'a1'), 1,
  'a result with a skip, an approval, two attempts, two replies and two corrections has one row');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(:'lin_company_a'::jsonb) as page(row_value)),
  (select pg_catalog.count(*)::integer from app.review_actions as review
   join app.sourcing_run_results as result on result.id = review.sourcing_run_result_id
   join app.roles as role_row on role_row.id = result.role_id
   where role_row.company_id = pg_temp.tid(21) and review.action in ('approve', 'reject')),
  'a Company page has exactly one row per terminal decision');
select is((select pg_catalog.array_agg(row_value ->> 'sourcing_run_result_id' order by ordinality)
  from pg_catalog.jsonb_array_elements(:'lin_since'::jsonb) with ordinality as page(row_value, ordinality)),
  array[:'a2', :'b1', :'b2'], 'p_since keeps decisions at or after the bound');
select is((select pg_catalog.array_agg(row_value ->> 'sourcing_run_result_id')
  from pg_catalog.jsonb_array_elements(:'lin_page_1'::jsonb) as page(row_value)),
  array[:'a1'], 'the first keyset page holds the oldest decision');
select is((select pg_catalog.array_agg(row_value ->> 'sourcing_run_result_id' order by ordinality)
  from pg_catalog.jsonb_array_elements(:'lin_page_2'::jsonb) with ordinality as page(row_value, ordinality)),
  array[:'a2', :'b1'], 'the cursor resumes after the row it names');
select is(:'lin_past_end'::integer, 0, 'a cursor on the last row returns no rows');
select is((select pg_catalog.bool_and((select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(row_value)) = 37)
  from pg_catalog.jsonb_array_elements(:'lin_company_a'::jsonb) as page(row_value)),
  true, 'every row carries all 37 keys, a missing link as an explicit null');

-- ---------------------------------------------------------------------------
-- The joins, on the approved row (a1) and the rejected row (a2)
-- ---------------------------------------------------------------------------
select is((select pg_catalog.jsonb_build_array(row_value ->> 'review_action_id', row_value ->> 'action',
    row_value ->> 'actor_member_id', row_value ->> 'decision_feedback_event_id', row_value ->> 'bulk_operation_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  (select pg_catalog.jsonb_build_array(review.id::text, 'approve', review.actor_member_id::text,
      (select feedback.id::text from app.feedback_events as feedback
       where feedback.candidacy_id = :'ca1'::uuid and feedback.kind = 'cpl_approval'), null)
   from app.review_actions as review where review.sourcing_run_result_id = :'a1'::uuid and review.action = 'approve'),
  'the Approve row names its review action, actor and approval feedback event');
select is((select (row_value ->> 'decided_at')::timestamptz
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  (select review.occurred_at from app.review_actions as review
   where review.sourcing_run_result_id = :'a1'::uuid and review.action = 'approve'),
  'the Approve row carries the decision time');
select is((select pg_catalog.jsonb_build_array(row_value ->> 'sourcing_run_result_id', row_value ->> 'candidacy_id',
    row_value ->> 'role_id', row_value ->> 'company_id', row_value ->> 'person_id',
    row_value ->> 'profile_snapshot_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  (select pg_catalog.jsonb_build_array(result.id::text, result.candidacy_id::text, result.role_id::text,
      pg_temp.tid(21)::text, result.person_id::text, result.profile_snapshot_id::text)
   from app.sourcing_run_results as result where result.id = :'a1'::uuid),
  'the row names its result, Candidacy, Role, Company, Person and profile snapshot');
select is((select pg_catalog.jsonb_build_array(row_value ->> 'sourcing_run_id', row_value ->> 'run_parent_run_id',
    row_value ->> 'run_lineage_root_run_id', row_value ->> 'strategy_id', row_value ->> 'strategy_version_id',
    row_value ->> 'strategy_version_ai_run_id', row_value ->> 'strategy_role_brain_version_id',
    row_value ->> 'strategy_company_brain_version_id', row_value ->> 'run_role_brain_version_id',
    row_value ->> 'run_company_brain_version_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  (select pg_catalog.jsonb_build_array(run.id::text, run.parent_run_id::text, run.lineage_root_run_id::text,
      run.strategy_id::text, version.id::text, version.ai_run_id::text, version.role_brain_version_id::text,
      version.company_brain_version_id::text, run.role_brain_version_id::text, run.company_brain_version_id::text)
   from app.sourcing_runs as run
   join app.strategy_versions as version on version.id = run.strategy_version_id
   where run.id = :'run_a'::uuid),
  'the row follows the run to its strategy version and the Role and Company Brain versions');
select is((select pg_catalog.jsonb_build_array(row_value ->> 'strategy_id', row_value ->> 'strategy_version_id',
    row_value ->> 'strategy_role_brain_version_id', row_value ->> 'run_role_brain_version_id',
    row_value ->> 'strategy_company_brain_version_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  pg_catalog.jsonb_build_array(pg_temp.tid(47)::text, pg_temp.tid(48)::text, pg_temp.tid(46)::text,
    pg_temp.tid(46)::text, null),
  'the Brain versions are the fixture ones, and the absent Company Brain is an explicit null');
select is((select pg_catalog.jsonb_build_array(row_value ->> 'candidate_evaluation_id', row_value ->> 'judge_ai_run_id',
    row_value ->> 'judge_prompt_version_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  pg_catalog.jsonb_build_array(:'a1_evaluation_id', pg_temp.tid(60)::text, :'prompt_version_id'),
  'the row names the judged evaluation, its run and the prompt version');
select is((select pg_catalog.jsonb_build_array(row_value ->> 'candidacy_state', row_value ->> 'candidacy_state_event_id',
    row_value ->> 'post_intro_state', row_value ->> 'post_intro_state_event_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  (select pg_catalog.jsonb_build_array('scheduled', candidacy.current_state_event_id::text, 'scheduled',
      candidacy.current_state_event_id::text)
   from app.candidacies as candidacy where candidacy.id = :'ca1'::uuid),
  'the row reports the latest Candidacy state and the post-intro stage with their events');
select is((select pg_catalog.jsonb_build_array(row_value ->> 'submission_id', row_value ->> 'submission_decision_id',
    row_value ->> 'submission_decision_correction_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  pg_catalog.jsonb_build_array(pg_temp.tid(69)::text, pg_temp.tid(70)::text, pg_temp.tid(72)::text),
  'the row reports the latest submission attempt, its decision and its newest correction');
select is((select pg_catalog.jsonb_build_array(row_value ->> 'reply_message_id', row_value ->> 'reply_label',
    row_value ->> 'reply_label_source', row_value ->> 'reply_label_event_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  pg_catalog.jsonb_build_array(pg_temp.tid(64)::text, 'interested', 'member', pg_temp.tid(66)::text),
  'the row reports the newest reply, a manual match, with its label, source and latest label event');
select is((select row_value -> 'feedback_kinds'
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  '["manual_note", "candidate_not_interested", "cpl_approval"]'::jsonb,
  'the row lists the Candidacy feedback kinds in time order');

select is((select pg_catalog.jsonb_build_array(row_value ->> 'action', row_value ->> 'decision_feedback_event_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 2),
  (select pg_catalog.jsonb_build_array('reject', feedback.id::text)
   from app.feedback_events as feedback where feedback.candidacy_id = :'ca2'::uuid and feedback.kind = 'cpl_rejection'),
  'the Reject row names the feedback event the door saved');
select is((select pg_catalog.jsonb_build_array(row_value ->> 'candidacy_state', row_value ->> 'candidate_evaluation_id',
    row_value ->> 'judge_ai_run_id', row_value ->> 'judge_prompt_version_id',
    row_value ->> 'submission_id', row_value ->> 'submission_decision_id',
    row_value ->> 'submission_decision_correction_id', row_value ->> 'reply_message_id',
    row_value ->> 'reply_label', row_value ->> 'reply_label_source', row_value ->> 'reply_label_event_id',
    row_value ->> 'post_intro_state', row_value ->> 'post_intro_state_event_id')
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 2),
  pg_catalog.jsonb_build_array('cpl_rejected', (select evaluation.id::text from app.candidate_evaluations as evaluation
      where evaluation.sourcing_run_result_id = :'a2'::uuid),
    null, null, null, null, null, null, null, null, null, null, null),
  'a rejected, unjudged result has its evaluation and every downstream link as an explicit null');
select is((select row_value -> 'feedback_kinds'
  from pg_catalog.jsonb_array_elements(:'lin_a'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 2),
  '["cpl_rejection"]'::jsonb, 'the Reject row lists its rejection as the only feedback');
select is((select row_value -> 'feedback_kinds'
  from pg_catalog.jsonb_array_elements(:'lin_b'::jsonb) with ordinality as page(row_value, ordinality)
  where ordinality = 1),
  '["cpl_approval"]'::jsonb, 'a decision with no other feedback lists only its own approval');

-- ---------------------------------------------------------------------------
-- Personal-data canary
-- ---------------------------------------------------------------------------
select ok((select pg_catalog.count(*) from app.messages where body_text ~* 'zephyr') = 2
  and (select pg_catalog.count(*) from app.people where full_name ~* 'zephyr') > 0
  and (select pg_catalog.count(*) from app.feedback_events where reason_text ~* 'zephyr') >= 3
  and (select pg_catalog.count(*) from app.submissions where note_text ~* 'zephyr') = 2
  and (select pg_catalog.count(*) from app.reply_label_events where reason ~* 'zephyr') = 1
  and (select pg_catalog.count(*) from app.candidate_state_events where reason ~* 'zephyr') > 0,
  'the canary text is stored in every free-text field the chain passes through');
select ok((select pg_catalog.string_agg(row_value::text, ' ')
  from pg_catalog.jsonb_array_elements(:'lin_company_a'::jsonb || :'lin_company_b'::jsonb) as page(row_value)) !~* 'zephyr|canary',
  'no seeded name, message, note or reason reaches the lineage');
select ok((select pg_catalog.regexp_replace(pg_catalog.string_agg(row_value::text, ' '),
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.+-]+', '', 'g')
  from pg_catalog.jsonb_array_elements(:'lin_company_a'::jsonb || :'lin_company_b'::jsonb) as page(row_value))
    !~* '@|https?:|www\.|linkedin|xox[a-z]-|[+(]?[0-9][0-9 ().-]{8,}[0-9]',
  'no email, link, Slack token or phone number reaches the lineage');
select ok('Zephyr first reply, call +1 415 555 0199 or zephyr.canary@example.test'
    ~* '@|zephyr|[+(]?[0-9][0-9 ().-]{8,}[0-9]',
  'the canary pattern matches the seeded message, so a pass is not vacuous');

select * from finish();
rollback;
