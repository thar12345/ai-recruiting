-- F3: chat plumbing with a fake agent. Every outcome of the request, claim,
-- complete, fail and dead-letter doors is asserted here, plus the workspace
-- read now returning turns.
begin;

select plan(66);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260918000000'
      and revision.minimum_runtime_revision = '20260917042941'
      and revision.release_sha is null
  ),
  'sourcing chat turn persistence records an additive schema revision'
);

-- ---------------------------------------------------------------------------
-- The functions this migration installs
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(
      function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
      order by function_row.proname
    )
    from pg_catalog.pg_proc as function_row
    where function_row.oid in (
      pg_catalog.to_regprocedure('private.load_sourcing_workspace(uuid,uuid,uuid)'),
      pg_catalog.to_regprocedure(
        'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid)'
      ),
      pg_catalog.to_regprocedure('private.claim_sourcing_chat_turn(uuid)'),
      pg_catalog.to_regprocedure(
        'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
        || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)'
      ),
      pg_catalog.to_regprocedure(
        'private.fail_sourcing_chat_turn(uuid,uuid,uuid,text,boolean,'
        || 'text,jsonb)'
      ),
      pg_catalog.to_regprocedure('private.dead_letter_sourcing_chat_turn(uuid)')
    )
  ),
  array[
    'claim_sourcing_chat_turn:provena_migrator:true:search_path=""',
    'complete_sourcing_chat_turn:provena_migrator:true:search_path=""',
    'dead_letter_sourcing_chat_turn:provena_migrator:true:search_path=""',
    'fail_sourcing_chat_turn:provena_migrator:true:search_path=""',
    'load_sourcing_workspace:provena_migrator:true:search_path=""',
    'request_sourcing_chat_turn:provena_migrator:true:search_path=""'
  ]::text[],
  'every door this migration installs or replaces is migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.load_sourcing_workspace(uuid,uuid,uuid)',
        'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the web runtime executes the workspace loader and the turn request door'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.claim_sourcing_chat_turn(uuid)',
        'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
          || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)',
        'private.fail_sourcing_chat_turn(uuid,uuid,uuid,text,boolean,text,jsonb)',
        'private.dead_letter_sourcing_chat_turn(uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_worker', signatures.signature, 'EXECUTE'
    )
  ),
  4,
  'the worker runtime executes the claim, complete, fail and dead-letter doors'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_worker', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.load_sourcing_workspace(uuid,uuid,uuid)',
        'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches either web door'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.claim_sourcing_chat_turn(uuid)',
        'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
          || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)',
        'private.fail_sourcing_chat_turn(uuid,uuid,uuid,text,boolean,text,jsonb)',
        'private.dead_letter_sourcing_chat_turn(uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, web or backup identity reaches any worker-only door'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array['provena_web', 'provena_worker']
    ) as role_names(role_name)
    where pg_catalog.has_table_privilege(
      role_names.role_name, 'app.sourcing_chat_turns', 'SELECT'
    )
  ),
  0,
  'the turns table has no runtime grants; only the guarded doors reach it'
);

select ok(
  pg_catalog.has_table_privilege(
    'provena_backup', 'app.sourcing_chat_turns', 'SELECT'
  ),
  'the backup role can read the turns table directly'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000013901'),
  ('00000000-0000-4000-8000-000000013902');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  'sourcing-chat-fixture@example.com',
  'Sourcing Chat CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000013912',
  '00000000-0000-4000-8000-000000013902',
  'sourcing-chat-revoked@example.com',
  'Sourcing Chat Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000013921',
  'Sourcing Chat Fixture',
  'sourcing-chat-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000013911'
);

insert into app.roles (
  id, company_id, title, status, time_zone, archived_at, created_by_member_id
)
select
  role_id, '00000000-0000-4000-8000-000000013921', role_title,
  role_status::app.role_status, 'America/New_York',
  case when role_status = 'archived'
    then pg_catalog.transaction_timestamp()
  end,
  '00000000-0000-4000-8000-000000013911'
