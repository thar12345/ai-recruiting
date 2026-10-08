-- PRO-326 (T1): many sourcing chat threads per Role. The revision and its
-- grants, the title derivation, the four thread doors and their refusals, the
-- open-thread limit, per-thread chat turns, the Role-wide one-active-search
-- rule with the blocking thread named, thread-scoped edits, approval,
-- continuation, tuning rescore, results and activation readiness, the
-- rolling-compatibility wrappers, the workspace's thread list, and the
-- migration's backfill replayed over seeded pre-thread rows.
begin;

select plan(124);

-- ---------------------------------------------------------------------------
-- Revision, grants and structure
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261008000000'
      and revision.minimum_runtime_revision = '20261008000000'
      and revision.release_sha is null
  ),
  'the sourcing chat threads revision pins the runtime floor to itself'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.create_sourcing_chat_thread(uuid,uuid,uuid,text,uuid)',
        'private.rename_sourcing_chat_thread(uuid,uuid,uuid,uuid,bigint,text,uuid)',
        'private.archive_sourcing_chat_thread(uuid,uuid,uuid,uuid,uuid)',
        'private.restore_sourcing_chat_thread(uuid,uuid,uuid,uuid,uuid)',
        'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)',
        'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid,uuid,jsonb,uuid)',
        'private.save_sourcing_strategy_edit(uuid,uuid,uuid,bigint,uuid,jsonb,text,text,text,text,uuid,uuid)',
        'private.save_sourcing_checklist_tuning(uuid,uuid,uuid,bigint,uuid,jsonb,text,text,text,text,uuid,uuid)',
        'private.set_sourcing_strategy_approval(uuid,uuid,uuid,bigint,uuid,boolean,uuid,uuid)',
        'private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid)',
        'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid)',
        'private.load_role_sourcing_activation(uuid,uuid,uuid,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  12,
  'the web runtime executes the four thread doors and the eight thread overloads'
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
        'private.create_sourcing_chat_thread(uuid,uuid,uuid,text,uuid)',
        'private.rename_sourcing_chat_thread(uuid,uuid,uuid,uuid,bigint,text,uuid)',
        'private.archive_sourcing_chat_thread(uuid,uuid,uuid,uuid,uuid)',
        'private.restore_sourcing_chat_thread(uuid,uuid,uuid,uuid,uuid)',
        'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)',
        'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid,uuid,jsonb,uuid)',
        'private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, worker or backup identity reaches a thread door'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_worker', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.derive_sourcing_chat_thread_title(text)',
        'private.sole_open_sourcing_thread(uuid)',
        'private.sourcing_run_in_flight(uuid)',
        'private.recover_sourcing_chat_turn_slot(uuid)',
        'private.assign_strategy_thread_number()',
        'private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no runtime identity reaches an internal helper or the unchecked run body'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_index as index_row
    where index_row.indrelid = 'app.sourcing_chat_turns'::regclass
      and index_row.indisunique
      and index_row.indpred is null
      and pg_catalog.pg_get_indexdef(index_row.indexrelid)
        like '%sourcing_chat_turns_one_active_key%(active_strategy_id)'
  ),
  1,
  'the one-active-turn rule is a plain unique index over a generated column, never a partial index'
);

select is(
  (
    select attribute_row.attgenerated::text
    from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.sourcing_chat_turns'::regclass
      and attribute_row.attname = 'active_strategy_id'
      and not attribute_row.attisdropped
  ),
  's',
  'active_strategy_id is a stored generated column'
);

select hasnt_column(
  'app', 'sourcing_chat_turns', 'active_role_id',
  'the per-Role generated column is gone'
);

select is(
  (
    select pg_catalog.array_agg(
      constraint_row.conname order by constraint_row.conname collate pg_catalog."C"
    )
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.strategies'::regclass
      and constraint_row.contype = 'u'
  ),
  array['strategies_role_thread_number_key']::name[],
  'a Role may own several strategies; only its thread number is unique'
);

-- The harness calls two internal helpers directly. Give only its postgres
-- session temporary EXECUTE after asserting the production ACL above; the
-- rollback at the end of this file removes the grants.
set local role provena_migrator;
grant execute on function
  private.derive_sourcing_chat_thread_title(text),
  private.sole_open_sourcing_thread(uuid)
to postgres;
reset role;

-- ---------------------------------------------------------------------------
-- Title derivation
-- ---------------------------------------------------------------------------

select is(
  private.derive_sourcing_chat_thread_title('Find founding AEs'),
  'Find founding AEs',
  'a short message names the thread as typed'
);

select is(
  private.derive_sourcing_chat_thread_title(E'  Find\t founding\n\n AEs   at Ramp  '),
  'Find founding AEs at Ramp',
  'whitespace and control characters collapse to single spaces'
);

select is(
  private.derive_sourcing_chat_thread_title(pg_catalog.repeat('a', 60)),
  pg_catalog.repeat('a', 60),
  'a message of exactly sixty characters is kept whole'
);

select is(
  private.derive_sourcing_chat_thread_title(
    'Find founding account executives who previously worked at Ramp or Brex'
  ),
  'Find founding account executives who previously worked at' || pg_catalog.chr(8230),
  'a long message is cut at the last word boundary within sixty characters and marked with an ellipsis'
);

select ok(
  pg_catalog.char_length(
    private.derive_sourcing_chat_thread_title(pg_catalog.repeat('word ', 40))
  ) between 1 and 61,
  'a derived title never exceeds sixty characters plus its ellipsis'
);

select is(
  private.derive_sourcing_chat_thread_title(pg_catalog.repeat('a', 60) || ' bbb'),
  pg_catalog.repeat('a', 60) || pg_catalog.chr(8230),
  'a space right after the sixtieth character is a word boundary'
);

select is(
  private.derive_sourcing_chat_thread_title(
    pg_catalog.repeat('a', 59) || ' bbbb ccc'
  ),
  pg_catalog.repeat('a', 59) || pg_catalog.chr(8230),
  'a space as the sixtieth character cuts just before it'
);

select is(
  private.derive_sourcing_chat_thread_title(pg_catalog.repeat('x', 90)),
  pg_catalog.repeat('x', 60) || pg_catalog.chr(8230),
  'a message with no word boundary is cut hard at sixty characters'
);

select is(
  private.derive_sourcing_chat_thread_title(
    'abcdefghijklmnopqrstuvwxyz ' || pg_catalog.repeat('y', 70)
  ),
  'abcdefghijklmnopqrstuvwxyz' || pg_catalog.chr(8230),
  'the only boundary after the twenty-fourth character is used'
);

select is(
  private.derive_sourcing_chat_thread_title(E' \t\n '),
  null::text,
  'a message with no text names nothing'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one active Role with an approved Brain, one archived Role, and a
-- second Role that no thread of the first may name.
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000018301'),
  ('00000000-0000-4000-8000-000000018302');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000018311',
  '00000000-0000-4000-8000-000000018301',
  'sourcing-threads-fixture@example.com',
  'Threads CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000018312',
  '00000000-0000-4000-8000-000000018302',
  'sourcing-threads-revoked@example.com',
  'Threads Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000018321',
  'Sourcing Threads Fixture',
  'sourcing-threads-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000018311'
);

insert into app.roles (
  id, company_id, title, status, time_zone, archived_at, created_by_member_id
)
select
  role_id, '00000000-0000-4000-8000-000000018321', role_title,
  role_status::app.role_status, 'America/New_York',
  case when role_status = 'archived'
    then pg_catalog.transaction_timestamp()
  end,
  '00000000-0000-4000-8000-000000018311'
from (
  values
    ('00000000-0000-4000-8000-000000018331'::uuid, 'Threads Role', 'active'),
    ('00000000-0000-4000-8000-000000018332'::uuid, 'Archived Threads Role', 'archived'),
    ('00000000-0000-4000-8000-000000018333'::uuid, 'Other Threads Role', 'active'),
    ('00000000-0000-4000-8000-000000018334'::uuid, 'Lonely Threads Role', 'active')
) as fixture_roles(role_id, role_title, role_status);

insert into app.role_brains (id, role_id)
values
  ('00000000-0000-4000-8000-000000018341', '00000000-0000-4000-8000-000000018331'),
  ('00000000-0000-4000-8000-000000018343', '00000000-0000-4000-8000-000000018333');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000018351',
    '00000000-0000-4000-8000-000000018341',
    1, 'human_edit'::app.brain_version_source, 1,
    'sourcing-threads-fixture-checksum', '{}'::jsonb,
    '00000000-0000-4000-8000-000000018311'
  ),
  (
    '00000000-0000-4000-8000-000000018353',
    '00000000-0000-4000-8000-000000018343',
    1, 'human_edit'::app.brain_version_source, 1,
    'sourcing-threads-fixture-checksum-other', '{}'::jsonb,
    '00000000-0000-4000-8000-000000018311'
  );

update app.role_brains as brain_row
set current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000018341'::uuid,
      '00000000-0000-4000-8000-000000018351'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000018343'::uuid,
      '00000000-0000-4000-8000-000000018353'::uuid
    )
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

-- The rest of the file runs as the migrator, which owns every door.

-- ---------------------------------------------------------------------------
-- A Role with no thread: the wrappers refuse, the thread reader is empty
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      'Find founding AEs',
      'threads-no-thread',
      '00000000-0000-4000-8000-0000000183f1'
    ) as refused
  ),
  'thread_required',
  'the turn wrapper answers thread_required on a Role with no thread'
);

