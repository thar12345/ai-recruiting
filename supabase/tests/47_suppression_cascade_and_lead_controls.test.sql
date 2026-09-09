-- SND-10/M11: Company-scoped suppression cascade, the worker-callable command,
-- enrollment control transitions and orthogonal holds.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- One assertion per statement, deliberately: a set-returning assertion counts
-- once to the runner and N times to a call-counting shim, and this suite's
-- declared plan must not depend on which rule the reader applies.
--
-- The negative claims here are the point of the suite. "A stop does not
-- complete from absent sends" and "clearing one hold never clears another" are
-- both satisfied by a database that does nothing at all, so each is paired with
-- a positive control that must pass for the same fixture -- otherwise the
-- assertion proves only that the code path was never reached.
begin;
select plan(166);
grant provena_web, provena_worker to postgres with inherit false, set true;

select is(
  (select constraint_row.condeferrable and constraint_row.condeferred
   from pg_catalog.pg_constraint as constraint_row
   where constraint_row.conname = 'campaigns_client_reviewed_version_fkey'
     and constraint_row.connamespace = 'app'::pg_catalog.regnamespace),
  true,
  'the client-review version edge is deferred so campaign/version cycles restore transactionally');

select is(
  (select constraint_row.condeferrable and constraint_row.condeferred
   from pg_catalog.pg_constraint as constraint_row
   where constraint_row.conname =
       'provider_campaign_control_requests_provider_campaign_id_fkey'
     and constraint_row.connamespace = 'app'::pg_catalog.regnamespace),
  true,
  'provider campaign control intent restores before its parent in one deferred transaction');

create function pg_temp.m11(n integer) returns uuid language sql immutable as $fn$
  select ('47000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

create function pg_temp.m11_snapshot() returns jsonb language sql immutable as $fn$
  select '{
    "schemaVersion": 1,
    "readiness": {"minimumWarmupHours": 336, "minimumHealthScore": 80, "inboxDailySendCap": 30},
    "dayPolicy": {"dailyCap": 30, "rampStart": 10, "rampIncrement": 4, "rampRestartDays": 7,
      "timeZone": "America/Chicago", "weekdays": [1,2,3,4,5],
      "windowStartMinute": 480, "windowEndMinute": 960},
    "releaseIntervalMinutes": 30, "bounceRateHalt": 0.02,
    "complaintRateHalt": 0.001, "rateMinimumSends": 50
  }'::jsonb;
$fn$;

insert into auth.users(id) values (pg_temp.m11(1));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.m11(11), pg_temp.m11(1), 'm11-cpl@example.test', 'Synthetic M11 CPL');

-- Two Companies. The same Person is a candidate at both, which is the only
-- shape that can tell a Company-scoped cascade from a Person-wide one: before
-- M11 this body updated every enrollment of a matched Person anywhere.
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.m11(21), 'M11 Company A', 'm11-company-a', 'UTC', pg_temp.m11(11)),
  (pg_temp.m11(22), 'M11 Company B', 'm11-company-b', 'UTC', pg_temp.m11(11));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.m11(31), pg_temp.m11(21), 'M11 Role A', 'active', 'UTC', pg_temp.m11(11)),
  (pg_temp.m11(32), pg_temp.m11(22), 'M11 Role B', 'active', 'UTC', pg_temp.m11(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, display_name,
    status, config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.m11(41), 'instantly', 'global', 'global', 'Synthetic Instantly', 'connected',
    '{}', '{}', now(), pg_temp.m11(11)),
  (pg_temp.m11(42), 'heyreach', 'global', 'global', 'Synthetic HeyReach', 'connected',
    '{}', '{}', now(), pg_temp.m11(11));
insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at) values
  (pg_temp.m11(301), pg_temp.m11(41), 'campaign', 'provider_campaign',
    pg_temp.m11(91), 'm11-provider-campaign-a', '{}', now()),
  (pg_temp.m11(302), pg_temp.m11(41), 'campaign', 'provider_campaign',
    pg_temp.m11(92), 'm11-provider-campaign-b', '{}', now());
insert into app.sending_domains(id, company_id, role_id, domain_name, status, ordered_at,
    provisioning_started_at, created_by_member_id) values
  (pg_temp.m11(51), pg_temp.m11(21), pg_temp.m11(31), 'm11-a.example'::extensions.citext,
    'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.m11(11)),
  (pg_temp.m11(52), pg_temp.m11(22), pg_temp.m11(32), 'm11-b.example'::extensions.citext,
    'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.m11(11));
insert into app.sending_inboxes(id, sending_domain_id, company_id, local_part, email,
    first_name, last_name, title, warmup_status, warmup_enabled, warmup_started_at,
    warmup_health_score, provider_connection_id) values
  (pg_temp.m11(61), pg_temp.m11(51), pg_temp.m11(21), 'sam',
    'sam@m11-a.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent',
    'ready', true, now() - interval '500 hours', 99, pg_temp.m11(41)),
  (pg_temp.m11(62), pg_temp.m11(52), pg_temp.m11(22), 'sam',
    'sam@m11-b.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent',
    'ready', true, now() - interval '500 hours', 99, pg_temp.m11(41));
insert into app.campaigns(id, company_id, role_id, created_by_member_id) values
  (pg_temp.m11(71), pg_temp.m11(21), pg_temp.m11(31), pg_temp.m11(11)),
  (pg_temp.m11(72), pg_temp.m11(22), pg_temp.m11(32), pg_temp.m11(11));
insert into app.campaign_versions(id, campaign_id, company_id, version_number,
    schema_version, created_by_member_id, origin, content_hash) values
  (pg_temp.m11(81), pg_temp.m11(71), pg_temp.m11(21), 1, 1, pg_temp.m11(11),
    'cpl_edited', pg_catalog.repeat('a', 64)),
  (pg_temp.m11(82), pg_temp.m11(72), pg_temp.m11(22), 1, 1, pg_temp.m11(11),
    'cpl_edited', pg_catalog.repeat('b', 64));
update app.campaigns set current_version_id = pg_temp.m11(81) where id = pg_temp.m11(71);
update app.campaigns set current_version_id = pg_temp.m11(82) where id = pg_temp.m11(72);

-- Provider campaigns: one live at each Company, plus a retired one at Company A
-- on a second mailbox, and a campaign with no provider campaign at all.
insert into app.provider_campaigns(id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, launch_state, provider_mapping_id) values
  (pg_temp.m11(91), pg_temp.m11(71), pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(61),
    pg_temp.m11(41), 'queued', pg_temp.m11(301)),
  (pg_temp.m11(92), pg_temp.m11(72), pg_temp.m11(32), pg_temp.m11(22), pg_temp.m11(62),
    pg_temp.m11(41), 'queued', pg_temp.m11(302));

-- One Person, candidate and published member at both Companies.
insert into app.people(id, full_name) values
  (pg_temp.m11(101), 'Synthetic M11 Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.m11(111), pg_temp.m11(101), 'email', 'personal',
    'M11.Person@Example.Test'::extensions.citext,
    private.normalize_email('M11.Person@Example.Test')::extensions.citext,
    now(), now());

insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at) values
  (pg_temp.m11(121), pg_temp.m11(31), pg_temp.m11(101), pg_temp.m11(131), now()),
  (pg_temp.m11(122), pg_temp.m11(32), pg_temp.m11(101), pg_temp.m11(132), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.m11(131), pg_temp.m11(121), 1, pg_temp.m11(31), pg_temp.m11(21),
    'surfaced', 'system', 'manual', now()),
  (pg_temp.m11(132), pg_temp.m11(122), 1, pg_temp.m11(32), pg_temp.m11(22),
    'surfaced', 'system', 'manual', now());

insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id,
    published_by_member_id, idempotency_key, confirmed_at, request_hash) values
  (pg_temp.m11(141), pg_temp.m11(71), pg_temp.m11(81), pg_temp.m11(11),
    'm11-batch-a', now(), pg_catalog.repeat('c', 64)),
  (pg_temp.m11(142), pg_temp.m11(72), pg_temp.m11(82), pg_temp.m11(11),
    'm11-batch-b', now(), pg_catalog.repeat('d', 64));
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status) values
  (pg_temp.m11(151), pg_temp.m11(71), pg_temp.m11(81), pg_temp.m11(141),
    pg_temp.m11(121), pg_temp.m11(31), pg_temp.m11(101), now(), 'enrolled'),
  (pg_temp.m11(152), pg_temp.m11(72), pg_temp.m11(82), pg_temp.m11(142),
    pg_temp.m11(122), pg_temp.m11(32), pg_temp.m11(101), now(), 'enrolled');

-- Three enrollments: an email one at each Company, and a LinkedIn one at
-- Company A. The LinkedIn row has no mailbox by M10's channel check and so no
-- provider campaign to scope a stop to.
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    idempotency_key, company_id, sending_inbox_id) values
  (pg_temp.m11(161), pg_temp.m11(151), pg_temp.m11(81), pg_temp.m11(121), pg_temp.m11(101),
    'email', pg_temp.m11(111), 'active', pg_temp.m11(41), 'm11-enr-a', pg_temp.m11(21),
    pg_temp.m11(61)),
  (pg_temp.m11(162), pg_temp.m11(152), pg_temp.m11(82), pg_temp.m11(122), pg_temp.m11(101),
    'email', pg_temp.m11(111), 'active', pg_temp.m11(41), 'm11-enr-b', pg_temp.m11(22),
    pg_temp.m11(62));

create temporary table m11_results(name text primary key, value jsonb) on commit drop;
grant select, insert, update on m11_results to provena_web, provena_worker;

-- ---------------------------------------------------------------------------
-- Privileges. `apply_company_suppression` is REPLACED rather than dropped, so
-- its grants must survive untouched; an accidental drop/create would silently
-- widen or remove access, which is asserted here rather than assumed.
-- ---------------------------------------------------------------------------

select ok(
  pg_catalog.has_function_privilege('provena_web',
    'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)',
    'EXECUTE'),
  'replacing apply_company_suppression preserves the web grant it already had');
select ok(
  not pg_catalog.has_function_privilege('provena_worker',
    'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)',
    'EXECUTE'),
  'replacing apply_company_suppression does not widen it to the worker');
select ok(
  not pg_catalog.has_function_privilege('authenticated',
    'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)',
    'EXECUTE'),
  'the Member suppression command stays unreachable from authenticated');
select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.apply_triggered_company_suppression(uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,uuid)',
    'EXECUTE'),
  'the triggered command is executable by the worker');
select ok(
  not pg_catalog.has_function_privilege('provena_worker',
    'private.claim_enrollment_control_transition(uuid,text,uuid,integer)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.mark_enrollment_control_dispatched(uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.claim_enrollment_control_request(uuid,text,uuid,uuid,integer)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.mark_enrollment_control_request_dispatched(uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.record_enrollment_stopped(uuid,uuid,bigint,jsonb)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.list_enrollment_control_recovery(integer)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.list_enrollment_control_operator_attention(integer)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.claim_enrollment_control_request(uuid,text,uuid,uuid,integer)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.list_enrollment_control_operator_attention(integer)', 'EXECUTE'),
  'only the ordered claim, dispatch, and settlement capabilities reach the worker');