from (
  values
    ('00000000-0000-4000-8000-000000013931'::uuid, 'First Turn Role', 'active'),
    ('00000000-0000-4000-8000-000000013932'::uuid, 'Archived Role', 'archived'),
    ('00000000-0000-4000-8000-000000013933'::uuid, 'Unapproved Role', 'active'),
    ('00000000-0000-4000-8000-000000013934'::uuid, 'Existing Strategy Role', 'active')
) as fixture_roles(role_id, role_title, role_status);

insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    ('00000000-0000-4000-8000-000000013941'::uuid, '00000000-0000-4000-8000-000000013931'::uuid),
    ('00000000-0000-4000-8000-000000013942'::uuid, '00000000-0000-4000-8000-000000013932'::uuid),
    ('00000000-0000-4000-8000-000000013943'::uuid, '00000000-0000-4000-8000-000000013933'::uuid),
    ('00000000-0000-4000-8000-000000013944'::uuid, '00000000-0000-4000-8000-000000013934'::uuid)
) as fixture_brains(brain_id, role_id);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000013911'
from (
  values
    ('00000000-0000-4000-8000-000000013951'::uuid, '00000000-0000-4000-8000-000000013941'::uuid),
    ('00000000-0000-4000-8000-000000013952'::uuid, '00000000-0000-4000-8000-000000013942'::uuid),
    ('00000000-0000-4000-8000-000000013953'::uuid, '00000000-0000-4000-8000-000000013943'::uuid),
    ('00000000-0000-4000-8000-000000013954'::uuid, '00000000-0000-4000-8000-000000013944'::uuid)
) as fixture_versions(version_id, brain_id);

-- Every Role but the Unapproved one has an approved Brain version.
update app.role_brains as brain_row
set current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    ('00000000-0000-4000-8000-000000013941'::uuid, '00000000-0000-4000-8000-000000013951'::uuid),
    ('00000000-0000-4000-8000-000000013942'::uuid, '00000000-0000-4000-8000-000000013952'::uuid),
    ('00000000-0000-4000-8000-000000013944'::uuid, '00000000-0000-4000-8000-000000013954'::uuid)
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000013953'
where id = '00000000-0000-4000-8000-000000013943';

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id, evidence_exemption_reason
)
values (
  '00000000-0000-4000-8000-000000013961',
  '00000000-0000-4000-8000-000000013951',
  'must_have:sourcing-chat-fixture',
  'must_have',
  'Founding sales experience',
  0,
  'human_authored',
  '00000000-0000-4000-8000-000000013911',
  'Synthetic fixture evidence.'
);

-- PRO-326: a thread exists before its first turn. The First Turn and
-- Unapproved Roles each have one blank thread; nothing creates a strategy
-- root any more except the create door and the migration.
insert into app.strategies (id, role_id)
values
  ('00000000-0000-4000-8000-000000013972', '00000000-0000-4000-8000-000000013931'),
  ('00000000-0000-4000-8000-000000013973', '00000000-0000-4000-8000-000000013933');

-- The Existing Strategy Role already has a strategy root and version, the way
-- a real F3 completion would have created one on a previous turn.
insert into app.strategies (id, role_id, current_version_id)
values (
  '00000000-0000-4000-8000-000000013971',
  '00000000-0000-4000-8000-000000013934',
  '00000000-0000-4000-8000-000000013981'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text,
  generation_prompt, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000013981',
  '00000000-0000-4000-8000-000000013971',
  1,
  'prompt_generated'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000013954',
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'No ranking criteria yet.',
  'Find founding account executives.',
  '00000000-0000-4000-8000-000000013911'
);

-- ---------------------------------------------------------------------------
-- Requesting a turn: who may not, and shape refusals
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013912',
      '00000000-0000-4000-8000-000000013902',
      '00000000-0000-4000-8000-000000013931',
      'Find founding AEs',
      'sourcing-chat-forbidden',
      '00000000-0000-4000-8000-0000000139f1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot send a sourcing chat message'
);

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-0000000139ff',
      'Find founding AEs',
      'sourcing-chat-no-role',
      '00000000-0000-4000-8000-0000000139f2'
    ) as refused
  ),
  'role_not_found',
  'a Role that does not exist has no chat to send to'
);

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013932',
      'Find founding AEs',
      'sourcing-chat-archived',
      '00000000-0000-4000-8000-0000000139f3'
    ) as refused
  ),
  'role_locked',
  'an archived Role refuses a new chat turn'
);

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013933',
      'Find founding AEs',
      'sourcing-chat-unapproved',
      '00000000-0000-4000-8000-0000000139f4'
    ) as refused
  ),
  'role_brain_not_approved',
  'a Role whose Brain is not approved-and-current refuses a chat turn'
);