select is(
  (
    select loaded.outcome
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331'
    ) as loaded
  ),
  'thread_required',
  'the workspace wrapper answers thread_required on a Role with no thread'
);

select is(
  (
    select loaded.outcome || ':' || (loaded.strategy_id is null)::text
      || ':' || loaded.threads_json::text || ':' || (loaded.active_run_json is null)::text
      || ':' || loaded.role_brain_approved::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      null::uuid
    ) as loaded
  ),
  'loaded:true:[]:true:true',
  'the thread reader reports an empty workspace for a Role with no thread'
);

select is(
  (
    select loaded.outcome
    from private.load_role_sourcing_activation(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331'
    ) as loaded
  ),
  'thread_required',
  'the activation wrapper answers thread_required on a Role with no thread'
);

select is(
  (
    select loaded.outcome
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      null, 1, 25, null, 'all', 'all', 'all'
    ) as loaded
  ),
  'thread_required',
  'the results wrapper answers thread_required on a Role with no thread'
);

-- ---------------------------------------------------------------------------
-- create_sourcing_chat_thread
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.create_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018312',
      '00000000-0000-4000-8000-000000018302',
      '00000000-0000-4000-8000-000000018331',
      'threads-create-forbidden',
      '00000000-0000-4000-8000-0000000183f2'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot open a thread'
);

select is(
  (
    select pg_catalog.array_agg(
      refusal.label || ':' || refused.outcome
      order by refusal.label collate pg_catalog."C"
    )
    from (
      values
        ('01_null_key', null::text, '00000000-0000-4000-8000-0000000183f2'::uuid),
        ('02_blank_key', '   ', '00000000-0000-4000-8000-0000000183f2'::uuid),
        ('03_long_key', pg_catalog.repeat('k', 201), '00000000-0000-4000-8000-0000000183f2'::uuid),
        ('04_null_correlation', 'threads-create-invalid', null::uuid)
    ) as refusal(label, idempotency_key, correlation)
    cross join lateral private.create_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      refusal.idempotency_key,
      refusal.correlation
    ) as refused
  ),
  array[
    '01_null_key:invalid_request',
    '02_blank_key:invalid_request',
    '03_long_key:invalid_request',
    '04_null_correlation:invalid_request'
  ]::text[],
  'a missing or oversized operand is refused before anything is written'
);

select is(
  (
    select refused.outcome
    from private.create_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-0000000183ff',
      'threads-create-no-role',
      '00000000-0000-4000-8000-0000000183f2'
    ) as refused
  ),
  'role_not_found',
  'a Role that does not exist has no thread to open'
);

select is(
  (
    select refused.outcome
    from private.create_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018332',
      'threads-create-archived-role',
      '00000000-0000-4000-8000-0000000183f2'
    ) as refused
  ),
  'role_locked',
  'an archived Role cannot open a thread'
);

create temporary table first_thread on commit drop as
select *
from private.create_sourcing_chat_thread(
  '00000000-0000-4000-8000-000000018311',
  '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331',
  'threads-create-1',
  '00000000-0000-4000-8000-0000000183f3'
);

select is(
  (
    select created.outcome || ':' || created.thread_number::text
      || ':' || created.lock_version::text || ':' || created.was_replayed::text
    from first_thread as created
  ),
  'created:1:0:false',
  'the first thread of a Role is thread 1'
);

select is(
  (
    select (strategy_row.title is null)::text
      || ':' || (strategy_row.current_version_id is null)::text
      || ':' || (strategy_row.latest_approved_version_id is null)::text
      || ':' || (strategy_row.archived_at is null)::text
      || ':' || (strategy_row.created_by_member_id
        = '00000000-0000-4000-8000-000000018311')::text
      || ':' || (
        select pg_catalog.count(*)::text
        from app.strategy_versions as version_row
        where version_row.strategy_id = strategy_row.id
      )
    from first_thread as created
    join app.strategies as strategy_row on strategy_row.id = created.strategy_id
  ),
  'true:true:true:true:true:0',
  'a new thread is blank: no title, no version, no approval, open, and credited to its creator'
);

select is(
  (
    select replayed.outcome || ':' || (replayed.strategy_id = created.strategy_id)::text
      || ':' || replayed.was_replayed::text
    from first_thread as created
    cross join lateral private.create_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      'threads-create-1',
      '00000000-0000-4000-8000-0000000183f3'
    ) as replayed
  ),
  'replayed:true:true',
  'the same idempotency key answers with the thread it already opened'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategies as strategy_row
    where strategy_row.role_id = '00000000-0000-4000-8000-000000018331'
  ),
  1,
  'the replay opened no second thread'
);

select is(
  (
    select audit_row.action || ':' || (audit_row.after_json ->> 'threadNumber')
      || ':' || (audit_row.after_json ? 'title')::text
    from first_thread as created
    join app.audit_events as audit_row on audit_row.resource_id = created.strategy_id
    where audit_row.action = 'sourcing.chat_thread_created'
  ),
  'sourcing.chat_thread_created:1:false',
  'creating a thread is audited without a title'
);

-- One thread: the wrappers resolve it.
select is(
  (
    select loaded.outcome || ':' || (loaded.strategy_id = created.strategy_id)::text
    from first_thread as created
    cross join lateral private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331'
    ) as loaded
  ),
  'loaded:true',
  'with exactly one open thread the workspace wrapper reads it'
);

create temporary table second_thread on commit drop as
select *
from private.create_sourcing_chat_thread(
  '00000000-0000-4000-8000-000000018311',
  '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331',
  'threads-create-2',
  '00000000-0000-4000-8000-0000000183f4'
);

select is(
  (select created.outcome || ':' || created.thread_number::text from second_thread as created),
  'created:2',
  'a second thread is numbered after the first'
);

-- Two open threads: every wrapper refuses to guess.
select is(
  (
    select pg_catalog.array_agg(label || ':' || outcome order by label collate pg_catalog."C")
    from (
      select '01_turn' as label, refused.outcome
      from private.request_sourcing_chat_turn(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        'Find founding AEs', 'threads-wrapper-turn',
        '00000000-0000-4000-8000-0000000183f5', null, null
      ) as refused
      union all
      select '02_workspace', loaded.outcome
      from private.load_sourcing_workspace(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331'
      ) as loaded
      union all
      select '03_activation', loaded.outcome
      from private.load_role_sourcing_activation(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331'
      ) as loaded
      union all
      select '04_results', loaded.outcome
      from private.load_sourcing_run_results_filtered_page(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        null, 1, 25, null, 'all', 'all', 'all'
      ) as loaded
      union all
      select '05_edit', refused.outcome
      from private.save_sourcing_strategy_edit(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        null, null,
        '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
        'No filters', 'No ranking', 'Removed a filter',
        'threads-wrapper-edit', '00000000-0000-4000-8000-0000000183f6'
      ) as refused
      union all
      select '06_tuning', refused.outcome
      from private.save_sourcing_checklist_tuning(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        null, null,
        '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
        'No filters', 'No ranking', 'Tuned',
        'threads-wrapper-tuning', '00000000-0000-4000-8000-0000000183f7'
      ) as refused
      union all
      select '07_approval', refused.outcome
      from private.set_sourcing_strategy_approval(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        null, '00000000-0000-4000-8000-0000000183f8'::uuid, true,
        '00000000-0000-4000-8000-0000000183f9'
      ) as refused
      union all
      select '08_run', refused.outcome
      from private.request_sourcing_run(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        '00000000-0000-4000-8000-0000000183f8', null, 100, null,
        'threads-wrapper-run', '00000000-0000-4000-8000-0000000183fa'
      ) as refused
    ) as wrapper_outcomes
  ),
  array[
    '01_turn:thread_required', '02_workspace:thread_required',
    '03_activation:thread_required', '04_results:thread_required',
    '05_edit:thread_required', '06_tuning:thread_required',
    '07_approval:thread_required', '08_run:thread_required'
  ]::text[],
  'every wrapper answers thread_required on a Role with two open threads'
);