select ok(
  not pg_catalog.has_function_privilege('provena_web',
    'private.apply_triggered_company_suppression(uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,uuid)',
    'EXECUTE'),
  'the triggered command is NOT reachable from the web app');
select ok(
  not pg_catalog.has_function_privilege('provena_web',
    'private.cascade_company_suppression(uuid,uuid[],uuid,uuid,app.actor_kind,uuid,uuid,timestamptz)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.cascade_company_suppression(uuid,uuid[],uuid,uuid,app.actor_kind,uuid,uuid,timestamptz)',
    'EXECUTE'),
  'the shared cascade body is an internal helper granted to nobody');
select ok(
  (select relrowsecurity from pg_catalog.pg_class
    where oid = 'app.enrollment_control_transitions'::regclass)
  and (select relrowsecurity from pg_catalog.pg_class
    where oid = 'app.enrollment_holds'::regclass)
  and (select relrowsecurity from pg_catalog.pg_class
    where oid = 'app.triggered_suppression_applications'::regclass),
  'all three new stores enable row level security');
select ok(
  pg_catalog.has_table_privilege('provena_backup', 'app.enrollment_control_transitions', 'SELECT')
  and pg_catalog.has_table_privilege('provena_backup', 'app.enrollment_holds', 'SELECT')
  and pg_catalog.has_table_privilege('provena_backup',
    'app.triggered_suppression_applications', 'SELECT'),
  'backup can read all three new stores');
select ok(
  not pg_catalog.has_table_privilege('provena_web', 'app.enrollment_control_transitions', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_worker', 'app.enrollment_holds', 'INSERT'),
  'product callers receive no direct access to either new store');
select ok(
  exists(
    select 1
    from pg_catalog.pg_index as index_row
    join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
    join pg_catalog.pg_attribute as enrollment_column
      on enrollment_column.attrelid = index_row.indrelid
      and enrollment_column.attname = 'sequence_enrollment_id'
    where index_class.relnamespace = 'app'::regnamespace
      and index_class.relname = 'enrollment_control_transitions_open_key'
      and index_row.indisunique
      and index_row.indnkeyatts = 2
      and index_row.indkey[0] = enrollment_column.attnum
      and index_row.indkey[1] = 0
      and index_row.indexprs is not null
      and index_row.indpred is null
  ),
  'open-control uniqueness uses an expression key rather than scalar uniqueness');
select ok(
  not exists(
    select 1
    from pg_catalog.pg_index as index_row
    join pg_catalog.pg_attribute as enrollment_column
      on enrollment_column.attrelid = index_row.indrelid
      and enrollment_column.attname = 'sequence_enrollment_id'
    where index_row.indrelid = 'app.enrollment_control_transitions'::regclass
      and index_row.indisunique
      and index_row.indnkeyatts = 1
      and index_row.indkey[0] = enrollment_column.attnum
  ),
  'no scalar uniqueness projects enrollment history as one-to-one');
select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20260908040000' and minimum_runtime_revision = '20260908022000'),
  'M11 records its revision at the standing floor rather than below it');

-- ---------------------------------------------------------------------------
-- The reason vocabulary, which migration 8 and this function have never agreed
-- on. Both directions, because only asserting the accepted half would pass over
-- a function that accepts everything.
-- ---------------------------------------------------------------------------

set local role provena_web;
select is(
  (select outcome from private.apply_company_suppression(
    pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(21), 'Vocabulary probe', 'complaint',
    'manual',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', 'email', 'rawValue', 'Vocab.Probe@Example.Test',
      'normalizedValue', 'vocab.probe@example.test')),
    now(), pg_catalog.gen_random_uuid())),
  'created',
  'complaint is accepted, matching the column vocabulary migration 8 installed');

-- The important half: `unsubscribe` must come back as a NAMED OUTCOME. Before
-- M11 it passed this validation and died on the column check, which is a
-- private.* function raising where it contracts to return an outcome row. If
-- that regressed, this statement would error rather than fail.
select is(
  (select outcome from private.apply_company_suppression(
    pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(21), 'Vocabulary probe', 'unsubscribe',
    'manual',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', 'email', 'rawValue', 'Vocab.Probe2@Example.Test',
      'normalizedValue', 'vocab.probe2@example.test')),
    now(), pg_catalog.gen_random_uuid())),
  'invalid_request',
  'unsubscribe is refused as a named outcome, not as a raised exception');
select is(
  (select outcome from private.apply_company_suppression(
    pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(21), 'Vocabulary probe', 'bounce',
    'manual',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', 'email', 'rawValue', 'Vocab.Probe3@Example.Test',
      'normalizedValue', 'vocab.probe3@example.test')),
    now(), pg_catalog.gen_random_uuid())),
  'invalid_request',
  'bounce is refused too: a dead address is not a person objecting');
reset role;
set local role provena_migrator;

create temporary table m11_scope_replay(
  provider_campaign_id uuid not null,
  provider_mapping_id uuid not null,
  enrollment_id uuid not null,
  transition_id uuid not null,
  owner_token uuid not null,
  effect_token uuid not null
) on commit drop;
insert into m11_scope_replay
select pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid();
grant select on m11_scope_replay to provena_worker;

insert into app.provider_object_mappings(id, provider_connection_id, object_type,
    internal_type, internal_id, external_id, metadata_json, first_seen_at)
select provider_mapping_id, pg_temp.m11(41), 'campaign', 'provider_campaign',
  provider_campaign_id, 'm11-repaired-scope', '{}'::jsonb, now()
from m11_scope_replay;
insert into app.provider_campaigns(id, campaign_id, role_id, company_id,
    sending_inbox_id, provider_connection_id, launch_state, retired_at)
select provider_campaign_id, pg_temp.m11(71), pg_temp.m11(31), pg_temp.m11(21),
  pg_temp.m11(61), pg_temp.m11(41), 'queued', now() - interval '1 day'
from m11_scope_replay;
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    completed_at, idempotency_key, company_id, sending_inbox_id)
select enrollment_id, pg_temp.m11(151), pg_temp.m11(81), pg_temp.m11(121),
  pg_temp.m11(101), 'email', pg_temp.m11(111), 'stopped', pg_temp.m11(41), now(),
  'm11-scope-replay', pg_temp.m11(21), pg_temp.m11(61)
from m11_scope_replay;
insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind, actor_member_id, state)
select transition_id, enrollment_id, provider_campaign_id, pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(151), pg_temp.m11(101),
  pg_temp.m11(111), 'stop', 'manual', 1, 'stopped', pg_catalog.repeat('c', 64),
  'member', pg_temp.m11(11), 'pending'
from m11_scope_replay;
select private.append_enrollment_control_event(
  (select transition_id from m11_scope_replay), pg_catalog.gen_random_uuid());

set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    (select transition_id from m11_scope_replay), 'm11-scope-replay',
    (select owner_token from m11_scope_replay),
    (select effect_token from m11_scope_replay), 300)),
  'scope_unavailable', 'a missing provider mapping is classified without losing intent');
reset role;
set local role provena_migrator;
select is(
  (select recovery_reason || '/' || recovery_attempts::text
   from app.enrollment_control_transitions
   where id = (select transition_id from m11_scope_replay)),
  'scope_unavailable/1', 'transient scope failure persists its recovery evidence');
set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_recovery(100)
   where transition_id = (select transition_id from m11_scope_replay)),
  0, 'transient scope replay waits for its durable backoff');
reset role;
set local role provena_migrator;
update app.provider_campaigns
set provider_mapping_id = (select provider_mapping_id from m11_scope_replay)
where id = (select provider_campaign_id from m11_scope_replay);
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    (select transition_id from m11_scope_replay), 'm11-scope-replay',
    (select owner_token from m11_scope_replay),
    (select effect_token from m11_scope_replay), 300)),
  'claimed', 'event replay can claim transient scope work immediately after repair');
reset role;
set local role provena_migrator;
select is(
  (select recovery_reason from app.enrollment_control_transitions
   where id = (select transition_id from m11_scope_replay)),
  null, 'successful scope replay clears the transient classification');

-- ---------------------------------------------------------------------------
-- Company scope. This is the assertion M11 exists for, and the one most likely
-- to be true-but-not-load-bearing, so Company B's rows are read explicitly
-- rather than inferred from a count.
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into m11_results(name, value)
select 'suppress_a', pg_catalog.to_jsonb(result)
from private.apply_company_suppression(
  pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(21), 'Synthetic M11 Person',
  'not_interested', 'manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'kind', 'email', 'rawValue', 'M11.Person@Example.Test',
    'normalizedValue', 'm11.person@example.test')),
  now(), pg_temp.m11(202)) as result;
reset role;
set local role provena_migrator;

select is((select value ->> 'outcome' from m11_results where name = 'suppress_a'),
  'created', 'suppressing at Company A creates the suppression');
select is(
  (select status::text from app.campaign_memberships where id = pg_temp.m11(151)),
  'blocked', 'the Company A membership is blocked');
select is(
  (select blocked_reason from app.campaign_memberships where id = pg_temp.m11(151)),
  'suppressed', 'the Company A membership records the suppressed reason');
select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.m11(161)),
  'stopping', 'the Company A enrollment moves to stopping');

-- Company B, same Person, untouched. Read positively rather than as "no other
-- rows changed": a cascade that did nothing at all would satisfy that.
select is(
  (select status::text from app.campaign_memberships where id = pg_temp.m11(152)),
  'enrolled', 'the Company B membership is NOT blocked by Company A''s suppression');
select is(
  (select blocked_reason from app.campaign_memberships where id = pg_temp.m11(152)),
  null, 'the Company B membership carries no blocked reason');
select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.m11(162)),
  'active', 'the Company B enrollment is still active');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
    where company_id = pg_temp.m11(22)),
  0, 'no control transition is written against Company B');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_holds
    where sequence_enrollment_id = pg_temp.m11(162)),
  0, 'the Company B enrollment takes no hold');

-- The stop intent that was written, and its mandatory scope.
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(161)),
  1, 'exactly one stop transition is written for the Company A enrollment');
select is(
  (select provider_campaign_id from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(161)),
  pg_temp.m11(91), 'the transition names the Company A provider campaign explicitly');
select is(
  (select kind || '/' || cause || '/' || desired_target
    from app.enrollment_control_transitions where sequence_enrollment_id = pg_temp.m11(161)),
  'stop/suppression/stopped', 'the transition is a suppression stop toward stopped');
select is(
  (select control_generation from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(161)),
  1::bigint, 'the first control on an enrollment is generation 1');
select is(
  (select cause from app.enrollment_holds
    where sequence_enrollment_id = pg_temp.m11(161) and cleared_at is null),
  'suppression', 'the Company A enrollment takes the terminal suppression hold');
select is(
  (select (value ->> 'queued_provider_stop_count')::integer from m11_results
    where name = 'suppress_a'),
  1, 'the queued count is the one stop actually queued');