select is(
  (
    select pg_catalog.array_agg(
      refusal.label || ':' || refused.outcome
      order by refusal.label collate pg_catalog."C"
    )
    from (
      values
        ('01_blank_message', '   '),
        ('02_too_long_message', pg_catalog.repeat('a', 4001))
    ) as refusal(label, message)
    cross join lateral private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013931',
      refusal.message,
      'sourcing-chat-invalid-' || refusal.label,
      '00000000-0000-4000-8000-0000000139f5'
    ) as refused
  ),
  array[
    '01_blank_message:invalid_request',
    '02_too_long_message:invalid_request'
  ]::text[],
  'a blank or too-long message is refused before anything is written'
);

-- ---------------------------------------------------------------------------
-- The first turn: a blank thread, no version yet
-- ---------------------------------------------------------------------------

create temporary table first_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013931',
  'Find founding account executives who worked at Ramp',
  'sourcing-chat-first-turn',
  '00000000-0000-4000-8000-0000000139f6'
) as created;

select is(
  (select created.outcome || ':' || created.was_replayed::text from first_turn_request as created),
  'created:false',
  'the first message on a blank thread opens a turn'
);

select is(
  (
    select turn_row.status || ':' || turn_row.progress_label
      || ':' || (turn_row.strategy_id = '00000000-0000-4000-8000-000000013972')::text
      || ':' || (turn_row.base_version_id is null)::text
      || ':' || turn_row.member_message
      || ':' || turn_row.role_brain_version_id::text
      || ':' || (turn_row.company_brain_version_id is null)::text
    from first_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'pending:queued:true:true:Find founding account executives who worked at Ramp'
  || ':00000000-0000-4000-8000-000000013951:true',
  'the turn records the message, its thread and the exact Brain version, with no base yet'
);

select is(
  (
    select job_row.job_type || ':' || job_row.workload_lane
      || ':' || job_row.subject_type || ':' || job_row.status::text
      || ':' || run_row.capability || ':' || run_row.status::text
    from first_turn_request as created
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.ai_runs as run_row on run_row.id = created.ai_run_id
  ),
  'respond-sourcing-chat-v1:interactive:sourcing_chat_turn:pending'
  || ':sourcing_chat_turn:pending',
  'the job run and the AI run are written with the turn'
);

select is(
  (
    select event_row.event_type
      || ':' || (event_row.payload_json ->> 'recordId')
      || ':' || (event_row.payload_json ->> 'roleId')
      || ':' || (event_row.payload_json ->> 'companyId')
      || ':' || coalesce(event_row.payload_json ->> 'candidacyId', 'none')
      || ':' || coalesce(event_row.payload_json ->> 'causationId', 'none')
      || ':' || (
        select pg_catalog.string_agg(key_name, ',' order by key_name)
        from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_name
      )
    from first_turn_request as created
    join app.outbox_events as event_row on event_row.id = created.outbox_event_id
  ),
  'provena/sourcing-chat.turn.requested.v1:' || (
    select created.job_id::text from first_turn_request as created
  ) || ':00000000-0000-4000-8000-000000013931'
  || ':00000000-0000-4000-8000-000000013921'
  || ':none:none'
  || ':candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion',
  'the outbox event carries identifiers only'
);

-- ---------------------------------------------------------------------------
-- Idempotent replay and a conflicting reuse of the same key
-- ---------------------------------------------------------------------------

select is(
  (
    select replayed.outcome || ':' || replayed.was_replayed::text
      || ':' || (replayed.turn_id = created.turn_id)::text
      || ':' || (replayed.job_id = created.job_id)::text
    from first_turn_request as created
    cross join lateral private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013931',
      'Find founding account executives who worked at Ramp',
      'sourcing-chat-first-turn',
      '00000000-0000-4000-8000-0000000139f6'
    ) as replayed
  ),
  'replayed:true:true:true',
  'the same idempotency key replays the same turn rather than opening a second one'
);

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013931',
      'A different message entirely',
      'sourcing-chat-first-turn',
      '00000000-0000-4000-8000-0000000139f7'
    ) as refused
  ),
  'idempotency_conflict',
  'reusing a key for a different message is refused rather than silently answered'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_chat_turns as turn_row
    where turn_row.role_id = '00000000-0000-4000-8000-000000013931'
  ),
  1,
  'no duplicate turn was written by the replay or the conflicting key'
);

