-- SND-05/M9: ordered campaign controls and compatible fenced effects.
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- One assertion per statement, deliberately: a set-returning assertion counts
-- once to the runner and N times to a call-counting shim, and this suite's
-- declared plan must not depend on which rule the reader applies.
begin;
select plan(106);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.m9(n integer) returns uuid language sql immutable as $fn$
  select ('45000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
-- The successful day must still be open to configuration when this suite runs.
-- Keep the historical unmeasured/closed-day negative fixtures unchanged.
create function pg_temp.m9_day() returns date language sql stable as $fn$
  select pg_catalog.date_trunc('week',pg_catalog.transaction_timestamp() at time zone 'America/Chicago')::date + 8;
$fn$;
create function pg_temp.m9_window(p_hour integer) returns timestamptz language sql stable as $fn$
  select (pg_temp.m9_day()+pg_catalog.make_interval(hours=>p_hour)) at time zone 'America/Chicago';
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed, 'sha256'), 'hex');
$fn$;
create function pg_temp.m9_snapshot() returns jsonb language sql immutable as $fn$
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

insert into auth.users(id) values (pg_temp.m9(1)), (pg_temp.m9(2));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.m9(11), pg_temp.m9(1), 'm9-cpl@example.test', 'Synthetic M9 CPL'),
  (pg_temp.m9(12), pg_temp.m9(2), 'm9-other@example.test', 'Other synthetic CPL');

-- Two Roles in ONE Company, each with its own mailbox, plus a second Company.
-- The same-Company pair is what isolates the Role predicate: a cross-Company
-- mailbox is already refused by a composite foreign key, so it cannot tell us
-- whether the Role check exists at all.
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.m9(21), 'M9 Company A', 'm9-company-a', 'UTC', pg_temp.m9(11)),
  (pg_temp.m9(22), 'M9 Company B', 'm9-company-b', 'UTC', pg_temp.m9(11));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.m9(31), pg_temp.m9(21), 'M9 Role A1', 'active', 'UTC', pg_temp.m9(11)),
  (pg_temp.m9(32), pg_temp.m9(21), 'M9 Role A2', 'active', 'UTC', pg_temp.m9(11)),
  (pg_temp.m9(33), pg_temp.m9(22), 'M9 Role B1', 'active', 'UTC', pg_temp.m9(11));
insert into app.sending_domains(id, company_id, role_id, domain_name, status, ordered_at, provisioning_started_at, created_by_member_id) values
  (pg_temp.m9(41), pg_temp.m9(21), pg_temp.m9(31), 'm9-a1.example'::extensions.citext, 'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.m9(11)),
  (pg_temp.m9(42), pg_temp.m9(21), pg_temp.m9(32), 'm9-a2.example'::extensions.citext, 'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.m9(11)),
  (pg_temp.m9(43), pg_temp.m9(22), pg_temp.m9(33), 'm9-b1.example'::extensions.citext, 'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.m9(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, display_name, status, config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.m9(51), 'instantly', 'global', 'global', 'Synthetic Instantly', 'connected', '{}', '{}', now(), pg_temp.m9(11));
insert into app.sending_inboxes(id, sending_domain_id, company_id, local_part, email, first_name, last_name, title,
    warmup_status, warmup_enabled, warmup_started_at, warmup_health_score, provider_connection_id) values
  (pg_temp.m9(61), pg_temp.m9(41), pg_temp.m9(21), 'sam', 'sam@m9-a1.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent', 'ready', true, now() - interval '500 hours', 99, pg_temp.m9(51)),
  (pg_temp.m9(62), pg_temp.m9(42), pg_temp.m9(21), 'sam', 'sam@m9-a2.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent', 'ready', true, now() - interval '500 hours', 99, pg_temp.m9(51)),
  (pg_temp.m9(63), pg_temp.m9(43), pg_temp.m9(22), 'sam', 'sam@m9-b1.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent', 'ready', true, now() - interval '500 hours', 99, pg_temp.m9(51));
\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns(id, company_id, role_id, created_by_member_id) values
  (pg_temp.m9(71), pg_temp.m9(21), pg_temp.m9(31), pg_temp.m9(11));
insert into app.campaign_versions(id, campaign_id, company_id, version_number, schema_version, created_by_member_id, origin, content_hash) values
  (pg_temp.m9(81), pg_temp.m9(71), pg_temp.m9(21), 1, 1, pg_temp.m9(11), 'cpl_edited', pg_catalog.repeat('a', 64));
insert into app.campaign_steps(campaign_version_id, position, day_offset, subject_template, body_template, template_variables_json) values
  (pg_temp.m9(81), 1, 0, 'Synthetic subject', '<p>Synthetic M9 copy.</p>', '[]'),
  (pg_temp.m9(81), 2, 3, null, '<p>Synthetic M9 follow-up.</p>', '[]');
update app.campaigns set current_version_id = pg_temp.m9(81),
  client_reviewed_version_id = pg_temp.m9(81), client_reviewed_by_member_id = pg_temp.m9(11),
  client_reviewed_at = now()
where id = pg_temp.m9(71);

-- Three ledger days on this Role's own mailbox: measured and within allowance,
-- open but unmeasured, and a closed weekday. The unmeasured row is the state
-- the nullable counts exist to represent, so it has to be insertable here or
-- the assertions about it prove nothing.
insert into app.mailbox_send_ledger(company_id, sending_inbox_id, policy_day,
    policy_snapshot_json, send_time_zone, window_start_at, window_end_at,
    total_allowance, ramp_day, sent_count)
values
  (pg_temp.m9(21), pg_temp.m9(61), pg_temp.m9_day(), pg_temp.m9_snapshot(),
    'America/Chicago', pg_temp.m9_window(8),
    pg_temp.m9_window(16), 10, 1, 3),
  (pg_temp.m9(21), pg_temp.m9(61), date '2026-09-09', pg_temp.m9_snapshot(),
    'America/Chicago', timestamptz '2026-09-09 13:00:00+00',
    timestamptz '2026-09-09 21:00:00+00', 10, 1, null),
  (pg_temp.m9(21), pg_temp.m9(61), date '2026-09-12', pg_temp.m9_snapshot(),
    'America/Chicago', null, null, 0, 1, null);

create temporary table m9_results(name text primary key, value jsonb) on commit drop;
grant select, insert, update on m9_results to provena_web, provena_worker;

-- ---------------------------------------------------------------------------
-- Revision, ownership and the closed doors
-- ---------------------------------------------------------------------------

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20260908020000'
      and minimum_runtime_revision = '20260907221500'
      and release_sha is null),
  'M9 advances MAX and carries the highest floor already applied, because stored floors may not step backwards');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_class
    where relnamespace = 'app'::regnamespace
      and relname in ('provider_campaigns', 'provider_campaign_transitions',
        'provider_campaign_serializations', 'provider_campaign_control_requests')
      and relrowsecurity),
  4,
  'all four new tables carry row level security');