select is(
  (select event.event_type
    from app.enrollment_control_transitions as transition
    join app.outbox_events as event on event.id = transition.outbox_event_id
    where transition.sequence_enrollment_id = pg_temp.m11(161)),
  'provena/enrollment.stop.requested.v1',
  'M11 appends the registered stop event in the control transaction');
select ok(
  (select control_request_id is not null
   from app.enrollment_control_transitions
   where sequence_enrollment_id = pg_temp.m11(161)),
  'durable Stop intent is linked to an M9 queue request in the same transaction');
select is(
  (select request.subject_kind || '/' || request.operation
   from app.enrollment_control_transitions as transition
   join app.provider_campaign_control_requests as request
     on request.id = transition.control_request_id
   where transition.sequence_enrollment_id = pg_temp.m11(161)),
  'enrollment_control_transition/lead_stop',
  'the queue request identifies the transition and lead Stop operation');
select is(
  (select request.control_ordinal
   from app.enrollment_control_transitions as transition
   join app.provider_campaign_control_requests as request
     on request.id = transition.control_request_id
   where transition.sequence_enrollment_id = pg_temp.m11(161)),
  1::bigint, 'the first lead control receives the first campaign-lane ordinal');
select is(
  (select request.desired_generation
   from app.enrollment_control_transitions as transition
   join app.provider_campaign_control_requests as request
     on request.id = transition.control_request_id
   where transition.sequence_enrollment_id = pg_temp.m11(161)),
  (select desired_generation from app.provider_campaigns where id = pg_temp.m11(91)),
  'the queued lead control is fenced to the campaign generation at enqueue');
select is(
  (select pg_catalog.jsonb_object_agg(key, value order by key)
    from app.enrollment_control_transitions as transition
    join app.outbox_events as event on event.id = transition.outbox_event_id
    cross join lateral pg_catalog.jsonb_each(event.payload_json)
    where transition.sequence_enrollment_id = pg_temp.m11(161)),
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'correlationId', pg_temp.m11(202),
    'causationId', null, 'outboxEventId',
      (select outbox_event_id from app.enrollment_control_transitions
       where sequence_enrollment_id = pg_temp.m11(161)),
    'companyId', pg_temp.m11(21), 'roleId', pg_temp.m11(31),
    'candidacyId', null, 'recordId',
      (select id from app.enrollment_control_transitions
       where sequence_enrollment_id = pg_temp.m11(161))
  ),
  'the stop event carries only the registered IDs-only envelope');

-- ---------------------------------------------------------------------------
-- LinkedIn: held and stopping, but never counted as queued. Asserted
-- positively, because a count that quietly inflates is the failure this
-- criterion exists to prevent.
-- ---------------------------------------------------------------------------

insert into app.people(id, full_name) values (pg_temp.m11(102), 'Synthetic M11 LinkedIn Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.m11(112), pg_temp.m11(102), 'email', 'personal',
    'M11.Li@Example.Test'::extensions.citext,
    private.normalize_email('M11.Li@Example.Test')::extensions.citext, now(), now());
insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at) values
  (pg_temp.m11(123), pg_temp.m11(31), pg_temp.m11(102), pg_temp.m11(133), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.m11(133), pg_temp.m11(123), 1, pg_temp.m11(31), pg_temp.m11(21),
    'surfaced', 'system', 'manual', now());
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status, linkedin_only_at) values
  (pg_temp.m11(153), pg_temp.m11(71), pg_temp.m11(81), pg_temp.m11(141),
    pg_temp.m11(123), pg_temp.m11(31), pg_temp.m11(102), now(), 'linkedin_only', now());
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    idempotency_key) values
  (pg_temp.m11(163), pg_temp.m11(153), pg_temp.m11(81), pg_temp.m11(123), pg_temp.m11(102),
    'linkedin', null, 'active', pg_temp.m11(41), 'm11-enr-li');

set local role provena_web;
insert into m11_results(name, value)
select 'suppress_li', pg_catalog.to_jsonb(result)
from private.apply_company_suppression(
  pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(21), 'Synthetic M11 LinkedIn Person',
  'manual', 'manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'kind', 'email', 'rawValue', 'M11.Li@Example.Test',
    'normalizedValue', 'm11.li@example.test')),
  now(), pg_catalog.gen_random_uuid()) as result;
reset role;
set local role provena_migrator;

select is(
  (select status::text from app.campaign_memberships where id = pg_temp.m11(153)),
  'blocked', 'a LinkedIn-only membership is blocked by suppression');
select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.m11(163)),
  'stopping', 'the LinkedIn enrollment moves to stopping');
select is(
  (select cause from app.enrollment_holds
    where sequence_enrollment_id = pg_temp.m11(163) and cleared_at is null),
  'suppression', 'the LinkedIn enrollment takes the terminal suppression hold');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(163)),
  0, 'no control transition is invented for an enrollment with no provider campaign');
select is(
  (select (value ->> 'queued_provider_stop_count')::integer from m11_results
    where name = 'suppress_li'),
  0, 'the queued count is 0, not 1: nothing was queued for the LinkedIn lead');
select is(
  (select (value ->> 'stopped_sequence_member_count')::integer from m11_results
    where name = 'suppress_li'),
  2, 'the historical membership+enrollment operand still counts the LinkedIn rows');

-- ---------------------------------------------------------------------------
-- A suppression arriving on an enrollment that is already held, and already
-- carries an open control, adds neither a second hold nor a second control.
--
-- Both conflict clauses in the cascade were unreachable from every other case
-- in this suite: after one pass the enrollment is `stopping`, and the loop only
-- visits pending/active/paused, so a repeat never revisits it. Mutating either
-- clause away changed nothing, which means the comments claiming they protect a
-- repeat were credible and unproven. This is the state that reaches them --
-- a hold and an open control applied by another path while the lead is still
-- paused -- and it is reachable in the product, not only here.
-- ---------------------------------------------------------------------------

insert into app.people(id, full_name) values (pg_temp.m11(106), 'Synthetic M11 Already-held Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.m11(116), pg_temp.m11(106), 'email', 'personal',
    'M11.Held@Example.Test'::extensions.citext,
    private.normalize_email('M11.Held@Example.Test')::extensions.citext, now(), now());
insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at) values
  (pg_temp.m11(127), pg_temp.m11(31), pg_temp.m11(106), pg_temp.m11(137), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.m11(137), pg_temp.m11(127), 1, pg_temp.m11(31), pg_temp.m11(21),
    'surfaced', 'system', 'manual', now());
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status) values
  (pg_temp.m11(157), pg_temp.m11(71), pg_temp.m11(81), pg_temp.m11(141),
    pg_temp.m11(127), pg_temp.m11(31), pg_temp.m11(106), now(), 'enrolled');
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    idempotency_key, company_id, sending_inbox_id) values
  (pg_temp.m11(166), pg_temp.m11(157), pg_temp.m11(81), pg_temp.m11(127), pg_temp.m11(106),
    'email', pg_temp.m11(116), 'stopping', pg_temp.m11(41), 'm11-enr-held',
    pg_temp.m11(21), pg_temp.m11(61));

-- The enrollment is already stopping under an open manual Stop when the
-- suppression arrives. The cascade must attach terminal suppression intent to
-- that existing physical Stop rather than skipping the in-flight enrollment.
insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind, actor_member_id, state)
values (pg_temp.m11(194), pg_temp.m11(166), pg_temp.m11(91), pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(157), pg_temp.m11(106), pg_temp.m11(116),
  'stop', 'manual', 1, 'stopped', pg_catalog.repeat('4', 64), 'member',
  pg_temp.m11(11), 'running');

set local role provena_web;
insert into m11_results(name, value)
select 'suppress_held', pg_catalog.to_jsonb(result)
from private.apply_company_suppression(
  pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(21), 'Synthetic M11 Already-held Person',
  'manual', 'manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'kind', 'email', 'rawValue', 'M11.Held@Example.Test',
    'normalizedValue', 'm11.held@example.test')),
  now(), pg_catalog.gen_random_uuid()) as result;
reset role;
set local role provena_migrator;

select is(
  (select value ->> 'outcome' from m11_results where name = 'suppress_held'),
  'created',
  'a suppression over an already-held enrollment completes rather than raising');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_holds
    where sequence_enrollment_id = pg_temp.m11(166) and cause = 'suppression'
      and cleared_at is null),
  1, 'suppression attaches one terminal hold to an already-stopping enrollment');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(166)),
  1, 'the open manual control is kept rather than joined by a second one');
select is(
  (select (value ->> 'queued_provider_stop_count')::integer from m11_results
    where name = 'suppress_held'),
  1, 'the existing physical Stop receives the registered event suppression requires');
select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.m11(166)),
  'stopping', 'the enrollment still moves to stopping');

-- A dispatched Resume cannot swallow a later mandatory suppression. The old
-- instruction becomes explicit unconfirmed history and a newer Stop is queued.
insert into app.people(id, full_name) values
  (pg_temp.m11(108), 'Synthetic M11 Resume Collision Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.m11(118), pg_temp.m11(108), 'email', 'personal',
    'M11.Resume.Collision@Example.Test'::extensions.citext,
    private.normalize_email('M11.Resume.Collision@Example.Test')::extensions.citext,
    now(), now());
insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at)
values (pg_temp.m11(129), pg_temp.m11(31), pg_temp.m11(108), pg_temp.m11(139), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.m11(139), pg_temp.m11(129), 1, pg_temp.m11(31), pg_temp.m11(21),
    'surfaced', 'system', 'manual', now());
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status) values
  (pg_temp.m11(159), pg_temp.m11(71), pg_temp.m11(81), pg_temp.m11(141),
    pg_temp.m11(129), pg_temp.m11(31), pg_temp.m11(108), now(), 'enrolled');
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    idempotency_key, company_id, sending_inbox_id) values
  (pg_temp.m11(169), pg_temp.m11(159), pg_temp.m11(81), pg_temp.m11(129),
    pg_temp.m11(108), 'email', pg_temp.m11(118), 'paused', pg_temp.m11(41),
    'm11-enr-resume-collision', pg_temp.m11(21), pg_temp.m11(61));
update app.contact_methods set verification_status = 'verified', verified_at = now()
where id = pg_temp.m11(118);
update app.campaigns
set client_reviewed_version_id = pg_temp.m11(81),
  client_reviewed_by_member_id = pg_temp.m11(11), client_reviewed_at = now(),
  launched_version_id = pg_temp.m11(81), launched_at = now(), status = 'launched'
where id = pg_temp.m11(71);
update app.sending_inboxes set health_status = 'healthy', halted_at = null
where id = pg_temp.m11(61);
update app.provider_campaigns
set launch_state = 'live', desired_state = 'active', observed_state = 'active',
  observed_generation = 1
where id = pg_temp.m11(91);

-- These older synthetic controls have not dispatched. Model M9 supersession so
-- the Resume can become the current lane head without overtaking them.
update app.provider_campaign_control_requests
set state = 'abandoned'
where provider_campaign_id = pg_temp.m11(91) and state = 'queued';
insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind)
values (pg_temp.m11(197), pg_temp.m11(169), pg_temp.m11(91), pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(159), pg_temp.m11(108),
  pg_temp.m11(118), 'resume', 'mailbox_health', 1, 'active',
  pg_catalog.repeat('8', 64), 'system');