-- The thread doors refuse a thread that is not this Role's.
select is(
  (
    select pg_catalog.array_agg(label || ':' || outcome order by label collate pg_catalog."C")
    from (
      select '01_turn' as label, refused.outcome
      from private.request_sourcing_chat_turn(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        'Find founding AEs', 'threads-foreign-turn',
        '00000000-0000-4000-8000-0000000183f5', null, null,
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '02_workspace', loaded.outcome
      from private.load_sourcing_workspace(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        (select strategy_id from first_thread)
      ) as loaded
      union all
      select '03_activation', loaded.outcome
      from private.load_role_sourcing_activation(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        (select strategy_id from first_thread)
      ) as loaded
      union all
      select '04_results', loaded.outcome
      from private.load_sourcing_run_results_filtered_page(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        null, 1, 25, null, 'all', 'all', 'all',
        (select strategy_id from first_thread)
      ) as loaded
      union all
      select '05_edit', refused.outcome
      from private.save_sourcing_strategy_edit(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        null, null,
        '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
        'No filters', 'No ranking', 'Removed a filter',
        'threads-foreign-edit', '00000000-0000-4000-8000-0000000183f6',
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '06_tuning', refused.outcome
      from private.save_sourcing_checklist_tuning(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        null, null,
        '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
        'No filters', 'No ranking', 'Tuned',
        'threads-foreign-tuning', '00000000-0000-4000-8000-0000000183f7',
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '07_approval', refused.outcome
      from private.set_sourcing_strategy_approval(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        null, '00000000-0000-4000-8000-0000000183f8'::uuid, true,
        '00000000-0000-4000-8000-0000000183f9',
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '08_run', refused.outcome
      from private.request_sourcing_run(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        '00000000-0000-4000-8000-0000000183f8', null, 100, null,
        'threads-foreign-run', '00000000-0000-4000-8000-0000000183fa',
        null, null, null, current_date,
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '09_rename', refused.outcome
      from private.rename_sourcing_chat_thread(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        (select strategy_id from first_thread), 0, 'Renamed',
        '00000000-0000-4000-8000-0000000183fb'
      ) as refused
      union all
      select '10_archive', refused.outcome
      from private.archive_sourcing_chat_thread(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        (select strategy_id from first_thread),
        '00000000-0000-4000-8000-0000000183fc'
      ) as refused
      union all
      select '11_restore', refused.outcome
      from private.restore_sourcing_chat_thread(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018333',
        (select strategy_id from first_thread),
        '00000000-0000-4000-8000-0000000183fd'
      ) as refused
    ) as foreign_outcomes
  ),
  array[
    '01_turn:thread_not_found', '02_workspace:thread_not_found',
    '03_activation:thread_not_found', '04_results:thread_not_found',
    '05_edit:thread_not_found', '06_tuning:thread_not_found',
    '07_approval:thread_not_found', '08_run:thread_not_found',
    '09_rename:thread_not_found', '10_archive:thread_not_found',
    '11_restore:thread_not_found'
  ]::text[],
  'every thread door refuses a thread that belongs to another Role'
);

-- ---------------------------------------------------------------------------
-- rename_sourcing_chat_thread
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from first_thread as created
    cross join lateral private.rename_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018312',
      '00000000-0000-4000-8000-000000018302',
      '00000000-0000-4000-8000-000000018331',
      created.strategy_id, 0, 'Fintech SDRs',
      '00000000-0000-4000-8000-0000000183e1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot rename a thread'
);

select is(
  (
    select pg_catalog.array_agg(
      refusal.label || ':' || refused.outcome
      order by refusal.label collate pg_catalog."C"
    )
    from first_thread as created
    cross join (
      values
        ('01_null_title', null::text, 0::bigint),
        ('02_blank_title', '   ', 0::bigint),
        ('03_long_title', pg_catalog.repeat('t', 81), 0::bigint),
        ('04_control_title', E'Fintech\nSDRs', 0::bigint),
        ('05_null_lock', 'Fintech SDRs', null::bigint),
        ('06_negative_lock', 'Fintech SDRs', -1::bigint)
    ) as refusal(label, title, expected_lock)
    cross join lateral private.rename_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      created.strategy_id, refusal.expected_lock, refusal.title,
      '00000000-0000-4000-8000-0000000183e1'
    ) as refused
  ),
  array[
    '01_null_title:invalid_request',
    '02_blank_title:invalid_request',
    '03_long_title:invalid_request',
    '04_control_title:invalid_request',
    '05_null_lock:invalid_request',
    '06_negative_lock:invalid_request'
  ]::text[],
  'a missing, blank, oversized or control-character title and a missing lock are refused as invalid'
);

select is(
  (
    select renamed.outcome || ':' || renamed.title || ':' || renamed.lock_version::text
    from first_thread as created
    cross join lateral private.rename_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      created.strategy_id, 0, '  Fintech SDRs  ',
      '00000000-0000-4000-8000-0000000183e1'
    ) as renamed
  ),
  'renamed:Fintech SDRs:1',
  'renaming trims the title and bumps the thread''s lock'
);

select is(
  (
    select stale.outcome || ':' || stale.title || ':' || stale.lock_version::text
    from first_thread as created
    cross join lateral private.rename_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      created.strategy_id, 0, 'Somebody else''s name',
      '00000000-0000-4000-8000-0000000183e2'
    ) as stale
  ),
  'conflict:Fintech SDRs:1',
  'a stale lock is refused as a conflict that names the winner and overwrites nothing'
);

select is(
  (
    select same.outcome || ':' || same.lock_version::text
    from first_thread as created
    cross join lateral private.rename_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      created.strategy_id, 1, 'Fintech SDRs',
      '00000000-0000-4000-8000-0000000183e3'
    ) as same
  ),
  'renamed:1',
  'naming a thread what it is already called changes nothing'
);

select is(
  (
    select audit_row.action || ':' || (audit_row.after_json ? 'title')::text
      || ':' || (audit_row.before_json is null)::text
    from first_thread as created
    join app.audit_events as audit_row on audit_row.resource_id = created.strategy_id
    where audit_row.action = 'sourcing.chat_thread_renamed'
  ),
  'sourcing.chat_thread_renamed:false:true',
  'a rename is audited once, without the title'
);

-- ---------------------------------------------------------------------------
-- Chat turns are per thread
-- ---------------------------------------------------------------------------

create temporary table turn_two on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000018311',
  '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331',
  'Find founding account executives who previously worked at Ramp or Brex',
  'threads-turn-two',
  '00000000-0000-4000-8000-0000000183d1',
  null, null,
  (select strategy_id from second_thread)
);

select is(
  (
    select created.outcome || ':' || (created.strategy_id = thread_row.strategy_id)::text
    from turn_two as created
    cross join second_thread as thread_row
  ),
  'created:true',
  'a turn on a blank thread is created against that thread'
);

select is(
  (
    select turn_row.strategy_id = thread_row.strategy_id
      and turn_row.base_version_id is null
    from turn_two as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
    cross join second_thread as thread_row
  ),
  true,
  'the turn row names its thread and, on a blank thread, no base version'
);

select is(
  (
    select strategy_row.title || ':' || strategy_row.lock_version::text
    from second_thread as created
    join app.strategies as strategy_row on strategy_row.id = created.strategy_id
  ),
  'Find founding account executives who previously worked at' || pg_catalog.chr(8230) || ':0',
  'the first message names the blank thread, once, without bumping its lock'
);

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      'A second message while the first is queued',
      'threads-turn-two-again',
      '00000000-0000-4000-8000-0000000183d2',
      null, null,
      (select strategy_id from second_thread)
    ) as refused
  ),
  'turn_in_flight',
  'a second message on the same thread waits for the first'
);

create temporary table turn_one on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000018311',
  '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331',
  'Find revenue operations leaders',
  'threads-turn-one',
  '00000000-0000-4000-8000-0000000183d3',
  null, null,
  (select strategy_id from first_thread)
);

select is(
  (select created.outcome from turn_one as created),
  'created',
  'a turn on another thread proceeds while the first thread''s turn is queued'
);

select is(
  (
    select strategy_row.title
    from first_thread as created
    join app.strategies as strategy_row on strategy_row.id = created.strategy_id
  ),
  'Fintech SDRs',
  'a renamed thread is never renamed by its first message'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_chat_turns as turn_row
    where turn_row.role_id = '00000000-0000-4000-8000-000000018331'
      and turn_row.status in ('pending', 'processing')
  ),
  2,
  'two threads of one Role hold an open turn each'
);

select throws_ok(
  format(
    $$
      insert into app.sourcing_chat_turns (
        role_id, company_id, strategy_id, member_message, ai_run_id,
        job_run_id, role_brain_version_id, correlation_id, created_by_member_id
      )
      select turn_row.role_id, turn_row.company_id, turn_row.strategy_id,
        'Direct duplicate', turn_row.ai_run_id, turn_row.job_run_id,
        turn_row.role_brain_version_id, turn_row.correlation_id,
        turn_row.created_by_member_id
      from app.sourcing_chat_turns as turn_row
      where turn_row.id = %L
    $$,
    (select turn_id from turn_one)
  ),
  '23505',
  null,
  'the database itself allows one open turn per thread'
);

-- A turn that is claimed answers with a question bundle; the answer must name
-- the thread's own newest turn.
create temporary table turn_two_claim on commit drop as
select claimed.*
from turn_two as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed
limit 1;

select is(
  (
    select claim.outcome || ':' || claim.strategy_id::text || ':' || claim.recent_turns_json::text
    from turn_two_claim as claim
  ),
  'claimed:' || (select strategy_id::text from second_thread) || ':[]',
  'the claim carries the turn''s own thread and none of the other thread''s turns as memory'
);

select is(
  (
    select completed.outcome
    from turn_two_claim as claim
    cross join lateral private.complete_sourcing_chat_turn(
      claim.job_id, claim.ai_run_id, claim.claim_token,
      null::jsonb, 'Which seniority do you mean?', null::text, null::text,
      '[]'::jsonb, '{"reply":"ok","spec":null}'::jsonb, 10, 5, 0,
      null::jsonb, '[]'::jsonb,
      '[{"id":"q1","prompt":"Seniority?","options":[{"id":"o1","label":"Senior"},{"id":"o2","label":"Lead"}],"defaultOptionId":"o1"}]'::jsonb,
      null::jsonb
    ) as completed
  ),
  'unchanged',
  'a question-only turn completes against its thread and appends no version'
);

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      null, 'threads-answer-wrong-thread',
      '00000000-0000-4000-8000-0000000183d4',
      (select turn_id from turn_two),
      '[{"questionId":"q1","optionId":"o1"}]'::jsonb,
      (select strategy_id from first_thread)
    ) as refused
  ),
  'question_turn_stale',
  'an answer naming a question turn that is not this thread''s newest turn is stale'
);