select ok(
  not exists(
    select 1 from pg_catalog.unnest(array['public', 'anon', 'authenticated',
      'service_role', 'provena_web', 'provena_worker']) as caller(name)
    cross join pg_catalog.unnest(array['app.provider_campaigns',
      'app.provider_campaign_transitions', 'app.provider_campaign_serializations',
      'app.provider_campaign_control_requests']) as target(relation)
    where pg_catalog.has_table_privilege(caller.name, target.relation, 'SELECT')),
  'no runtime or API identity reads the new tables directly');

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array['app.provider_campaigns',
      'app.provider_campaign_transitions', 'app.provider_campaign_serializations',
      'app.provider_campaign_control_requests']) as target(relation)
    where pg_catalog.has_table_privilege('provena_backup', target.relation, 'SELECT')),
  4,
  'the backup identity can export all four tables');

select ok(
  pg_catalog.has_function_privilege('provena_web',
    'private.launch_campaign(uuid,uuid,uuid,bigint,uuid)', 'EXECUTE'),
  'the web role keeps the launch door after the signature change');

select ok(
  not pg_catalog.has_function_privilege('provena_worker',
    'private.launch_campaign(uuid,uuid,uuid,bigint,uuid)', 'EXECUTE'),
  'the worker cannot launch a campaign');

select ok(
  not pg_catalog.has_function_privilege('provena_web',
    'private.claim_provider_campaign_control(uuid,uuid,uuid,integer)', 'EXECUTE'),
  'the web role cannot claim a provider control');

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.settle_provider_campaign_control(uuid,uuid,bigint,uuid,bigint,text,text,text)', 'EXECUTE'),
  'the worker settles controls');

select ok(
  not exists(
    select 1 from pg_catalog.unnest(array['public', 'anon', 'authenticated',
      'service_role', 'provena_web', 'provena_backup']) as caller(name)
    where pg_catalog.has_function_privilege(caller.name,
      'private.claim_provider_effect_fenced(text,text,text,integer,uuid)', 'EXECUTE')),
  'the fenced effect door is worker-only');

-- Both day-authorization doors, in the direction an accidental widening shows
-- up in: the worker uses them below, which proves the grant exists, but only
-- this proves nobody else has it.
select ok(
  not exists(
    select 1 from pg_catalog.unnest(array['public', 'anon', 'authenticated',
      'service_role', 'provena_web', 'provena_backup']) as caller(name)
    cross join pg_catalog.unnest(array[
      'private.request_provider_campaign_day_authorization(uuid,date,bigint)',
      'private.record_provider_campaign_day_authorization(uuid,uuid,bigint,date,integer,timestamptz,timestamptz)'
    ]) as door(signature)
    where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'neither day-authorization door is reachable by the web, API or backup identities');

-- ---------------------------------------------------------------------------
-- Company and Role scope
-- ---------------------------------------------------------------------------

-- The leak this prevents: Role A1's campaign sending from Role A2's mailbox.
-- Both belong to Company A, so every composite foreign key here is satisfied
-- and only the trigger stands between the two Roles.
select throws_ok($$
  insert into app.provider_campaigns(campaign_id, role_id, company_id, sending_inbox_id, provider_connection_id)
  values ('45000000-0000-4000-8000-000000000071', '45000000-0000-4000-8000-000000000031',
    '45000000-0000-4000-8000-000000000021', '45000000-0000-4000-8000-000000000062',
    '45000000-0000-4000-8000-000000000051')
$$, '23514', null,
  'a mailbox belonging to another Role in the same Company cannot serve this campaign');

select throws_ok($$
  insert into app.provider_campaigns(campaign_id, role_id, company_id, sending_inbox_id, provider_connection_id)
  values ('45000000-0000-4000-8000-000000000071', '45000000-0000-4000-8000-000000000031',
    '45000000-0000-4000-8000-000000000021', '45000000-0000-4000-8000-000000000063',
    '45000000-0000-4000-8000-000000000051')
$$, '23514', null,
  'a mailbox belonging to another Company is refused, the Role guard reaching it before the keys do');

-- The trigger is BEFORE INSERT, so it shadows every composite key above. The
-- keys are the backstop if the trigger is ever dropped or narrowed, and a
-- backstop nothing exercises is indistinguishable from one that is missing --
-- so each is isolated here by suspending the guard that hides it.
alter table app.provider_campaigns disable trigger provider_campaigns_role_guard;

select throws_ok($$
  insert into app.provider_campaigns(campaign_id, role_id, company_id, sending_inbox_id, provider_connection_id)
  values ('45000000-0000-4000-8000-000000000071', '45000000-0000-4000-8000-000000000031',
    '45000000-0000-4000-8000-000000000021', '45000000-0000-4000-8000-000000000063',
    '45000000-0000-4000-8000-000000000051')
$$, '23503', null,
  'with the Role guard suspended, the mailbox composite key still refuses another Company''s mailbox');

select throws_ok($$
  insert into app.provider_campaigns(campaign_id, role_id, company_id, sending_inbox_id, provider_connection_id)
  values ('45000000-0000-4000-8000-000000000071', '45000000-0000-4000-8000-000000000032',
    '45000000-0000-4000-8000-000000000021', '45000000-0000-4000-8000-000000000061',
    '45000000-0000-4000-8000-000000000051')
$$, '23503', null,
  'with the Role guard suspended, the campaign composite key still refuses a Role the campaign does not belong to');

alter table app.provider_campaigns enable trigger provider_campaigns_role_guard;

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_trigger
    where tgrelid = 'app.provider_campaigns'::regclass
      and tgname = 'provider_campaigns_role_guard'
      and tgenabled = 'O'),
  1,
  'the Role guard is enabled again, so no later assertion runs without it');

-- ---------------------------------------------------------------------------
-- Launch
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into m9_results
select 'launch-blocked', pg_catalog.to_jsonb(launched)
from private.launch_campaign(pg_temp.m9(11), pg_temp.m9(1), pg_temp.m9(71), null, pg_temp.m9(91)) as launched;
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'launch-blocked'), 'blocked',
  'launch still refuses without an email_eligible member, exactly as M3 did');