select private.append_enrollment_control_event(pg_temp.m11(197), pg_temp.m11(205));
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.m11(197), 'old-resume-worker', pg_temp.m11(187),
    pg_temp.m11(287), 300)),
  'claimed', 'the collision fixture owns Resume through the ordered queue');
select is(
  private.mark_enrollment_control_request_dispatched(pg_temp.m11(197), pg_temp.m11(187)),
  'dispatched', 'the colliding Resume records dispatch under its exact queue claim');
reset role;
set local role provena_migrator;

set local role provena_web;
insert into m11_results(name, value)
select 'suppress_resume_collision', pg_catalog.to_jsonb(result)
from private.apply_company_suppression(
  pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(21),
  'Synthetic M11 Resume Collision Person', 'manual', 'manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'kind', 'email', 'rawValue', 'M11.Resume.Collision@Example.Test',
    'normalizedValue', 'm11.resume.collision@example.test')),
  now(), pg_temp.m11(204)) as result;
reset role;
set local role provena_migrator;
select is(
  (select state || '/' || resolution from app.enrollment_control_transitions
    where id = pg_temp.m11(197)),
  'superseded/unconfirmed',
  'suppression preserves a dispatched Resume as unconfirmed superseded history');
select is(
  (select kind || '/' || cause || '/' || control_generation::text
    from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(169)
      and state not in ('done', 'failed', 'superseded')),
  'stop/suppression/2', 'suppression appends a newer mandatory Stop');
select ok(
  exists(
    select 1 from app.enrollment_holds as hold
    join app.enrollment_control_transitions as transition
      on transition.id = hold.source_transition_id
    where hold.sequence_enrollment_id = pg_temp.m11(169)
      and hold.cause = 'suppression' and hold.cleared_at is null
      and transition.kind = 'stop' and transition.outbox_event_id is not null
  ), 'the suppression hold points at the queued Stop, never the old Resume');
select is(
  (select state || '/' || resolution
   from app.provider_campaign_control_requests
   where subject_id = pg_temp.m11(197)),
  'settled/ambiguous',
  'suppression settles the dispatched Resume queue attempt before queuing Stop');
select is(
  (select owner_claim_token from app.provider_campaigns where id = pg_temp.m11(91)),
  null, 'suppression releases the Resume owner before the mandatory Stop waits');
update app.provider_campaign_control_requests
set state = 'abandoned'
where provider_campaign_id = pg_temp.m11(91) and state = 'queued';

-- ---------------------------------------------------------------------------
-- A retired provider campaign is still a scope. The composite key targets
-- provider_campaigns' unique CONSTRAINT, not its partial live index -- asserted
-- end to end rather than reasoned from the catalogue.
-- ---------------------------------------------------------------------------

insert into app.people(id, full_name) values (pg_temp.m11(103), 'Synthetic M11 Retired-scope Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.m11(113), pg_temp.m11(103), 'email', 'personal',
    'M11.Retired@Example.Test'::extensions.citext,
    private.normalize_email('M11.Retired@Example.Test')::extensions.citext, now(), now());
insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at) values
  (pg_temp.m11(124), pg_temp.m11(31), pg_temp.m11(103), pg_temp.m11(134), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.m11(134), pg_temp.m11(124), 1, pg_temp.m11(31), pg_temp.m11(21),
    'surfaced', 'system', 'manual', now());
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status) values
  (pg_temp.m11(154), pg_temp.m11(71), pg_temp.m11(81), pg_temp.m11(141),
    pg_temp.m11(124), pg_temp.m11(31), pg_temp.m11(103), now(), 'enrolled');
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    idempotency_key, company_id, sending_inbox_id) values
  (pg_temp.m11(164), pg_temp.m11(154), pg_temp.m11(81), pg_temp.m11(124), pg_temp.m11(103),
    'email', pg_temp.m11(113), 'active', pg_temp.m11(41), 'm11-enr-retired',
    pg_temp.m11(21), pg_temp.m11(61));

update app.provider_campaigns set retired_at = now() where id = pg_temp.m11(91);

set local role provena_web;
insert into m11_results(name, value)
select 'suppress_retired', pg_catalog.to_jsonb(result)
from private.apply_company_suppression(
  pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(21), 'Synthetic M11 Retired-scope Person',
  'manual', 'manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'kind', 'email', 'rawValue', 'M11.Retired@Example.Test',
    'normalizedValue', 'm11.retired@example.test')),
  now(), pg_catalog.gen_random_uuid()) as result;
reset role;
set local role provena_migrator;

select is(
  (select provider_campaign_id from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(164)),
  pg_temp.m11(91),
  'a retired provider campaign still scopes a stop: the composite key is not the partial index');
select is(
  (select (value ->> 'queued_provider_stop_count')::integer from m11_results
    where name = 'suppress_retired'),
  1, 'the stop against the retired campaign is counted as queued');
update app.provider_campaigns set retired_at = null where id = pg_temp.m11(91);

-- No provider campaign at all raises an operator task rather than skipping.
insert into app.people(id, full_name) values (pg_temp.m11(104), 'Synthetic M11 Unscopable Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.m11(114), pg_temp.m11(104), 'email', 'personal',
    'M11.Unscopable@Example.Test'::extensions.citext,
    private.normalize_email('M11.Unscopable@Example.Test')::extensions.citext, now(), now());
insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at) values
  (pg_temp.m11(125), pg_temp.m11(32), pg_temp.m11(104), pg_temp.m11(135), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.m11(135), pg_temp.m11(125), 1, pg_temp.m11(32), pg_temp.m11(22),
    'surfaced', 'system', 'manual', now());
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status) values
  (pg_temp.m11(155), pg_temp.m11(72), pg_temp.m11(82), pg_temp.m11(142),
    pg_temp.m11(125), pg_temp.m11(32), pg_temp.m11(104), now(), 'enrolled');
-- Deliberately on Company B's mailbox with Company B's provider campaign
-- deleted, so no row of any kind can be found for the pair.
delete from app.provider_campaigns where id = pg_temp.m11(92);
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    idempotency_key, company_id, sending_inbox_id) values
  (pg_temp.m11(165), pg_temp.m11(155), pg_temp.m11(82), pg_temp.m11(125), pg_temp.m11(104),
    'email', pg_temp.m11(114), 'active', pg_temp.m11(41), 'm11-enr-unscopable',
    pg_temp.m11(22), pg_temp.m11(62));

set local role provena_web;
insert into m11_results(name, value)
select 'suppress_unscopable', pg_catalog.to_jsonb(result)
from private.apply_company_suppression(
  pg_temp.m11(11), pg_temp.m11(1), pg_temp.m11(22), 'Synthetic M11 Unscopable Person',
  'manual', 'manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'kind', 'email', 'rawValue', 'M11.Unscopable@Example.Test',
    'normalizedValue', 'm11.unscopable@example.test')),
  now(), pg_catalog.gen_random_uuid()) as result;
reset role;
set local role provena_migrator;

select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.m11(165)),
  'stopping', 'an unscopable enrollment still moves to stopping');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(165)),
  0, 'no transition is written when no provider campaign can be named');
select ok(
  exists(select 1 from app.operator_tasks
    where dedupe_key = 'enrollment_stop_unscopable:' || pg_temp.m11(165)::text
      and status = 'open'),
  'an unscopable stop raises an operator task instead of being skipped silently');
select is(
  (select (value ->> 'queued_provider_stop_count')::integer from m11_results
    where name = 'suppress_unscopable'),
  0, 'an unscopable stop is not counted as queued');
insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, launch_state, provider_mapping_id)
values(
  pg_temp.m11(92), pg_temp.m11(72), pg_temp.m11(32), pg_temp.m11(22),
  pg_temp.m11(62), pg_temp.m11(41), 'queued', pg_temp.m11(302)
);

-- ---------------------------------------------------------------------------
-- Stop completion. Every negative claim below is paired with the positive
-- control at the end, which uses the same transition and fixture: without it,
-- all of these would also pass against a function that never confirms anything.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
-- The worker role cannot read the table directly, so the subject id is pinned
-- here. Reading it through a role that is not allowed to would test the
-- fixture's privileges rather than the command's.
insert into m11_results(name, value)
select 'transition_161', pg_catalog.jsonb_build_object('id', id)
from app.enrollment_control_transitions where sequence_enrollment_id = pg_temp.m11(161);
-- Retired-scope and collision fixtures above also created durable controls.
-- Model their independent M9 supersession before this transition becomes the
-- lane head; the transition intents remain recoverable.
update app.provider_campaign_control_requests
set state = 'abandoned'
where provider_campaign_id = pg_temp.m11(91) and state = 'queued';
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    'm11-worker', pg_temp.m11(190), pg_temp.m11(290), 300)),
  'claimed', 'the worker stores and receives an exact transition claim');
reset role;
set local role provena_migrator;
select is(
  (select owner_claim_token from app.provider_campaigns where id = pg_temp.m11(91)),
  pg_temp.m11(190),
  'the lead-control claim owns the shared provider-campaign mutation lane');
select throws_ok($$
  update app.provider_campaigns
  set owner_claim_token = '47000000-0000-4000-8000-000000000189',
    owner_claim_generation = 2,
    owner_lease_expires_at = now() + interval '5 minutes'
  where id = '47000000-0000-4000-8000-000000000091'
$$, '55P03', null,
  'the durable owner invariant rejects a concurrent campaign mutation');
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.m11(194), 'other-transition-worker', pg_temp.m11(189),
    pg_temp.m11(289), 300)),
  'predecessor_unresolved',
  'a later enrollment control cannot overtake the claimed ordinal predecessor');
select is(
  (select outcome from private.claim_enrollment_control_request(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    'competing-worker', pg_temp.m11(189), pg_temp.m11(289), 300)),
  'in_flight', 'a live claim fences a competing worker');
select is(
  private.mark_enrollment_control_request_dispatched(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(189)),
  'stale_claim', 'a competing token cannot stamp dispatch');
select is(
  private.mark_enrollment_control_request_dispatched(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190)),
  'dispatched', 'the exact live token stamps dispatch before provider mutation');
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(189), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadInterestStatus', -1))),
  'stale_claim', 'a stale token cannot settle conclusive stop evidence');
reset role;
set local role provena_migrator;
update app.enrollment_control_transitions
set lease_expires_at = pg_catalog.clock_timestamp() - interval '1 second'
where id = (select (value ->> 'id')::uuid from m11_results where name = 'transition_161');
update app.provider_campaigns
set owner_lease_expires_at = pg_catalog.clock_timestamp() - interval '1 second'
where id = pg_temp.m11(91);
set local role provena_worker;
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadInterestStatus', -1))),
  'stale_claim', 'an expired exact token cannot settle provider evidence');