select is(
  (
    select answered.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      null, 'threads-answer-right-thread',
      '00000000-0000-4000-8000-0000000183d5',
      (select turn_id from turn_two),
      '[{"questionId":"q1","optionId":"o1"}]'::jsonb,
      (select strategy_id from second_thread)
    ) as answered
  ),
  'created',
  'the same answer on its own thread opens a turn'
);

-- Every turn above shares this transaction's timestamp; make the question turn
-- the older one so "newest" is decided by time, not by a random id.
update app.sourcing_chat_turns
set created_at = created_at - interval '1 minute'
where id = (select turn_id from turn_two);

select is(
  (
    select refused.outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      null, 'threads-answer-superseded',
      '00000000-0000-4000-8000-0000000183d6',
      (select turn_id from turn_two),
      '[{"questionId":"q1","optionId":"o2"}]'::jsonb,
      (select strategy_id from second_thread)
    ) as refused
  ),
  'question_turn_stale',
  'an answer is stale once a newer turn exists on its thread'
);

-- ---------------------------------------------------------------------------
-- archive_sourcing_chat_thread and restore_sourcing_chat_thread
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from first_thread as created
    cross join lateral private.archive_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018312',
      '00000000-0000-4000-8000-000000018302',
      '00000000-0000-4000-8000-000000018331',
      created.strategy_id,
      '00000000-0000-4000-8000-0000000183c1'
    ) as refused
  ),
  'actor_forbidden',
  'a revoked Member cannot archive a thread'
);

select is(
  (
    select pg_catalog.array_agg(
      refusal.label || ':' || refused.outcome
      order by refusal.label collate pg_catalog."C"
    )
    from (
      values
        ('01_null_role', null::uuid, (select strategy_id from first_thread), '00000000-0000-4000-8000-0000000183c1'::uuid),
        ('02_null_thread', '00000000-0000-4000-8000-000000018331'::uuid, null::uuid, '00000000-0000-4000-8000-0000000183c1'::uuid),
        ('03_null_correlation', '00000000-0000-4000-8000-000000018331'::uuid, (select strategy_id from first_thread), null::uuid)
    ) as refusal(label, role_id, thread_id, correlation)
    cross join lateral private.archive_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      refusal.role_id, refusal.thread_id, refusal.correlation
    ) as refused
  ),
  array[
    '01_null_role:invalid_request',
    '02_null_thread:invalid_request',
    '03_null_correlation:invalid_request'
  ]::text[],
  'archive refuses a request missing an operand'
);

select is(
  (
    select refused.outcome || ':' || (refused.archived_at is null)::text
    from first_thread as created
    cross join lateral private.archive_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      created.strategy_id,
      '00000000-0000-4000-8000-0000000183c2'
    ) as refused
  ),
  'turn_in_flight:true',
  'a thread whose queued turn is younger than one lease horizon cannot be archived'
);

select is(
  (
    select strategy_row.archived_at is null
    from first_thread as created
    join app.strategies as strategy_row on strategy_row.id = created.strategy_id
  ),
  true,
  'the refused archive left the thread open'
);

-- The turn's job is older than a lease horizon and was never claimed: it will
-- not make progress, so archiving recovers it instead of being blocked forever.
update app.job_runs
set created_at = pg_catalog.transaction_timestamp() - interval '10 minutes',
  heartbeat_at = null
where id = (select job_id from turn_one);

create temporary table first_archive on commit drop as
select *
from private.archive_sourcing_chat_thread(
  '00000000-0000-4000-8000-000000018311',
  '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331',
  (select strategy_id from first_thread),
  '00000000-0000-4000-8000-0000000183c3'
);

select is(
  (
    select archived.outcome || ':' || (archived.archived_at is not null)::text
      || ':' || archived.lock_version::text
    from first_archive as archived
  ),
  'archived:true:2',
  'a thread whose only open turn is stale archives, and its lock moves'
);

select is(
  (
    select turn_row.status || ':' || turn_row.error_code
    from app.sourcing_chat_turns as turn_row
    where turn_row.id = (select turn_id from turn_one)
  ),
  'dead_lettered:workflow_retries_exhausted',
  'archive dead-letters the stale turn rather than leaving it holding the slot'
);

select is(
  (
    select (strategy_row.archived_by_member_id = '00000000-0000-4000-8000-000000018311')::text
    from first_thread as created
    join app.strategies as strategy_row on strategy_row.id = created.strategy_id
  ),
  'true',
  'the archive records who archived the thread'
);

select is(
  (
    select again.outcome || ':' || (again.archived_at = first_archive.archived_at)::text
    from first_archive
    cross join lateral private.archive_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      (select strategy_id from first_thread),
      '00000000-0000-4000-8000-0000000183c4'
    ) as again
  ),
  'archived:true',
  'archiving an archived thread changes nothing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.resource_id = (select strategy_id from first_thread)
      and audit_row.action = 'sourcing.chat_thread_archived'
  ),
  1,
  'one archive is audited once'
);

-- An archived thread accepts nothing.
select is(
  (
    select pg_catalog.array_agg(label || ':' || outcome order by label collate pg_catalog."C")
    from (
      select '01_turn' as label, refused.outcome
      from private.request_sourcing_chat_turn(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        'Find founding AEs', 'threads-archived-turn',
        '00000000-0000-4000-8000-0000000183b1', null, null,
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '02_edit', refused.outcome
      from private.save_sourcing_strategy_edit(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        null, null,
        '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
        'No filters', 'No ranking', 'Removed a filter',
        'threads-archived-edit', '00000000-0000-4000-8000-0000000183b2',
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '03_tuning', refused.outcome
      from private.save_sourcing_checklist_tuning(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        null, null,
        '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
        'No filters', 'No ranking', 'Tuned',
        'threads-archived-tuning', '00000000-0000-4000-8000-0000000183b3',
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '04_approval', refused.outcome
      from private.set_sourcing_strategy_approval(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        null, '00000000-0000-4000-8000-0000000183b4'::uuid, true,
        '00000000-0000-4000-8000-0000000183b5',
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '05_run', refused.outcome
      from private.request_sourcing_run(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        '00000000-0000-4000-8000-0000000183b4', null, 100, null,
        'threads-archived-run', '00000000-0000-4000-8000-0000000183b6',
        null, null, null, current_date,
        (select strategy_id from first_thread)
      ) as refused
      union all
      select '06_rename', refused.outcome
      from private.rename_sourcing_chat_thread(
        '00000000-0000-4000-8000-000000018311',
        '00000000-0000-4000-8000-000000018301',
        '00000000-0000-4000-8000-000000018331',
        (select strategy_id from first_thread), 2, 'Back again',
        '00000000-0000-4000-8000-0000000183b7'
      ) as refused
    ) as archived_outcomes
  ),
  array[
    '01_turn:thread_archived', '02_edit:thread_archived',
    '03_tuning:thread_archived', '04_approval:thread_archived',
    '05_run:thread_archived', '06_rename:thread_archived'
  ]::text[],
  'an archived thread accepts no turn, edit, tuning, approval, run or rename'
);

select is(
  (
    select loaded.outcome || ':' || (loaded.strategy_id = (select strategy_id from first_thread))::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      (select strategy_id from first_thread)
    ) as loaded
  ),
  'loaded:true',
  'an archived thread is still readable'
);

select is(
  (
    select loaded.outcome || ':' || (loaded.strategy_id = (select strategy_id from second_thread))::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331'
    ) as loaded
  ),
  'loaded:true',
  'with one thread archived the wrapper resolves the remaining open thread'
);

select is(
  (
    select restored.outcome || ':' || restored.lock_version::text
    from private.restore_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      (select strategy_id from first_thread),
      '00000000-0000-4000-8000-0000000183c5'
    ) as restored
  ),
  'restored:3',
  'restoring reopens the thread and moves its lock'
);

select is(
  (
    select (strategy_row.archived_at is null)::text || ':' || (strategy_row.archived_by_member_id is null)::text
      || ':' || strategy_row.title
    from first_thread as created
    join app.strategies as strategy_row on strategy_row.id = created.strategy_id
  ),
  'true:true:Fintech SDRs',
  'a restored thread is open again with its name intact'
);

select is(
  (
    select again.outcome || ':' || again.lock_version::text
    from private.restore_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      (select strategy_id from first_thread),
      '00000000-0000-4000-8000-0000000183c6'
    ) as again
  ),
  'restored:3',
  'restoring an open thread changes nothing'
);

select is(
  (
    select refused.outcome
    from private.restore_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018332',
      (select strategy_id from first_thread),
      '00000000-0000-4000-8000-0000000183c7'
    ) as refused
  ),
  'role_locked',
  'an archived Role cannot restore a thread'
);

select is(
  (
    select refused.outcome
    from private.archive_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018332',
      (select strategy_id from first_thread),
      '00000000-0000-4000-8000-0000000183c7'
    ) as refused
  ),
  'role_locked',
  'an archived Role cannot archive a thread'
);

-- ---------------------------------------------------------------------------
-- The open-thread limit: ten per Role, archived threads do not count
-- ---------------------------------------------------------------------------

create temporary table limit_threads on commit drop as
select series.n, created.*
from pg_catalog.generate_series(1, 10) as series(n)
cross join lateral private.create_sourcing_chat_thread(
  '00000000-0000-4000-8000-000000018311',
  '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018333',
  'threads-limit-' || series.n::text,
  '00000000-0000-4000-8000-0000000183a1'
) as created;