-- ---------------------------------------------------------------------------
-- A queued turn, a live claim and a dead claim
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013931',
      'A second message before the worker has claimed the first',
      'sourcing-chat-still-queued',
      '00000000-0000-4000-8000-0000000139e1'
    ) as refused
  ),
  'turn_in_flight',
  'a freshly queued turn nobody has claimed yet refuses a second message'
);

select is(
  (
    select turn_row.status from first_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'pending',
  'the queued turn is left for the dispatcher rather than dead-lettered'
);

update app.job_runs as job_row
set status = 'processing'::app.work_status,
  claim_token = pg_catalog.gen_random_uuid(),
  lease_expires_at = pg_catalog.transaction_timestamp() + interval '60 seconds'
from first_turn_request as created
where job_row.id = created.job_id;

update app.sourcing_chat_turns as turn_row
set status = 'processing'
from first_turn_request as created
where turn_row.id = created.turn_id;

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013931',
      'A second message while the first is live',
      'sourcing-chat-in-flight',
      '00000000-0000-4000-8000-0000000139f8'
    ) as refused
  ),
  'turn_in_flight',
  'a live claim on the active turn refuses a second message'
);

select is(
  (
    select turn_row.status from first_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'processing',
  'the live turn was left untouched by the refused second message'
);

update app.job_runs as job_row
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
from first_turn_request as created
where job_row.id = created.job_id;

create temporary table second_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013931',
  'The worker never picked up the first one',
  'sourcing-chat-after-expiry',
  '00000000-0000-4000-8000-0000000139f9'
) as created;

select is(
  (select created.outcome from second_turn_request as created),
  'created',
  'an expired, unclaimed lease is recovered so a new message can open a turn'
);

select is(
  (
    select turn_row.status || ':' || turn_row.error_code
    from first_turn_request as first
    join app.sourcing_chat_turns as turn_row on turn_row.id = first.turn_id
  ),
  'dead_lettered:workflow_retries_exhausted',
  'the abandoned turn is dead-lettered in the same transaction that opens the new one'
);

select is(
  (
    select job_row.status::text || ':' || job_row.error_code
    from first_turn_request as first
    join app.job_runs as job_row on job_row.id = first.job_id
  ),
  'dead_lettered:workflow_retries_exhausted',
  'the abandoned job is dead-lettered alongside its turn'
);

-- ---------------------------------------------------------------------------
-- Claiming the recovered turn
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.claim_sourcing_chat_turn(
      '00000000-0000-4000-8000-0000000139fe'
    ) as refused
  ),
  'not_found',
  'claiming an unknown job is refused'
);

create temporary table claimed_turn on commit drop as
select claimed.*
from second_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (
    select claimed.outcome
      || ':' || (claimed.claim_token is not null)::text
      || ':' || (
        claimed.lease_expires_at
          between pg_catalog.transaction_timestamp() + interval '170 seconds'
          and pg_catalog.transaction_timestamp() + interval '190 seconds'
      )::text
    from claimed_turn as claimed
    limit 1
  ),
  'claimed:true:true',
  'the worker claims the recovered turn under a fresh 180-second lease'
);

select is(
  (
    select turn_row.status || ':' || turn_row.progress_label
    from second_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'processing:drafting_filters',
  'the claim moves the turn to processing and names its progress'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from claimed_turn as claimed
    where claimed.source_kind = 'role_brain'
      and claimed.source_text = 'Founding sales experience'
  ),
  1,
  'the claim reloads the Role Brain''s item lines'
);