select ok(
  (select value->'unmet_gates' from m9_results where name = 'launch-blocked')
    @> '["published_members"]'::jsonb,
  'the refusal still names the published-members gate');

select is((select pg_catalog.count(*)::integer from app.provider_campaigns), 0,
  'a blocked launch creates no provider campaign');

-- Give the campaign a publishable member through the existing doors.
insert into app.people(id, full_name) values (pg_temp.m9(101), 'Synthetic M9 candidate');
insert into app.contact_methods(id, person_id, kind, classification, value, normalized_value,
    verification_status, verified_at, first_seen_at, last_seen_at)
values (pg_temp.m9(111), pg_temp.m9(101), 'email', 'personal', 'm9-candidate@example.test',
  'm9-candidate@example.test', 'verified', now(), now(), now());
insert into m9_results
select 'candidacy', pg_catalog.to_jsonb(opened)
from private.open_candidacy(pg_temp.m9(31), pg_temp.m9(101), 'system', null, null, null, null,
  'm9_fixture', null, now(), null, null) as opened;
insert into m9_results
select 'approved', pg_catalog.to_jsonb(moved)
from private.transition_candidate((select (value->>'candidacy_id')::uuid from m9_results where name = 'candidacy'),
  'cpl_approved', 'member', pg_temp.m9(11), null, null, null, 'review_action', null, null, null, now(), null, null, null) as moved;
insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id, published_by_member_id,
    idempotency_key, confirmed_at, request_hash)
values (pg_temp.m9(121), pg_temp.m9(71), pg_temp.m9(81), pg_temp.m9(11), 'm9-batch-1', now(),
  private.campaign_publication_request_hash(
    array[(select (value->>'candidacy_id')::uuid from m9_results where name = 'candidacy')]));
insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id,
    candidacy_id, role_id, person_id, status, selected_contact_method_id, published_at)
values (pg_temp.m9(131), pg_temp.m9(71), pg_temp.m9(81), pg_temp.m9(121),
  (select (value->>'candidacy_id')::uuid from m9_results where name = 'candidacy'),
  pg_temp.m9(31), pg_temp.m9(101), 'email_eligible', pg_temp.m9(111), now());

savepoint compatibility_halted;
update app.sending_inboxes set halted_at=now(),halt_reason='operator',health_status='halted' where id=pg_temp.m9(61);
set local role provena_web;
insert into m9_results select 'compatibility_halted',pg_catalog.to_jsonb(launched)
  from private.launch_campaign(pg_temp.m9(11),pg_temp.m9(1),pg_temp.m9(71),null,pg_temp.m9(99)) as launched;
set local role provena_migrator;
select is((select value->>'outcome' from m9_results where name='compatibility_halted'),'launched',
  'halted provisioned launch retains its intent-only compatibility contract');
select is((select (value->>'provider_campaign_count')::integer from m9_results where name='compatibility_halted'),1,
  'halted provisioned launch creates the original mailbox intent');
select is((select (value->>'effective_daily_cap')::integer from m9_results where name='compatibility_halted'),
  (select inbox_daily_send_cap::integer from app.sending_policy where id),
  'halted provisioned launch retains a non-null policy capacity');
insert into m9_results select 'compatibility_halted_event',jsonb_build_object('transitionId',t.id,'correlationId',o.correlation_id)
  from app.provider_campaign_transitions t join app.outbox_events o on o.id=t.outbox_event_id
  where t.campaign_id=pg_temp.m9(71);
set local role provena_worker;
select is(private.load_sending_launch_event(
  (select (value->>'transitionId')::uuid from m9_results where name='compatibility_halted_event'),
  (select (value->>'correlationId')::uuid from m9_results where name='compatibility_halted_event'))->>'outcome','blocked',
  'halted provisioned launch still blocks provider dispatch');
rollback to compatibility_halted;

savepoint compatibility_retired_domain;
update app.sending_domains set retired_at=now() where id=(select sending_domain_id from app.sending_inboxes where id=pg_temp.m9(61));
set local role provena_web;
insert into m9_results select 'compatibility_retired_domain',pg_catalog.to_jsonb(launched)
  from private.launch_campaign(pg_temp.m9(11),pg_temp.m9(1),pg_temp.m9(71),null,pg_temp.m9(99)) as launched;
set local role provena_migrator;
select is((select value->>'outcome' from m9_results where name='compatibility_retired_domain'),'launched',
  'retired-domain provisioned launch retains its intent-only compatibility contract');
select is((select (value->>'provider_campaign_count')::integer from m9_results where name='compatibility_retired_domain'),1,
  'retired-domain provisioned launch creates the original mailbox intent');
select is((select (value->>'effective_daily_cap')::integer from m9_results where name='compatibility_retired_domain'),
  (select inbox_daily_send_cap::integer from app.sending_policy where id),
  'retired-domain provisioned launch retains a non-null policy capacity');
insert into m9_results select 'compatibility_retired_domain_event',jsonb_build_object('transitionId',t.id,'correlationId',o.correlation_id)
  from app.provider_campaign_transitions t join app.outbox_events o on o.id=t.outbox_event_id
  where t.campaign_id=pg_temp.m9(71);
set local role provena_worker;
select is(private.load_sending_launch_event(
  (select (value->>'transitionId')::uuid from m9_results where name='compatibility_retired_domain_event'),
  (select (value->>'correlationId')::uuid from m9_results where name='compatibility_retired_domain_event'))->>'outcome','blocked',
  'retired-domain provisioned launch still blocks provider dispatch');
rollback to compatibility_retired_domain;

create temporary table m9_outbox_before(total bigint) on commit drop;
insert into m9_outbox_before select pg_catalog.count(*) from app.outbox_events;

set local role provena_web;
insert into m9_results
select 'launched', pg_catalog.to_jsonb(launched)
from private.launch_campaign(pg_temp.m9(11), pg_temp.m9(1), pg_temp.m9(71), null, pg_temp.m9(92)) as launched;
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'launched'), 'launched',
  'an eligible member launches the campaign');

select is((select (value->>'provider_campaign_count')::integer from m9_results where name = 'launched'), 1,
  'launch reports exactly the one ready mailbox it created a provider campaign for');

select is(
  (select sending_inbox_id from app.provider_campaigns where campaign_id = pg_temp.m9(71)),
  pg_temp.m9(61),
  'the provider campaign is attached to this Role''s own mailbox');

