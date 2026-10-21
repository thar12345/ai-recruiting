-- PRO-454: stopping a sourcing chat turn. The revision and the door's grants,
-- every refusal, a pending turn stopped, a turn stopped while a worker holds
-- its claim (every worker door then refuses it and no version is appended),
-- the slot and the thread's name given back, the conversation reads that leave
-- a cancelled turn out, and a turn that finished first being left alone.
begin;

select plan(58);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

-- ---------------------------------------------------------------------------
-- Revision and grants
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261021233100'
      and revision.minimum_runtime_revision = '20261021042258'
      and revision.release_sha is null
  ),
  'the chat turn stop revision keeps the previous runtime floor'
);

select has_function(
  'private', 'stop_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'the stop door exists'
);

select function_privs_are(
  'private', 'stop_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'],
  'the web runtime can stop a turn'
);

select function_privs_are(
  'private', 'stop_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'provena_worker', array[]::text[],
  'the worker runtime cannot stop a turn'
);

select function_privs_are(
  'private', 'stop_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'authenticated', array[]::text[],
  'the browser role cannot stop a turn'
);

select function_privs_are(
  'private', 'stop_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'anon', array[]::text[],
  'the anonymous role cannot stop a turn'
);

-- ---------------------------------------------------------------------------
-- Fixtures: a Role with three open threads (a blank one, a renamed one with a
-- saved version, and one for the question bundle), a thread for an analysis, a
-- second Role, and two Roles that are archived after their turn is requested
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000231001'),
  ('00000000-0000-4000-8000-000000231002');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  'stop-chat-turn-fixture@example.test',
  'Stop Chat Turn CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000231012',
  '00000000-0000-4000-8000-000000231002',
  'stop-chat-turn-revoked@example.test',
  'Stop Chat Turn Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000231021',
    'Stop Chat Turn Fixture',
    'stop-chat-turn-fixture',
    'America/New_York',
    '00000000-0000-4000-8000-000000231011'
  ),
  (
    '00000000-0000-4000-8000-000000231022',
    'Stop Chat Turn Closing Fixture',
    'stop-chat-turn-closing-fixture',
    'America/New_York',
    '00000000-0000-4000-8000-000000231011'
  );

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000231031',
    '00000000-0000-4000-8000-000000231021',
    'Head of Growth',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000231011'
  ),
  (
    '00000000-0000-4000-8000-000000231032',
    '00000000-0000-4000-8000-000000231021',
    'Other Role',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000231011'
  ),
  (
    '00000000-0000-4000-8000-000000231033',
    '00000000-0000-4000-8000-000000231022',
    'Closing Company Role',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000231011'
  ),
  (
    '00000000-0000-4000-8000-000000231034',
    '00000000-0000-4000-8000-000000231021',
    'Closing Role',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000231011'
  );

insert into app.role_brains (id, role_id)
values
  ('00000000-0000-4000-8000-000000231041', '00000000-0000-4000-8000-000000231031'),
  ('00000000-0000-4000-8000-000000231043', '00000000-0000-4000-8000-000000231033'),
  ('00000000-0000-4000-8000-000000231044', '00000000-0000-4000-8000-000000231034');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000231051',
    '00000000-0000-4000-8000-000000231041',
    1, 'human_edit'::app.brain_version_source, 1,
    'stop-chat-turn-fixture-checksum', '{}'::jsonb,
    '00000000-0000-4000-8000-000000231011'
  ),
  (
    '00000000-0000-4000-8000-000000231053',
    '00000000-0000-4000-8000-000000231043',
    1, 'human_edit'::app.brain_version_source, 1,
    'stop-chat-turn-fixture-checksum', '{}'::jsonb,
    '00000000-0000-4000-8000-000000231011'
  ),
  (
    '00000000-0000-4000-8000-000000231054',
    '00000000-0000-4000-8000-000000231044',
    1, 'human_edit'::app.brain_version_source, 1,
    'stop-chat-turn-fixture-checksum', '{}'::jsonb,
    '00000000-0000-4000-8000-000000231011'
  );

update app.role_brains as brain_row
set current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    ('00000000-0000-4000-8000-000000231041'::uuid, '00000000-0000-4000-8000-000000231051'::uuid),
    ('00000000-0000-4000-8000-000000231043'::uuid, '00000000-0000-4000-8000-000000231053'::uuid),
    ('00000000-0000-4000-8000-000000231044'::uuid, '00000000-0000-4000-8000-000000231054'::uuid)
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