select is(
  (
    select refused.outcome
      || ':' || (refused.lease_expires_at is not null)::text
    from claimed_turn as claimed
    cross join lateral private.claim_sourcing_chat_turn(claimed.job_id) as refused
    limit 1
  ),
  'busy:true',
  'a second claim on a live lease is refused with its expiry'
);

-- ---------------------------------------------------------------------------
-- Completing the recovered turn: creates the first version
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from claimed_turn as claimed
    cross join lateral private.complete_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id,
      '00000000-0000-4000-8000-0000000139fd',
      '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
      'Added a title filter.', 'No filters selected.', 'No ranking criteria yet.',
      '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb
    ) as refused
    limit 1
  ),
  'stale',
  'completing with the wrong claim token is refused'
);

create temporary table completed_turn on commit drop as
select completed.*
from claimed_turn as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive","Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"signal","signal":"title_match","text":null,"weight":"high"}],"sort":"stable"}'::jsonb,
  'I added a title filter for founding and regular account executives, ranked by title match.',
  'Current title includes Founding Account Executive, Account Executive',
  'Title matches (high)',
  '[]'::jsonb,
  '{"spec":{},"reply":"ok"}'::jsonb,
  40, 20, 0, null::jsonb, '[]'::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from completed_turn as completed),
  'completed',
  'the agent''s spec is different from nothing, so a version is appended'
);

select is(
  (
    select version_row.version_number::text || ':' || version_row.source::text
      || ':' || version_row.generation_prompt
    from completed_turn as completed
    join app.strategy_versions as version_row
      on version_row.id = completed.result_version_id
  ),
  '1:prompt_generated:The worker never picked up the first one',
  'the first version is prompt_generated and carries the member''s message as its generation prompt'
);

select is(
  (
    select turn_row.status || ':' || turn_row.agent_reply
      || ':' || (turn_row.result_version_id = completed.result_version_id)::text
      || ':' || (turn_row.strategy_id = completed.strategy_id)::text
    from completed_turn as completed
    join app.sourcing_chat_turns as turn_row on turn_row.id = completed.turn_id
  ),
  'succeeded:I added a title filter for founding and regular account executives, ranked by title match.:true:true',
  'the turn succeeds with the agent''s reply and points at the version it wrote'
);

select is(
  (
    select strategy_row.current_version_id = completed.result_version_id
    from completed_turn as completed
    join app.strategies as strategy_row on strategy_row.id = completed.strategy_id
  ),
  true,
  'the new strategy root now points at the appended version'
);

-- ---------------------------------------------------------------------------
-- Failing a turn: retryable leaves it open, terminal names the code
-- ---------------------------------------------------------------------------

create temporary table failing_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013931',
  'One more message to fail on purpose',
  'sourcing-chat-failing-turn',
  '00000000-0000-4000-8000-0000000139fa'
) as created;

create temporary table failing_claim on commit drop as
select claimed.*
from failing_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select throws_ok(
  format(
    'select outcome from private.fail_sourcing_chat_turn(%L::uuid, %L::uuid, %L::uuid, %L, false)',
    (select claimed.job_id from failing_claim as claimed limit 1),
    (select claimed.ai_run_id from failing_claim as claimed limit 1),
    (select claimed.claim_token from failing_claim as claimed limit 1),
    'not_a_real_code'
  ),
  '22023',
  'Sourcing chat turn failure input is invalid.',
  'the failure door refuses an error code outside its closed allow-list'
);

select is(
  (
    select settled.outcome
    from failing_claim as claimed
    cross join lateral private.fail_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token,
      'provider_timeout', true
    ) as settled
    limit 1
  ),
  'failed',
  'a retryable failure is accepted'
);

select is(
  (
    select job_row.status::text || ':' || turn_row.status
      || ':' || job_row.error_code
    from failing_turn_request as created
    join app.job_runs as job_row on job_row.id = created.job_id
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'pending:processing:provider_timeout',
  'a retryable failure returns the job to pending and leaves the turn in flight'
);

create temporary table failing_retry_claim on commit drop as
select claimed.*
from failing_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select claimed.outcome from failing_retry_claim as claimed),
  'claimed',
  'the next workflow attempt takes a fresh fenced claim'
);

