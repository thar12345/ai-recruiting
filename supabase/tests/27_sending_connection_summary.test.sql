-- What Settings may say about the sending provider: the stored connection row
-- and the warm-up position of every mailbox Provena has not retired. Nothing
-- here reaches a provider.
begin;

select plan(14);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904060000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the connection summary records an additive schema revision'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.load_sending_connection_summary(uuid,uuid,text)'
    )
      and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  1,
  'the summary is an empty-path migrator security definer'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.load_sending_connection_summary(uuid,uuid,text)'
    )
  ),
  'TABLE(status text, last_health_check_at timestamp with time zone, '
  || 'last_error_code text, mailboxes_not_started integer, '
  || 'mailboxes_warming integer, mailboxes_ready integer, '
  || 'mailboxes_paused integer, mailboxes_failed integer, webhook_state text, '
  || 'global_unmatched_reply_count integer)',
  'the summary returns the probe facts beside the warm-up counts'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_sending_connection_summary(uuid,uuid,text)',
    'EXECUTE'
  ),
  'the web role reads the connection summary'
);

-- The worker writes the probe and never renders Settings, so it has no reason
-- to read this and no grant that would let it.
select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_worker', 'provena_backup'
      ]
    ) as role_names(role_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.load_sending_connection_summary(uuid,uuid,text)',
      'EXECUTE'
    )
  ),
  'no API, Auth, worker, or backup identity reaches the connection summary'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000002701'),
  ('00000000-0000-4000-8000-000000002702');

-- The reads below run as the web login, which is the only runtime allowed to
-- make them, and the probe runs as the worker that writes it.
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000002711',
  '00000000-0000-4000-8000-000000002701',
  'connection-summary-fixture@example.invalid',
  'Connection Summary CPL'
);

insert into app.members (id, auth_user_id, email, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000002712',
  '00000000-0000-4000-8000-000000002702',
  'revoked-connection-summary@example.invalid',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002721',
  'Connection Summary Fixture',
  'connection-summary-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000002711'
);

insert into app.roles (
  id, company_id, title, status, time_zone,
  hiring_manager_name, hiring_manager_email, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000002731',
  '00000000-0000-4000-8000-000000002721',
  'Connection Summary Role',
  'active',
  'America/New_York',
  'Connection Summary Fixture',
  'manager@connection-summary-fixture.example',
  '00000000-0000-4000-8000-000000002711'
);

insert into app.sending_domains (
  id, company_id, role_id, domain_name, status, ordered_at,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000002741',
  '00000000-0000-4000-8000-000000002721',
  '00000000-0000-4000-8000-000000002731',
  'connectionsummarycareers.example',
  'warming',
  pg_catalog.transaction_timestamp(),
  '00000000-0000-4000-8000-000000002711'
);

reset role;
set local role provena_web;

-- `supabase test db` also runs against a live staging database, where the
-- reconciliation cron and real Roles have already written rows this suite does
-- not own. A count across every Role cannot be scoped to fixture identifiers,
-- so the fixture's contribution is read as a delta around its own inserts, and
-- the absolute counts are checked against the exact tuple the reader uses in
-- one statement rather than against a number only a pristine database returns.
select
  summary.mailboxes_not_started as baseline_not_started,
  summary.mailboxes_warming as baseline_warming,
  summary.mailboxes_ready as baseline_ready,
  summary.mailboxes_paused as baseline_paused,
  summary.mailboxes_failed as baseline_failed
from private.load_sending_connection_summary(
  '00000000-0000-4000-8000-000000002711'::uuid,
  '00000000-0000-4000-8000-000000002701'::uuid,
  'instantly'
) as summary
\gset

reset role;
set local role provena_migrator;