select is((select launch_state from app.provider_campaigns where campaign_id = pg_temp.m9(71)), 'queued',
  'the provider campaign starts queued rather than claiming any provider state');

select is((select next_control_ordinal from app.provider_campaigns where campaign_id = pg_temp.m9(71)), 1::bigint,
  'the control lane starts at ordinal 1, which the application contract requires to be positive');

select is((select desired_generation from app.provider_campaigns where campaign_id = pg_temp.m9(71)), 1::bigint,
  'the desired generation starts at 1, not 0');

select is((select pg_catalog.count(*)::integer from app.provider_campaign_transitions
    where campaign_id = pg_temp.m9(71) and kind = 'launch' and step = 'create' and state = 'pending'), 1,
  'launch appends exactly one immutable launch intent');

-- Decision C, made testable: an event whose type no dispatcher claims is never
-- claimed and never dead-lettered, so appending one would accumulate silently.
select is(
  (select pg_catalog.count(*) from app.outbox_events) - (select total from m9_outbox_before),
  1::bigint,
  'launch atomically appends the event now that SND-06 registers its consumer');

select is((select authorization_state from app.provider_campaigns where campaign_id = pg_temp.m9(71)), 'unverified',
  'a newly launched provider campaign has no day authorization');

-- ---------------------------------------------------------------------------
-- The authorization evidence gate
-- ---------------------------------------------------------------------------

-- `confirmed` must be unreachable while any piece of evidence is missing. A
-- partial row is the shape a coalesce-to-zero bug would produce.
select throws_ok($$
  update app.provider_campaigns
  set authorization_state = 'confirmed', authorized_ledger_day = pg_temp.m9_day()
  where campaign_id = '45000000-0000-4000-8000-000000000071'
$$, '23514', null,
  'authorization cannot read confirmed while its window, limit and transition are unknown');

select throws_ok($$
  update app.provider_campaigns
  set authorization_confirmed_at = now()
  where campaign_id = '45000000-0000-4000-8000-000000000071'
$$, '23514', null,
  'an unverified authorization cannot carry a confirmation timestamp');

select lives_ok($$
  update app.provider_campaigns
  set authorization_state = 'waiting_window', authorized_ledger_day = pg_temp.m9_day()
  where campaign_id = '45000000-0000-4000-8000-000000000071'
$$, 'waiting_window is reachable without full evidence, so a closed window is distinguishable from a verified one');

-- Every not-null check above would pass while citing another campaign's
-- verified day; only the composite key makes the evidence be about this one.
select throws_ok($$
  update app.provider_campaigns
  set authorized_transition_id = '45000000-0000-4000-8000-000000000999'
  where campaign_id = '45000000-0000-4000-8000-000000000071'
$$, '23503', null,
  'an authorization cannot pin a transition that does not belong to this provider campaign');

-- ---------------------------------------------------------------------------
-- Immutability
-- ---------------------------------------------------------------------------

select throws_ok($$
  update app.provider_campaign_transitions set inputs_json = '{"tampered":true}'::jsonb
$$, '23514', null,
  'a transition''s immutable input snapshot cannot be rewritten');

select throws_ok($$
  delete from app.provider_campaign_transitions
$$, '23514', null,
  'transitions are append-only');

select throws_ok($$
  update app.provider_campaign_transitions set desired_generation = 99
$$, '23514', null,
  'a transition cannot be re-pointed at a different generation');

-- ---------------------------------------------------------------------------
-- The subject and operation matrix
-- ---------------------------------------------------------------------------

-- `update` and `configure_day` both derive the effect name
-- instantly_campaign_update. They are collision-free only because their
-- subjects can never coincide, so this constraint is load-bearing rather than
-- a restatement of the application's parser.
select throws_ok($$
  insert into app.provider_campaign_control_requests(provider_campaign_id, control_ordinal,
    subject_kind, subject_id, operation, request_hash, desired_generation)
  select id, 90, 'send_release_batch', id, 'configure_day', pg_catalog.repeat('b',64), 1
  from app.provider_campaigns limit 1
$$, '23514', null,
  'a release batch cannot carry a day-configuration operation');

select throws_ok($$
  insert into app.provider_campaign_control_requests(provider_campaign_id, control_ordinal,
    subject_kind, subject_id, operation, request_hash, desired_generation)
  select id, 91, 'enrollment_control_transition', id, 'activate', pg_catalog.repeat('b',64), 1
  from app.provider_campaigns limit 1
$$, '23514', null,
  'a lead control cannot activate a campaign');

select throws_ok($$
  insert into app.provider_campaign_control_requests(provider_campaign_id, control_ordinal,
    subject_kind, subject_id, operation, request_hash, desired_generation)
  select id, 92, 'provider_campaign_transition', id, 'leads_add', pg_catalog.repeat('b',64), 1
  from app.provider_campaigns limit 1
$$, '23514', null,
  'a campaign transition cannot push leads');

select throws_ok($$
  insert into app.provider_campaign_control_requests(provider_campaign_id, control_ordinal,
    subject_kind, subject_id, operation, request_hash, desired_generation)
  select id, 0, 'provider_campaign_transition', id, 'create', pg_catalog.repeat('b',64), 1
  from app.provider_campaigns limit 1
$$, '23514', null,
  'ordinal zero is refused, because the application contract cannot represent it');

-- ---------------------------------------------------------------------------
-- Effect fencing: the compatibility claim, made checkable
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into m9_results
select 'fenced-claim', pg_catalog.to_jsonb(claimed)
from private.claim_provider_effect_fenced('provider_effect:instantly',
  'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141',
  'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141', 120, pg_temp.m9(151)) as claimed;
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'fenced-claim'), 'claimed',
  'the fenced door claims a fresh effect');

select is((select value->>'claim_generation' from m9_results where name = 'fenced-claim'), '1',
  'a first fenced claim is generation 1');

-- The whole point of A: an unfenced completer must not settle a fenced row.
select throws_ok($$
  select private.complete_provider_effect('provider_effect:instantly',
    'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141', 'x', 'provider_campaign')
$$, '55000', null,
  'the legacy completion door refuses a fenced row');

select is(
  (select status from app.idempotency_records
    where idempotency_key = 'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141'),
  'processing',
  'the refused legacy completion left the fenced row exactly as it was');

select is(
  (select private.release_provider_effect('provider_effect:instantly',
    'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141')),
  false,
  'the legacy release door cannot delete a fenced claim');