select isnt(
  (select claimed.claim_token from failing_retry_claim as claimed),
  (select claimed.claim_token from failing_claim as claimed),
  'a retried attempt cannot reuse the previous claim token'
);

select is(
  (
    select job_row.execution_attempt_count
    from failing_turn_request as created
    join app.job_runs as job_row on job_row.id = created.job_id
  ),
  2,
  'the retry increments the durable execution attempt count'
);

select is(
  (
    select settled.outcome
    from failing_retry_claim as claimed
    cross join lateral private.fail_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token,
      'provider_timeout', true
    ) as settled
  ),
  'failed',
  'a second retryable failure returns the job to pending again'
);

select is(
  (
    select settled.outcome
    from private.dead_letter_sourcing_chat_turn(
      (select created.job_id from failing_turn_request as created)
    ) as settled
  ),
  'dead_lettered',
  'the worker''s own failure handler dead-letters a job with no retry budget left'
);

select is(
  (
    select turn_row.status || ':' || turn_row.error_code
    from failing_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'dead_lettered:workflow_retries_exhausted',
  'the turn names the exhausted retry budget'
);

select is(
  (
    select replayed.outcome || ':' || (replayed.lease_expires_at is null)::text
    from private.dead_letter_sourcing_chat_turn(
      (select created.job_id from failing_turn_request as created)
    ) as replayed
  ),
  'replayed:true',
  'dead-lettering an already-terminal job replays rather than re-writing it'
);

-- ---------------------------------------------------------------------------
-- An unchanged spec succeeds without appending a version
-- ---------------------------------------------------------------------------

create temporary table unchanged_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013934',
  'Keep it exactly as it is.',
  'sourcing-chat-unchanged',
  '00000000-0000-4000-8000-0000000139fb'
) as created;

create temporary table unchanged_claim on commit drop as
select claimed.*
from unchanged_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

create temporary table unchanged_completion on commit drop as
select completed.*
from unchanged_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  claimed.base_spec,
  'Nothing to change here.', 'Current title includes Founding Account Executive',
  'No ranking criteria yet.', '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from unchanged_completion as completed),
  'unchanged',
  'a byte-identical spec succeeds with nothing appended'
);

select is(
  (
    select turn_row.status || ':' || turn_row.agent_reply
      || ':' || (turn_row.result_version_id is null)::text
    from unchanged_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'succeeded:Nothing to change here.:true',
  'the turn succeeds with the agent''s reply and no result version'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategy_versions as version_row
    where version_row.strategy_id = '00000000-0000-4000-8000-000000013971'
  ),
  1,
  'no version was appended for the unchanged spec'
);

-- ---------------------------------------------------------------------------
-- A stale base fails without touching the strategy; the next turn appends
-- ---------------------------------------------------------------------------

create temporary table stale_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013934',
  'Add a signal now.',
  'sourcing-chat-stale-base',
  '00000000-0000-4000-8000-0000000139fc'
) as created;

create temporary table stale_claim on commit drop as
select claimed.*
from stale_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

-- A human edit lands between the claim and the completion, the way another
-- browser tab's save would.
insert into app.strategy_versions (
  id, strategy_id, version_number, parent_version_id, source,
  role_brain_version_id, filters_json, filters_display_text,
  criteria_display_text, change_reason, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000013982',
  '00000000-0000-4000-8000-000000013971',
  2,
  '00000000-0000-4000-8000-000000013981',
  'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000013954',
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters selected.',
  'No ranking criteria yet.',
  'Removed a filter by hand.',
  '00000000-0000-4000-8000-000000013911'
);

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000013982',
  lock_version = lock_version + 1
where id = '00000000-0000-4000-8000-000000013971';

create temporary table stale_completion on commit drop as
select completed.*
from stale_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  '{"filters":[],"ranking":[{"kind":"signal","signal":"title_match","text":null,"weight":"high"}],"sort":"stable"}'::jsonb,
  'Added a ranking signal.', 'No filters selected.', 'Title matches (high)',
  '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from stale_completion as completed),
  'stale',
  'a base that has moved since the turn was claimed fails as stale'
);