-- One mailbox per warm-up position the card counts, plus the two shapes of
-- retirement: a mailbox retired into the `retired` status, and one retired
-- while still labelled with the position it had reached. The warm-up clock is
-- required by every position past `not_started`.
insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  first_name, last_name, title, warmup_status, warmup_started_at,
  retired_at
)
values
  (
    '00000000-0000-4000-8000-000000002751',
    '00000000-0000-4000-8000-000000002741',
    '00000000-0000-4000-8000-000000002721',
    'ava', 'ava@connectionsummarycareers.example',
    'Ava', 'Fixture', 'Ava Title', 'not_started', null, null
  ),
  (
    '00000000-0000-4000-8000-000000002752',
    '00000000-0000-4000-8000-000000002741',
    '00000000-0000-4000-8000-000000002721',
    'ben', 'ben@connectionsummarycareers.example',
    'Ben', 'Fixture', 'Ben Title', 'warming',
    '2026-09-01T06:00:00Z'::timestamptz, null
  ),
  (
    '00000000-0000-4000-8000-000000002753',
    '00000000-0000-4000-8000-000000002741',
    '00000000-0000-4000-8000-000000002721',
    'cal', 'cal@connectionsummarycareers.example',
    'Cal', 'Fixture', 'Cal Title', 'warming',
    '2026-09-01T06:00:00Z'::timestamptz, null
  ),
  (
    '00000000-0000-4000-8000-000000002754',
    '00000000-0000-4000-8000-000000002741',
    '00000000-0000-4000-8000-000000002721',
    'dee', 'dee@connectionsummarycareers.example',
    'Dee', 'Fixture', 'Dee Title', 'ready',
    '2026-08-01T06:00:00Z'::timestamptz, null
  ),
  (
    '00000000-0000-4000-8000-000000002755',
    '00000000-0000-4000-8000-000000002741',
    '00000000-0000-4000-8000-000000002721',
    'eve', 'eve@connectionsummarycareers.example',
    'Eve', 'Fixture', 'Eve Title', 'paused',
    '2026-08-01T06:00:00Z'::timestamptz, null
  ),
  (
    '00000000-0000-4000-8000-000000002756',
    '00000000-0000-4000-8000-000000002741',
    '00000000-0000-4000-8000-000000002721',
    'fay', 'fay@connectionsummarycareers.example',
    'Fay', 'Fixture', 'Fay Title', 'failed', null, null
  ),
  (
    '00000000-0000-4000-8000-000000002757',
    '00000000-0000-4000-8000-000000002741',
    '00000000-0000-4000-8000-000000002721',
    'gil', 'gil@connectionsummarycareers.example',
    'Gil', 'Fixture', 'Gil Title', 'retired', null,
    pg_catalog.transaction_timestamp()
  ),
  -- Retired while still labelled `ready`: the constraint ties the `retired`
  -- status to a timestamp but not the timestamp to the status, so both shapes
  -- occur and both must be left out of the counts.
  (
    '00000000-0000-4000-8000-000000002758',
    '00000000-0000-4000-8000-000000002741',
    '00000000-0000-4000-8000-000000002721',
    'hal', 'hal@connectionsummarycareers.example',
    'Hal', 'Fixture', 'Hal Title', 'ready',
    '2026-08-01T06:00:00Z'::timestamptz,
    pg_catalog.transaction_timestamp()
  );

reset role;
set local role provena_web;

select
  summary.mailboxes_not_started as loaded_not_started,
  summary.mailboxes_warming as loaded_warming,
  summary.mailboxes_ready as loaded_ready,
  summary.mailboxes_paused as loaded_paused,
  summary.mailboxes_failed as loaded_failed
from private.load_sending_connection_summary(
  '00000000-0000-4000-8000-000000002711'::uuid,
  '00000000-0000-4000-8000-000000002701'::uuid,
  'instantly'
) as summary
\gset

reset role;
set local role provena_migrator;

select is(
  pg_catalog.jsonb_build_object(
    'not_started',
    :'loaded_not_started'::integer - :'baseline_not_started'::integer,
    'warming', :'loaded_warming'::integer - :'baseline_warming'::integer,
    'ready', :'loaded_ready'::integer - :'baseline_ready'::integer,
    'paused', :'loaded_paused'::integer - :'baseline_paused'::integer,
    'failed', :'loaded_failed'::integer - :'baseline_failed'::integer
  ),
  '{
    "not_started": 1,
    "warming": 2,
    "ready": 1,
    "paused": 1,
    "failed": 1
  }'::jsonb,
  'the fixture''s eight mailboxes land in the counts as six live ones'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'not_started', summary.mailboxes_not_started,
      'warming', summary.mailboxes_warming,
      'ready', summary.mailboxes_ready,
      'paused', summary.mailboxes_paused,
      'failed', summary.mailboxes_failed
    )
    from private.load_sending_connection_summary(
      '00000000-0000-4000-8000-000000002711'::uuid,
      '00000000-0000-4000-8000-000000002701'::uuid,
      'instantly'
    ) as summary
  ),
  (
    select pg_catalog.jsonb_build_object(
      'not_started', pg_catalog.count(*) filter (
        where inbox_row.warmup_status
          = 'not_started'::app.inbox_warmup_status
      )::integer,
      'warming', pg_catalog.count(*) filter (
        where inbox_row.warmup_status = 'warming'::app.inbox_warmup_status
      )::integer,
      'ready', pg_catalog.count(*) filter (
        where inbox_row.warmup_status = 'ready'::app.inbox_warmup_status
      )::integer,
      'paused', pg_catalog.count(*) filter (
        where inbox_row.warmup_status = 'paused'::app.inbox_warmup_status
      )::integer,
      'failed', pg_catalog.count(*) filter (
        where inbox_row.warmup_status = 'failed'::app.inbox_warmup_status
      )::integer
    )
    from app.sending_inboxes as inbox_row
    where inbox_row.retired_at is null
  ),
  'a retired mailbox is left out however it is labelled'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from (
      values
        (
          '00000000-0000-4000-8000-000000002712'::uuid,
          '00000000-0000-4000-8000-000000002702'::uuid
        ),
        (
          '00000000-0000-4000-8000-000000002711'::uuid,
          '00000000-0000-4000-8000-000000002702'::uuid
        )
    ) as attempt(member_id, auth_user_id)
    cross join lateral private.load_sending_connection_summary(
      attempt.member_id, attempt.auth_user_id, 'instantly'
    ) as refused
  ),
  0,
  'a revoked Member and a mismatched auth identity read no connection at all'
);