select is(
  (
    select pg_catalog.string_agg(
      created.outcome || created.thread_number::text, ',' order by created.n
    )
    from limit_threads as created
  ),
  'created1,created2,created3,created4,created5,created6,created7,created8,created9,created10',
  'ten threads open in order, numbered 1 to 10'
);

select is(
  (
    select refused.outcome || ':' || (refused.strategy_id is null)::text
    from private.create_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018333',
      'threads-limit-11',
      '00000000-0000-4000-8000-0000000183a2'
    ) as refused
  ),
  'thread_limit:true',
  'the eleventh open thread is refused'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.strategies as strategy_row
    where strategy_row.role_id = '00000000-0000-4000-8000-000000018333'
  ),
  10,
  'the refusal wrote nothing'
);

select is(
  (
    select archived.outcome
    from limit_threads as created
    cross join lateral private.archive_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018333',
      created.strategy_id,
      '00000000-0000-4000-8000-0000000183a3'
    ) as archived
    where created.n = 3
  ),
  'archived',
  'a blank thread archives'
);

select is(
  (
    select opened.outcome || ':' || opened.thread_number::text
    from private.create_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018333',
      'threads-limit-11-after-archive',
      '00000000-0000-4000-8000-0000000183a4'
    ) as opened
  ),
  'created:11',
  'an archived thread does not count, and its number is not reused'
);

select is(
  (
    select refused.outcome
    from limit_threads as created
    cross join lateral private.restore_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018333',
      created.strategy_id,
      '00000000-0000-4000-8000-0000000183a5'
    ) as refused
    where created.n = 3
  ),
  'thread_limit',
  'restoring above the limit is refused'
);

select is(
  (
    select strategy_row.archived_at is not null
    from limit_threads as created
    join app.strategies as strategy_row on strategy_row.id = created.strategy_id
    where created.n = 3
  ),
  true,
  'the refused restore left the thread archived'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018333',
      null::uuid
    ) as loaded,
    pg_catalog.jsonb_array_elements(loaded.threads_json) as thread_row(value)
  ),
  11,
  'the workspace lists every open and archived thread'
);

-- Archiving the last open thread is allowed.
create temporary table lonely_role_thread on commit drop as
select *
from private.create_sourcing_chat_thread(
  '00000000-0000-4000-8000-000000018311',
  '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018334',
  'threads-lonely',
  '00000000-0000-4000-8000-0000000183a6'
);

select is(
  (
    select archived.outcome
    from private.archive_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018334',
      (select strategy_id from lonely_role_thread),
      '00000000-0000-4000-8000-0000000183a7'
    ) as archived
  ),
  'archived',
  'the last open thread of a Role can be archived'
);

select is(
  (
    select loaded.outcome || ':' || (loaded.strategy_id is null)::text
      || ':' || (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(loaded.threads_json))::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018334',
      null::uuid
    ) as loaded
  ),
  'loaded:true:1',
  'a Role with only an archived thread reads no default thread but still lists it'
);

select is(
  (
    select loaded.outcome
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018334'
    ) as loaded
  ),
  'thread_required',
  'the wrapper refuses a Role whose only thread is archived'
);

-- ---------------------------------------------------------------------------
-- Strategies, approval and runs across two threads of one Role
--
-- Thread 1 ("Fintech SDRs") and thread 2 each get one approved checklist
-- version, standing in for what a chat turn would have saved.
-- ---------------------------------------------------------------------------

select strategy_id as thread_a from first_thread \gset
select strategy_id as thread_b from second_thread \gset

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000018361', :'thread_a'::uuid, 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000018351',
    '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
    'Employer includes Acme', 'No preferences yet', 'Synthetic thread A fixture.',
    '00000000-0000-4000-8000-000000018311'
  ),
  (
    '00000000-0000-4000-8000-000000018362', :'thread_b'::uuid, 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000018351',
    '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
    'Employer includes Acme', 'No preferences yet', 'Synthetic thread B fixture.',
    '00000000-0000-4000-8000-000000018311'
  );

insert into app.strategy_approvals (id, strategy_version_id, approved_by_member_id, approved_at)
values
  (
    '00000000-0000-4000-8000-000000018371', '00000000-0000-4000-8000-000000018361',
    '00000000-0000-4000-8000-000000018311', pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000018372', '00000000-0000-4000-8000-000000018362',
    '00000000-0000-4000-8000-000000018311', pg_catalog.transaction_timestamp()
  );

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000018361',
  latest_approved_version_id = '00000000-0000-4000-8000-000000018361',
  lock_version = lock_version + 1
where id = :'thread_a'::uuid;

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000018362',
  latest_approved_version_id = '00000000-0000-4000-8000-000000018362',
  lock_version = lock_version + 1
where id = :'thread_b'::uuid;

-- Free thread B of its pending answer turn so later archive checks are about
-- runs, not turns.
update app.job_runs
set created_at = pg_catalog.transaction_timestamp() - interval '10 minutes',
  heartbeat_at = null
where id in (
  select job_run_id from app.sourcing_chat_turns
  where strategy_id = :'thread_b'::uuid and status = 'pending'
);

select is(
  (
    select pg_catalog.string_agg(thread_value ->> 'threadNumber' || ':' || (thread_value ->> 'approved'), ',' order by (thread_value ->> 'threadNumber')::integer)
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      :'thread_a'::uuid
    ) as loaded,
    pg_catalog.jsonb_array_elements(loaded.threads_json) as thread_row(thread_value)
  ),
  '1:true,2:true',
  'the workspace lists each thread with its own approval'
);

-- Thread A starts the Role's one search.
select outcome, run_id, job_id, run_number, blocking_strategy_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331', '00000000-0000-4000-8000-000000018361',
  null, 100, null, 'threads-run-a', '00000000-0000-4000-8000-0000000183a8',
  25, 3500, null, current_date, :'thread_a'::uuid
) \gset run_a_

select is(
  :'run_a_outcome'::text || ':' || (
    select (run_row.strategy_id = :'thread_a'::uuid)::text || ':' || run_row.run_number::text
    from app.sourcing_runs as run_row where run_row.id = :'run_a_run_id'::uuid
  ),
  'created:true:1',
  'a run is stamped with the thread that requested it, numbered Role-wide'
);

select outcome, blocking_strategy_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331', '00000000-0000-4000-8000-000000018362',
  null, 100, null, 'threads-run-b-blocked', '00000000-0000-4000-8000-0000000183a9',
  25, 3500, null, current_date, :'thread_b'::uuid
) \gset run_b_blocked_

select is(
  :'run_b_blocked_outcome'::text || ':' || (:'run_b_blocked_blocking_strategy_id'::uuid = :'thread_a'::uuid)::text,
  'run_active:true',
  'a run on thread B while thread A searches is run_active and names thread A'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_runs
    where role_id = '00000000-0000-4000-8000-000000018331'
  ),
  1,
  'the refused request wrote no run'
);

select is(
  (
    select loaded.run_active::text || ':' || (loaded.active_run_json ->> 'strategyId' = :'thread_a'::text)::text
      || ':' || (loaded.active_run_json ->> 'threadTitle') || ':' || (loaded.active_run_json ->> 'threadNumber')
      || ':' || (loaded.latest_run_json is null)::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      :'thread_b'::uuid
    ) as loaded
  ),
  'true:true:Fintech SDRs:1:true',
  'thread B''s workspace reports the Role''s active search, owned by thread A, and has no run of its own'
);

select is(
  (
    select (loaded.latest_run_json ->> 'status')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311',
      '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331',
      :'thread_a'::uuid
    ) as loaded
  ),
  'queued',
  'thread A''s workspace carries its own newest run'
);

-- Approval is per thread.
select is(
  (
    select withdrawn.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', null,
      '00000000-0000-4000-8000-000000018362', false,
      '00000000-0000-4000-8000-0000000183aa', :'thread_b'::uuid
    ) as withdrawn
  ),
  'withdrawn',
  'approval on thread B can be withdrawn while thread A''s search runs'
);

select is(
  (
    select refused.outcome
    from private.set_sourcing_strategy_approval(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', null,
      '00000000-0000-4000-8000-000000018361', false,
      '00000000-0000-4000-8000-0000000183ab', :'thread_a'::uuid
    ) as refused
  ),
  'run_active',
  'approval on thread A cannot be withdrawn while its own search runs'
);

select is(
  (
    select refused.outcome
    from private.archive_sourcing_chat_thread(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', :'thread_a'::uuid,
      '00000000-0000-4000-8000-0000000183ac'
    ) as refused
  ),
  'run_active',
  'a thread whose search is in flight cannot be archived'
);

-- An edit of thread B with no completed run requests no rescore, so another
-- thread's search does not block it.
select saved.outcome || ':' || (saved.rescore_run_id is null)::text as saved_value
from private.save_sourcing_checklist_tuning(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331', null,
  '00000000-0000-4000-8000-000000018362',
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme","Beta"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme or Beta', 'No preferences yet', 'Added Beta',
  'threads-tuning-b1', '00000000-0000-4000-8000-0000000183ad', :'thread_b'::uuid
) as saved \gset

select is(
  :'saved_value'::text,
  'saved:true',
  'a tuning edit on a thread with no completed run proceeds beside another thread''s search'
);