select is(
  (select pg_catalog.count(*)::integer from app.idempotency_records
    where idempotency_key = 'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141'),
  1,
  'the fenced row survived the legacy release attempt');

-- Compatibility in the other direction: an unfenced row still behaves exactly
-- as suite 21 describes, and the fenced door will not adopt it.
set local role provena_worker;
insert into m9_results
select 'unfenced-claim', pg_catalog.to_jsonb(claimed)
from private.claim_provider_effect('provider_effect:instantly',
  'v1|instantly_domain_order|45000000-0000-4000-8000-000000000161',
  'v1|instantly_domain_order|45000000-0000-4000-8000-000000000161', 120) as claimed;
insert into m9_results
select 'adopt-unfenced', pg_catalog.to_jsonb(claimed)
from private.claim_provider_effect_fenced('provider_effect:instantly',
  'v1|instantly_domain_order|45000000-0000-4000-8000-000000000161',
  'v1|instantly_domain_order|45000000-0000-4000-8000-000000000161', 120, pg_temp.m9(152)) as claimed;
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'unfenced-claim'), 'claimed',
  'the unfenced door still claims, so Enrichment and provisioning are untouched');

select is((select value->>'outcome' from m9_results where name = 'adopt-unfenced'), 'unfenced_conflict',
  'the fenced door refuses to adopt an unfenced claim whose holder could never learn it was superseded');

select lives_ok($$
  select private.complete_provider_effect('provider_effect:instantly',
    'v1|instantly_domain_order|45000000-0000-4000-8000-000000000161', 'ext-1', 'sending_domain')
$$, 'the legacy completion door still settles an unfenced row');

select is(
  (select status from app.idempotency_records
    where idempotency_key = 'v1|instantly_domain_order|45000000-0000-4000-8000-000000000161'),
  'completed',
  'the unfenced row completed through its original door');

-- A stale holder presenting the wrong generation settles nothing.
set local role provena_worker;
insert into m9_results
select 'stale-settle', pg_catalog.to_jsonb(private.settle_provider_effect_fenced(
  'provider_effect:instantly',
  'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141',
  pg_temp.m9(151), 99, 'completed', 'ext-2', 'provider_campaign', null));
insert into m9_results
select 'wrong-token-settle', pg_catalog.to_jsonb(private.settle_provider_effect_fenced(
  'provider_effect:instantly',
  'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141',
  pg_temp.m9(199), 1, 'completed', 'ext-3', 'provider_campaign', null));
set local role provena_migrator;

select is((select value from m9_results where name = 'stale-settle'), 'false'::jsonb,
  'a settler presenting a superseded generation is told it is stale');

select is((select value from m9_results where name = 'wrong-token-settle'), 'false'::jsonb,
  'a settler presenting another holder''s token is told it is stale');

select is(
  (select status from app.idempotency_records
    where idempotency_key = 'v1|instantly_campaign_create|45000000-0000-4000-8000-000000000141'),
  'processing',
  'neither stale settlement moved the row');

-- ---------------------------------------------------------------------------
-- The ordered control lane
-- ---------------------------------------------------------------------------

-- The worker cannot read these tables directly -- which is the point of the
-- default-deny grants asserted above -- so the identifiers are captured here,
-- under the migrator, and passed in the way a real caller passes them.
insert into m9_results
select 'ids', pg_catalog.jsonb_build_object(
  'providerCampaignId', (select id from app.provider_campaigns limit 1),
  'transitionId', (select id from app.provider_campaign_transitions limit 1));

set local role provena_worker;
insert into m9_results
select 'enqueue-1', pg_catalog.to_jsonb(queued)
from m9_results as ids
cross join lateral private.enqueue_provider_campaign_control(pg_temp.m9(171),
  (ids.value->>'providerCampaignId')::uuid, 'provider_campaign_transition',
  (ids.value->>'transitionId')::uuid, 'create', pg_temp.sha('one'), 1) as queued
where ids.name = 'ids';
insert into m9_results
select 'enqueue-replay', pg_catalog.to_jsonb(queued)
from m9_results as ids
cross join lateral private.enqueue_provider_campaign_control(pg_temp.m9(171),
  (ids.value->>'providerCampaignId')::uuid, 'provider_campaign_transition',
  (ids.value->>'transitionId')::uuid, 'create', pg_temp.sha('one'), 1) as queued
where ids.name = 'ids';
insert into m9_results
select 'enqueue-changed', pg_catalog.to_jsonb(queued)
from m9_results as ids
cross join lateral private.enqueue_provider_campaign_control(pg_temp.m9(171),
  (ids.value->>'providerCampaignId')::uuid, 'provider_campaign_transition',
  (ids.value->>'transitionId')::uuid, 'create', pg_temp.sha('two'), 1) as queued
where ids.name = 'ids';
insert into m9_results
select 'enqueue-2', pg_catalog.to_jsonb(queued)
from m9_results as ids
cross join lateral private.enqueue_provider_campaign_control(pg_temp.m9(172),
  (ids.value->>'providerCampaignId')::uuid, 'provider_campaign_transition',
  (ids.value->>'transitionId')::uuid, 'activate', pg_temp.sha('three'), 1) as queued
where ids.name = 'ids';
set local role provena_migrator;

select is((select value->>'control_ordinal' from m9_results where name = 'enqueue-1'), '1',
  'the first control in a lane takes ordinal 1');

select is((select value->>'outcome' from m9_results where name = 'enqueue-replay'), 'replayed',
  'an exact replay returns the slot it already holds rather than taking a second one');

select is((select value->>'outcome' from m9_results where name = 'enqueue-changed'), 'fingerprint_conflict',
  'a changed payload under the same request id is refused, not silently re-scoped');

-- subject_id is polymorphic and carries no foreign key, so these are the only
-- thing standing between a control lane and a subject that does not exist.
set local role provena_worker;
insert into m9_results
select 'subject-missing', pg_catalog.to_jsonb(queued)
from m9_results as ids
cross join lateral private.enqueue_provider_campaign_control(pg_temp.m9(193),
  (ids.value->>'providerCampaignId')::uuid, 'provider_campaign_transition',
  pg_temp.m9(999), 'create', pg_temp.sha('ghost'), 1) as queued
where ids.name = 'ids';
insert into m9_results
select 'subject-batch', pg_catalog.to_jsonb(queued)
from m9_results as ids
cross join lateral private.enqueue_provider_campaign_control(pg_temp.m9(195),
  (ids.value->>'providerCampaignId')::uuid, 'send_release_batch',
  pg_temp.m9(998), 'leads_add', pg_temp.sha('batch'), 1) as queued