reset role;
set local role provena_migrator;
update app.enrollment_control_transitions
set lease_expires_at = pg_catalog.clock_timestamp() + interval '5 minutes'
where id = (select (value ->> 'id')::uuid from m11_results where name = 'transition_161');
update app.provider_campaigns
set owner_lease_expires_at = pg_catalog.clock_timestamp() + interval '5 minutes'
where id = pg_temp.m11(91);
set local role provena_worker;
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', 'not-a-uuid', 'scope', 'lead',
      'observedAt', now(), 'leadInterestStatus', -1))),
  'readback_invalid', 'malformed provider evidence is a named refusal');
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', now() - interval '1 hour', 'leadInterestStatus', -1))),
  'unconfirmed', 'a conclusive-looking readback older than dispatch cannot settle');

reset role;
set local role provena_migrator;
-- This suite created later synthetic controls before exercising readback. They
-- are abandoned here as if M9 had superseded them, so this transition can prove
-- repeated recovery without violating the ordinal predecessor rule.
update app.provider_campaign_control_requests
set state = 'abandoned'
where provider_campaign_id = pg_temp.m11(91) and state = 'queued';
update app.idempotency_records
set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly'
  and idempotency_key = 'v1|instantly_lead_stop|'
    || (select value ->> 'id' from m11_results where name = 'transition_161');
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    'm11-recovery-worker', pg_temp.m11(190), pg_temp.m11(291), 300)),
  'claimed', 'an ambiguous Stop is reclaimed through a fresh ordered request');

select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', now(), 'sendsObserved', 0))),
  'unconfirmed',
  'absence of sends does not complete a stop');
reset role;
set local role provena_migrator;
update app.idempotency_records
set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly'
  and idempotency_key = 'v1|instantly_lead_stop|'
    || (select value ->> 'id' from m11_results where name = 'transition_161');
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    'm11-recovery-worker', pg_temp.m11(190), pg_temp.m11(292), 300)),
  'claimed', 'recovery obtains a reconcile-only fence after absent evidence');
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', now(), 'leadInterestStatus', 3))),
  'unconfirmed',
  'a stale interest status of 3 does not complete a stop');
reset role;
set local role provena_migrator;
update app.idempotency_records
set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly'
  and idempotency_key = 'v1|instantly_lead_stop|'
    || (select value ->> 'id' from m11_results where name = 'transition_161');
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    'm11-recovery-worker', pg_temp.m11(190), pg_temp.m11(293), 300)),
  'claimed', 'recovery retains mandatory Stop intent after another mismatch');
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'campaign',
      'observedAt', now(), 'leadState', 'completed'))),
  'readback_invalid',
  'campaign-level evidence is invalid for one lead''s Stop');
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(92), 'scope', 'lead',
      'observedAt', now(), 'leadInterestStatus', -1))),
  'scope_mismatch',
  'evidence about a different provider campaign is refused, however conclusive');
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 99,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadInterestStatus', -1))),
  'stale_generation',
  'a readback fenced to another generation cannot settle this control');
reset role;
set local role provena_migrator;
select is(
  (select state from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(161)),
  'running',
  'the transition is still open after every inconclusive readback');
select ok(
  exists(select 1 from app.operator_tasks
    where dedupe_key = 'enrollment_stop_unconfirmed:'
      || (select value ->> 'id' from m11_results where name = 'transition_161')
      and status = 'open'),
  'two unsuccessful readbacks raise an operator task and keep liability');

-- Pending add liability. M10 defines `not_observed` as the unsettled state, so
-- even conclusive stop evidence must not finish cancellation over it.
reset role;
set local role provena_migrator;
insert into app.mailbox_send_ledger(company_id, sending_inbox_id, policy_day,
    policy_snapshot_json, send_time_zone, window_start_at, window_end_at,
    total_allowance, ramp_day)
values (pg_temp.m11(21), pg_temp.m11(61), date '2026-09-08', pg_temp.m11_snapshot(),
  'America/Chicago', timestamptz '2026-09-08 13:00:00+00',
  timestamptz '2026-09-08 21:00:00+00', 10, 1);
insert into app.provider_campaign_transitions(
    id, provider_campaign_id, campaign_id, role_id, company_id, kind, step,
    state, desired_generation, request_hash, inputs_json, settled_at)
values (
  pg_temp.m11(174), pg_temp.m11(91), pg_temp.m11(71), pg_temp.m11(31),
  pg_temp.m11(21), 'launch', 'serialise', 'done', 1,
  pg_catalog.repeat('8', 64), '{}'::jsonb, now()
);
insert into app.provider_campaign_serializations(
    id, provider_campaign_id, campaign_id, transition_id, source_version_id,
    payload_hash, step_mapping_json, desired_generation, acknowledged_at)
values (
  pg_temp.m11(175), pg_temp.m11(91), pg_temp.m11(71), pg_temp.m11(174),
  pg_temp.m11(81), pg_catalog.repeat('9', 64), '[]'::jsonb, 1, now()
);
insert into app.send_release_batches(id, company_id, role_id, campaign_id,
    provider_campaign_id, sending_inbox_id, ledger_day, campaign_version_id,
    run_id, slot_key, request_hash, serialization_id, desired_generation,
    sender_inputs_json, policy_snapshot_json, frozen_member_count, excluded_json,
    correlation_id)
values (pg_temp.m11(171), pg_temp.m11(21), pg_temp.m11(31), pg_temp.m11(71),
  pg_temp.m11(91), pg_temp.m11(61), date '2026-09-08', pg_temp.m11(81),
  pg_temp.m11(172), 'm11-slot-1', pg_catalog.repeat('7', 64), pg_temp.m11(175),
  1, '{}'::jsonb, pg_temp.m11_snapshot(), 1,
  '{"excluded": [], "schemaVersion": 1}'::jsonb, pg_temp.m11(173));
insert into app.send_release_batch_members(id, release_batch_id, sending_inbox_id,
    sequence_enrollment_id, campaign_membership_id, candidacy_id, person_id,
    contact_method_id, normalized_email, outcome)
values (pg_temp.m11(181), pg_temp.m11(171), pg_temp.m11(61), pg_temp.m11(161),
  pg_temp.m11(151), pg_temp.m11(121), pg_temp.m11(101), pg_temp.m11(111),
  private.normalize_email('M11.Person@Example.Test'), 'not_observed');
set local role provena_worker;

select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadInterestStatus', -1))),
  'pending_add_unresolved',
  'an unresolved add retains liability even against conclusive stop evidence');

-- Resolve the add as definitely refused: the lead was never created, so there
-- is nothing outstanding and the same evidence now settles. This is the control
-- that proves the assertion above is about the add and not about the readback.
reset role;
set local role provena_migrator;
update app.send_release_batch_members
set outcome = 'definitely_refused', evidence_kind = 'per_item_response',
  refusal_code = 'synthetic_refusal', settled_at = now()
where id = pg_temp.m11(181);
update app.idempotency_records
set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly'
  and idempotency_key = 'v1|instantly_lead_stop|'
    || (select value ->> 'id' from m11_results where name = 'transition_161');
set local role provena_worker;

select is(
  (select outcome from private.claim_enrollment_control_request(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    'm11-recovery-worker', pg_temp.m11(190), pg_temp.m11(294), 300)),
  'claimed', 'resolved add liability allows scheduled Stop recovery to reclaim');

select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadInterestStatus', -1))),
  'stopped',
  'the documented interest-status readback completes the stop');
reset role;
set local role provena_migrator;
select is(
  (select state || '/' || resolution from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(161)),
  'done/confirmed', 'the settled transition records confirmed evidence');
select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.m11(161)),
  'suppressed', 'the confirmed stop moves the enrollment from stopping to suppressed');
select is(
  (select owner_claim_token from app.provider_campaigns where id = pg_temp.m11(91)),
  null, 'confirmed settlement releases the shared provider-campaign owner');

-- ---------------------------------------------------------------------------
-- Resume rechecks local eligibility and requires post-dispatch active proof.
-- Company B remains unsuppressed, so it is the positive control.
-- ---------------------------------------------------------------------------

update app.sequence_enrollments
set status = 'paused', paused_at = now(), completed_at = null
where id = pg_temp.m11(162);
update app.campaigns
set client_reviewed_version_id = pg_temp.m11(82),
  client_reviewed_by_member_id = pg_temp.m11(11), client_reviewed_at = now(),
  launched_version_id = pg_temp.m11(82), launched_at = now(), status = 'launched'
where id = pg_temp.m11(72);
update app.sending_inboxes set health_status = 'healthy', halted_at = null
where id = pg_temp.m11(62);
update app.provider_campaigns
set launch_state = 'live', desired_state = 'active', observed_state = 'active',
  observed_generation = 1
where id = pg_temp.m11(92);
insert into app.enrollment_control_transitions(
    id, sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
    company_id, campaign_membership_id, person_id, contact_method_id, kind,
    cause, control_generation, desired_target, request_hash, actor_kind)
values(
  pg_temp.m11(196), pg_temp.m11(162), pg_temp.m11(92), pg_temp.m11(72),
  pg_temp.m11(32), pg_temp.m11(22), pg_temp.m11(152), pg_temp.m11(101),
  pg_temp.m11(111), 'resume', 'mailbox_health', 1, 'active',
  pg_catalog.repeat('4', 64), 'system');
insert into m11_results(name, value)
select 'resume_event', pg_catalog.to_jsonb(
  private.append_enrollment_control_event(pg_temp.m11(196), pg_temp.m11(203))
);

set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.m11(196), 'm11-resume-worker', pg_temp.m11(188),
    pg_temp.m11(288), 300)),
  'ineligible', 'an unverified contact blocks Resume before any provider call');
reset role;
set local role provena_migrator;
select is(
  (select recovery_reason || '/' || recovery_attempts::text
   from app.enrollment_control_transitions where id = pg_temp.m11(196)),
  'ineligible/1', 'ineligible Resume is durably classified with an attempt');
set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_recovery(100)
   where transition_id = pg_temp.m11(196)),
  0, 'ineligible Resume does not immediately consume scheduled recovery again');
reset role;
set local role provena_migrator;
update app.contact_methods set verification_status = 'verified', verified_at = now()
where id = pg_temp.m11(111);
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.m11(196), 'm11-resume-worker', pg_temp.m11(188),
    pg_temp.m11(288), 300)),
  'claimed', 'a fully eligible Resume is claimed under its own exact token');
select is(private.mark_enrollment_control_request_dispatched(pg_temp.m11(196), pg_temp.m11(188)),
  'dispatched', 'resume dispatch is recorded before readback');
reset role;
set local role provena_migrator;
select is(
  (select recovery_reason from app.enrollment_control_transitions
   where id = pg_temp.m11(196)),
  null, 'an eligible direct replay clears the durable recovery classification');
update app.contact_methods
set verification_status = 'invalid', invalidated_at = now(), invalid_reason = 'synthetic'
where id = pg_temp.m11(111);
set local role provena_worker;
select is(
  (select outcome from private.record_enrollment_resumed(
    pg_temp.m11(196), pg_temp.m11(188), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(92), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadState', 'active',
      'leadInterestStatus', null))),
  'ineligible', 'eligibility is rechecked after dispatch before projecting Resume');
reset role;
set local role provena_migrator;
select is(
  (select recovery_reason || '/' || recovery_attempts::text
   from app.enrollment_control_transitions where id = pg_temp.m11(196)),
  'ineligible/2', 'post-dispatch ineligibility remains durably recoverable');