insert into app.strategies (id, role_id, thread_number)
values
  ('00000000-0000-4000-8000-000000231061', '00000000-0000-4000-8000-000000231031', 1),
  ('00000000-0000-4000-8000-000000231062', '00000000-0000-4000-8000-000000231031', 2),
  ('00000000-0000-4000-8000-000000231063', '00000000-0000-4000-8000-000000231031', 3),
  ('00000000-0000-4000-8000-000000231064', '00000000-0000-4000-8000-000000231033', 1),
  ('00000000-0000-4000-8000-000000231065', '00000000-0000-4000-8000-000000231034', 1),
  ('00000000-0000-4000-8000-000000231066', '00000000-0000-4000-8000-000000231032', 1),
  ('00000000-0000-4000-8000-000000231067', '00000000-0000-4000-8000-000000231031', 4);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000231071',
    '00000000-0000-4000-8000-000000231062', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000231051',
    '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
    'Title includes Growth', 'No preferences yet', 'Synthetic stop fixture.',
    '00000000-0000-4000-8000-000000231011'
  ),
  (
    '00000000-0000-4000-8000-000000231072',
    '00000000-0000-4000-8000-000000231067', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000231051',
    '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
    'Title includes Growth', 'No preferences yet', 'Synthetic analysis fixture.',
    '00000000-0000-4000-8000-000000231011'
  );

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000231071',
  title = 'Renamed thread'
where id = '00000000-0000-4000-8000-000000231062';

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000231072'
where id = '00000000-0000-4000-8000-000000231067';

-- ---------------------------------------------------------------------------
-- Requests: turn A is pending on a blank thread, turn B is being answered on
-- the renamed thread
-- ---------------------------------------------------------------------------

create temporary table turn_a on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231031',
  'Find founding account executives who worked at Ramp',
  'stop-turn-a',
  '00000000-0000-4000-8000-0000002310f1',
  null, null,
  '00000000-0000-4000-8000-000000231061',
  'message'
) as created;

create temporary table turn_b on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231031',
  'Narrow it to New York',
  'stop-turn-b',
  '00000000-0000-4000-8000-0000002310f2',
  null, null,
  '00000000-0000-4000-8000-000000231062',
  'message'
) as created;

create temporary table claim_b on commit drop as
select claimed.*
from turn_b as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

grant select on turn_a, turn_b, claim_b to provena_web, provena_worker;

select is(
  (select outcome from turn_a) || ':' || (select outcome from turn_b),
  'created:created',
  'a message is requested on each thread'
);

select is(
  (select title from app.strategies where id = '00000000-0000-4000-8000-000000231061'),
  'Find founding account executives who worked at Ramp',
  'the first message named the blank thread'
);

select is(
  (select outcome from claim_b),
  'claimed',
  'a worker holds turn B'
);

-- ---------------------------------------------------------------------------
-- Refusals, as the web runtime
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231012',
      '00000000-0000-4000-8000-000000231002',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231061',
      (select turn_id from turn_a),
      '00000000-0000-4000-8000-0000002310f3'
    ) as stopped
  ),
  'actor_forbidden',
  'a revoked Member cannot stop a turn'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231002',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231061',
      (select turn_id from turn_a),
      '00000000-0000-4000-8000-0000002310f3'
    ) as stopped
  ),
  'actor_forbidden',
  'a Member id paired with another Member''s auth user cannot stop a turn'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231061',
      null,
      '00000000-0000-4000-8000-0000002310f3'
    ) as stopped
  ),
  'invalid_request',
  'a stop that names no turn is refused'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-0000002310ff',
      '00000000-0000-4000-8000-000000231061',
      (select turn_id from turn_a),
      '00000000-0000-4000-8000-0000002310f3'
    ) as stopped
  ),
  'role_not_found',
  'a Role that does not exist has no turn to stop'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231032',
      '00000000-0000-4000-8000-000000231061',
      (select turn_id from turn_a),
      '00000000-0000-4000-8000-0000002310f3'
    ) as stopped
  ),
  'thread_not_found',
  'another Role''s thread id cannot reach this Role''s turn'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231061',
      (select turn_id from turn_b),
      '00000000-0000-4000-8000-0000002310f3'
    ) as stopped
  ),
  'turn_not_found',
  'a turn of another thread is not found under this thread'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.string_agg(
      turn_row.status, ',' order by turn_row.member_message collate pg_catalog."C"
    )
    from app.sourcing_chat_turns as turn_row
    where turn_row.id in ((select turn_id from turn_a), (select turn_id from turn_b))
  ),
  'pending,processing',
  'no refusal changed either turn'
);