where ids.name = 'ids';
insert into m9_results
select 'subject-enrollment', pg_catalog.to_jsonb(queued)
from m9_results as ids
cross join lateral private.enqueue_provider_campaign_control(pg_temp.m9(196),
  (ids.value->>'providerCampaignId')::uuid, 'enrollment_control_transition',
  pg_temp.m9(997), 'lead_stop', pg_catalog.repeat('a', 64), 1) as queued
where ids.name = 'ids';
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'subject-missing'), 'subject_missing',
  'a control naming a transition that does not exist is refused rather than enqueued on trust');

select is(
  (select value->>'outcome' from m9_results where name = 'subject-batch'),
  case when pg_catalog.to_regclass('app.send_release_batches') is null
    then 'subject_kind_unavailable' else 'subject_missing' end,
  'an unknown release-batch subject is refused, as unavailable before M10 creates that table and as missing after');

select is(
  (select value->>'outcome' from m9_results where name = 'subject-enrollment'),
  case when pg_catalog.to_regclass('app.enrollment_control_transitions') is null
    then 'subject_kind_unavailable' else 'subject_missing' end,
  'an unknown enrollment-control subject is refused, as unavailable before M11 creates that table and as missing after');

select is((select value->>'control_ordinal' from m9_results where name = 'enqueue-2'), '2',
  'the next control takes the next ordinal in the same lane');

-- Ordering is the property that per-function concurrency cannot supply.
set local role provena_worker;
insert into m9_results
select 'claim-overtake', pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.m9(172), pg_temp.m9(181), pg_temp.m9(182), 120) as claimed;
insert into m9_results
select 'claim-first', pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.m9(171), pg_temp.m9(183), pg_temp.m9(184), 120) as claimed;
insert into m9_results
select 'claim-again', pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.m9(171), pg_temp.m9(185), pg_temp.m9(186), 120) as claimed;
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'claim-overtake'), 'predecessor_unresolved',
  'a later control cannot overtake an unresolved predecessor in its lane');

select is((select value->>'outcome' from m9_results where name = 'claim-first'), 'claimed',
  'the head of the lane claims');

select is((select value->>'mode' from m9_results where name = 'claim-first'), 'perform',
  'a freshly claimed effect may perform rather than only reconcile');

select is((select value->>'outcome' from m9_results where name = 'claim-again'), 'in_flight',
  'a second worker cannot claim a control whose lease is still held');

-- Settlement under a superseded generation is evidence, never a new permit.
set local role provena_migrator;
update app.provider_campaigns set desired_generation = desired_generation + 1;
set local role provena_worker;
insert into m9_results
select 'settle-superseded', pg_catalog.to_jsonb(settled)
from private.settle_provider_campaign_control(pg_temp.m9(171), pg_temp.m9(183), 1,
  pg_temp.m9(184), 1, 'confirmed', 'readback', 'ext-campaign-1') as settled;
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'settle-superseded'), 'settled',
  'a confirmed provider result is still recorded after the campaign moved on');

select is((select value->>'projection' from m9_results where name = 'settle-superseded'), 'evidence_only',
  'a confirmed result for a superseded generation is retained as evidence, never projected as current');

select is(
  (select launch_state from app.provider_campaigns limit 1),
  'queued',
  'the superseded settlement did not move the campaign''s own state');

-- ---------------------------------------------------------------------------
-- Day authorization against M8's ledger
-- ---------------------------------------------------------------------------

-- Three ledger days on this Role's own mailbox: measured and within allowance,
-- open but unmeasured, and a closed weekday. The unmeasured row is the state
-- the nullable counts exist to represent, so it has to be insertable here or
-- the assertions below prove nothing about it.

select is(
  (select over_allowance from app.mailbox_send_ledger where policy_day = date '2026-09-09'),
  null::boolean,
  'an unmeasured day reads as unknown rather than compliant, which is what makes the next assertion real');

-- The protocol's own door, rather than a hand-built row: it is what pins the
-- window and allowance from the stored ledger.
insert into m9_results
select 'day-request', pg_catalog.to_jsonb(requested)
from app.provider_campaigns as provider_row
cross join lateral private.request_provider_campaign_day_authorization(
  provider_row.id, pg_temp.m9_day(), provider_row.desired_generation) as requested;
insert into m9_results
select 'day-request-replay', pg_catalog.to_jsonb(requested)
from app.provider_campaigns as provider_row
cross join lateral private.request_provider_campaign_day_authorization(
  provider_row.id, pg_temp.m9_day(), provider_row.desired_generation) as requested;
insert into m9_results
select 'day-request-absent', pg_catalog.to_jsonb(requested)
from app.provider_campaigns as provider_row
cross join lateral private.request_provider_campaign_day_authorization(
  provider_row.id, date '2026-01-01', provider_row.desired_generation) as requested;

select is((select value->>'outcome' from m9_results where name = 'day-request'), 'requested',
  'the first opening of a day requests its authorization');

select is((select value->>'outcome' from m9_results where name = 'day-request-replay'), 'replayed',
  'a repeated opening returns the transition it already has rather than ordering a second day configuration');

select is((select value->>'transition_id' from m9_results where name = 'day-request'),
  (select value->>'transition_id' from m9_results where name = 'day-request-replay'),
  'and the replay is the same transition, not a duplicate');

select is((select value->>'outcome' from m9_results where name = 'day-request-absent'), 'no_ledger_day',
  'a day the ledger never stored cannot be requested');

select is(
  (select inputs_json->>'totalAllowance' from app.provider_campaign_transitions
    where kind = 'authorize_day'),
  '10',
  'the immutable snapshot pins the stored allowance rather than anything a caller supplied');

-- The uniqueness the protocol names. A second row for the same campaign, day
-- and generation is what would let two day configurations reach the provider.
select throws_ok($$
  insert into app.provider_campaign_transitions(provider_campaign_id, campaign_id, role_id,
    company_id, kind, step, state, desired_generation, request_hash, inputs_json, ledger_day)
  select provider_campaign_id, campaign_id, role_id, company_id, 'authorize_day',
    'configure_day', 'pending', desired_generation, pg_catalog.repeat('d', 64),
    inputs_json, ledger_day
  from app.provider_campaign_transitions where kind = 'authorize_day'
$$, '23505', null,
  'a second authorize_day for the same campaign, day and generation is refused');