select is(
  (
    select (strategy_row.current_version_id <> strategy_row.latest_approved_version_id
      or strategy_row.latest_approved_version_id is null)::text
      || ':' || (select pg_catalog.count(*)::text from app.strategy_versions where strategy_id = :'thread_a'::uuid)
    from app.strategies as strategy_row where strategy_row.id = :'thread_b'::uuid
  ),
  'true:1',
  'the edit moved thread B to an unapproved version and left thread A''s versions alone'
);

select approved.outcome as reapprove_outcome
from private.set_sourcing_strategy_approval(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331', null,
  (select current_version_id from app.strategies where id = :'thread_b'::uuid), true,
  '00000000-0000-4000-8000-0000000183ae', :'thread_b'::uuid
) as approved \gset

select is(:'reapprove_outcome'::text, 'approved', 'thread B approves its edited version independently');

-- Thread A's search runs to a completed, credit-capped run with one match.
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;

select outcome, page_id, claim_token
from private.claim_sourcing_run_page(:'run_a_job_id'::uuid, 1)
\gset a_page1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'run_a_job_id'::uuid, :'a_page1_claim_token'::uuid, :'a_page1_page_id'::uuid
) \gset a_dispatch_

select outcome
from private.persist_sourcing_run_chunk(
  :'run_a_job_id'::uuid, :'a_page1_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-threads-1","linkedinUrl":null,"firstName":"Match","lastName":"One","fullName":"Match One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Match One"},"contentChecksum":"c111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":90,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":1,"closeness":1,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":24,"promotions":1,"truncated":false}}]}}]'::jsonb
) \gset a_chunk_

select outcome
from private.settle_sourcing_run_page(
  :'run_a_job_id'::uuid, :'a_page1_claim_token'::uuid, :'a_page1_page_id'::uuid,
  'persisted', 100, 1000, 'a-cursor-1', 'more_available', 500, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset a_settle_

select outcome, claim_token, stop_reason
from private.claim_sourcing_run_page(:'run_a_job_id'::uuid, 2)
\gset a_page2_

select outcome
from private.complete_sourcing_run(
  :'run_a_job_id'::uuid, :'a_page2_claim_token'::uuid, 0, 0, null, 'credit_cap'
) \gset a_complete_

select is(
  :'a_chunk_outcome'::text || ':' || :'a_page2_stop_reason'::text || ':' || :'a_complete_outcome'::text,
  'persisted:credit_cap:completed',
  'thread A''s search runs to a completed run'
);

-- Now the Role is free: thread B searches, and finds the same person.
select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331',
  (select current_version_id from app.strategies where id = :'thread_b'::uuid),
  null, 100, null, 'threads-run-b', '00000000-0000-4000-8000-0000000183af',
  25, 3500, null, current_date, :'thread_b'::uuid
) \gset run_b_

select is(
  :'run_b_outcome'::text || ':' || (
    select (run_row.strategy_id = :'thread_b'::uuid)::text || ':' || run_row.run_number::text
    from app.sourcing_runs as run_row where run_row.id = :'run_b_run_id'::uuid
  ),
  'created:true:2',
  'once thread A''s search has finished, thread B''s is created and numbered after it'
);

update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;

select outcome, page_id, claim_token
from private.claim_sourcing_run_page(:'run_b_job_id'::uuid, 1)
\gset b_page1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'run_b_job_id'::uuid, :'b_page1_claim_token'::uuid, :'b_page1_page_id'::uuid
) \gset b_dispatch_

select outcome
from private.persist_sourcing_run_chunk(
  :'run_b_job_id'::uuid, :'b_page1_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-threads-1","linkedinUrl":null,"firstName":"Match","lastName":"One","fullName":"Match One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Match One"},"contentChecksum":"c111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":90,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":1,"closeness":1,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":24,"promotions":1,"truncated":false}}]}}]'::jsonb
) \gset b_chunk_

select outcome
from private.settle_sourcing_run_page(
  :'run_b_job_id'::uuid, :'b_page1_claim_token'::uuid, :'b_page1_page_id'::uuid,
  'persisted', 100, 1000, 'b-cursor-1', 'more_available', 500, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset b_settle_

select outcome, claim_token
from private.claim_sourcing_run_page(:'run_b_job_id'::uuid, 2)
\gset b_page2_

select outcome
from private.complete_sourcing_run(
  :'run_b_job_id'::uuid, :'b_page2_claim_token'::uuid, 0, 0, null, 'credit_cap'
) \gset b_complete_

select is(:'b_complete_outcome'::text, 'completed', 'thread B''s search completes');

select is(
  (
    select (select pg_catalog.count(*) from app.candidacies where role_id = '00000000-0000-4000-8000-000000018331')::text
      || ':' || a_row.eligibility || ':' || b_row.eligibility || ':' || b_row.exclusion_reason
      || ':' || (b_row.candidacy_id is null)::text || ':' || b_row.review_disposition
    from app.sourcing_run_results as a_row, app.sourcing_run_results as b_row
    where a_row.sourcing_run_id = :'run_a_run_id'::uuid
      and b_row.sourcing_run_id = :'run_b_run_id'::uuid
  ),
  '1:eligible:duplicate:existing_candidacy:true:not_reviewable',
  'a person both threads find is one Role-wide Candidacy; thread B''s row is a read-only duplicate'
);

-- Results are per thread.
select is(
  (
    select (loaded.run_json ->> 'id') = :'run_b_run_id'::text
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', null, 1, 25, null, 'all', 'all', 'all',
      :'thread_b'::uuid
    ) as loaded
  ),
  true,
  'the results reader defaults to the thread''s own newest completed run'
);

select is(
  (
    select (loaded.run_json ->> 'id') = :'run_a_run_id'::text
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', null, 1, 25, null, 'all', 'all', 'all',
      :'thread_a'::uuid
    ) as loaded
  ),
  true,
  'and thread A''s default is thread A''s run'
);

select is(
  (
    select loaded.outcome
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', :'run_a_run_id'::uuid, 1, 25, null,
      'all', 'all', 'all', :'thread_b'::uuid
    ) as loaded
  ),
  'run_not_found',
  'a run id from thread A asked through thread B is not found'
);

select is(
  (
    select pg_catalog.jsonb_array_length(loaded.rows_json)::text || ':'
      || (loaded.rows_json -> 0 ->> 'eligibility')
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', null, 1, 25, null, 'all', 'all', 'all',
      :'thread_b'::uuid
    ) as loaded
  ),
  '1:duplicate',
  'thread B''s table lists the person as an already-a-candidacy duplicate'
);

-- The Role-wide review list names the owning thread of each run.
select is(
  (
    select list.row_json ->> 'threadTitle' || ':' || (list.row_json ->> 'strategyId' = :'thread_a'::text)::text
      || ':' || (list.row_json ->> 'threadNumber')
    from private.load_unfinished_candidate_review_runs(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', null, 10
    ) as list
    where list.row_json ->> 'runId' = :'run_a_run_id'::text
  ),
  'Fintech SDRs:true:1',
  'the unfinished-review list carries the owning thread''s id, title and number'
);

-- Continuation parent is the thread's own newest run.
select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331',
  (select current_version_id from app.strategies where id = :'thread_b'::uuid),
  null, 100, null, 'threads-cont-wrong-parent', '00000000-0000-4000-8000-0000000183b0',
  25, 3500, :'run_a_run_id'::uuid, current_date, :'thread_b'::uuid
) \gset cont_wrong_

select is(
  :'cont_wrong_outcome'::text,
  'continuation_unavailable',
  'thread A''s run cannot be the parent of a continuation on thread B'
);

select outcome, run_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331',
  (select current_version_id from app.strategies where id = :'thread_b'::uuid),
  null, 100, null, 'threads-cont-b', '00000000-0000-4000-8000-0000000183b8',
  25, 3500, :'run_b_run_id'::uuid, current_date, :'thread_b'::uuid
) \gset cont_b_

select is(
  :'cont_b_outcome'::text || ':' || (
    select (run_row.parent_run_id = :'run_b_run_id'::uuid)::text || ':' || (run_row.strategy_id = :'thread_b'::uuid)::text
    from app.sourcing_runs as run_row where run_row.id = :'cont_b_run_id'::uuid
  ),
  'created:true:true',
  'a continuation on thread B takes thread B''s newest run as its parent and stays on thread B'
);

-- Free the Role again: the continuation fails.
update app.sourcing_runs
set status = 'failed'::app.run_status, failure_code = 'workflow_retries_exhausted',
  completed_at = pg_catalog.transaction_timestamp()
where id = :'cont_b_run_id'::uuid;

-- A tuning edit rescoring thread B's newest completed run, never thread A's.
select saved.outcome || ':' || saved.strategy_id::text as tuning_b_value, saved.rescore_run_id as tuning_b_run
from private.save_sourcing_checklist_tuning(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331', null,
  (select current_version_id from app.strategies where id = :'thread_b'::uuid),
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme","Beta","Gamma"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme, Beta or Gamma', 'No preferences yet', 'Added Gamma',
  'threads-tuning-b2', '00000000-0000-4000-8000-0000000183b9', :'thread_b'::uuid
) as saved \gset

select is(
  :'tuning_b_value'::text,
  'saved:' || :'thread_b'::text,
  'a tuning edit on thread B is saved on thread B'
);

select is(
  (
    select (run_row.parent_run_id = :'run_b_run_id'::uuid)::text || ':'
      || (run_row.strategy_id = :'thread_b'::uuid)::text || ':' || run_row.lineage_kind
    from app.sourcing_runs as run_row where run_row.id = :'tuning_b_run'::uuid
  ),
  'true:true:rescore',
  'the rescore it requests is a child of thread B''s newest completed run'
);