select is(
  (
    select turn_row.status || ':' || turn_row.error_code
      || ':' || (turn_row.result_version_id is null)::text
    from stale_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'failed:sourcing_chat_base_stale:true',
  'the turn names the exact stale-base failure'
);

select is(
  (
    select strategy_row.current_version_id
    from app.strategies as strategy_row
    where strategy_row.id = '00000000-0000-4000-8000-000000013971'
  ),
  '00000000-0000-4000-8000-000000013982',
  'the strategy is untouched by the failed completion'
);

create temporary table appended_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013934',
  'Add a signal for real this time.',
  'sourcing-chat-appended',
  '00000000-0000-4000-8000-000000013a01'
) as created;

select is(
  (
    select turn_row.base_version_id
    from appended_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  '00000000-0000-4000-8000-000000013982',
  'the next turn is based on the human edit''s version, not the stale one'
);

create temporary table appended_claim on commit drop as
select claimed.*
from appended_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

create temporary table appended_completion on commit drop as
select completed.*
from appended_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  '{"filters":[],"ranking":[{"kind":"signal","signal":"title_match","text":null,"weight":"high"}],"sort":"stable"}'::jsonb,
  'Added a ranking signal.', 'No filters selected.', 'Title matches (high)',
  '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb
) as completed
limit 1;

select is(
  (
    select completed.outcome
      || ':' || version_row.version_number::text
      || ':' || version_row.parent_version_id::text
    from appended_completion as completed
    join app.strategy_versions as version_row
      on version_row.id = completed.result_version_id
  ),
  'completed:3:00000000-0000-4000-8000-000000013982',
  'the retried turn appends version three onto the human edit rather than the stale one'
);

-- ---------------------------------------------------------------------------
-- The workspace read carries the turns
-- ---------------------------------------------------------------------------

-- Every turn above was written inside this same transaction, so
-- `transaction_timestamp()` gave them identical `created_at` values. Backdate
-- them here, as the migrator, to prove the read orders oldest first rather
-- than relying on an incidental tiebreak.
update app.sourcing_chat_turns as turn_row
set created_at = ordered.backdated_at
from (
  select turn_id, pg_catalog.transaction_timestamp() - (offset_seconds || ' seconds')::interval as backdated_at
  from (
    values
      ((select created.turn_id from first_turn_request as created), 30),
      ((select created.turn_id from second_turn_request as created), 20),
      ((select created.turn_id from failing_turn_request as created), 10)
  ) as ordering(turn_id, offset_seconds)
) as ordered
where turn_row.id = ordered.turn_id;

select is(
  (
    select pg_catalog.jsonb_array_length(loaded.turns_json)
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013931'
    ) as loaded
  ),
  3,
  'the workspace read carries every turn on the Role, newest limited to twenty'
);

select is(
  (
    select pg_catalog.array_agg(turn_entry ->> 'status' order by turn_entry ->> 'createdAt')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013931'
    ) as loaded
    cross join lateral pg_catalog.jsonb_array_elements(loaded.turns_json) as turn_entry
  ),
  array['dead_lettered', 'succeeded', 'dead_lettered']::text[],
  'the turns are ordered oldest first'
);

-- ---------------------------------------------------------------------------
-- Failure diagnostics: a bounded reason and rejected envelope survive a
-- terminal failure, and the pre-existing five-argument form still works
-- ---------------------------------------------------------------------------

create temporary table detailed_failing_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013931',
  'Message that will fail with a recorded reason',
  'sourcing-chat-detailed-failure',
  '00000000-0000-4000-8000-000000013a02'
) as created;

create temporary table detailed_failing_claim on commit drop as
select claimed.*
from detailed_failing_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select throws_ok(
  format(
    'select outcome from private.fail_sourcing_chat_turn'
    || '(%L::uuid, %L::uuid, %L::uuid, %L, false, %L)',
    (select claimed.job_id from detailed_failing_claim as claimed limit 1),
    (select claimed.ai_run_id from detailed_failing_claim as claimed limit 1),
    (select claimed.claim_token from detailed_failing_claim as claimed limit 1),
    'sourcing_chat_output_invalid',
    pg_catalog.repeat('a', 2001)
  ),
  '22023',
  'Sourcing chat turn failure input is invalid.',
  'the failure door bounds the error detail at 2000 characters'
);