-- ---------------------------------------------------------------------------
-- Stopping the pending turn A
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome || ':' || stopped.member_message
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231061',
      (select turn_id from turn_a),
      '00000000-0000-4000-8000-0000002310f4'
    ) as stopped
  ),
  'stopped:Find founding account executives who worked at Ramp',
  'a pending turn is stopped and hands back the Member''s words'
);

reset role;
set local role provena_migrator;

select is(
  (
    select turn_row.status || ':' || coalesce(turn_row.error_code, 'none')
      || ':' || (turn_row.completed_at is not null)::text
      || ':' || (turn_row.result_version_id is null)::text
      || ':' || turn_row.lock_version::text
    from app.sourcing_chat_turns as turn_row
    where turn_row.id = (select turn_id from turn_a)
  ),
  'cancelled:none:true:true:1',
  'the turn is cancelled with no error and no result'
);

select is(
  (
    select job_row.status::text || ':' || (job_row.claim_token is null)::text
      || ':' || (job_row.lease_expires_at is null)::text
      || ':' || (job_row.completed_at is not null)::text
      || ':' || coalesce(job_row.error_code, 'none')
      || ':' || ai_row.status::text || ':' || (ai_row.completed_at is not null)::text
    from turn_a as created
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.ai_runs as ai_row on ai_row.id = created.ai_run_id
  ),
  'cancelled:true:true:true:none:cancelled:true',
  'its job and AI run are cancelled and the claim is cleared'
);

select is(
  (
    select audit_row.action || ':' || (audit_row.after_json ->> 'kind')
      || ':' || (audit_row.after_json ->> 'jobId')
      || ':' || (audit_row.before_json ->> 'status')
    from app.audit_events as audit_row
    where audit_row.resource_id = (select turn_id from turn_a)
      and audit_row.action = 'sourcing.chat_turn_stopped'
  ),
  'sourcing.chat_turn_stopped:message:' || (select job_id from turn_a)::text
    || ':pending',
  'the stop is audited with identifiers'
);

select ok(
  not exists (
    select 1
    from app.audit_events as audit_row
    where audit_row.action = 'sourcing.chat_turn_stopped'
      and (audit_row.before_json::text || audit_row.after_json::text) like '%Ramp%'
  ),
  'the audit record never carries the Member''s words'
);

select is(
  (
    select (strategy_row.title is null)::text
      || ':' || (strategy_row.current_version_id is null)::text
    from app.strategies as strategy_row
    where strategy_row.id = '00000000-0000-4000-8000-000000231061'
  ),
  'true:true',
  'the thread that only this message named reads as unnamed again, with no version'
);

select is(
  (select outcome from private.claim_sourcing_chat_turn((select job_id from turn_a))),
  'stale',
  'a worker that picks the stopped job up afterwards is refused'
);

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome || ':' || stopped.member_message
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231061',
      (select turn_id from turn_a),
      '00000000-0000-4000-8000-0000002310f5'
    ) as stopped
  ),
  'already_stopped:Find founding account executives who worked at Ramp',
  'stopping it again is the same as once'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.resource_id = (select turn_id from turn_a)
      and audit_row.action = 'sourcing.chat_turn_stopped'
  ),
  1,
  'the second stop wrote no second audit record'
);

-- The slot is free at once and the next message names the thread again.
create temporary table turn_a2 on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231031',
  'Find revenue leaders at Brex',
  'stop-turn-a2',
  '00000000-0000-4000-8000-0000002310f6',
  null, null,
  '00000000-0000-4000-8000-000000231061',
  'message'
) as created;

select is(
  (select outcome from turn_a2),
  'created',
  'a new message is accepted at once because the stopped turn freed the slot'
);

select is(
  (select title from app.strategies where id = '00000000-0000-4000-8000-000000231061'),
  'Find revenue leaders at Brex',
  'the new message names the thread'
);

select is(
  (
    select pg_catalog.jsonb_array_length(loaded.turns_json)::text
      || ':' || (loaded.turns_json -> 0 ->> 'memberMessage')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231061'
    ) as loaded
  ),
  '1:Find revenue leaders at Brex',
  'the conversation does not show the stopped turn'
);