-- Thread B's rescore is open, so thread A's edit would need a second search.
select refused.outcome || ':' || (refused.strategy_id = :'thread_b'::uuid)::text as tuning_a_blocked
from private.save_sourcing_checklist_tuning(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331', null,
  '00000000-0000-4000-8000-000000018361',
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme","Delta"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme or Delta', 'No preferences yet', 'Added Delta',
  'threads-tuning-a1', '00000000-0000-4000-8000-0000000183ba', :'thread_a'::uuid
) as refused \gset

select is(
  :'tuning_a_blocked'::text,
  'run_active:true',
  'a tuning edit that would rescore on thread A is refused run_active naming thread B''s open search'
);

select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions where strategy_id = :'thread_a'::uuid),
  1,
  'the refused edit saved nothing on thread A'
);

update app.sourcing_runs
set status = 'failed'::app.run_status, failure_code = 'workflow_retries_exhausted',
  completed_at = pg_catalog.transaction_timestamp()
where id = :'tuning_b_run'::uuid;

select saved.outcome as tuning_a_outcome, saved.rescore_run_id as tuning_a_run
from private.save_sourcing_checklist_tuning(
  '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
  '00000000-0000-4000-8000-000000018331', null,
  '00000000-0000-4000-8000-000000018361',
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme","Delta"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme or Delta', 'No preferences yet', 'Added Delta',
  'threads-tuning-a2', '00000000-0000-4000-8000-0000000183bb', :'thread_a'::uuid
) as saved \gset

select is(
  :'tuning_a_outcome'::text || ':' || (
    select (run_row.parent_run_id = :'run_a_run_id'::uuid)::text || ':' || (run_row.strategy_id = :'thread_a'::uuid)::text
    from app.sourcing_runs as run_row where run_row.id = :'tuning_a_run'::uuid
  ),
  'saved:true:true',
  'once the Role is free, thread A''s edit rescores thread A''s run and never thread B''s'
);

-- ---------------------------------------------------------------------------
-- Activation readiness is the named thread's
-- ---------------------------------------------------------------------------

insert into app.roles (id, company_id, title, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000018335',
  '00000000-0000-4000-8000-000000018321',
  'Draft Threads Role', 'America/Toronto',
  '00000000-0000-4000-8000-000000018311'
);

insert into app.role_brains (id, role_id)
values ('00000000-0000-4000-8000-000000018344', '00000000-0000-4000-8000-000000018335');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000018354', '00000000-0000-4000-8000-000000018344',
  1, 'human_edit'::app.brain_version_source, 1, 'sourcing-threads-draft-checksum',
  '{}'::jsonb, '00000000-0000-4000-8000-000000018311'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000018354',
  latest_approved_version_id = '00000000-0000-4000-8000-000000018354'
where id = '00000000-0000-4000-8000-000000018344';

insert into app.strategies (id, role_id, thread_number)
values
  ('00000000-0000-4000-8000-000000018381', '00000000-0000-4000-8000-000000018335', 1),
  ('00000000-0000-4000-8000-000000018382', '00000000-0000-4000-8000-000000018335', 2);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000018391', '00000000-0000-4000-8000-000000018382', 1,
  'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000018354',
  '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  'Engineer', 'No ranking criteria', 'Synthetic activation fixture.',
  '00000000-0000-4000-8000-000000018311'
);

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000018391',
  latest_approved_version_id = '00000000-0000-4000-8000-000000018391'
where id = '00000000-0000-4000-8000-000000018382';

select is(
  (
    select pg_catalog.string_agg(
      read_thread.label || ':' || loaded.readiness, ',' order by read_thread.label
    )
    from (
      values
        ('blank', '00000000-0000-4000-8000-000000018381'::uuid),
        ('approved', '00000000-0000-4000-8000-000000018382'::uuid),
        ('none', null::uuid)
    ) as read_thread(label, thread_id)
    cross join lateral private.load_role_sourcing_activation(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018335', read_thread.thread_id
    ) as loaded
  ),
  'approved:ready,blank:strategy_not_approved,none:strategy_not_approved',
  'readiness follows the thread asked about, and a null thread reads as no strategy'
);

select is(
  (
    select loaded.outcome
    from private.load_role_sourcing_activation(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018335'
    ) as loaded
  ),
  'thread_required',
  'the activation wrapper will not pick between two open threads'
);

select is(
  (
    select refused.outcome
    from private.activate_role_for_sourcing(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018335', 0, 'America/Toronto',
      '00000000-0000-4000-8000-000000018321', '00000000-0000-4000-8000-000000018354',
      null, '00000000-0000-4000-8000-000000018381', '00000000-0000-4000-8000-000000018391',
      0, '00000000-0000-4000-8000-0000000183e8', '00000000-0000-4000-8000-0000000183e9'
    ) as refused
  ),
  'strategy_not_approved',
  'activating from the blank thread is refused'
);

select is(
  (
    select activated.outcome
    from private.activate_role_for_sourcing(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018335', 0, 'America/Toronto',
      '00000000-0000-4000-8000-000000018321', '00000000-0000-4000-8000-000000018354',
      null, '00000000-0000-4000-8000-000000018382', '00000000-0000-4000-8000-000000018391',
      0, '00000000-0000-4000-8000-0000000183ea', '00000000-0000-4000-8000-0000000183eb'
    ) as activated
  ),
  'activated',
  'activating from the approved thread succeeds although another thread is not approved'
);

select is(
  (
    select loaded.readiness
    from private.load_role_sourcing_activation(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018335', '00000000-0000-4000-8000-000000018382'
    ) as loaded
  ),
  'active',
  'an active Role reads active whichever thread is asked about'
);

-- ---------------------------------------------------------------------------
-- The workspace's thread list
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.string_agg(
      (thread_value ->> 'threadNumber') || ':' || (thread_value ->> 'hasActiveTurn')
        || ':' || (thread_value ->> 'archivedAt' is null)::text,
      ',' order by (thread_value ->> 'threadNumber')::integer
    )
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', :'thread_a'::uuid
    ) as loaded,
    pg_catalog.jsonb_array_elements(loaded.threads_json) as thread_row(thread_value)
  ),
  '1:false:true,2:true:true',
  'the thread list flags the thread that still holds a queued turn'
);

select is(
  (
    select (loaded.strategy_id = :'thread_b'::uuid)::text
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018331', null::uuid
    ) as loaded
  ),
  'true',
  'with no thread named the workspace reads the open thread with the most recent activity'
);

-- An archived thread is never ready to activate from.
insert into app.roles (id, company_id, title, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000018336',
  '00000000-0000-4000-8000-000000018321',
  'Archived Thread Draft Role', 'America/Toronto',
  '00000000-0000-4000-8000-000000018311'
);

insert into app.role_brains (id, role_id)
values ('00000000-0000-4000-8000-000000018345', '00000000-0000-4000-8000-000000018336');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000018355', '00000000-0000-4000-8000-000000018345',
  1, 'human_edit'::app.brain_version_source, 1, 'sourcing-threads-archived-draft-checksum',
  '{}'::jsonb, '00000000-0000-4000-8000-000000018311'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000018355',
  latest_approved_version_id = '00000000-0000-4000-8000-000000018355'
where id = '00000000-0000-4000-8000-000000018345';

insert into app.strategies (id, role_id, thread_number, archived_at, archived_by_member_id)
values (
  '00000000-0000-4000-8000-000000018383', '00000000-0000-4000-8000-000000018336', 1,
  pg_catalog.transaction_timestamp(), '00000000-0000-4000-8000-000000018311'
);

select is(
  (
    select loaded.readiness
    from private.load_role_sourcing_activation(
      '00000000-0000-4000-8000-000000018311', '00000000-0000-4000-8000-000000018301',
      '00000000-0000-4000-8000-000000018336', '00000000-0000-4000-8000-000000018383'
    ) as loaded
  ),
  'strategy_not_approved',
  'an archived thread is never ready, whatever it holds'
);

-- ---------------------------------------------------------------------------
-- The migration's backfill, replayed over seeded pre-thread rows
--
-- The statements below are the migration's own (20261008000000, "Threads on
-- app.strategies" through "Runs"), run against rows shaped as they were before
-- it: a strategy with no thread number, turns and runs with no strategy_id.
-- The relaxations are undone by this file's rollback.
-- ---------------------------------------------------------------------------

set constraints all immediate;
alter table app.sourcing_chat_turns alter column strategy_id drop not null;
alter table app.sourcing_runs alter column strategy_id drop not null;
alter table app.strategies alter column thread_number drop not null;
alter table app.strategies disable trigger strategies_assign_thread_number;

insert into app.roles (id, company_id, title, time_zone, created_by_member_id)
select role_id, '00000000-0000-4000-8000-000000018321', role_title, 'America/New_York',
  '00000000-0000-4000-8000-000000018311'
from (
  values
    ('00000000-0000-4000-8000-000000018337'::uuid, 'Backfill Strategy Role'),
    ('00000000-0000-4000-8000-000000018338'::uuid, 'Backfill Turns Only Role'),
    ('00000000-0000-4000-8000-000000018339'::uuid, 'Backfill Strategy No Turns Role'),
    ('00000000-0000-4000-8000-00000001833a'::uuid, 'Backfill Empty Role')
) as seeded(role_id, role_title);