select is(
  (
    select settled.outcome
    from detailed_failing_claim as claimed
    cross join lateral private.fail_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token,
      'sourcing_chat_output_invalid', false,
      'spec_schema_invalid issues=[filters.0.values: too_big]',
      ('{"assumptions":[],"reply":"I could not update the spec.",'
        || '"spec":{"filters":[],"ranking":[],"sort":"stable"}}')::jsonb
    ) as settled
    limit 1
  ),
  'failed',
  'the seven-argument form records a bounded reason and the rejected envelope'
);

select is(
  (
    select ai_row.error_code || ':' || ai_row.error_detail
    from detailed_failing_turn_request as created
    join app.ai_runs as ai_row on ai_row.id = created.ai_run_id
  ),
  'sourcing_chat_output_invalid:spec_schema_invalid issues=[filters.0.values: too_big]',
  'the ai_run keeps the closed-vocabulary reason and its bounded zod issues'
);

select is(
  (
    select ai_row.output_json
    from detailed_failing_turn_request as created
    join app.ai_runs as ai_row on ai_row.id = created.ai_run_id
  ),
  ('{"assumptions":[],"reply":"I could not update the spec.",'
    || '"spec":{"filters":[],"ranking":[],"sort":"stable"}}')::jsonb,
  'the ai_run keeps the model''s rejected envelope for a schema-invalid spec'
);

create temporary table legacy_failing_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013931',
  'Message that fails through the old five-argument call',
  'sourcing-chat-legacy-failure',
  '00000000-0000-4000-8000-000000013a03'
) as created;

create temporary table legacy_failing_claim on commit drop as
select claimed.*
from legacy_failing_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (
    select settled.outcome
    from legacy_failing_claim as claimed
    cross join lateral private.fail_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token,
      'sourcing_chat_output_invalid', false
    ) as settled
    limit 1
  ),
  'failed',
  'an older worker''s five-argument call still fails the turn terminally'
);

select is(
  (
    select (ai_row.error_detail is null)::text
      || ':' || (ai_row.output_json is null)::text
    from legacy_failing_turn_request as created
    join app.ai_runs as ai_row on ai_row.id = created.ai_run_id
  ),
  'true:true',
  'the five-argument call leaves error_detail and output_json null by default'
);

-- ---------------------------------------------------------------------------
-- A turn nobody claimed for a whole lease horizon is recovered
-- ---------------------------------------------------------------------------

create temporary table aged_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000013911',
  '00000000-0000-4000-8000-000000013901',
  '00000000-0000-4000-8000-000000013931',
  'A message the dispatcher never delivered',
  'sourcing-chat-aged-pending',
  '00000000-0000-4000-8000-0000000139e2'
) as created;

select is(
  (select created.outcome from aged_turn_request as created),
  'created',
  'a new turn opens once every earlier turn is terminal'
);

update app.job_runs as job_row
set created_at = pg_catalog.transaction_timestamp() - interval '181 seconds',
  heartbeat_at = null
from aged_turn_request as created
where job_row.id = created.job_id;

select is(
  (
    select recovered.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000013911',
      '00000000-0000-4000-8000-000000013901',
      '00000000-0000-4000-8000-000000013931',
      'Trying again after the first one went nowhere',
      'sourcing-chat-after-aged-pending',
      '00000000-0000-4000-8000-0000000139e3'
    ) as recovered
  ),
  'created',
  'a turn left unclaimed for longer than one lease horizon is recovered'
);

select is(
  (
    select turn_row.status || ':' || turn_row.error_code
    from aged_turn_request as aged
    join app.sourcing_chat_turns as turn_row on turn_row.id = aged.turn_id
  ),
  'dead_lettered:workflow_retries_exhausted',
  'the never-claimed turn is dead-lettered as the new one opens'
);

select * from finish();

reset role;

rollback;