-- ---------------------------------------------------------------------------
-- Stopping turn B while a worker holds its claim
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome || ':' || stopped.member_message
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231062',
      (select turn_id from turn_b),
      '00000000-0000-4000-8000-0000002310f7'
    ) as stopped
  ),
  'stopped:Narrow it to New York',
  'a turn a worker is answering is stopped'
);

reset role;
set local role provena_worker;

select is(
  (
    select completed.outcome
    from private.complete_sourcing_chat_turn(
      (select job_id from claim_b), (select ai_run_id from claim_b),
      (select claim_token from claim_b),
      null::jsonb, 'Which part of New York?', null::text, null::text,
      '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
      null::jsonb, null::jsonb
    ) as completed
  ),
  'stale',
  'the worker cannot complete the stopped turn'
);

select is(
  (
    select failed.outcome
    from private.fail_sourcing_chat_turn(
      (select job_id from claim_b), (select ai_run_id from claim_b),
      (select claim_token from claim_b),
      'provider_timeout', false, null::text, null::jsonb
    ) as failed
  ),
  'stale',
  'the worker cannot fail the stopped turn'
);

select is(
  (
    select progress.outcome
    from private.record_sourcing_chat_turn_progress(
      (select job_id from claim_b), (select claim_token from claim_b),
      'drafting_filters', null, 1, 0
    ) as progress
  ),
  'not_found',
  'the worker cannot record progress on the stopped turn'
);

select is(
  (
    select admitted.outcome
    from private.admit_sourcing_chat_lookup(
      (select job_id from claim_b), (select claim_token from claim_b), 'search'
    ) as admitted
  ),
  'not_found',
  'the worker is refused another provider lookup for the stopped turn'
);

select is(
  (select claimed.outcome from private.claim_sourcing_chat_turn((select job_id from claim_b)) as claimed),
  'stale',
  'a retry of the stopped job cannot claim it again'
);

select is(
  (select dead_lettered.outcome from private.dead_letter_sourcing_chat_turn((select job_id from claim_b)) as dead_lettered),
  'replayed',
  'the failure handler leaves the stopped job alone'
);

reset role;
set local role provena_migrator;

select is(
  (
    select turn_row.status || ':' || job_row.status::text || ':' || ai_row.status::text
      || ':' || (job_row.claim_token is null)::text
    from app.sourcing_chat_turns as turn_row
    join app.job_runs as job_row on job_row.id = turn_row.job_run_id
    join app.ai_runs as ai_row on ai_row.id = turn_row.ai_run_id
    where turn_row.id = (select turn_id from turn_b)
  ),
  'cancelled:cancelled:cancelled:true',
  'the refused worker doors left the turn cancelled'
);

select is(
  (
    select (select pg_catalog.count(*) from app.strategy_versions as version_row
        where version_row.strategy_id = strategy_row.id)::text
      || ':' || (strategy_row.current_version_id = '00000000-0000-4000-8000-000000231071')::text
      || ':' || strategy_row.title
    from app.strategies as strategy_row
    where strategy_row.id = '00000000-0000-4000-8000-000000231062'
  ),
  '1:true:Renamed thread',
  'no filters were applied and a renamed thread keeps its name'
);

create temporary table turn_b2 on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231031',
  'Narrow it to Boston',
  'stop-turn-b2',
  '00000000-0000-4000-8000-0000002310f8',
  null, null,
  '00000000-0000-4000-8000-000000231062',
  'message'
) as created;

select is(
  (
    select created.outcome
      || ':' || (turn_row.strategy_id = '00000000-0000-4000-8000-000000231062')::text
      || ':' || (turn_row.base_version_id = '00000000-0000-4000-8000-000000231071')::text
    from turn_b2 as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'created:true:true',
  'the next message on the thread starts from the unchanged version'
);

-- The worker role has no way in.
reset role;
set local role provena_worker;

select throws_ok(
  $$
    select * from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231062',
      '00000000-0000-4000-8000-000000231099',
      '00000000-0000-4000-8000-0000002310f9'
    )
  $$,
  '42501',
  null,
  'the worker runtime is refused the stop door'
);

reset role;
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- A thread that has other messages keeps its name, and a question bundle is
-- answerable again once the later message that made it stale is stopped
-- ---------------------------------------------------------------------------

