-- Migration 20261210044021 rewrites rows the deployed build wrote: it retires
-- disconnected connections and failed setups that hold no token, renames the
-- two cal.com task kinds with their dedupe keys on every row, and closes the
-- open unhealthy tasks of the connections it retired. pgTAP runs after every
-- migration on empty tables, so this suite stores rows in the shapes the
-- deployed build left and replays the backfill over them.
--
-- It cannot run the migration's own statements: the ones below are copies and
-- must be kept equal to the migration's retirement and task-kind sections.
begin;

select plan(6);

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('42200000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;

insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'legacy-member@example.test', 'Legacy Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Legacy Booking Co', 'legacy-booking-co', 'UTC', pg_temp.u(11));

-- One connection per shape the cal.com build could leave: (n, hiring manager,
-- connection status, ever connected, work operation, holds a token).
create temporary table shapes(n integer, email text, status text, connected boolean, operation text, token boolean)
  on commit drop;
insert into shapes values
  (41, 'connected@example.test', 'connected', true, null, true),
  (42, 'disconnected@example.test', 'disconnected', true, null, false),
  (43, 'failed-pending@example.test', 'pending', false, null, false),
  (44, 'failed-revoked@example.test', 'revoked', false, null, false),
  (45, 'revoked-with-token@example.test', 'revoked', true, null, true),
  (46, 'setup-in-flight@example.test', 'pending', false, 'setup', false),
  (47, 'degraded@example.test', 'degraded', true, null, true),
  (48, 'revoked-after-connecting@example.test', 'revoked', true, null, false),
  (49, 'pending-with-token@example.test', 'pending', true, null, true);
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, revoked_at, created_by_member_id)
select pg_temp.u(n), 'calcom', 'company', pg_temp.u(21)::text || ':' || email, pg_temp.u(21), 'cal.com',
  status::app.connection_status, '{}', '{}', case when connected then now() end,
  case when status = 'revoked' then now() end, pg_temp.u(11)
from shapes;
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  work_operation, work_status, next_attempt_at, access_token_envelope, subscription_id, webhook_secret_envelope)
select pg_temp.u(n), 'calcom', pg_temp.u(21), email, 'api_key', operation,
  case when operation is null then 'idle' else 'pending' end, case when operation is null then null else now() end,
  case when token then pg_temp.envelope('access' || n) end, case when token then n::text end,
  case when token then pg_temp.envelope('secret' || n) end
from shapes;

-- Tasks under the cal.com kinds, as the deployed build raised them.
alter table app.operator_tasks drop constraint operator_tasks_type_check;
insert into app.operator_tasks(type, status, dedupe_key, company_id, completed_at, dismissed_at, dismissed_by_member_id) values
  ('calcom_booking_ambiguous', 'open', 'calcom_booking_ambiguous:' || pg_temp.u(91)::text, pg_temp.u(21), null, null, null),
  ('calcom_booking_ambiguous', 'dismissed', 'calcom_booking_ambiguous:' || pg_temp.u(92)::text, pg_temp.u(21),
    now(), now(), pg_temp.u(11)),
  ('calcom_connection_unhealthy', 'open', 'calcom_connection_unhealthy:' || pg_temp.u(44)::text, pg_temp.u(21),
    null, null, null),
  ('calcom_connection_unhealthy', 'open', 'calcom_connection_unhealthy:' || pg_temp.u(45)::text, pg_temp.u(21),
    null, null, null);

-- Copies of the migration's statements.
update app.booking_accounts as account
set retired_at = coalesce(connection.updated_at, pg_catalog.transaction_timestamp())
from app.provider_connections as connection
where connection.id = account.provider_connection_id
  and (connection.status = 'disconnected'
    or (account.work_operation is null and account.access_token_envelope is null
      and connection.status <> 'connected'));
update app.operator_tasks
set type = 'booking_ambiguous',
  dedupe_key = 'booking_ambiguous:' || pg_catalog.split_part(dedupe_key, ':', 2)
where type = 'calcom_booking_ambiguous';
update app.operator_tasks
set type = 'booking_connection_unhealthy',
  dedupe_key = 'booking_connection_unhealthy:' || pg_catalog.split_part(dedupe_key, ':', 2)
where type = 'calcom_connection_unhealthy';
select lives_ok($$alter table app.operator_tasks add constraint operator_tasks_type_check check (type in (
  'role_request_alert', 'post_approval_intro', 'pending_client_chase', 'manual_triage', 'provider_failure',
  'sending_attention', 'slack_channel_unhealthy', 'submission_delivery_failed', 'client_passed',
  'booking_ambiguous', 'candidate_meeting_cancelled', 'booking_connection_unhealthy', 'candidate_not_booked',
  'linkedin_sender_disconnected'))$$, 'every renamed task satisfies the new task kind check');
update app.operator_tasks as task
set status = 'completed', completed_at = pg_catalog.transaction_timestamp()
from app.booking_accounts as account
where task.type = 'booking_connection_unhealthy' and task.status = 'open'
  and task.dedupe_key = 'booking_connection_unhealthy:' || account.provider_connection_id::text
  and account.retired_at is not null;

select is((select pg_catalog.array_agg(s.n order by s.n) from shapes s
    join app.booking_accounts a on a.provider_connection_id = pg_temp.u(s.n) where a.retired_at is not null),
  array[42, 43, 44, 48],
  'the disconnected row and every idle, not-connected row with no token are retired');
select is((select pg_catalog.array_agg(s.n order by s.n) from shapes s
    join app.booking_accounts a on a.provider_connection_id = pg_temp.u(s.n) where a.retired_at is null),
  array[41, 45, 46, 47, 49],
  'connected, degraded, in-flight and token-holding rows stay live and can still be disconnected');
select is((select pg_catalog.array_agg(t.type || '|' || t.status || '|' || t.dedupe_key order by t.dedupe_key)
    from app.operator_tasks t where t.company_id = pg_temp.u(21)),
  array[
    'booking_ambiguous|open|booking_ambiguous:' || pg_temp.u(91)::text,
    'booking_ambiguous|dismissed|booking_ambiguous:' || pg_temp.u(92)::text,
    'booking_connection_unhealthy|completed|booking_connection_unhealthy:' || pg_temp.u(44)::text,
    'booking_connection_unhealthy|open|booking_connection_unhealthy:' || pg_temp.u(45)::text],
  'both kinds are renamed with their keys, open or dismissed, and only the retired connection''s task closes');
select ok(not exists (select 1 from app.operator_tasks
    where company_id = pg_temp.u(21) and (type like 'calcom%' or dedupe_key like 'calcom%')),
  'no task keeps a cal.com kind or key');
select ok((select private.slack_task_work_is_done(t.id) from app.operator_tasks t
    where t.dedupe_key = 'booking_connection_unhealthy:' || pg_temp.u(44)::text)
  and not (select private.slack_task_work_is_done(t.id) from app.operator_tasks t
    where t.dedupe_key = 'booking_connection_unhealthy:' || pg_temp.u(45)::text),
  'the renamed unhealthy tasks read as done only for the retired connection');

select * from finish();
rollback;