-- The typed column is what makes that index reachable; a row that forgot to say
-- which day it is about would otherwise slip past it as a NULL.
select throws_ok($$
  insert into app.provider_campaign_transitions(provider_campaign_id, campaign_id, role_id,
    company_id, kind, step, state, desired_generation, request_hash, inputs_json)
  select provider_campaign_id, campaign_id, role_id, company_id, 'authorize_day',
    'configure_day', 'pending', 99, pg_catalog.repeat('e', 64), inputs_json
  from app.provider_campaign_transitions where kind = 'authorize_day'
$$, '23514', null,
  'an authorize_day transition cannot omit the day it is about');

select throws_ok($$
  insert into app.provider_campaign_transitions(provider_campaign_id, campaign_id, role_id,
    company_id, kind, step, state, desired_generation, request_hash, inputs_json, ledger_day)
  select provider_campaign_id, campaign_id, role_id, company_id, 'pause', 'pause',
    'pending', 99, pg_catalog.repeat('f', 64), inputs_json, ledger_day
  from app.provider_campaign_transitions where kind = 'authorize_day'
$$, '23514', null,
  'and a transition that is not about a day cannot carry one');

insert into m9_results
select 'day-subject', pg_catalog.jsonb_build_object(
  'providerCampaignId', (select id from app.provider_campaigns),
  'transitionId', (select id from app.provider_campaign_transitions where kind = 'authorize_day'));

-- Ordinal 2 was minted for the generation the pause superseded. It can never be
-- claimed and has no settlement path, so unless claiming abandons it, the
-- ordering rule turns into a permanent block on this lane.
set local role provena_worker;
insert into m9_results
select 'claim-superseded', pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.m9(172), pg_temp.m9(187), pg_temp.m9(188), 120) as claimed;
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'claim-superseded'), 'stale',
  'a control minted for a superseded generation is refused');

select is(
  (select state from app.provider_campaign_control_requests where control_ordinal = 2),
  'abandoned',
  'and it is abandoned rather than left queued, so it cannot block its lane forever');

-- The previous settlement released the lane, so the authorizing worker takes it
-- again through the ordinary door rather than having its fence handed to it.
set local role provena_worker;
insert into m9_results
select 'day-enqueue', pg_catalog.to_jsonb(queued)
from m9_results as ids
cross join lateral private.enqueue_provider_campaign_control(pg_temp.m9(191),
  (ids.value->>'providerCampaignId')::uuid, 'provider_campaign_transition',
  (ids.value->>'transitionId')::uuid, 'configure_day', pg_temp.sha('day'), 2) as queued
where ids.name = 'day-subject';
insert into m9_results
select 'day-claim', pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.m9(191), pg_temp.m9(192), pg_temp.m9(193), 120) as claimed;
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name = 'day-claim'), 'claimed',
  'the authorizing worker holds the lane before it touches the day');

insert into m9_results
select 'day-ids', pg_catalog.jsonb_build_object(
  'transitionId', (select value->>'transitionId' from m9_results where name = 'day-subject'),
  'ownerToken', (select value->>'owner_token' from m9_results where name = 'day-claim'),
  'ownerGeneration', (select value->>'owner_generation' from m9_results where name = 'day-claim'));

set local role provena_worker;
insert into m9_results
select 'day-unmeasured', pg_catalog.to_jsonb(private.record_provider_campaign_day_authorization(
  (ids.value->>'transitionId')::uuid, (ids.value->>'ownerToken')::uuid,
  (ids.value->>'ownerGeneration')::bigint, date '2026-09-09', 10,
  timestamptz '2026-09-09 13:00:00+00', timestamptz '2026-09-09 21:00:00+00'))
from m9_results as ids where ids.name = 'day-ids';
set local role provena_migrator;

select is((select value from m9_results where name = 'day-unmeasured'), '"incomplete_evidence"'::jsonb,
  'a day whose sends were never measured blocks authorization instead of reading as a compliant zero');

select is((select authorization_state from app.provider_campaigns), 'blocked',
  'the unmeasured day leaves the campaign blocked, never confirmed');

set local role provena_worker;
insert into m9_results
select 'day-closed', pg_catalog.to_jsonb(private.record_provider_campaign_day_authorization(
  (ids.value->>'transitionId')::uuid, (ids.value->>'ownerToken')::uuid,
  (ids.value->>'ownerGeneration')::bigint, date '2026-09-12', 10,
  timestamptz '2026-09-12 13:00:00+00', timestamptz '2026-09-12 21:00:00+00'))
from m9_results as ids where ids.name = 'day-ids';
insert into m9_results
select 'day-mismatch', pg_catalog.to_jsonb(private.record_provider_campaign_day_authorization(
  (ids.value->>'transitionId')::uuid, (ids.value->>'ownerToken')::uuid,
  (ids.value->>'ownerGeneration')::bigint, pg_temp.m9_day(), 30,
  pg_temp.m9_window(8), pg_temp.m9_window(16)))
from m9_results as ids where ids.name = 'day-ids';
insert into m9_results
select 'day-confirmed', pg_catalog.to_jsonb(private.record_provider_campaign_day_authorization(
  (ids.value->>'transitionId')::uuid, (ids.value->>'ownerToken')::uuid,
  (ids.value->>'ownerGeneration')::bigint, pg_temp.m9_day(), 10,
  pg_temp.m9_window(8), pg_temp.m9_window(16)))
from m9_results as ids where ids.name = 'day-ids';
set local role provena_migrator;

select is((select value from m9_results where name = 'day-closed'), '"window_closed"'::jsonb,
  'a closed weekday is a definite answer, distinct from missing evidence');

select is((select value from m9_results where name = 'day-mismatch'), '"readback_mismatch"'::jsonb,
  'a provider limit disagreeing with the stored allowance is refused rather than trusted');

select is((select value from m9_results where name = 'day-confirmed'), '"confirmed"'::jsonb,
  'a measured, within-allowance day matching the readback confirms');

select is((select confirmed_daily_limit from app.provider_campaigns), 10,
  'the confirmed limit is M8''s stored allowance, which M9 compares and never computes');

select ok(
  (select authorized_transition_id from app.provider_campaigns) is not null
    and (select authorization_confirmed_at from app.provider_campaigns) is not null,
  'confirming pins the exact transition and the moment, satisfying the evidence constraint');