update app.contact_methods
set verification_status = 'verified', invalidated_at = null, invalid_reason = null
where id = pg_temp.m11(111);
update app.idempotency_records
set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly'
  and idempotency_key = 'v1|instantly_lead_resume|' || pg_temp.m11(196)::text;
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.m11(196), 'm11-resume-recovery', pg_temp.m11(188),
    pg_temp.m11(295), 300)),
  'claimed', 'an eligibility-blocked Resume is reclaimed only after eligibility returns');
select is(
  (select outcome from private.record_enrollment_resumed(
    pg_temp.m11(196), pg_temp.m11(188), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(92), 'scope', 'lead',
      'observedAt', now() - interval '1 hour', 'leadState', 'active',
      'leadInterestStatus', null))),
  'unconfirmed', 'active evidence older than resume dispatch cannot settle');
reset role;
set local role provena_migrator;
update app.idempotency_records
set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly'
  and idempotency_key = 'v1|instantly_lead_resume|' || pg_temp.m11(196)::text;
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.m11(196), 'm11-resume-recovery', pg_temp.m11(188),
    pg_temp.m11(296), 300)),
  'claimed', 'stale Resume readback leaves recoverable reconcile-only intent');
select is(
  (select outcome from private.record_enrollment_resumed(
    pg_temp.m11(196), pg_temp.m11(188), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(92), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadState', 'active',
      'leadInterestStatus', null))),
  'resumed', 'a fully eligible enrollment resumes on fresh lead-scoped proof');
reset role;
set local role provena_migrator;
select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.m11(162)),
  'active', 'confirmed resume projects the enrollment active');

create temporary table m11_projection_results(
  cause text primary key, projected_status text not null, clock_projected boolean not null
) on commit drop;
do $projection$
declare
  cause_value text;
  generation_value bigint := 1;
  transition_value uuid;
  token_value uuid;
  effect_token_value uuid;
  claim_outcome text;
  dispatch_outcome text;
  settlement_outcome text;
  enrollment_row app.sequence_enrollments%rowtype;
begin
  foreach cause_value in array array[
    'manual', 'archive', 'reply',
    'mailbox_unusable', 'mailbox_health', 'replied_on_other_role'
  ] loop
    generation_value := generation_value + 1;
    transition_value := pg_catalog.gen_random_uuid();
    token_value := pg_catalog.gen_random_uuid();
    effect_token_value := pg_catalog.gen_random_uuid();
    update app.sequence_enrollments
    set status = 'stopping', completed_at = null, paused_at = null
    where id = pg_temp.m11(162);
    insert into app.enrollment_control_transitions(
      id, sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
      company_id, campaign_membership_id, person_id, contact_method_id, kind,
      cause, control_generation, desired_target, request_hash, actor_kind
    ) values (
      transition_value, pg_temp.m11(162), pg_temp.m11(92), pg_temp.m11(72),
      pg_temp.m11(32), pg_temp.m11(22), pg_temp.m11(152), pg_temp.m11(101),
      pg_temp.m11(111), 'stop', cause_value, generation_value, 'stopped',
      pg_catalog.encode(extensions.digest(cause_value || generation_value::text,
        'sha256'), 'hex'), 'system'
    );
    select claim_result.outcome into claim_outcome
    from private.claim_enrollment_control_request(
      transition_value, 'projection-worker', token_value, effect_token_value, 300
    ) as claim_result;
    select private.mark_enrollment_control_request_dispatched(
      transition_value, token_value
    ) into dispatch_outcome;
    if claim_outcome <> 'claimed' or dispatch_outcome <> 'dispatched' then
      raise exception 'projection fixture could not claim %: %/%',
        cause_value, claim_outcome, dispatch_outcome;
    end if;
    select result.outcome into settlement_outcome
    from private.record_enrollment_stopped(
      transition_value, token_value, generation_value,
      pg_catalog.jsonb_build_object(
        'providerCampaignId', pg_temp.m11(92), 'scope', 'lead',
        'observedAt', pg_catalog.clock_timestamp(), 'leadInterestStatus', -1
      )
    ) as result;
    if settlement_outcome <> 'stopped' then
      raise exception 'projection fixture did not settle cause %: %',
        cause_value, settlement_outcome;
    end if;
    select enrollment.* into enrollment_row from app.sequence_enrollments as enrollment
    where enrollment.id = pg_temp.m11(162);
    insert into m11_projection_results(cause, projected_status, clock_projected)
    values(
      cause_value, enrollment_row.status::text,
      case when cause_value in ('manual', 'archive', 'reply')
        then enrollment_row.completed_at is not null
        else enrollment_row.paused_at is not null end
    );
  end loop;
end
$projection$;
select is(
  (select pg_catalog.string_agg(
    cause || ':' || projected_status || ':' || clock_projected::text, ',' order by cause)
   from m11_projection_results),
  'archive:stopped:true,mailbox_health:paused:true,mailbox_unusable:paused:true,'
    || 'manual:stopped:true,replied_on_other_role:paused:true,reply:stopped:true',
  'confirmed Stop projects the correct state and clock for every non-suppression cause');

-- ---------------------------------------------------------------------------
-- Two full stop -> resume -> stop cycles. One cycle would pass over an
-- implementation that reuses a single row, so this does two.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
update app.sequence_enrollments set status = 'paused', completed_at = null
where id = pg_temp.m11(161);
-- Each control settles before the next is created: the partial unique index
-- permits exactly one open control per enrollment, which is itself asserted
-- below.
insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind, actor_member_id, state, dispatched_at, resolution,
    settled_at, readback_at, observed_scope)
values (pg_temp.m11(191), pg_temp.m11(161), pg_temp.m11(91), pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(151), pg_temp.m11(101), pg_temp.m11(111),
  'resume', 'mailbox_health', 2, 'active', pg_catalog.repeat('e', 64), 'member',
  pg_temp.m11(11), 'done', now(), 'confirmed', now(), now(), 'lead');
insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind, actor_member_id, state, dispatched_at, resolution,
    settled_at, readback_at, observed_scope)
values (pg_temp.m11(192), pg_temp.m11(161), pg_temp.m11(91), pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(151), pg_temp.m11(101), pg_temp.m11(111),
  'stop', 'manual', 3, 'stopped', pg_catalog.repeat('f', 64), 'member',
  pg_temp.m11(11), 'done', now(), 'confirmed', now(), now(), 'lead');
insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind, actor_member_id, state, dispatched_at)
values (pg_temp.m11(193), pg_temp.m11(161), pg_temp.m11(91), pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(151), pg_temp.m11(101), pg_temp.m11(111),
  'stop', 'manual', 4, 'stopped', pg_catalog.repeat('9', 64), 'member',
  pg_temp.m11(11), 'running', now());

select is(
  (select pg_catalog.count(distinct id)::integer from app.enrollment_control_transitions
    where sequence_enrollment_id = pg_temp.m11(161)),
  4, 'two stop-resume-stop cycles leave four distinct transition subjects');
select is(
  (select pg_catalog.count(distinct control_generation)::integer
    from app.enrollment_control_transitions where sequence_enrollment_id = pg_temp.m11(161)),
  4, 'each carries its own generation, so none can be mistaken for another');

-- The last stop cannot replay the first stop's completed effect.
set local role provena_worker;
select is(
  (select outcome from private.record_enrollment_stopped(
    (select (value ->> 'id')::uuid from m11_results where name = 'transition_161'),
    pg_temp.m11(190), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m11(91), 'scope', 'lead',
      'observedAt', now(), 'leadInterestStatus', -1))),
  'already_settled',
  'the first stop is settled history and cannot be replayed by a later cycle');
reset role;
set local role provena_migrator;

-- One open control per enrollment: a second is the same intent, not a new one.
select throws_ok($$
  insert into app.enrollment_control_transitions(sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, kind, cause, control_generation, desired_target, request_hash, actor_kind)
  values ('47000000-0000-4000-8000-000000000161', '47000000-0000-4000-8000-000000000091',
    '47000000-0000-4000-8000-000000000071', '47000000-0000-4000-8000-000000000031',
    '47000000-0000-4000-8000-000000000021', '47000000-0000-4000-8000-000000000151',
    '47000000-0000-4000-8000-000000000101', 'stop', 'manual', 5, 'stopped',
    repeat('1', 64), 'system')
$$, '23505', null, 'a second open control on one enrollment is refused');

-- ---------------------------------------------------------------------------
-- Orthogonal holds. All causes present at once, not pairwise: a pairwise test
-- passes against an implementation that keeps only the most recent hold.
-- ---------------------------------------------------------------------------

insert into app.enrollment_holds(sequence_enrollment_id, company_id,
    campaign_membership_id, cause, applied_by_actor_kind, applied_by_member_id)
values
  (pg_temp.m11(164), pg_temp.m11(21), pg_temp.m11(154), 'mailbox_unusable', 'member', pg_temp.m11(11)),
  (pg_temp.m11(164), pg_temp.m11(21), pg_temp.m11(154), 'mailbox_health', 'member', pg_temp.m11(11)),
  (pg_temp.m11(164), pg_temp.m11(21), pg_temp.m11(154), 'replied_on_other_role', 'member', pg_temp.m11(11)),
  (pg_temp.m11(164), pg_temp.m11(21), pg_temp.m11(154), 'manual', 'member', pg_temp.m11(11)),
  (pg_temp.m11(164), pg_temp.m11(21), pg_temp.m11(154), 'archive', 'member', pg_temp.m11(11));

select is(
  (select pg_catalog.count(*)::integer from app.enrollment_holds
    where sequence_enrollment_id = pg_temp.m11(164) and cleared_at is null),
  6, 'all six causes coexist on one enrollment');

set local role provena_worker;
select is(
  (select private.clear_enrollment_hold(pg_temp.m11(164), 'mailbox_health', pg_temp.m11(11))),
  'cleared', 'clearing mailbox health succeeds');
reset role;
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.enrollment_holds
    where sequence_enrollment_id = pg_temp.m11(164) and cleared_at is null),
  5, 'clearing one cause leaves the other five standing');
select ok(
  exists(select 1 from app.enrollment_holds where sequence_enrollment_id = pg_temp.m11(164)
    and cause = 'replied_on_other_role' and cleared_at is null),
  'clearing mailbox health does not clear a reply hold');
select ok(
  exists(select 1 from app.enrollment_holds where sequence_enrollment_id = pg_temp.m11(164)
    and cause = 'mailbox_unusable' and cleared_at is null),
  'clearing mailbox health does not clear a mailbox-unusable hold');
select ok(
  exists(select 1 from app.enrollment_holds where sequence_enrollment_id = pg_temp.m11(164)
    and cause = 'suppression' and cleared_at is null),
  'clearing mailbox health does not clear the terminal suppression hold');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_holds
    where sequence_enrollment_id = pg_temp.m11(164) and cause = 'mailbox_health'
      and cleared_at is not null),
  1, 'the cleared hold is retained as history rather than deleted');