create temporary table turn_c on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231031',
  'Find growth marketers',
  'stop-turn-c',
  '00000000-0000-4000-8000-0000002310fa',
  null, null,
  '00000000-0000-4000-8000-000000231063',
  'message'
) as created;

create temporary table claim_c on commit drop as
select claimed.*
from turn_c as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

create temporary table complete_c on commit drop as
select completed.*
from claim_c as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  null::jsonb, 'Which stage?', null::text, null::text,
  '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
  '[{"id":"stage","prompt":"Which stage?","options":[{"id":"seed","label":"Seed"},{"id":"growth","label":"Growth"}],"defaultOptionId":"seed"}]'::jsonb,
  null::jsonb
) as completed;

-- Every turn here is written in one transaction, so they share a created_at.
-- Backdate the first message so the later one is unambiguously the newest.
update app.sourcing_chat_turns
set created_at = pg_catalog.transaction_timestamp() - interval '30 seconds'
where id = (select turn_id from turn_c);

create temporary table turn_d on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231031',
  'Actually, make it seed stage',
  'stop-turn-d',
  '00000000-0000-4000-8000-0000002310fb',
  null, null,
  '00000000-0000-4000-8000-000000231063',
  'message'
) as created;

grant select on turn_c, turn_d to provena_web;

select is(
  (select outcome from complete_c) || ':' || (select outcome from turn_d),
  'unchanged:created',
  'the first message asked a question and a later message followed it'
);

select is(
  (
    select answered.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      null,
      'stop-answer-while-later',
      '00000000-0000-4000-8000-0000002310fc',
      (select turn_id from turn_c),
      '[{"questionId":"stage","optionId":"seed"}]'::jsonb,
      '00000000-0000-4000-8000-000000231063',
      'message'
    ) as answered
  ),
  'question_turn_stale',
  'the question cannot be answered while a later message stands after it'
);

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231063',
      (select turn_id from turn_d),
      '00000000-0000-4000-8000-0000002310fd'
    ) as stopped
  ),
  'stopped',
  'the later message is stopped'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231063',
      (select turn_id from turn_c),
      '00000000-0000-4000-8000-0000002310fe'
    ) as stopped
  ),
  'already_settled',
  'a turn that finished first is left as it is'
);

reset role;
set local role provena_migrator;

select is(
  (
    select turn_row.status || ':' || (turn_row.agent_reply is not null)::text
      || ':' || (strategy_row.title is not null)::text
    from app.sourcing_chat_turns as turn_row
    join app.strategies as strategy_row on strategy_row.id = turn_row.strategy_id
    where turn_row.id = (select turn_id from turn_c)
  ),
  'succeeded:true:true',
  'the finished turn keeps its answer and the thread keeps its name'
);

select is(
  (
    select strategy_row.title
    from app.strategies as strategy_row
    where strategy_row.id = '00000000-0000-4000-8000-000000231063'
  ),
  'Find growth marketers',
  'stopping a later message does not unname a thread another message named'
);

create temporary table answer_f on commit drop as
select answered.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231031',
  null,
  'stop-answer-after-stop',
  '00000000-0000-4000-8000-0000002310ea',
  (select turn_id from turn_c),
  '[{"questionId":"stage","optionId":"seed"}]'::jsonb,
  '00000000-0000-4000-8000-000000231063',
  'message'
) as answered;

grant select on answer_f to provena_web;

select is(
  (select outcome from answer_f),
  'created',
  'with the later message stopped, the first message''s question is the newest and can be answered'
);

select is(
  (
    select pg_catalog.jsonb_array_length(loaded.turns_json)::text
      || ':' || (loaded.turns_json -> 0 ->> 'memberMessage')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231063'
    ) as loaded
  ),
  '2:Find growth marketers',
  'the conversation shows the first message and its answer, not the stopped one'
);

-- The answer turn's message is text the request door composed from the chosen
-- options, not words the Member typed, so stopping it hands nothing back to
-- the composer, and the question can be answered again.
reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome || ':' || coalesce(stopped.member_message, 'none')
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231063',
      (select turn_id from answer_f),
      '00000000-0000-4000-8000-0000002310ee'
    ) as stopped
  ),
  'stopped:none',
  'a stopped question-bundle answer hands no composed text back'
);

select is(
  (
    select stopped.outcome || ':' || coalesce(stopped.member_message, 'none')
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231063',
      (select turn_id from answer_f),
      '00000000-0000-4000-8000-0000002310ef'
    ) as stopped
  ),
  'already_stopped:none',
  'stopping it again hands back nothing either'
);