select throws_ok($$
  update app.provider_campaigns set authorized_ledger_day = date '2026-01-01'
$$, '23503', null,
  'a day the ledger does not hold for this mailbox cannot be pinned');

-- ---------------------------------------------------------------------------
-- Operator tasks
-- ---------------------------------------------------------------------------

-- The function and the table check are widened together; widening one alone
-- turns every Sending task into a constraint violation at insert time.
set local role provena_worker;
insert into m9_results
select 'operator-task', pg_catalog.to_jsonb(private.raise_operator_task(
  'sending_attention', 'm9-sending-attention', 'provider_campaign',
  (ids.value->>'providerCampaignId')::uuid, 'synthetic_reason'))
from m9_results as ids where ids.name = 'ids';
set local role provena_migrator;

select ok((select value from m9_results where name = 'operator-task') <> 'null'::jsonb,
  'a Sending operator task is raised through the widened function and accepted by the widened table check');

select is((select type from app.operator_tasks where dedupe_key = 'm9-sending-attention'), 'sending_attention',
  'the task carries the new Sending type');

select throws_ok($$
  select private.raise_operator_task('sending_attention', 'm9-bad-subject', 'candidate',
    '45000000-0000-4000-8000-000000000071', 'synthetic_reason')
$$, '22023', null,
  'the widened subject list is still closed');

select ok(
  (select outbox_event_id from app.provider_campaign_transitions where kind='launch' limit 1) is not null,
  'SND-06 atomically attaches a launch outbox event to the immutable transition');

select is(
  (select event_type from app.outbox_events where id=(select outbox_event_id from app.provider_campaign_transitions where kind='launch' limit 1)),
  'provena/provider-campaign.launch.requested.v1',
  'the registered launch consumer receives the exact event name');

select is(
  (select payload_json->>'recordId' from app.outbox_events where id=(select outbox_event_id from app.provider_campaign_transitions where kind='launch' limit 1)),
  (select id::text from app.provider_campaign_transitions where kind='launch' limit 1),
  'the IDs-only envelope points at the exact durable transition');

select is(
  (select pg_catalog.count(*)::integer from app.outbox_events where event_type like '%lead%'),
  0,
  'inactive preparation appends no lead-add intent');

-- Serialization needs a current launch; the control tests superseded the first one.
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.m9(371),pg_temp.m9(21),pg_temp.m9(32),pg_temp.m9(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
    created_by_member_id,origin,content_hash) values
  (pg_temp.m9(381),pg_temp.m9(371),pg_temp.m9(21),1,1,pg_temp.m9(11),'cpl_edited',pg_temp.sha('serialization-copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
    body_template,template_variables_json)
select pg_temp.m9(381),position,day_offset,subject_template,body_template,template_variables_json
from app.campaign_steps where campaign_version_id=pg_temp.m9(81);
update app.campaigns set status='launched',current_version_id=pg_temp.m9(381),
  launched_version_id=pg_temp.m9(381),launched_at=now(),
  client_reviewed_version_id=pg_temp.m9(381),client_reviewed_by_member_id=pg_temp.m9(11),
  client_reviewed_at=now() where id=pg_temp.m9(371);
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,launch_state,desired_state,desired_generation) values
  (pg_temp.m9(391),pg_temp.m9(371),pg_temp.m9(32),pg_temp.m9(21),pg_temp.m9(62),
    pg_temp.m9(51),'queued','inactive',1);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
    company_id,kind,step,state,desired_generation,request_hash,inputs_json,
    created_by_member_id) values
  (pg_temp.m9(401),pg_temp.m9(391),pg_temp.m9(371),pg_temp.m9(32),pg_temp.m9(21),
    'launch','create','pending',1,pg_temp.sha('serialization-launch'),pg_catalog.jsonb_build_object(
      'schemaVersion',1,'targetState','active','campaignVersionId',pg_temp.m9(381),
      'sendingInboxId',pg_temp.m9(62),'mailboxAddress','sam@m9-a2.example',
      'desiredGeneration',1),pg_temp.m9(11));

insert into m9_results
select 'launch-event', pg_catalog.jsonb_build_object(
  'transitionId', t.id, 'correlationId', o.correlation_id)
from app.provider_campaign_transitions t
join app.outbox_events o on o.id=t.outbox_event_id
where t.id=pg_temp.m9(401);

set local role provena_worker;
insert into m9_results
select 'load-wrong-correlation', private.load_sending_launch_event(
  (ids.value->>'transitionId')::uuid, pg_temp.m9(999))
from m9_results ids where ids.name='launch-event';
insert into m9_results
select 'load-correlated', private.load_sending_launch_event(
  (ids.value->>'transitionId')::uuid, (ids.value->>'correlationId')::uuid)
from m9_results ids where ids.name='launch-event';
insert into m9_results
select 'serialization-recorded', private.record_sending_launch_serialization(
  (ids.value->>'transitionId')::uuid, pg_temp.sha('payload'), pg_temp.sha('prepared'),
  (select value->'source' from m9_results where name='load-correlated'),
  '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":3}]'::jsonb)
from m9_results ids where ids.name='launch-event';
insert into m9_results
select 'serialization-conflict', private.record_sending_launch_serialization(
  (ids.value->>'transitionId')::uuid, pg_temp.sha('payload'), pg_temp.sha('changed-prepared'),
  (select value->'source' from m9_results where name='load-correlated'),
  '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":3}]'::jsonb)
from m9_results ids where ids.name='launch-event';
set local role provena_migrator;

select is((select value->>'outcome' from m9_results where name='load-wrong-correlation'), 'missing',
  'the sensitive reload refuses a correlation id from another delivery');

select is((select value->>'outcome' from m9_results where name='load-correlated'), 'loaded',
  'the exact outbox correlation reloads the pinned launch input');

select is((select value->>'outcome' from m9_results where name='serialization-recorded'), 'recorded',
  'the worker records serialization before crossing the provider boundary');

select is((select value->>'preparedRequestHash' from m9_results where name='serialization-recorded'), pg_temp.sha('prepared'),
  'serialization returns the exact full prepared request hash it durably bound');

select is((select (value->>'outcome')||':'||(value->>'reason') from m9_results where name='serialization-conflict'), 'blocked:fingerprint_conflict',
  'a replay with changed pinned sender or safety input is refused');

select throws_ok($$
  update app.provider_campaign_serializations set prepared_request_hash=pg_temp.sha('mutated')
$$, '23514', null,
  'the prepared request hash cannot change after the pre-provider boundary');

select * from finish();
rollback;