set local role provena_worker;
select is(
  (select private.clear_enrollment_hold(pg_temp.m11(164), 'suppression', pg_temp.m11(11))),
  'cause_not_clearable', 'no command may lift a terminal suppression intent');
reset role;
set local role provena_migrator;
select ok(
  exists(select 1 from app.enrollment_holds where sequence_enrollment_id = pg_temp.m11(164)
    and cause = 'suppression' and cleared_at is null),
  'the suppression hold survives the attempt to clear it');

-- The table refuses it too, independently of what the function believes. A
-- guard in front of a constraint would make the constraint untested.
select throws_ok($$
  update app.enrollment_holds
  set cleared_at = now(), cleared_by_member_id = '47000000-0000-4000-8000-000000000011'
  where sequence_enrollment_id = '47000000-0000-4000-8000-000000000164'
    and cause = 'archive'
$$, '23514', null, 'the terminal check refuses a direct clear, not only the command');

select is(
  (select private.enrollment_paused_reason(pg_temp.m11(164))),
  'suppression', 'the display projection names the highest-priority active cause');

-- ---------------------------------------------------------------------------
-- Abandonment. M9 abandons a control request whose campaign generation a Pause
-- superseded; the safety intent must outlive it.
-- ---------------------------------------------------------------------------

-- The M11 helper, rather than a direct row, allocates the next M9 ordinal and
-- links it back to the durable transition.
select private.ensure_enrollment_control_request(pg_temp.m11(193));

set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer from private.list_enrollment_control_recovery(100)
    where transition_id = pg_temp.m11(193)),
  1, 'scheduled recovery also carries queued intent after event retries are exhausted');
reset role;
set local role provena_migrator;

-- M9's settled check permits settlement columns only on `settled`, so an
-- abandoned request carries none. That is the state a superseded lead control
-- lands in, and the transition below must survive it.
update app.provider_campaign_control_requests
set state = 'abandoned'
where id = (select control_request_id from app.enrollment_control_transitions
            where id = pg_temp.m11(193));

select is(
  (select state from app.enrollment_control_transitions where id = pg_temp.m11(193)),
  'running', 'the transition is still unsettled after its control request is abandoned');
select is(
  (select settled_at from app.enrollment_control_transitions where id = pg_temp.m11(193)),
  null, 'an abandoned request settles nothing about the safety intent');
set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer from private.list_enrollment_control_recovery(100)
    where transition_id = pg_temp.m11(193)),
  1, 'recovery offers the intent again once no live request carries it');
reset role;
set local role provena_migrator;

update app.provider_campaign_control_requests
set state = 'abandoned'
where provider_campaign_id = pg_temp.m11(91) and state = 'queued';
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.m11(193), 'permanent-stop-worker', pg_temp.m11(297),
    pg_temp.m11(298), 300)),
  'claimed', 'permanent-failure fixture takes the exact ordered Stop claim');
select is(
  private.mark_enrollment_control_request_dispatched(pg_temp.m11(193), pg_temp.m11(297)),
  'dispatched', 'permanent rejection is recorded only after dispatch fencing');
select is(
  private.record_enrollment_control_failure(
    pg_temp.m11(193), pg_temp.m11(297), 'provider_rejected_permanently', true),
  'operator_required', 'a permanent Stop rejection requires operator handling');
reset role;
set local role provena_migrator;
select is(
  (select state || '/' || failure_code from app.enrollment_control_transitions
   where id = pg_temp.m11(193)),
  'ambiguous/provider_rejected_permanently',
  'mandatory Stop remains open and explicitly records the permanent rejection');
select ok(
  exists(select 1 from app.operator_tasks
    where dedupe_key = 'enrollment_control_permanent:' || pg_temp.m11(193)::text
      and status = 'open'),
  'permanent Stop rejection has a durable open operator task');
set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_operator_attention(100)
   where transition_id = pg_temp.m11(193)),
  1, 'the independent operator inventory never silently abandons permanent Stop');
reset role;
set local role provena_migrator;

-- More permanent Stops than one recovery batch must not starve newer runnable
-- intent. These synthetic rows are older than the runnable row below and use
-- terminal enrollments so they do not interfere with the product fixtures.
create temporary table m11_operator_backlog(
  ordinal integer primary key,
  enrollment_id uuid not null,
  transition_id uuid not null
) on commit drop;
insert into m11_operator_backlog(ordinal, enrollment_id, transition_id)
select ordinal, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
from pg_catalog.generate_series(1, 27) as ordinal;

insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    completed_at, idempotency_key, company_id, sending_inbox_id)
select backlog.enrollment_id, pg_temp.m11(151), pg_temp.m11(81), pg_temp.m11(121),
  pg_temp.m11(101), 'email', pg_temp.m11(111), 'stopped', pg_temp.m11(41), now(),
  'm11-operator-backlog-' || backlog.ordinal::text, pg_temp.m11(21), pg_temp.m11(61)
from m11_operator_backlog as backlog;

insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind, actor_member_id, state, failure_code, created_at)
select backlog.transition_id, backlog.enrollment_id, pg_temp.m11(91), pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(151), pg_temp.m11(101), pg_temp.m11(111),
  'stop', 'manual', 1, 'stopped', pg_catalog.repeat('a', 64), 'member', pg_temp.m11(11),
  case when backlog.ordinal <= 26 then 'ambiguous' else 'pending' end,
  case when backlog.ordinal <= 26 then 'provider_rejected_permanently' else null end,
  now() - case when backlog.ordinal <= 26 then interval '1 day' else interval '0 seconds' end
from m11_operator_backlog as backlog;
grant select on m11_operator_backlog to provena_worker;

set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_operator_attention(25)),
  25, 'operator attention retains its own bounded inventory above one batch');
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_recovery(25) as recovery
   join m11_operator_backlog as backlog on backlog.transition_id = recovery.transition_id
   where backlog.ordinal <= 26),
  0, 'permanent operator rows consume no runnable recovery slots');
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_recovery(25) as recovery
   join m11_operator_backlog as backlog on backlog.transition_id = recovery.transition_id
   where backlog.ordinal = 27),
  1, 'a newer runnable control is recovered behind more than 25 permanent Stops');
reset role;
set local role provena_migrator;

create temporary table m11_deferred_backlog(
  ordinal integer primary key,
  enrollment_id uuid not null,
  transition_id uuid not null
) on commit drop;
insert into m11_deferred_backlog(ordinal, enrollment_id, transition_id)
select ordinal, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
from pg_catalog.generate_series(1, 54) as ordinal;

insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    completed_at, idempotency_key, company_id, sending_inbox_id)
select backlog.enrollment_id, pg_temp.m11(151), pg_temp.m11(81), pg_temp.m11(121),
  pg_temp.m11(101), 'email', pg_temp.m11(111), 'stopped', pg_temp.m11(41), now(),
  'm11-deferred-backlog-' || backlog.ordinal::text, pg_temp.m11(21), pg_temp.m11(61)
from m11_deferred_backlog as backlog;

insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind, actor_member_id, state, recovery_attempts,
    recovery_reason, recovery_not_before, created_at)
select backlog.transition_id, backlog.enrollment_id, pg_temp.m11(91), pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(151), pg_temp.m11(101), pg_temp.m11(111),
  case when backlog.ordinal <= 26 then 'resume' else 'stop' end,
  case when backlog.ordinal <= 26 then 'mailbox_health' else 'manual' end,
  1, case when backlog.ordinal <= 26 then 'active' else 'stopped' end,
  pg_catalog.repeat('b', 64), 'member', pg_temp.m11(11), 'pending',
  case when backlog.ordinal <= 53 then 1 else 0 end,
  case when backlog.ordinal <= 26 then 'ineligible'
    when backlog.ordinal <= 53 then 'scope_unavailable' else null end,
  case when backlog.ordinal <= 53 then now() + interval '15 minutes' else null end,
  now() - case when backlog.ordinal <= 53 then interval '1 day' else interval '0 seconds' end
from m11_deferred_backlog as backlog;
grant select on m11_deferred_backlog to provena_worker;

select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
   where recovery_reason = 'ineligible' and id in (
     select transition_id from m11_deferred_backlog)),
  26, 'more than one recovery batch of ineligible controls remains audit-visible');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
   where recovery_reason = 'scope_unavailable' and id in (
     select transition_id from m11_deferred_backlog)),
  27, 'more than one recovery batch of transient scope failures remains audit-visible');
set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_recovery(25) as recovery
   join m11_deferred_backlog as backlog on backlog.transition_id = recovery.transition_id
   where backlog.ordinal <= 26),
  0, 'deferred ineligible controls consume no runnable recovery slots');
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_recovery(25) as recovery
   join m11_deferred_backlog as backlog on backlog.transition_id = recovery.transition_id
   where backlog.ordinal between 27 and 53),
  0, 'deferred scope failures consume no runnable recovery slots');
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_recovery(25) as recovery
   join m11_deferred_backlog as backlog on backlog.transition_id = recovery.transition_id
   where backlog.ordinal = 54),
  1, 'newer runnable safety work progresses behind both deferred backlogs');
reset role;
set local role provena_migrator;
update app.enrollment_control_transitions
set recovery_not_before = now() - interval '1 second'
where id = (select transition_id from m11_deferred_backlog where ordinal = 27);
set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer
   from private.list_enrollment_control_recovery(25) as recovery
   join m11_deferred_backlog as backlog on backlog.transition_id = recovery.transition_id
   where backlog.ordinal = 27),
  1, 'a transient scope failure returns to recovery when its durable backoff expires');
reset role;
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Immutability
-- ---------------------------------------------------------------------------

select throws_ok($$
  update app.enrollment_control_transitions set cause = 'reply'
  where id = '47000000-0000-4000-8000-000000000192'
$$, '23514', null, 'a transition''s cause is immutable');
select throws_ok($$
  delete from app.enrollment_control_transitions
  where id = '47000000-0000-4000-8000-000000000192'
$$, '23514', null, 'transitions are append-only');
select throws_ok($$
  update app.enrollment_control_transitions set state = 'pending'
  where id = '47000000-0000-4000-8000-000000000192'
$$, '23514', null, 'a settled transition cannot be reopened');
select throws_ok($$
  delete from app.enrollment_holds
  where sequence_enrollment_id = '47000000-0000-4000-8000-000000000164'
$$, '23514', null, 'holds are append-only');

-- ---------------------------------------------------------------------------
-- The worker-callable command
-- ---------------------------------------------------------------------------

insert into app.people(id, full_name) values (pg_temp.m11(105), 'Synthetic M11 Complaint Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.m11(115), pg_temp.m11(105), 'email', 'personal',
    'M11.Complaint@Example.Test'::extensions.citext,
    private.normalize_email('M11.Complaint@Example.Test')::extensions.citext, now(), now());
insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at) values
  (pg_temp.m11(126), pg_temp.m11(31), pg_temp.m11(105), pg_temp.m11(136), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.m11(136), pg_temp.m11(126), 1, pg_temp.m11(31), pg_temp.m11(21),
    'surfaced', 'system', 'manual', now());
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status) values
  (pg_temp.m11(156), pg_temp.m11(71), pg_temp.m11(81), pg_temp.m11(141),
    pg_temp.m11(126), pg_temp.m11(31), pg_temp.m11(105), now(), 'enrolled');
insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, idempotency_key,
    company_id, sending_inbox_id) values
  (pg_temp.m11(168), pg_temp.m11(156), pg_temp.m11(81), pg_temp.m11(126),
    pg_temp.m11(105), 'email', pg_temp.m11(115), 'active', pg_temp.m11(41),
    'm11-complaint-enrollment', pg_temp.m11(21), pg_temp.m11(61));

-- The complaint's source is a real delivery row rather than a bare identifier.
-- `company_suppressions.source_id` carries no foreign key today, so a synthetic
-- uuid would pass -- and would keep passing only until a later slice constrains
-- the column, at which point this suite would fail on somebody else's correct
-- migration rather than on anything M11 does. Using an actual row asserts the
-- same behaviour and is exact in both states.
insert into app.webhook_inbox(id, provider_connection_id, provider, external_event_id,
    event_type, payload_json, payload_sha256, signature_verified_at, received_at,
    next_attempt_at, retention_expires_at, correlation_id) values
  (pg_temp.m11(211), pg_temp.m11(41), 'instantly', 'm11-synthetic-complaint',
    'spam_complaint', pg_catalog.jsonb_build_object(
      'campaign_id', 'm11-provider-campaign-a',
      'lead_email', 'm11.complaint@example.test'),
    pg_catalog.repeat('3', 64), now(), now(),
    now(), now() + interval '30 days', pg_temp.m11(214));
insert into app.webhook_inbox(id, provider_connection_id, provider, external_event_id,
    event_type, payload_json, payload_sha256, signature_verified_at, received_at,
    next_attempt_at, retention_expires_at, correlation_id) values
  (pg_temp.m11(209), pg_temp.m11(42), 'heyreach', 'm11-wrong-provider-type',
    'spam_complaint', pg_catalog.jsonb_build_object(
      'campaign_id', 'm11-provider-campaign-a',
      'lead_email', 'm11.complaint@example.test'),
    pg_catalog.repeat('5', 64), now(), now(), now(), now() + interval '30 days',
    pg_temp.m11(215)),
  (pg_temp.m11(210), pg_temp.m11(41), 'instantly', 'm11-wrong-event-type',
    'email_bounced', pg_catalog.jsonb_build_object(
      'campaign_id', 'm11-provider-campaign-a',
      'lead_email', 'm11.complaint@example.test'),
    pg_catalog.repeat('6', 64), now(), now(), now(), now() + interval '30 days',
    pg_temp.m11(216));

set local role provena_worker;
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(41), pg_temp.m11(21), pg_temp.m11(105), pg_temp.m11(115),
    'manual', 'provider_event', pg_temp.m11(211), now(), pg_catalog.gen_random_uuid())),
  'invalid_request',
  'the triggered command accepts complaint evidence only, never a manual reason');
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(41), pg_temp.m11(21), pg_temp.m11(105), pg_temp.m11(115),
    'complaint', 'manual', pg_temp.m11(211), now(), pg_catalog.gen_random_uuid())),
  'invalid_request',
  'a complaint must be attributable to a provider event, not a manual source');
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(212), pg_temp.m11(21), pg_temp.m11(105), pg_temp.m11(115),
    'complaint', 'provider_event', pg_temp.m11(211), now(), pg_catalog.gen_random_uuid())),
  'actor_forbidden',
  'an unknown provider connection authorizes nothing');
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(41), pg_temp.m11(21), pg_temp.m11(105), pg_temp.m11(115),
    'complaint', 'provider_event', pg_temp.m11(209), now(), pg_catalog.gen_random_uuid())),
  'source_not_attributable',
  'a source row owned by another provider connection cannot authorize suppression');
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(42), pg_temp.m11(21), pg_temp.m11(105), pg_temp.m11(115),
    'complaint', 'provider_event', pg_temp.m11(209), now(), pg_catalog.gen_random_uuid())),
  'actor_forbidden',
  'a non-Instantly provider type cannot authorize complaint suppression');
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(41), pg_temp.m11(21), pg_temp.m11(105), pg_temp.m11(115),
    'complaint', 'provider_event', pg_temp.m11(210), now(), pg_catalog.gen_random_uuid())),
  'source_not_attributable',
  'a bounce cannot be relabelled as complaint evidence');
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(41), pg_temp.m11(21), pg_temp.m11(101), pg_temp.m11(111),
    'complaint', 'provider_event', pg_temp.m11(211), now(), pg_catalog.gen_random_uuid())),
  'source_not_attributable',
  'the complaint address and campaign must own the exact Person and contact');
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(41), pg_temp.m11(22), pg_temp.m11(105), pg_temp.m11(115),
    'complaint', 'provider_event', pg_temp.m11(211), now(), pg_catalog.gen_random_uuid())),
  'source_not_attributable',
  'the source campaign cannot be applied to a different Company');
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(41), pg_temp.m11(21), pg_temp.m11(105), pg_temp.m11(115),
    'complaint', 'provider_event', pg_temp.m11(211), now(), pg_catalog.gen_random_uuid())),
  'created',
  'attributable complaint evidence creates the suppression');
reset role;
set local role provena_migrator;

select is(
  (select created_by_actor_kind::text from app.company_suppressions
    where source_id = pg_temp.m11(211)),
  'provider', 'the provider is the actor, never a Member');
select is(
  (select created_by_member_id from app.company_suppressions
    where source_id = pg_temp.m11(211)),
  null, 'no Member id is attributed to a provider complaint');
select is(
  (select status::text from app.campaign_memberships where id = pg_temp.m11(156)),
  'blocked', 'the triggered command runs the same cascade and blocks the membership');

set local role provena_worker;
select is(
  (select outcome from private.apply_triggered_company_suppression(
    pg_temp.m11(41), pg_temp.m11(21), pg_temp.m11(105), pg_temp.m11(115),
    'complaint', 'provider_event', pg_temp.m11(211), now(), pg_catalog.gen_random_uuid())),
  'already_suppressed',
  'replaying the same provider observation is an outcome, not a second suppression');
reset role;
set local role provena_migrator;
select is(
  (select pg_catalog.count(*)::integer from app.company_suppressions
    where source_id = pg_temp.m11(211)),
  1, 'the replay wrote no second suppression row');
select is(
  (select pg_catalog.count(*)::integer
   from app.triggered_suppression_applications
   where source_webhook_inbox_id = pg_temp.m11(211)),
  1, 'the source observation has one durable replay receipt');
select is(
  (select provider_connection_id::text || '/' || company_id::text || '/'
      || person_id::text || '/' || contact_method_id::text
   from app.triggered_suppression_applications
   where source_webhook_inbox_id = pg_temp.m11(211)),
  pg_temp.m11(41)::text || '/' || pg_temp.m11(21)::text || '/'
    || pg_temp.m11(105)::text || '/' || pg_temp.m11(115)::text,
  'the replay receipt preserves exact provider, Company, Person, and contact ownership');
select throws_ok($$
  update app.triggered_suppression_applications
  set company_id = '47000000-0000-4000-8000-000000000022'
  where source_webhook_inbox_id = '47000000-0000-4000-8000-000000000211'
$$, '23514', null, 'the provider-event replay receipt is immutable');

-- ---------------------------------------------------------------------------
-- A state this migration does not know about reads as OPEN, not as absent.
--
-- Every predicate over a stored state here names the terminal values rather
-- than the live ones. The two are equivalent today, so nothing above can tell
-- them apart -- which is exactly why this case widens the state vocabulary the
-- way a later migration would and checks which way the predicates fail. A
-- reader that listed the live states would drop the unfamiliar one and leave
-- durable safety intent unrecovered, silently.
-- ---------------------------------------------------------------------------

insert into app.people(id, full_name) values (pg_temp.m11(107), 'Synthetic M11 Future-state Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.m11(117), pg_temp.m11(107), 'email', 'personal',
    'M11.Future@Example.Test'::extensions.citext,
    private.normalize_email('M11.Future@Example.Test')::extensions.citext, now(), now());
insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at) values
  (pg_temp.m11(128), pg_temp.m11(31), pg_temp.m11(107), pg_temp.m11(138), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.m11(138), pg_temp.m11(128), 1, pg_temp.m11(31), pg_temp.m11(21),
    'surfaced', 'system', 'manual', now());
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status) values
  (pg_temp.m11(158), pg_temp.m11(71), pg_temp.m11(81), pg_temp.m11(141),
    pg_temp.m11(128), pg_temp.m11(31), pg_temp.m11(107), now(), 'enrolled');
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    idempotency_key, company_id, sending_inbox_id) values
  (pg_temp.m11(167), pg_temp.m11(158), pg_temp.m11(81), pg_temp.m11(128), pg_temp.m11(107),
    'email', pg_temp.m11(117), 'active', pg_temp.m11(41), 'm11-enr-future',
    pg_temp.m11(21), pg_temp.m11(61));

-- Widen the vocabulary the way a later migration would. Rolled back with the
-- suite; nothing here changes the checked schema.
alter table app.enrollment_control_transitions
  drop constraint enrollment_control_transitions_state_check;
alter table app.enrollment_control_transitions
  add constraint enrollment_control_transitions_state_check check (
    state in ('pending', 'running', 'ambiguous', 'dispatching', 'done', 'failed', 'superseded')
  );

insert into app.enrollment_control_transitions(id, sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, contact_method_id, kind, cause, control_generation, desired_target,
    request_hash, actor_kind, actor_member_id, state)
values (pg_temp.m11(195), pg_temp.m11(167), pg_temp.m11(91), pg_temp.m11(71),
  pg_temp.m11(31), pg_temp.m11(21), pg_temp.m11(158), pg_temp.m11(107), pg_temp.m11(117),
  'stop', 'suppression', 1, 'stopped', pg_catalog.repeat('5', 64), 'member',
  pg_temp.m11(11), 'dispatching');

set local role provena_worker;
select is(
  (select pg_catalog.count(*)::integer from private.list_enrollment_control_recovery(100)
    where transition_id = pg_temp.m11(195)),
  1,
  'recovery offers intent in a state this migration never heard of, rather than dropping it');
reset role;
set local role provena_migrator;

select throws_ok($$
  insert into app.enrollment_control_transitions(sequence_enrollment_id,
    provider_campaign_id, campaign_id, role_id, company_id, campaign_membership_id,
    person_id, kind, cause, control_generation, desired_target, request_hash, actor_kind)
  values ('47000000-0000-4000-8000-000000000167', '47000000-0000-4000-8000-000000000091',
    '47000000-0000-4000-8000-000000000071', '47000000-0000-4000-8000-000000000031',
    '47000000-0000-4000-8000-000000000021', '47000000-0000-4000-8000-000000000158',
    '47000000-0000-4000-8000-000000000107', 'stop', 'manual', 2, 'stopped',
    repeat('6', 64), 'system')
$$, '23505', null,
  'the one-open-control index covers an unfamiliar state too, so it cannot be overtaken');

select * from finish();
rollback;