reset role;
set local role provena_migrator;

select is(
  (
    select answered.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      null,
      'stop-answer-again',
      '00000000-0000-4000-8000-0000002310ed',
      (select turn_id from turn_c),
      '[{"questionId":"stage","optionId":"growth"}]'::jsonb,
      '00000000-0000-4000-8000-000000231063',
      'message'
    ) as answered
  ),
  'created',
  'with the answer stopped, the question can be answered again'
);

-- ---------------------------------------------------------------------------
-- An analysis turn can be stopped through the door
-- ---------------------------------------------------------------------------

create temporary table turn_e on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231031',
  '',
  'stop-turn-e',
  '00000000-0000-4000-8000-0000002310eb',
  null, null,
  '00000000-0000-4000-8000-000000231067',
  'analysis'
) as created;

grant select on turn_e to provena_web;

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome || ':' || coalesce(stopped.member_message, 'none')
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231031',
      '00000000-0000-4000-8000-000000231067',
      (select turn_id from turn_e),
      '00000000-0000-4000-8000-0000002310ec'
    ) as stopped
  ),
  'stopped:none',
  'an analysis is stopped and has no draft to hand back'
);

reset role;
set local role provena_migrator;

select is(
  (
    select turn_row.status || ':' || job_row.status::text
      || ':' || (select pg_catalog.count(*) from app.strategy_versions as version_row
          where version_row.strategy_id = turn_row.strategy_id)::text
    from app.sourcing_chat_turns as turn_row
    join app.job_runs as job_row on job_row.id = turn_row.job_run_id
    where turn_row.id = (select turn_id from turn_e)
  ),
  'cancelled:cancelled:1',
  'the analysis is cancelled and the thread''s version is untouched'
);

-- ---------------------------------------------------------------------------
-- The cancelled state is a closed one
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$ update app.sourcing_chat_turns set error_code = 'provider_timeout' where id = %L $$,
    (select turn_id from turn_a)
  ),
  '23514',
  null,
  'a cancelled turn cannot carry an error code'
);

select throws_ok(
  format(
    $$ update app.sourcing_chat_turns set completed_at = null where id = %L $$,
    (select turn_id from turn_a)
  ),
  '23514',
  null,
  'a cancelled turn cannot be left without a completion time'
);

select throws_ok(
  format(
    $$ update app.sourcing_chat_turns set status = 'paused' where id = %L $$,
    (select turn_id from turn_a)
  ),
  '23514',
  null,
  'the status set stays closed'
);

-- ---------------------------------------------------------------------------
-- Scope that changes after the turn was requested
-- ---------------------------------------------------------------------------

create temporary table turn_f on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231033',
  'Find CFOs',
  'stop-turn-f',
  '00000000-0000-4000-8000-0000002310ed',
  null, null,
  '00000000-0000-4000-8000-000000231064',
  'message'
) as created;

create temporary table turn_g on commit drop as
select created.*
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000231011',
  '00000000-0000-4000-8000-000000231001',
  '00000000-0000-4000-8000-000000231034',
  'Find controllers',
  'stop-turn-g',
  '00000000-0000-4000-8000-0000002310ee',
  null, null,
  '00000000-0000-4000-8000-000000231065',
  'message'
) as created;

grant select on turn_f, turn_g to provena_web;

update app.companies
set status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000231022';

update app.roles
set status = 'archived'::app.role_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000231034';

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231033',
      '00000000-0000-4000-8000-000000231064',
      (select turn_id from turn_f),
      '00000000-0000-4000-8000-0000002310ef'
    ) as stopped
  ),
  'role_not_found',
  'a Role of an archived Company is out of scope'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000231011',
      '00000000-0000-4000-8000-000000231001',
      '00000000-0000-4000-8000-000000231034',
      '00000000-0000-4000-8000-000000231065',
      (select turn_id from turn_g),
      '00000000-0000-4000-8000-0000002310f0'
    ) as stopped
  ),
  'role_locked',
  'an archived Role refuses the stop'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.string_agg(turn_row.status, ',' order by turn_row.role_id)
    from app.sourcing_chat_turns as turn_row
    where turn_row.id in ((select turn_id from turn_f), (select turn_id from turn_g))
  ),
  'pending,pending',
  'neither refusal changed its turn'
);

reset role;

select * from finish();
rollback;