-- Strategy rows as the old schema held them: one per Role, no thread number.
insert into app.strategies (id, role_id, thread_number)
values
  ('00000000-0000-4000-8000-0000000183a0', '00000000-0000-4000-8000-000000018337', null),
  ('00000000-0000-4000-8000-0000000183a9', '00000000-0000-4000-8000-000000018339', null);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-0000000183b0', '00000000-0000-4000-8000-0000000183a0', 1,
  'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000018351',
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters', 'No ranking', 'Synthetic backfill fixture.',
  '00000000-0000-4000-8000-000000018311'
);

update app.strategies
set current_version_id = '00000000-0000-4000-8000-0000000183b0',
  latest_approved_version_id = '00000000-0000-4000-8000-0000000183b0'
where id = '00000000-0000-4000-8000-0000000183a0';

insert into app.strategy_approvals (id, strategy_version_id, approved_by_member_id, approved_at)
values (
  '00000000-0000-4000-8000-0000000183b1', '00000000-0000-4000-8000-0000000183b0',
  '00000000-0000-4000-8000-000000018311', pg_catalog.transaction_timestamp()
);

-- Turns: the Strategy Role has three (the earliest is the thread's name); the
-- Turns Only Role has two and never reached a strategy.
do $seed_turns$
declare
  seed record;
  new_ai_run_id uuid;
  new_job_id uuid;
  prompt_id uuid;
begin
  select prompt_row.id into prompt_id
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'sourcing_chat_turn'
    and prompt_row.activated_at is not null and prompt_row.retired_at is null;

  for seed in
    select * from (
      values
        ('00000000-0000-4000-8000-000000018337'::uuid, E'  Find sales\tleaders  at\nRamp ', 'succeeded', 3),
        ('00000000-0000-4000-8000-000000018337'::uuid, 'A later message', 'failed', 2),
        ('00000000-0000-4000-8000-000000018337'::uuid, 'The latest message', 'succeeded', 1),
        ('00000000-0000-4000-8000-000000018338'::uuid, 'Failed before any strategy existed', 'failed', 5),
        ('00000000-0000-4000-8000-000000018338'::uuid, 'And a second one', 'succeeded', 4)
    ) as seeded(role_id, message, status, minutes_ago)
  loop
    new_ai_run_id := pg_catalog.gen_random_uuid();
    new_job_id := pg_catalog.gen_random_uuid();
    insert into app.ai_runs (
      id, capability, prompt_version_id, provider, model, status,
      idempotency_key, input_manifest_json
    ) values (
      new_ai_run_id, 'sourcing_chat_turn', prompt_id, 'openai', 'gpt-6-sol',
      'pending'::app.work_status, 'backfill-ai-' || new_ai_run_id::text, '{}'::jsonb
    );
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id
    ) values (
      new_job_id, 'respond-sourcing-chat-v1', 'interactive', 'sourcing_chat_turn',
      pg_catalog.gen_random_uuid(), 'pending'::app.work_status, 1,
      'backfill-job-' || new_job_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid()
    );
    insert into app.sourcing_chat_turns (
      role_id, company_id, strategy_id, member_message, agent_reply, status,
      error_code, ai_run_id, job_run_id, role_brain_version_id, correlation_id,
      created_by_member_id, created_at, completed_at
    ) values (
      seed.role_id, '00000000-0000-4000-8000-000000018321', null, seed.message,
      case when seed.status = 'succeeded' then 'ok' end, seed.status,
      case when seed.status = 'failed' then 'provider_timeout' end,
      new_ai_run_id, new_job_id, '00000000-0000-4000-8000-000000018351',
      pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000018311',
      pg_catalog.transaction_timestamp() - pg_catalog.make_interval(mins => seed.minutes_ago),
      pg_catalog.transaction_timestamp()
    );
  end loop;
end
$seed_turns$;

-- Two runs on the Strategy Role's version, with no strategy_id yet.
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
values
  ('00000000-0000-4000-8000-0000000183c8', 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
   pg_catalog.gen_random_uuid(), 'succeeded'::app.work_status, 1, 'backfill-run-job-1',
   '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp()),
  ('00000000-0000-4000-8000-0000000183c9', 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
   pg_catalog.gen_random_uuid(), 'succeeded'::app.work_status, 1, 'backfill-run-job-2',
   '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp());

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
)
values
  ('00000000-0000-4000-8000-0000000183d8', '00000000-0000-4000-8000-000000018337', null, 1,
   'crust_search', '00000000-0000-4000-8000-0000000183b0', '00000000-0000-4000-8000-000000018351',
   100, 'completed'::app.run_status, '00000000-0000-4000-8000-000000018311',
   '00000000-0000-4000-8000-0000000183c8', pg_catalog.gen_random_uuid(),
   pg_catalog.transaction_timestamp()),
  ('00000000-0000-4000-8000-0000000183d9', '00000000-0000-4000-8000-000000018337', null, 2,
   'crust_search', '00000000-0000-4000-8000-0000000183b0', '00000000-0000-4000-8000-000000018351',
   100, 'completed'::app.run_status, '00000000-0000-4000-8000-000000018311',
   '00000000-0000-4000-8000-0000000183c9', pg_catalog.gen_random_uuid(),
   pg_catalog.transaction_timestamp());

-- The migration's backfill statements, verbatim.
insert into app.strategies (id, role_id, thread_number)
select pg_catalog.gen_random_uuid(), turn_roles.role_id, 1
from (
  select distinct turn_row.role_id
  from app.sourcing_chat_turns as turn_row
) as turn_roles
where not exists (
  select 1
  from app.strategies as strategy_row
  where strategy_row.role_id = turn_roles.role_id
);

update app.strategies
set thread_number = 1
where thread_number is null;

update app.strategies as strategy_row
set title = private.derive_sourcing_chat_thread_title(first_turn.member_message)
from (
  select distinct on (turn_row.role_id)
    turn_row.role_id, turn_row.member_message
  from app.sourcing_chat_turns as turn_row
  order by turn_row.role_id, turn_row.created_at, turn_row.id
) as first_turn
where first_turn.role_id = strategy_row.role_id
  and strategy_row.thread_number = 1
  and strategy_row.role_id in (
    '00000000-0000-4000-8000-000000018337', '00000000-0000-4000-8000-000000018338'
  );

update app.sourcing_chat_turns as turn_row
set strategy_id = strategy_row.id
from app.strategies as strategy_row
where strategy_row.role_id = turn_row.role_id
  and strategy_row.thread_number = 1
  and turn_row.strategy_id is null;

update app.sourcing_runs as run_row
set strategy_id = version_row.strategy_id
from app.strategy_versions as version_row
where version_row.id = run_row.strategy_version_id
  and run_row.strategy_id is null;

select is(
  (
    select pg_catalog.string_agg(
      strategy_row.role_id::text || '=' || strategy_row.thread_number::text
        || ':' || coalesce(strategy_row.title, 'null'),
      ';' order by strategy_row.role_id::text
    )
    from app.strategies as strategy_row
    where strategy_row.role_id in (
      '00000000-0000-4000-8000-000000018337', '00000000-0000-4000-8000-000000018338',
      '00000000-0000-4000-8000-000000018339', '00000000-0000-4000-8000-00000001833a'
    )
  ),
  '00000000-0000-4000-8000-000000018337=1:Find sales leaders at Ramp;'
  || '00000000-0000-4000-8000-000000018338=1:Failed before any strategy existed;'
  || '00000000-0000-4000-8000-000000018339=1:null',
  'each Role becomes thread 1, named from its earliest message, a turn-less thread stays unnamed, and a Role with nothing gets nothing'
);

select is(
  (
    select pg_catalog.count(*)::text
      || ':' || pg_catalog.count(*) filter (where turn_row.strategy_id is null)::text
      || ':' || pg_catalog.count(*) filter (
        where strategy_row.role_id = turn_row.role_id and strategy_row.thread_number = 1
      )::text
    from app.sourcing_chat_turns as turn_row
    left join app.strategies as strategy_row on strategy_row.id = turn_row.strategy_id
    where turn_row.role_id in (
      '00000000-0000-4000-8000-000000018337', '00000000-0000-4000-8000-000000018338'
    )
  ),
  '5:0:5',
  'every seeded turn, including those that failed before a strategy existed, lands on its Role''s thread 1'
);

select is(
  (
    select pg_catalog.count(*)::text || ':' || pg_catalog.count(*) filter (
      where run_row.strategy_id = '00000000-0000-4000-8000-0000000183a0'
    )::text
    from app.sourcing_runs as run_row
    where run_row.role_id = '00000000-0000-4000-8000-000000018337'
  ),
  '2:2',
  'every seeded run takes its version''s thread'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_runs as run_row
    join app.strategy_versions as version_row on version_row.id = run_row.strategy_version_id
    where version_row.strategy_id <> run_row.strategy_id
  ),
  0,
  'no run anywhere names a thread other than its version''s'
);

select is(
  (
    select (strategy_row.current_version_id = '00000000-0000-4000-8000-0000000183b0')::text
      || ':' || (strategy_row.latest_approved_version_id = '00000000-0000-4000-8000-0000000183b0')::text
      || ':' || (select pg_catalog.count(*)::text from app.strategy_approvals
        where strategy_version_id = '00000000-0000-4000-8000-0000000183b0')
    from app.strategies as strategy_row
    where strategy_row.id = '00000000-0000-4000-8000-0000000183a0'
  ),
  'true:true:1',
  'the migrated thread keeps its versions and its approval untouched'
);

select * from finish();
rollback;