-- HeyReach and Slack have no stored global connection yet. Answering them
-- `pending` would let the Settings placeholder read as a stored fact, so they
-- are answered with nothing at all.
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array['heyreach', 'slack', 'not_a_provider'])
      as asked(provider)
    cross join lateral private.load_sending_connection_summary(
      '00000000-0000-4000-8000-000000002711'::uuid,
      '00000000-0000-4000-8000-000000002701'::uuid,
      asked.provider
    ) as unknown_provider
  ),
  0,
  'a provider Provena keeps no global connection for returns no row'
);

-- The first probe creates the single global row; the table is exported, so no
-- migration seeds it. A deployed database has been probed on a cron and already
-- carries the row, so the pre-probe state is established here rather than
-- assumed, and the surrounding transaction rolls the removal back.
select coalesce(
  (
    select connection_row.id
    from app.provider_connections as connection_row
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
  ),
  '00000000-0000-4000-8000-0000000027ff'::uuid
) as summary_connection_id
\gset

set local role provena_migrator;

-- Every pointer at the row is `on delete restrict`, so the pointers go first.
update app.sending_inboxes
set provider_connection_id = null, provider_mapping_id = null
where provider_connection_id = :'summary_connection_id'::uuid;

update app.sending_domains
set provider_connection_id = null, provider_mapping_id = null
where provider_connection_id = :'summary_connection_id'::uuid;

delete from app.provider_object_mappings
where provider_connection_id = :'summary_connection_id'::uuid;

delete from app.provider_connections
where id = :'summary_connection_id'::uuid;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.provider_connections as connection_row
    where connection_row.provider = 'instantly'
      and connection_row.scope_type = 'global'
      and connection_row.scope_key = 'global'
  ),
  0,
  'no Instantly connection row exists before the first probe'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', summary.status,
      'last_health_check_at', summary.last_health_check_at,
      'last_error_code', summary.last_error_code,
      'ready', summary.mailboxes_ready
    )
    from private.load_sending_connection_summary(
      '00000000-0000-4000-8000-000000002711'::uuid,
      '00000000-0000-4000-8000-000000002701'::uuid,
      'instantly'
    ) as summary
  ),
  pg_catalog.jsonb_build_object(
    'status', 'pending',
    'last_health_check_at', null::timestamptz,
    'last_error_code', null::text,
    'ready', :'loaded_ready'::integer
  ),
  'an unprobed connection reads pending, unchecked, and still counts mailboxes'
);

reset role;
set local role provena_worker;
select private.record_provider_connection_probe(
  'instantly', 'degraded', 'rate_limited'
);
reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', summary.status,
      'checked', summary.last_health_check_at is not null,
      'last_error_code', summary.last_error_code
    )
    from private.load_sending_connection_summary(
      '00000000-0000-4000-8000-000000002711'::uuid,
      '00000000-0000-4000-8000-000000002701'::uuid,
      'instantly'
    ) as summary
  ),
  pg_catalog.jsonb_build_object(
    'status', 'degraded', 'checked', true, 'last_error_code', 'rate_limited'
  ),
  'a degraded probe is read back with the code and the time it was checked'
);

reset role;
set local role provena_worker;
select private.record_provider_connection_probe('instantly', 'connected', null);
reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', summary.status, 'last_error_code', summary.last_error_code
    )
    from private.load_sending_connection_summary(
      '00000000-0000-4000-8000-000000002711'::uuid,
      '00000000-0000-4000-8000-000000002701'::uuid,
      'instantly'
    ) as summary
  ),
  pg_catalog.jsonb_build_object(
    'status', 'connected', 'last_error_code', null::text
  ),
  'a connected probe clears the code the degraded one left behind'
);

-- Only an operator revokes, and no probe can write the status back. The reader
-- passes it through rather than translating it into one of the four the card
-- draws, so nothing downstream can mistake a revoked connection for a live one.
update app.provider_connections
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where provider = 'instantly'
  and scope_type = 'global'
  and scope_key = 'global';

select is(
  (
    select summary.status
    from private.load_sending_connection_summary(
      '00000000-0000-4000-8000-000000002711'::uuid,
      '00000000-0000-4000-8000-000000002701'::uuid,
      'instantly'
    ) as summary
  ),
  'revoked',
  'a revoked connection is reported as revoked rather than as connected'
);

reset role;

select * from finish();

rollback;
