-- SLK-03, part 1: the Slack connection, a Company's channel and its
-- invitation, as migration 20260923010000 stores them.
--
-- Synthetic fixtures only. Every Slack identifier here is invented, and
-- nothing contacts a provider: the probe, the settlement and the events are
-- what the worker would record after it did.
--
-- Written directly, each because nothing in this schema produces it yet:
-- - an archived Company (no archive command exists);
-- - a channel created outside the OS (Slack's own creation path) so the
--   retirement and observation rules are exercised on one Provena did not
--   request;
-- - an elapsed hour on an invitation (time passing).
begin;
select plan(73);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('17000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------

select ok(exists(select 1 from app.schema_revisions
    where revision = '20260923010000' and minimum_runtime_revision = '20260921150000'
      and release_sha is null),
  'the Slack channel revision has the combined runtime floor after the forward reconciliation');

select is(
  (select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
   from pg_catalog.pg_enum as label
   where label.enumtypid = 'app.submission_status'::regtype),
  array['draft', 'posting', 'pending', 'approved', 'passed', 'bypassed', 'post_failed',
    'awaiting_delivery', 'withdrawn'],
  'submission_status gains withdrawn, appended last');

select is(
  (select pg_catalog.array_agg(dependent.name order by dependent.name collate "C")
   from (
     select constraint_row.conname::text as name
     from pg_catalog.pg_constraint as constraint_row
     where constraint_row.conrelid = 'app.submissions'::regclass
       and constraint_row.contype = 'c'
       and exists (
         select 1 from pg_catalog.pg_attribute as attribute
         where attribute.attrelid = constraint_row.conrelid
           and attribute.attname = 'status'
           and attribute.attnum = any (constraint_row.conkey))
     union all
     select index_class.relname::text
     from pg_catalog.pg_index as index_row
     join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
     where index_row.indrelid = 'app.submissions'::regclass
       and pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%status%'
   ) as dependent),
  array['submissions_awaiting_delivery_company_idx', 'submissions_card_update_check', 'submissions_decided_check',
    'submissions_decision_card_receipt_check', 'submissions_delivery_hold_check', 'submissions_delivery_lease_check',
    'submissions_one_open_post_idx', 'submissions_pending_posted_idx',
    'submissions_posted_check', 'submissions_transcript_posted_check',
    'submissions_triage_origin_check', 'submissions_withdrawn_check'],
  'everything naming submissions.status is the rebuilt set the next swap must assert');

select ok(
  (select pg_catalog.pg_get_indexdef(indexrelid) ~ 'UNIQUE'
     and pg_catalog.pg_get_expr(indpred, indrelid) ~ '''withdrawn'''
     and pg_catalog.pg_get_expr(indpred, indrelid) ~ '''post_failed'''
     and pg_catalog.pg_get_expr(indpred, indrelid) !~ 'awaiting_delivery|posting|''pending'''
   from pg_catalog.pg_index
   where indexrelid = 'app.submissions_one_open_post_idx'::regclass),
  'the one-open index names withdrawn as settled and still closes on the settled side');
select ok(
  pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
    where conname = 'submissions_decided_check' and conrelid = 'app.submissions'::regclass)) ~ 'withdrawn'
  and pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
    where conname = 'submissions_triage_origin_check' and conrelid = 'app.submissions'::regclass))
    = 'CHECK (((status <> ''awaiting_delivery''::app.submission_status) OR (submitted_from_reply_message_id IS NOT NULL)))'
  and exists(select 1 from pg_catalog.pg_index
    where indexrelid = 'app.submissions_pending_posted_idx'::regclass),
  'the decided check admits withdrawn, the Triage origin check and the pending index are restored');

select is(
  (select pg_catalog.array_agg(attribute.attname::text order by attribute.attname collate "C")
   from pg_catalog.pg_attribute as attribute
   where attribute.attrelid = 'app.slack_channels'::regclass and attribute.attnum > 0
     and not attribute.attisdropped
     and attribute.attname in ('invite_id', 'invited_email', 'invite_state', 'invite_sent_at',
       'invite_last_sent_at', 'health_reason', 'last_checked_at', 'client_permission_granted_at',
       'client_joined_at', 'retired_at', 'replaced_by_channel_id', 'requested_by_member_id',
       'pending_member_user_ids_json')),
  array['client_joined_at', 'client_permission_granted_at', 'health_reason', 'invite_id',
    'invite_last_sent_at', 'invite_sent_at', 'invite_state', 'invited_email', 'last_checked_at',
    'pending_member_user_ids_json', 'replaced_by_channel_id', 'requested_by_member_id',
    'retired_at'],
  'slack_channels carries the invitation, health, retirement and requester columns');
select ok(
  (select indisunique and pg_catalog.pg_get_expr(indpred, indrelid) = '(retired_at IS NULL)'
   from pg_catalog.pg_index where indexrelid = 'app.slack_channels_one_live_per_company_key'::regclass),
  'one live channel per Company is a partial unique key');
select ok(
  (select relrowsecurity from pg_catalog.pg_class where oid = 'app.slack_channel_requests'::regclass)
  and (select pg_catalog.count(*) = 1 from pg_catalog.pg_policies
       where schemaname = 'app' and tablename = 'slack_channel_requests')
  and (select indisunique and pg_catalog.pg_get_expr(indpred, indrelid) = '(status = ''requested''::text)'
       from pg_catalog.pg_index
       where indexrelid = 'app.slack_channel_requests_one_open_per_company_key'::regclass)
  and not pg_catalog.has_table_privilege('provena_web', 'app.slack_channel_requests', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_worker', 'app.slack_channel_requests', 'SELECT')
  and pg_catalog.has_table_privilege('provena_backup', 'app.slack_channel_requests', 'SELECT'),
  'slack_channel_requests is default-deny with a backup policy and one open request per Company');
select ok(
  private.slack_member_user_ids_valid('[]'::jsonb)
  and private.slack_member_user_ids_valid('["U0CLIENT1", "W0CLIENT2"]'::jsonb)
  and not private.slack_member_user_ids_valid('{}'::jsonb)
  and not private.slack_member_user_ids_valid('["u0client1"]'::jsonb)
  and not private.slack_member_user_ids_valid('[1]'::jsonb)
  and not private.slack_member_user_ids_valid('["U0CLIENT1", "U0CLIENT1"]'::jsonb)
  and not private.slack_member_user_ids_valid('["U1"]'::jsonb)
  and not private.slack_member_user_ids_valid(pg_catalog.jsonb_build_array('U' || pg_catalog.repeat('A', 32)))
  and not private.slack_member_user_ids_valid(
    (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb('U0CLIENT' || n::text))
     from pg_catalog.generate_series(1, 21) as n)),
  'the pending member list is at most twenty distinct Slack user ids of three to thirty-two characters');
select ok(
  pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
    where conname = 'operator_tasks_type_check' and conrelid = 'app.operator_tasks'::regclass))
    ~ 'slack_channel_unhealthy' and
  pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
    where conname = 'operator_tasks_type_check' and conrelid = 'app.operator_tasks'::regclass))
    ~ 'submission_delivery_failed',
  'operator tasks accept the two Slack types');

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

create temporary table slk_fn(signature text primary key, grantee text) on commit drop;
insert into slk_fn values
  ('private.request_slack_channel(uuid,uuid,uuid,text,text,uuid,uuid,uuid)', 'provena_web'),
  ('private.resend_slack_invitation(uuid,uuid,uuid,uuid,uuid,text)', 'provena_web'),
  ('private.request_slack_channel_member(uuid,uuid,uuid,text,uuid,uuid)', 'provena_web'),
  ('private.request_slack_channel_check(uuid,uuid,uuid,uuid)', 'provena_web'),
  ('private.withdraw_submission(uuid,uuid,uuid,bigint,uuid,uuid)', 'provena_web'),
  ('private.retry_submission_delivery(uuid,uuid,uuid,uuid,uuid)', 'provena_web'),
  ('private.load_company_slack_channel(uuid,uuid,uuid)', 'provena_web'),
  ('private.load_slack_connection_summary(uuid,uuid)', 'provena_web'),
  ('private.accept_slack_event(text,text,jsonb,text,timestamptz,uuid)', 'provena_web'),
  ('private.claim_webhook_deliveries(text,text,integer,integer,uuid,timestamptz)', 'provena_worker'),
  ('private.record_slack_invite_resent(uuid,text,uuid)', 'provena_worker'),
  ('private.settle_slack_channel_member_invite(uuid,text[],text,text,uuid)', 'provena_worker'),
  ('private.record_slack_connection_probe(text,text,text,text,text,text,text)', 'provena_worker'),
  ('private.settle_slack_channel_request(uuid,text,text,text,text,text,uuid)', 'provena_worker'),
  ('private.record_slack_channel_observation(uuid,text,text,jsonb,uuid)', 'provena_worker'),
  ('private.record_slack_invite_event(text,text,text,text,text,uuid)', 'provena_worker'),
  ('private.claim_submission_delivery(uuid,text,uuid,integer,timestamptz,boolean)', 'provena_worker'),
  ('private.settle_submission_delivery(uuid,uuid,text,text,text,text,timestamptz,uuid)', 'provena_worker'),
  ('private.record_submission_transcript_posted(uuid,uuid,jsonb,timestamptz)', 'provena_worker'),
  ('private.load_slack_channel_request(uuid)', 'provena_worker'),
  ('private.load_slack_channel_for_worker(uuid)', 'provena_worker'),
  ('private.list_slack_channels_to_check()', 'provena_worker'),
  ('private.raise_slack_operator_task(text,text,text,uuid,text,uuid,uuid,uuid,uuid)', 'none'),
  ('private.complete_slack_operator_task(text,text,uuid)', 'none'),
  ('private.request_submission_delivery_internal(uuid,uuid,uuid,timestamptz)', 'none'),
  ('private.request_submission_delivery_for_company(uuid,uuid)', 'none'),
  ('private.request_slack_channel_invite_internal(uuid,uuid,text,uuid,uuid)', 'none'),
  ('private.withdraw_submission_internal(uuid,uuid,uuid)', 'none'),
  ('private.mark_slack_channel_healthy_internal(uuid,jsonb,uuid)', 'none'),
  ('private.mark_slack_channel_unhealthy_internal(uuid,text,uuid)', 'none'),
  ('private.slack_member_user_ids_valid(jsonb)', 'none');

select is(
  (select pg_catalog.count(*)::integer from slk_fn
   join pg_catalog.pg_proc as function_row
     on function_row.oid = pg_catalog.to_regprocedure(slk_fn.signature)
   where function_row.proowner = 'provena_migrator'::regrole
     and function_row.prosecdef
     and function_row.proconfig = array['search_path=""']::text[]),
  30,
  'thirty Slack functions exist, migrator-owned, security definer, with an empty search path; the list check is a plain immutable function');
select ok(
  (select function_row.proowner = 'provena_migrator'::regrole and not function_row.prosecdef
     and function_row.provolatile = 'i'
   from pg_catalog.pg_proc as function_row
   where function_row.oid = pg_catalog.to_regprocedure('private.slack_member_user_ids_valid(jsonb)')),
  'the pending member list check is migrator-owned, immutable and not a definer');
select is(
  (select pg_catalog.count(*)::integer from slk_fn
   where grantee in ('provena_web', 'both')
     and pg_catalog.has_function_privilege('provena_web', signature, 'EXECUTE')),
  9,
  'the web runtime executes its six commands, two reads and the Slack event door');
select is(
  (select pg_catalog.count(*)::integer from slk_fn
   where grantee in ('provena_worker', 'both')
     and pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE')),
  13,
  'the worker runtime executes its nine commands, the provider-scoped claim and three reads');
select ok(not exists(
    select 1 from slk_fn
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'authenticator', 'supabase_auth_admin', 'provena_web', 'provena_worker', 'provena_backup']) as caller(name)
    where not (caller.name = slk_fn.grantee or (slk_fn.grantee = 'both'
        and caller.name in ('provena_web', 'provena_worker')))
      and pg_catalog.has_function_privilege(caller.name, slk_fn.signature, 'EXECUTE')),
  'no caller reaches another lane''s function, and the internal helpers are callable by no runtime');
select ok(
  pg_catalog.has_function_privilege('provena_web', 'private.load_role_identity(uuid,uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.load_role_identity(uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.claim_webhook_deliveries(text,integer,integer,uuid,timestamptz)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.claim_webhook_deliveries(text,integer,integer,uuid,timestamptz)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.accept_webhook_event(text,uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid)', 'EXECUTE'),
  'the three replaced functions keep exactly their grants, and accept_webhook_event stays worker-only');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'slack-cpl-one@example.test', 'Slack synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'slack-cpl-two@example.test', 'Slack second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'slack-cpl-revoked@example.test', 'Slack revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Slack Company A', 'slack-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'Slack Company B', 'Slack_Company.B', 'UTC', pg_temp.tid(11));
insert into app.companies(id, name, slug, time_zone, created_by_member_id, status, archived_at) values
  (pg_temp.tid(22), 'Slack Company C', 'slack-company-c', 'UTC', pg_temp.tid(11), 'archived', now());
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id,
  hiring_manager_email, created_at, archived_at) values
  (pg_temp.tid(31), pg_temp.tid(20), 'Slack role older', 'active', 'UTC', pg_temp.tid(11),
    'older-manager@example.test', now() - interval '2 days', null),
  (pg_temp.tid(32), pg_temp.tid(20), 'Slack role newer', 'active', 'UTC', pg_temp.tid(11),
    'newer-manager@example.test', now() - interval '1 day', null),
  (pg_temp.tid(33), pg_temp.tid(20), 'Slack role archived', 'archived', 'UTC', pg_temp.tid(11),
    'archived-manager@example.test', now(), now());

create temporary table tr(label text primary key, doc jsonb) on commit drop;
grant select, insert on tr to provena_web, provena_worker;
create function pg_temp.d(p_label text) returns jsonb language plpgsql stable as $fn$
begin return (select doc from tr where label = p_label); end $fn$;
create function pg_temp.dv(p_label text, p_key text) returns text language plpgsql stable as $fn$
begin return (select doc ->> p_key from tr where label = p_label); end $fn$;
create function pg_temp.du(p_label text, p_key text) returns uuid language plpgsql stable as $fn$
begin return (select (doc ->> p_key)::uuid from tr where label = p_label); end $fn$;
create function pg_temp.channel(p_company uuid) returns app.slack_channels language plpgsql stable as $fn$
declare found_row app.slack_channels;
begin
  select * into found_row from app.slack_channels where company_id = p_company and retired_at is null;
  return found_row;
end $fn$;

do $$
declare
  helper regprocedure;
begin
  for helper in
    select function_row.oid::regprocedure from pg_catalog.pg_proc as function_row
    where function_row.pronamespace = pg_catalog.pg_my_temp_schema()
      and function_row.proowner = 'provena_migrator'::regrole
  loop
    execute pg_catalog.format('grant execute on function %s to provena_web, provena_worker', helper);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- The connection probe
-- ---------------------------------------------------------------------------

-- An event lands before anything probed.
set local role provena_web;
insert into tr select 'ev-early', to_jsonb(r) from private.accept_slack_event(
  'member_joined_channel', 'Ev0EARLY01', '{"type": "member_joined_channel"}'::jsonb,
  pg_catalog.repeat('a', 64), now(), pg_temp.tid(900)) as r;
insert into tr select 'ev-early-again', to_jsonb(r) from private.accept_slack_event(
  'member_joined_channel', 'Ev0EARLY01', '{"type": "member_joined_channel"}'::jsonb,
  pg_catalog.repeat('a', 64), now(), pg_temp.tid(900)) as r;
set local role provena_migrator;
select throws_ok(
  $$select * from private.accept_slack_event('Message', 'Ev0EARLY02', '{}'::jsonb, repeat('a', 64), now(), '17000000-0000-4000-8000-000000000900')$$,
  '22023', null, 'a Slack event type that is not label-shaped is malformed');
select throws_ok(
  $$select * from private.accept_slack_event('message:message_changed', 'Ev0EARLY02', '{}'::jsonb, 'abc', now(), '17000000-0000-4000-8000-000000000900')$$,
  '22023', null, 'a Slack event without a sha256 is malformed');
select ok(
  pg_temp.dv('ev-early', 'outcome') = 'accepted' and pg_temp.dv('ev-early', 'webhook_inbox_id') is not null
  and pg_temp.dv('ev-early-again', 'outcome') = 'duplicate'
  and pg_temp.dv('ev-early-again', 'webhook_inbox_id') = pg_temp.dv('ev-early', 'webhook_inbox_id')
  and (select status = 'disconnected' and last_error_code = 'not_probed' and display_name = 'Slack'
         and created_by_member_id is null and credential_secret_ref is null and connected_at is null
       from app.provider_connections where provider = 'slack' and scope_type = 'global' and scope_key = 'global')
  and (select inbox.provider = 'slack' and inbox.event_type = 'member_joined_channel'
         and inbox.status = 'pending' and inbox.correlation_id = pg_temp.tid(900)
       from app.webhook_inbox as inbox where inbox.id = pg_temp.du('ev-early', 'webhook_inbox_id'))
  and (select event_row.event_type = 'provena/webhook.process.requested.v1'
         and event_row.payload_json ->> 'recordId' = pg_temp.dv('ev-early', 'webhook_inbox_id')
       from app.outbox_events as event_row where event_row.id = pg_temp.du('ev-early', 'outbox_event_id')),
  'an event before the first probe creates the Slack connection disconnected as not probed, is accepted once and replays as a duplicate');

set local role provena_worker;
insert into tr select 'probe-pending', to_jsonb(r) from private.record_slack_connection_probe(
  'pending', null, null, null, null, null, null) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('probe-pending', 'outcome') = 'recorded'
  and pg_temp.dv('probe-pending', 'installation_id') is null
  and (select status = 'pending' and display_name = 'Slack' and connected_at is null
         and last_error_code is null and created_by_member_id is null and credential_secret_ref is null
       from app.provider_connections where id = pg_temp.du('probe-pending', 'connection_id'))
  and not exists(select 1 from app.slack_installations),
  'the first probe takes over the same global Slack connection as pending with no installation');

set local role provena_worker;
insert into tr select 'probe-connected', to_jsonb(r) from private.record_slack_connection_probe(
  'connected', null, 'T0SYNTH01', null, 'U0SYNBOT1', 'Provena synthetic', null) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('probe-connected', 'connection_id') = pg_temp.dv('probe-pending', 'connection_id')
  and (select status = 'connected' and connected_at = pg_catalog.transaction_timestamp()
       from app.provider_connections where id = pg_temp.du('probe-connected', 'connection_id'))
  and (select installation_type = 'provena_workspace' and app_id = 'provena' and team_id = 'T0SYNTH01'
         and enterprise_id is null and bot_user_id = 'U0SYNBOT1' and team_name = 'Provena synthetic'
         and granted_scopes_json = '[]'::jsonb and status = 'connected' and installed_at is not null
         and provider_connection_id = pg_temp.du('probe-connected', 'connection_id')
       from app.slack_installations where id = pg_temp.du('probe-connected', 'installation_id')),
  'a connected probe upserts the same row and creates the single Provena-workspace installation with the placeholder app id');
select throws_ok(
  $$select * from private.record_slack_connection_probe('connected', null, null, null, 'U0SYNBOT1', null, null)$$,
  '22023', null, 'a connected probe without a workspace identity is malformed');
select throws_ok(
  $$select * from private.record_slack_connection_probe('disconnected', 'Bad Code', null, null, null, null, null)$$,
  '22023', null, 'an error code that is not a label is malformed');

-- ---------------------------------------------------------------------------
-- Requesting a channel
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rq-revoked', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.tid(20), 'provena-slack-company-a', 'client@example.test', null, pg_temp.tid(5001), pg_temp.tid(900)) as r;
insert into tr select 'rq-bad-name', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'Provena Company', 'client@example.test', null, pg_temp.tid(5002), pg_temp.tid(900)) as r;
insert into tr select 'rq-bad-email', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-a', 'not an address', null, pg_temp.tid(5003), pg_temp.tid(900)) as r;
insert into tr select 'rq-no-company', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(29), 'provena-slack-company-a', 'client@example.test', null, pg_temp.tid(5004), pg_temp.tid(900)) as r;
insert into tr select 'rq-archived', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(22), 'provena-slack-company-c', 'client@example.test', null, pg_temp.tid(5005), pg_temp.tid(900)) as r;
insert into tr select 'rq-replaces-nothing', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-a', 'client@example.test', pg_temp.tid(999), pg_temp.tid(5006), pg_temp.tid(900)) as r;
set local role provena_migrator;

select is(
  pg_temp.dv('rq-revoked', 'outcome') || ',' || pg_temp.dv('rq-bad-name', 'outcome') || ','
    || pg_temp.dv('rq-bad-email', 'outcome') || ',' || pg_temp.dv('rq-no-company', 'outcome') || ','
    || pg_temp.dv('rq-archived', 'outcome') || ',' || pg_temp.dv('rq-replaces-nothing', 'outcome'),
  'actor_forbidden,invalid_request,invalid_request,company_not_found,company_archived,invalid_request',
  'a request refuses a revoked Member, a bad name, a bad address, an unknown or archived Company and a replacement of nothing');
select ok(
  not exists(select 1 from app.slack_channel_requests)
  and not exists(select 1 from app.outbox_events where event_type like 'provena/slack-channel.%'),
  'no refusal wrote a request or an event');

set local role provena_web;
insert into tr select 'rq-a', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), '  Provena-Slack-Company-A ', 'Client.Person+tag@Example.test', null, pg_temp.tid(5101), pg_temp.tid(900)) as r;
insert into tr select 'rq-a-replay', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-a', 'client.person+tag@example.test', null, pg_temp.tid(5101), pg_temp.tid(900)) as r;
insert into tr select 'rq-a-conflict', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-a-2', 'client.person@example.test', null, pg_temp.tid(5101), pg_temp.tid(900)) as r;
insert into tr select 'rq-a-open', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.tid(20), 'provena-slack-company-a-2', 'client.person@example.test', null, pg_temp.tid(5102), pg_temp.tid(900)) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('rq-a', 'outcome') = 'requested' and pg_temp.dv('rq-a', 'was_replayed') = 'false'
  and (select requested_name = 'provena-slack-company-a' and invite_email::text = 'client.person@example.test'
         and requested_by_member_id = pg_temp.tid(11) and replaces_channel_id is null
         and status = 'requested' and failure_code is null and slack_channel_id is null
         and settled_at is null and idempotency_key = pg_temp.tid(5101)
         and correlation_id = pg_temp.tid(900)
       from app.slack_channel_requests where id = pg_temp.du('rq-a', 'request_id')),
  'a request stores the normalised name and address, the requester and no settlement');
select ok(
  (select event_row.aggregate_type = 'slack_channel_request'
     and event_row.aggregate_id = pg_temp.du('rq-a', 'request_id')
     and event_row.idempotency_key = 'slack-channel.provision.requested.v1:' || pg_temp.dv('rq-a', 'request_id')
     and event_row.payload_schema_version = 1 and event_row.status = 'pending'
     and event_row.payload_json = pg_catalog.jsonb_build_object(
       'schemaVersion', 1, 'correlationId', pg_temp.tid(900), 'causationId', null,
       'outboxEventId', event_row.id, 'companyId', pg_temp.tid(20), 'roleId', null,
       'candidacyId', null, 'recordId', pg_temp.du('rq-a', 'request_id'))
   from app.outbox_events as event_row
   where event_row.id = pg_temp.du('rq-a', 'outbox_event_id')
     and event_row.event_type = 'provena/slack-channel.provision.requested.v1'),
  'the provision event carries the registered envelope and nothing else: no name, no address');
select ok(
  pg_temp.dv('rq-a-replay', 'was_replayed') = 'true'
  and pg_temp.dv('rq-a-replay', 'request_id') = pg_temp.dv('rq-a', 'request_id')
  and pg_temp.dv('rq-a-replay', 'outbox_event_id') = pg_temp.dv('rq-a', 'outbox_event_id')
  and pg_temp.dv('rq-a-conflict', 'outcome') = 'idempotency_conflict'
  and pg_temp.dv('rq-a-open', 'outcome') = 'channel_request_open'
  and (select pg_catalog.count(*) = 1 from app.slack_channel_requests),
  'the same key replays, a different request under it conflicts, and a second Member waits on the open request');
select ok(exists(select 1 from app.audit_events
    where action = 'slack.channel_requested' and resource_id = pg_temp.du('rq-a', 'request_id')
      and member_id = pg_temp.tid(11) and after_json ->> 'hasInviteEmail' = 'true'
      and after_json::text not like '%example.test%'),
  'the request is audited without the address');

-- ---------------------------------------------------------------------------
-- Settling the request
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'ld-request', private.load_slack_channel_request(pg_temp.du('rq-a', 'request_id'));
insert into tr select 'ld-request-none', coalesce(private.load_slack_channel_request(pg_temp.tid(999)), '{"missing": true}'::jsonb);
set local role provena_migrator;
select ok(
  pg_temp.d('ld-request') = pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'id', pg_temp.du('rq-a', 'request_id'), 'companyId', pg_temp.tid(20),
    'requestedName', 'provena-slack-company-a', 'inviteEmail', 'client.person@example.test',
    'replacesChannelId', null, 'status', 'requested', 'failureCode', null,
    'slackChannelId', null, 'correlationId', pg_temp.tid(900))
  and pg_temp.d('ld-request-none') = '{"missing": true}'::jsonb,
  'the worker reloads the request by id, address included, and nothing for an unknown id');

set local role provena_worker;
insert into tr select 'st-unknown', to_jsonb(r) from private.settle_slack_channel_request(pg_temp.tid(999),
  'failed', null, null, null, 'name_taken', pg_temp.tid(900)) as r;
insert into tr select 'st-a', to_jsonb(r) from private.settle_slack_channel_request(pg_temp.du('rq-a', 'request_id'),
  'created', 'C0SYNCH01', 'provena-slack-company-a', 'I0INVITE1', null, pg_temp.tid(900)) as r;
insert into tr select 'st-a-again', to_jsonb(r) from private.settle_slack_channel_request(pg_temp.du('rq-a', 'request_id'),
  'failed', null, null, null, 'name_taken', pg_temp.tid(900)) as r;
set local role provena_migrator;
select throws_ok(
  pg_catalog.format($$select * from private.settle_slack_channel_request(%L, 'created', 'lowercase', 'x', 'I', null, %L)$$,
    pg_temp.du('rq-a', 'request_id'), pg_temp.tid(900)),
  '22023', null, 'a created settlement without a Slack channel id is malformed');
select ok(
  pg_temp.dv('st-unknown', 'outcome') = 'not_found'
  and pg_temp.dv('st-a', 'outcome') = 'created'
  and (pg_temp.dv('st-a', 're_requested_delivery_count'))::integer = 0
  and pg_temp.dv('st-a-again', 'outcome') = 'already_settled'
  and pg_temp.dv('st-a-again', 'slack_channel_id') = pg_temp.dv('st-a', 'slack_channel_id')
  and (select status = 'created' and slack_channel_id = pg_temp.du('st-a', 'slack_channel_id')
         and settled_at = pg_catalog.transaction_timestamp() and failure_code is null
       from app.slack_channel_requests where id = pg_temp.du('rq-a', 'request_id')),
  'settling creates the channel once; a second settlement answers already_settled and changes nothing');
select ok(
  (select channel.company_id = pg_temp.tid(20)
     and channel.slack_installation_id = pg_temp.du('probe-connected', 'installation_id')
     and channel.channel_id = 'C0SYNCH01' and channel.channel_name = 'provena-slack-company-a'
     and channel.is_slack_connect and channel.remote_team_ids_json = '[]'::jsonb
     and channel.status = 'pending' and channel.invite_id = 'I0INVITE1'
     and channel.invited_email::text = 'client.person@example.test'
     and channel.invite_state = 'sent' and channel.invite_sent_at = pg_catalog.transaction_timestamp()
     and channel.invite_last_sent_at = pg_catalog.transaction_timestamp()
     and channel.client_permission_granted_at is not null and channel.client_joined_at is null
     and channel.requested_by_member_id = pg_temp.tid(11) and channel.retired_at is null
     and channel.health_reason is null and channel.pending_member_user_ids_json = '[]'::jsonb
   from app.slack_channels as channel where channel.id = pg_temp.du('st-a', 'slack_channel_id')),
  'the created channel is pending with its invitation sent to the requested address');

-- ---------------------------------------------------------------------------
-- The invitation
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-too-soon', to_jsonb(r) from private.resend_slack_invitation(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(5201), pg_temp.tid(900)) as r;
insert into tr select 'rs-unknown', to_jsonb(r) from private.resend_slack_invitation(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(999), pg_temp.tid(5202), pg_temp.tid(900)) as r;
insert into tr select 'rs-revoked', to_jsonb(r) from private.resend_slack_invitation(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(5203), pg_temp.tid(900)) as r;
set local role provena_migrator;
-- An hour passes, and the client declined in the meantime.
update app.slack_channels set invite_last_sent_at = now() - interval '61 minutes', invite_state = 'declined'
where id = pg_temp.du('st-a', 'slack_channel_id');
set local role provena_web;
insert into tr select 'rs-bad-address', to_jsonb(r) from private.resend_slack_invitation(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(5205), pg_temp.tid(900), 'not an address') as r;
insert into tr select 'rs-new-address', to_jsonb(r) from private.resend_slack_invitation(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(5206), pg_temp.tid(900), ' Other.Person@Example.test ') as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('rs-bad-address', 'outcome') = 'invalid_request'
  and not exists(select 1 from app.idempotency_records where idempotency_key = pg_temp.tid(5205)::text)
  and pg_temp.dv('rs-new-address', 'outcome') = 'requested'
  and (select invited_email::text = 'other.person@example.test' and invite_state = 'sent'
         and invite_last_sent_at = pg_catalog.transaction_timestamp()
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and exists(select 1 from app.audit_events where action = 'slack.invitation_resent'
       and resource_id = pg_temp.du('st-a', 'slack_channel_id')
       and after_json ->> 'addressChanged' = 'true' and after_json ->> 'previousInviteState' = 'declined'
       and after_json::text not like '%example.test%'),
  'a declined invitation can be sent to a new address, which replaces the stored one and is audited as a change without the address; a bad address is refused and writes nothing');
-- Another hour passes for the plain resend.
update app.slack_channels set invite_last_sent_at = now() - interval '61 minutes'
where id = pg_temp.du('st-a', 'slack_channel_id');
set local role provena_web;
insert into tr select 'rs-a', to_jsonb(r) from private.resend_slack_invitation(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(5204), pg_temp.tid(900)) as r;
insert into tr select 'rs-a-replay', to_jsonb(r) from private.resend_slack_invitation(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(5204), pg_temp.tid(900)) as r;
insert into tr select 'rs-a-conflict', to_jsonb(r) from private.resend_slack_invitation(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(5204), pg_temp.tid(900)) as r;
set local role provena_migrator;

set local role provena_worker;
insert into tr select 'ir-a', pg_catalog.jsonb_build_object('outcome', r.outcome)
  from private.record_slack_invite_resent(pg_temp.du('st-a', 'slack_channel_id'), 'I0INVITE1B', pg_temp.tid(900)) as r;
insert into tr select 'ir-unknown', pg_catalog.jsonb_build_object('outcome', r.outcome)
  from private.record_slack_invite_resent(pg_temp.tid(999), 'I0INVITE1B', pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ir-a', 'outcome') = 'recorded' and pg_temp.dv('ir-unknown', 'outcome') = 'not_found'
  and (select invite_id = 'I0INVITE1B' and invite_state = 'sent'
         and invite_sent_at = pg_catalog.transaction_timestamp()
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and exists(select 1 from app.audit_events where action = 'slack.invite_resent'
       and resource_id = pg_temp.du('st-a', 'slack_channel_id') and after_json ->> 'previousInviteState' = 'sent'),
  'the worker records the new invitation id after a resend, leaving the first-sent time');
select is(
  pg_temp.dv('rs-too-soon', 'outcome') || ',' || pg_temp.dv('rs-unknown', 'outcome') || ','
    || pg_temp.dv('rs-revoked', 'outcome'),
  'too_soon,not_found,actor_forbidden',
  'a resend within the hour, of an unknown channel or by a revoked Member is refused');
select ok(
  pg_temp.dv('rs-a', 'outcome') = 'requested' and pg_temp.dv('rs-a-replay', 'was_replayed') = 'true'
  and pg_temp.dv('rs-a-replay', 'outbox_event_id') = pg_temp.dv('rs-a', 'outbox_event_id')
  and pg_temp.dv('rs-a-conflict', 'outcome') = 'idempotency_conflict'
  and (select invite_state = 'sent' and invite_last_sent_at = pg_catalog.transaction_timestamp()
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and (select event_row.event_type = 'provena/slack-channel.invite.requested.v1'
         and event_row.aggregate_type = 'slack_channel'
         and event_row.payload_json = pg_catalog.jsonb_build_object(
           'schemaVersion', 1, 'correlationId', pg_temp.tid(900), 'causationId', null,
           'outboxEventId', event_row.id, 'companyId', pg_temp.tid(20), 'roleId', null,
           'candidacyId', null, 'recordId', pg_temp.du('st-a', 'slack_channel_id'),
           'inviteKind', 'email')
       from app.outbox_events as event_row where event_row.id = pg_temp.du('rs-a', 'outbox_event_id')),
  'after an hour an invitation is sent again to the stored address: the event names the channel and the kind, the row reads sent');

set local role provena_web;
insert into tr select 'mb-not-connected', to_jsonb(r) from private.request_slack_channel_member(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), 'U0CLIENT2', pg_temp.tid(5301), pg_temp.tid(900)) as r;
insert into tr select 'mb-bad-id', to_jsonb(r) from private.request_slack_channel_member(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), 'not-a-user', pg_temp.tid(5302), pg_temp.tid(900)) as r;
insert into tr select 'mb-unknown', to_jsonb(r) from private.request_slack_channel_member(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(999), 'U0CLIENT2', pg_temp.tid(5303), pg_temp.tid(900)) as r;
set local role provena_migrator;
select is(
  pg_temp.dv('mb-not-connected', 'outcome') || ',' || pg_temp.dv('mb-bad-id', 'outcome') || ','
    || pg_temp.dv('mb-unknown', 'outcome'),
  'not_connected,invalid_request,not_found',
  'a member cannot be invited to a pending channel, by a malformed id or to an unknown channel');

-- ---------------------------------------------------------------------------
-- Events from Slack: the client joins
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'ev-unmatched-team', to_jsonb(r) from private.record_slack_invite_event(
  'T0OTHER01', 'C0SYNCH01', 'member_joined', 'U0CLIENT1', 'T0CLIENT1', pg_temp.tid(900)) as r;
insert into tr select 'ev-unmatched-channel', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0NOPE001', 'member_joined', 'U0CLIENT1', 'T0CLIENT1', pg_temp.tid(900)) as r;
insert into tr select 'ev-accepted', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'invite_accepted', null, 'T0CLIENT1', pg_temp.tid(900)) as r;
insert into tr select 'ev-internal-join', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'member_joined', 'U0SYNCPL1', 'T0SYNTH01', pg_temp.tid(900)) as r;
insert into tr select 'ev-bot-join', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'member_joined', 'U0SYNBOT1', 'T0SYNTH01', pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ev-unmatched-team', 'outcome') = 'unmatched'
  and pg_temp.dv('ev-unmatched-channel', 'outcome') = 'unmatched'
  and pg_temp.dv('ev-accepted', 'outcome') = 'recorded'
  and pg_temp.dv('ev-internal-join', 'outcome') = 'recorded'
  and pg_temp.dv('ev-bot-join', 'outcome') = 'ignored_bot'
  and (select status = 'pending' and invite_state = 'accepted' and client_joined_at is null
         and remote_team_ids_json = '[]'::jsonb and last_event_at = pg_catalog.transaction_timestamp()
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id')),
  'an event for another workspace or channel is unmatched, the bot''s own join is ignored, and acceptance and a Provena-side join leave the channel pending');
select throws_ok(
  $$select * from private.record_slack_invite_event('T0SYNTH01', 'C0SYNCH01', 'member_removed', null, null, '17000000-0000-4000-8000-000000000900')$$,
  '22023', null, 'an unknown event kind is malformed');

set local role provena_worker;
insert into tr select 'ev-client-join', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'member_joined', 'U0CLIENT1', 'T0CLIENT1', pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ev-client-join', 'outcome') = 'recorded'
  and pg_temp.du('ev-client-join', 'slack_channel_id') = pg_temp.du('st-a', 'slack_channel_id')
  and (select status = 'connected' and client_joined_at = pg_catalog.transaction_timestamp()
         and remote_team_ids_json = '["T0CLIENT1"]'::jsonb and health_reason is null
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id')),
  'the first join from another workspace connects the channel and records the team');

set local role provena_web;
insert into tr select 'mb-a', to_jsonb(r) from private.request_slack_channel_member(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), ' U0CLIENT2 ', pg_temp.tid(5304), pg_temp.tid(900)) as r;
insert into tr select 'mb-a-replay', to_jsonb(r) from private.request_slack_channel_member(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), 'U0CLIENT2', pg_temp.tid(5304), pg_temp.tid(900)) as r;
insert into tr select 'mb-b', to_jsonb(r) from private.request_slack_channel_member(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), 'U0CLIENT2', pg_temp.tid(5305), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('mb-a', 'outcome') = 'requested' and pg_temp.dv('mb-a-replay', 'was_replayed') = 'true'
  and pg_temp.dv('mb-b', 'outcome') = 'requested'
  and pg_temp.dv('mb-b', 'outbox_event_id') <> pg_temp.dv('mb-a', 'outbox_event_id')
  and (select pending_member_user_ids_json = '["U0CLIENT2"]'::jsonb
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and (select event_row.payload_json ->> 'inviteKind' = 'user'
         and event_row.payload_json ->> 'recordId' = pg_temp.dv('st-a', 'slack_channel_id')
         and not (event_row.payload_json ? 'externalUserId')
       from app.outbox_events as event_row where event_row.id = pg_temp.du('mb-a', 'outbox_event_id'))
  and (select pg_catalog.bool_and(after_json ->> 'pendingMemberCount' = '1' and after_json::text not like '%U0CLIENT2%')
       from app.audit_events where action = 'slack.channel_member_requested'
         and resource_id = pg_temp.du('st-a', 'slack_channel_id')),
  'a member invite on a connected channel stores the user id once on the channel, the event carries only the kind, and the audit carries a count');

set local role provena_worker;
insert into tr select 'ld-channel', private.load_slack_channel_for_worker(pg_temp.du('st-a', 'slack_channel_id'));
insert into tr select 'ev-client2-join', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'member_joined', 'U0CLIENT2', 'T0CLIENT1', pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.d('ld-channel') = pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'id', pg_temp.du('st-a', 'slack_channel_id'), 'companyId', pg_temp.tid(20),
    'channelExternalId', 'C0SYNCH01', 'installationTeamId', 'T0SYNTH01',
    'invitedEmail', 'other.person@example.test', 'inviteId', 'I0INVITE1B',
    'inviteState', 'accepted', 'status', 'connected', 'healthReason', null,
    'retired', false, 'pendingMemberUserIds', '["U0CLIENT2"]'::jsonb)
  and (select pending_member_user_ids_json = '[]'::jsonb
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id')),
  'the worker reads the channel with its pending invites, and the invited person''s join clears theirs');

set local role provena_web;
insert into tr select 'mb-c', to_jsonb(r) from private.request_slack_channel_member(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), 'U0CLIENT3', pg_temp.tid(5306), pg_temp.tid(900)) as r;
insert into tr select 'mb-d', to_jsonb(r) from private.request_slack_channel_member(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), 'U0CLIENT4', pg_temp.tid(5307), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'ms-invited', pg_catalog.jsonb_build_object('outcome', r.outcome)
  from private.settle_slack_channel_member_invite(pg_temp.du('st-a', 'slack_channel_id'),
    array['U0CLIENT3'], 'invited', null, pg_temp.tid(900)) as r;
insert into tr select 'ms-failed', pg_catalog.jsonb_build_object('outcome', r.outcome)
  from private.settle_slack_channel_member_invite(pg_temp.du('st-a', 'slack_channel_id'),
    array['U0CLIENT4'], 'failed', 'user_not_found', pg_temp.tid(900)) as r;
insert into tr select 'ms-unknown', pg_catalog.jsonb_build_object('outcome', r.outcome)
  from private.settle_slack_channel_member_invite(pg_temp.tid(999),
    array['U0CLIENT4'], 'invited', null, pg_temp.tid(900)) as r;
set local role provena_migrator;
select throws_ok(
  pg_catalog.format($$select * from private.settle_slack_channel_member_invite(%L, array['U0CLIENT4'], 'failed', null, %L)$$,
    pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(900)),
  '22023', null, 'a failed member invite settlement needs a failure code');
select ok(
  pg_temp.dv('mb-c', 'outcome') = 'requested' and pg_temp.dv('mb-d', 'outcome') = 'requested'
  and pg_temp.dv('ms-invited', 'outcome') = 'settled' and pg_temp.dv('ms-failed', 'outcome') = 'settled'
  and pg_temp.dv('ms-unknown', 'outcome') = 'not_found'
  and (select pending_member_user_ids_json = '["U0CLIENT4"]'::jsonb and status = 'connected'
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and (select pg_catalog.count(*) = 2 from app.audit_events
       where action = 'slack.channel_member_invite_settled'
         and resource_id = pg_temp.du('st-a', 'slack_channel_id'))
  and exists(select 1 from app.audit_events where action = 'slack.channel_member_invite_settled'
       and after_json ->> 'failureCode' = 'user_not_found' and after_json ->> 'remainingCount' = '1'),
  'an invited id leaves the pending list, a failed one stays for the next attempt, and an unknown user leaves the channel connected');

-- ---------------------------------------------------------------------------
-- Checks and observations
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'ck-a', to_jsonb(r) from private.request_slack_channel_check(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(900)) as r;
insert into tr select 'ck-a-again', to_jsonb(r) from private.request_slack_channel_check(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(901)) as r;
insert into tr select 'ck-unknown', to_jsonb(r) from private.request_slack_channel_check(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(999), pg_temp.tid(900)) as r;
insert into tr select 'ck-revoked', to_jsonb(r) from private.request_slack_channel_check(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ck-a', 'outcome') = 'requested'
  and pg_temp.dv('ck-a-again', 'outcome') = 'requested'
  and pg_temp.dv('ck-a-again', 'outbox_event_id') = pg_temp.dv('ck-a', 'outbox_event_id')
  and pg_temp.dv('ck-unknown', 'outcome') = 'not_found'
  and pg_temp.dv('ck-revoked', 'outcome') = 'actor_forbidden'
  and (select pg_catalog.count(*) = 1 from app.outbox_events
       where event_type = 'provena/slack-channel.check.requested.v1')
  and (select event_row.payload_json - 'outboxEventId' = pg_catalog.jsonb_build_object(
         'schemaVersion', 1, 'correlationId', pg_temp.tid(900), 'causationId', null,
         'companyId', pg_temp.tid(20), 'roleId', null, 'candidacyId', null,
         'recordId', pg_temp.du('st-a', 'slack_channel_id'))
       from app.outbox_events as event_row where event_row.id = pg_temp.du('ck-a', 'outbox_event_id')),
  'a check is queued once while one is pending, and refused for an unknown channel or a revoked Member');

set local role provena_worker;
insert into tr select 'ob-healthy', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'healthy', null, '["T0CLIENT1"]'::jsonb, pg_temp.tid(900)) as r;
insert into tr select 'ob-unhealthy', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'unhealthy', 'bot_removed', null, pg_temp.tid(900)) as r;
insert into tr select 'ob-unhealthy-again', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'not_found', null, null, pg_temp.tid(900)) as r;
insert into tr select 'ob-unknown', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.tid(999), 'healthy', null, null, pg_temp.tid(900)) as r;
set local role provena_migrator;
select throws_ok(
  pg_catalog.format($$select * from private.record_slack_channel_observation(%L, 'unhealthy', 'sad', null, %L)$$,
    pg_temp.du('st-a', 'slack_channel_id'), pg_temp.tid(900)),
  '22023', null, 'an unhealthy observation needs one of the four reasons');
select ok(
  pg_temp.dv('ob-healthy', 'outcome') = 'recorded' and pg_temp.dv('ob-healthy', 'transitioned') is null
  and pg_temp.dv('ob-unhealthy', 'outcome') = 'recorded'
  and pg_temp.dv('ob-unhealthy', 'transitioned') = 'connected->disconnected'
  and pg_temp.dv('ob-unhealthy-again', 'transitioned') is null
  and pg_temp.dv('ob-unknown', 'outcome') = 'not_found'
  and (select status = 'disconnected' and health_reason = 'bot_removed'
         and bot_membership_verified_at = pg_catalog.transaction_timestamp()
         and last_checked_at = pg_catalog.transaction_timestamp()
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id')),
  'a healthy observation of a connected channel changes nothing; the first unhealthy one is the edge and not_found reads as the bot removed');
select ok(
  (select pg_catalog.count(*) = 1 from app.operator_tasks
   where type = 'slack_channel_unhealthy' and status = 'open'
     and dedupe_key = 'slack_channel_unhealthy:' || pg_temp.dv('st-a', 'slack_channel_id')
     and company_id = pg_temp.tid(20) and role_id is null and submission_id is null),
  'the edge raises one open unhealthy task for the Company, and the repeat does not raise a second');

set local role provena_worker;
insert into tr select 'ob-recovered-empty', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'healthy', null, '[]'::jsonb, pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ob-recovered-empty', 'transitioned') is null
  and (pg_temp.dv('ob-recovered-empty', 're_requested_delivery_count'))::integer = 0
  and (select status = 'disconnected' and health_reason = 'client_disconnected'
         and last_checked_at = pg_catalog.transaction_timestamp()
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and (select status = 'open' from app.operator_tasks
       where dedupe_key = 'slack_channel_unhealthy:' || pg_temp.dv('st-a', 'slack_channel_id')),
  'a healthy observation with no remote team proves no client: the bot being back leaves a channel the client once joined disconnected as the client having left, task open');
set local role provena_worker;
insert into tr select 'ob-recovered', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'healthy', null, '["T0CLIENT1"]'::jsonb, pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ob-recovered', 'transitioned') = 'disconnected->connected'
  and (select status = 'connected' and health_reason is null and remote_team_ids_json = '["T0CLIENT1"]'::jsonb
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and (select status = 'completed' and completed_at is not null from app.operator_tasks
       where dedupe_key = 'slack_channel_unhealthy:' || pg_temp.dv('st-a', 'slack_channel_id'))
  and exists(select 1 from app.audit_events where action = 'operator_task.completed'
       and after_json ->> 'resolutionCode' = 'channel_healthy'),
  'a healthy observation carrying a remote team is the other edge: the channel is connected again and the task completes, audited');

set local role provena_worker;
insert into tr select 'ev-unshared', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'channel_unshared', null, 'T0CLIENT1', pg_temp.tid(900)) as r;
insert into tr select 'ob-unshared-empty', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'healthy', null, null, pg_temp.tid(900)) as r;
insert into tr select 'ld-unshared', private.load_slack_channel_for_worker(pg_temp.du('st-a', 'slack_channel_id'));
insert into tr select 'ob-unshared-remote', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'healthy', null, '["T0CLIENT1"]'::jsonb, pg_temp.tid(900)) as r;
insert into tr select 'ev-rejoin', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'member_joined', 'U0CLIENT1', 'T0CLIENT1', pg_temp.tid(900)) as r;
insert into tr select 'ev-archived', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'channel_archived', null, null, pg_temp.tid(900)) as r;
insert into tr select 'ld-archived', private.load_slack_channel_for_worker(pg_temp.du('st-a', 'slack_channel_id'));
insert into tr select 'ev-unarchived', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'channel_unarchived', null, null, pg_temp.tid(900)) as r;
insert into tr select 'ld-unarchived', private.load_slack_channel_for_worker(pg_temp.du('st-a', 'slack_channel_id'));
insert into tr select 'ob-unarchived-remote', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'healthy', null, '["T0CLIENT1"]'::jsonb, pg_temp.tid(900)) as r;
insert into tr select 'ev-left', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'member_left', 'U0CLIENT1', 'T0CLIENT1', pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ev-unshared', 'outcome') = 'recorded'
  and pg_temp.dv('ob-unshared-empty', 'transitioned') is null
  and pg_temp.d('ld-unshared') ->> 'status' = 'disconnected'
  and pg_temp.d('ld-unshared') ->> 'healthReason' = 'client_disconnected'
  and pg_temp.dv('ob-unshared-remote', 'transitioned') = 'disconnected->connected'
  and pg_temp.dv('ev-rejoin', 'outcome') = 'recorded'
  and pg_temp.dv('ev-archived', 'outcome') = 'recorded'
  and pg_temp.d('ld-archived') ->> 'status' = 'disconnected'
  and pg_temp.d('ld-archived') ->> 'healthReason' = 'archived'
  and pg_temp.dv('ev-unarchived', 'outcome') = 'recorded'
  and pg_temp.d('ld-unarchived') ->> 'status' = 'disconnected'
  and pg_temp.d('ld-unarchived') ->> 'healthReason' = 'client_disconnected'
  and pg_temp.dv('ob-unarchived-remote', 'transitioned') = 'disconnected->connected'
  and pg_temp.dv('ev-left', 'outcome') = 'recorded'
  and (select status = 'connected' and health_reason is null
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and (select pg_catalog.count(*) filter (where status = 'completed') = 3
         and pg_catalog.count(*) filter (where status = 'open') = 0
       from app.operator_tasks
       where dedupe_key = 'slack_channel_unhealthy:' || pg_temp.dv('st-a', 'slack_channel_id')),
  'after an unshare or an archive, a healthy observation without a remote team leaves the channel disconnected as the client having left with its task open; one with a remote team connects it and completes the task; a leave changes nothing');

-- ---------------------------------------------------------------------------
-- Reads for the web
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'cc-a', private.load_company_slack_channel(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(20));
insert into tr select 'cc-b', private.load_company_slack_channel(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(21));
insert into tr select 'cc-unknown', private.load_company_slack_channel(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(999));
insert into tr select 'cc-revoked', private.load_company_slack_channel(pg_temp.tid(13), pg_temp.tid(3), pg_temp.tid(20));
insert into tr select 'cs', private.load_slack_connection_summary(pg_temp.tid(11), pg_temp.tid(1));
insert into tr select 'cs-revoked', private.load_slack_connection_summary(pg_temp.tid(13), pg_temp.tid(3));
insert into tr select 'ri-a', to_jsonb(r) from private.load_role_identity(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31)) as r;
insert into tr select 'ri-b', to_jsonb(r) from private.load_role_identity(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(33)) as r;
set local role provena_migrator;

select ok(
  pg_temp.d('cc-a') ->> 'outcome' = 'loaded' and (pg_temp.d('cc-a') ->> 'schemaVersion')::integer = 1
  and pg_temp.d('cc-a') -> 'channel' = pg_catalog.jsonb_build_object(
    'id', pg_temp.du('st-a', 'slack_channel_id'), 'channelName', 'provena-slack-company-a',
    'status', 'connected', 'inviteState', 'accepted', 'invitedEmail', 'other.person@example.test',
    'inviteSentAt', (select invite_sent_at from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id')),
    'inviteLastSentAt', pg_catalog.transaction_timestamp(), 'healthReason', null,
    'lastCheckedAt', pg_catalog.transaction_timestamp(), 'remoteTeamCount', 1,
    'clientJoinedAt', pg_catalog.transaction_timestamp(), 'pendingInviteUserCount', 1,
    'permalinkChannelId', 'C0SYNCH01', 'installationTeamId', 'T0SYNTH01',
    'remoteTeamIds', '["T0CLIENT1"]'::jsonb, 'inviteStateChangedAt', pg_catalog.transaction_timestamp())
  and pg_temp.d('cc-a') -> 'request' = pg_catalog.jsonb_build_object(
    'id', pg_temp.du('rq-a', 'request_id'), 'status', 'created', 'failureCode', null,
    'requestedName', 'provena-slack-company-a', 'createdAt', pg_catalog.transaction_timestamp())
  and pg_temp.d('cc-a') ->> 'suggestedName' = 'provena-slack-company-a'
  and pg_temp.d('cc-a') ->> 'suggestedInviteEmail' = 'newer-manager@example.test',
  'the Company read carries the live channel, its request, a name from the slug and the newest active Role''s hiring manager');
select ok(
  pg_temp.d('cc-b') ->> 'outcome' = 'loaded' and pg_temp.d('cc-b') -> 'channel' = 'null'::jsonb
  and pg_temp.d('cc-b') -> 'request' = 'null'::jsonb
  and pg_temp.d('cc-b') ->> 'suggestedName' = 'provena-slack-company-b'
  and pg_temp.d('cc-b') -> 'suggestedInviteEmail' = 'null'::jsonb
  and pg_temp.d('cc-unknown') ->> 'outcome' = 'not_found'
  and pg_temp.d('cc-revoked') ->> 'outcome' = 'actor_forbidden'
  and pg_temp.d('cc-revoked') -> 'channel' = 'null'::jsonb,
  'a Company without a channel reads empty with a slug made channel-safe; unknown and forbidden read as such');
select ok(
  pg_temp.d('cs') ->> 'outcome' = 'loaded'
  and pg_temp.d('cs') -> 'connection' = pg_catalog.jsonb_build_object(
    'status', 'connected', 'lastCheckedAt', pg_catalog.transaction_timestamp(),
    'lastErrorCode', null, 'teamName', 'Provena synthetic')
  and pg_temp.d('cs') -> 'channels' = pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'id', pg_temp.du('st-a', 'slack_channel_id'), 'companyId', pg_temp.tid(20),
    'companyName', 'Slack Company A', 'companySlug', 'slack-company-a',
    'channelName', 'provena-slack-company-a', 'status', 'connected',
    'healthReason', null, 'inviteState', 'accepted'))
  and pg_temp.d('cs-revoked') ->> 'outcome' = 'actor_forbidden'
  and pg_temp.d('cs-revoked') -> 'connection' = 'null'::jsonb
  and pg_temp.d('cs-revoked') -> 'channels' = 'null'::jsonb,
  'the Settings summary reads the connection with its team and every live channel, and nothing for a revoked Member');
select ok(
  pg_temp.dv('ri-a', 'outcome') = 'loaded' and pg_temp.dv('ri-a', 'slack_channel_configured') = 'true'
  and pg_temp.dv('ri-b', 'slack_channel_configured') = 'true',
  'X8: a Role reads its channel as configured while its Company has a live connected one');

-- ---------------------------------------------------------------------------
-- Replacing the channel, and a token the provider refuses
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'ob-before-retire', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'unhealthy', 'bot_removed', null, pg_temp.tid(900)) as r;
set local role provena_web;
insert into tr select 'rq-same-name', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-a', 'other@example.test', pg_temp.du('st-a', 'slack_channel_id'),
  pg_temp.tid(5403), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'ld-same-name', private.load_slack_channel_for_worker(pg_temp.du('st-a', 'slack_channel_id'));
set local role provena_web;
insert into tr select 'rq-live', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-a-2', 'other@example.test', null, pg_temp.tid(5401), pg_temp.tid(900)) as r;
insert into tr select 'rq-replace', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-a-2', 'other@example.test', pg_temp.du('st-a', 'slack_channel_id'),
  pg_temp.tid(5402), pg_temp.tid(900)) as r;
insert into tr select 'ri-a-retired', to_jsonb(r) from private.load_role_identity(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('rq-same-name', 'outcome') = 'name_claimed'
  and pg_temp.d('ld-same-name') ->> 'retired' = 'false'
  and pg_temp.d('ld-same-name') ->> 'status' = 'disconnected'
  and not exists(select 1 from app.slack_channel_requests where idempotency_key = pg_temp.tid(5403))
  and not exists(select 1 from app.idempotency_records where idempotency_key = pg_temp.tid(5403)::text),
  'replacing a channel under the name it already holds is refused as claimed, and retires nothing');
select ok(
  pg_temp.dv('rq-live', 'outcome') = 'channel_live'
  and pg_temp.dv('rq-replace', 'outcome') = 'requested'
  and (select status = 'revoked' and retired_at = pg_catalog.transaction_timestamp()
         and replaced_by_channel_id is null and health_reason is null
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and (select replaces_channel_id = pg_temp.du('st-a', 'slack_channel_id')
       from app.slack_channel_requests where id = pg_temp.du('rq-replace', 'request_id'))
  and pg_temp.dv('ri-a-retired', 'slack_channel_configured') = 'false'
  and pg_temp.dv('ob-before-retire', 'transitioned') = 'connected->disconnected'
  and (select pg_catalog.count(*) filter (where status = 'open') = 0
         and pg_catalog.count(*) filter (where status = 'completed') = 4
       from app.operator_tasks
       where dedupe_key = 'slack_channel_unhealthy:' || pg_temp.dv('st-a', 'slack_channel_id'))
  and exists(select 1 from app.audit_events where action = 'operator_task.completed'
       and after_json ->> 'resolutionCode' = 'channel_retired'),
  'a live channel refuses a plain request; naming it retires it now, completes its open unhealthy task, and the Role reads unconfigured');

set local role provena_worker;
insert into tr select 'ob-retired', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-a', 'slack_channel_id'), 'unhealthy', 'bot_removed', null, pg_temp.tid(900)) as r;
insert into tr select 'ev-retired', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'channel_archived', null, null, pg_temp.tid(900)) as r;
insert into tr select 'ls-retired', private.list_slack_channels_to_check();
insert into tr select 'st-replace', to_jsonb(r) from private.settle_slack_channel_request(pg_temp.du('rq-replace', 'request_id'),
  'created', 'C0SYNCH02', 'provena-slack-company-a-2', 'I0INVITE2', null, pg_temp.tid(900)) as r;
insert into tr select 'ls-replaced', private.list_slack_channels_to_check();
set local role provena_web;
insert into tr select 'cc-a-pending', private.load_company_slack_channel(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(20));
set local role provena_migrator;
select ok(
  pg_temp.d('cc-a-pending') -> 'channel' ->> 'id' = pg_temp.dv('st-replace', 'slack_channel_id')
  and pg_temp.d('cc-a-pending') -> 'channel' ->> 'status' = 'pending'
  and pg_temp.d('cc-a-pending') -> 'channel' ->> 'installationTeamId' = 'T0SYNTH01'
  and pg_temp.d('cc-a-pending') -> 'channel' -> 'remoteTeamIds' = '[]'::jsonb
  and (pg_temp.d('cc-a-pending') -> 'channel' ->> 'remoteTeamCount')::integer = 0
  and (pg_temp.d('cc-a-pending') -> 'channel' ->> 'inviteStateChangedAt')::timestamptz
    = (select invite_last_sent_at from app.slack_channels where id = pg_temp.du('st-replace', 'slack_channel_id')),
  'a pending channel reads its installation team, an empty remote team list, and the send as its last invitation change');
-- An hour passes, then the client declines.
update app.slack_channels set invite_sent_at = now() - interval '1 hour', invite_last_sent_at = now() - interval '1 hour'
where id = pg_temp.du('st-replace', 'slack_channel_id');
set local role provena_worker;
insert into tr select 'ev-declined', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH02', 'invite_declined', null, 'T0CLIENT1', pg_temp.tid(900)) as r;
set local role provena_web;
insert into tr select 'cc-a-declined', private.load_company_slack_channel(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(20));
set local role provena_migrator;
select ok(
  pg_temp.dv('ev-declined', 'outcome') = 'recorded'
  and pg_temp.d('cc-a-declined') -> 'channel' ->> 'inviteState' = 'declined'
  and (pg_temp.d('cc-a-declined') -> 'channel' ->> 'inviteStateChangedAt')::timestamptz
    = pg_catalog.transaction_timestamp()
  and (pg_temp.d('cc-a-declined') -> 'channel' ->> 'inviteLastSentAt')::timestamptz
    = pg_catalog.transaction_timestamp() - interval '1 hour',
  'after a decline the last invitation change is the decline''s time, not the send''s');
select ok(
  pg_temp.dv('ob-retired', 'outcome') = 'ignored_retired'
  and pg_temp.dv('ev-retired', 'outcome') = 'ignored_retired'
  and pg_temp.d('ls-retired') = '{"schemaVersion": 1, "channels": []}'::jsonb
  and pg_temp.dv('st-replace', 'outcome') = 'created'
  and (select replaced_by_channel_id = pg_temp.du('st-replace', 'slack_channel_id') and status = 'revoked'
       from app.slack_channels where id = pg_temp.du('st-a', 'slack_channel_id'))
  and pg_temp.d('ls-replaced') = pg_catalog.jsonb_build_object('schemaVersion', 1,
    'channels', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', pg_temp.du('st-replace', 'slack_channel_id'), 'channelExternalId', 'C0SYNCH02',
      'installationTeamId', 'T0SYNTH01'))),
  'a retired channel ignores observations and events and leaves the check list; its replacement links back to it');

set local role provena_web;
insert into tr select 'rq-b', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(21), 'provena-slack-company-b', 'b@example.test', null, pg_temp.tid(5501), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'st-b-failed', to_jsonb(r) from private.settle_slack_channel_request(pg_temp.du('rq-b', 'request_id'),
  'failed', null, null, null, 'name_taken', pg_temp.tid(900)) as r;
set local role provena_web;
insert into tr select 'cc-b-failed', private.load_company_slack_channel(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(21));
insert into tr select 'rq-b-again', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(21), 'provena-slack-company-b-2', 'b@example.test', null, pg_temp.tid(5502), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('st-b-failed', 'outcome') = 'failed' and pg_temp.dv('st-b-failed', 'slack_channel_id') is null
  and (select status = 'failed' and failure_code = 'name_taken' and settled_at is not null
       from app.slack_channel_requests where id = pg_temp.du('rq-b', 'request_id'))
  and pg_temp.d('cc-b-failed') -> 'channel' = 'null'::jsonb
  and pg_temp.d('cc-b-failed') -> 'request' ->> 'status' = 'failed'
  and pg_temp.d('cc-b-failed') -> 'request' ->> 'failureCode' = 'name_taken'
  and pg_temp.dv('rq-b-again', 'outcome') = 'requested'
  and exists(select 1 from app.audit_events where action = 'slack.channel_request_failed'
    and resource_id = pg_temp.du('rq-b', 'request_id')),
  'a failed settlement is visible on the Company read and does not block the next request');
set local role provena_web;
insert into tr select 'rq-a-claimed-by-b', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-b-2', 'other@example.test', pg_temp.du('st-replace', 'slack_channel_id'),
  pg_temp.tid(5503), pg_temp.tid(900)) as r;
insert into tr select 'rq-a-retired-name', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-company-a', 'other@example.test', pg_temp.du('st-replace', 'slack_channel_id'),
  pg_temp.tid(5504), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('rq-a-claimed-by-b', 'outcome') = 'name_claimed'
  and pg_temp.dv('rq-a-retired-name', 'outcome') = 'name_claimed'
  and (select retired_at is null from app.slack_channels where id = pg_temp.du('st-replace', 'slack_channel_id')),
  'a name another Company is waiting on, and one a retired channel held, are both claimed');

-- The channel created outside the OS: nobody requested it and nobody was invited.
insert into app.slack_channels(id, company_id, slack_installation_id, channel_id, channel_name,
  is_slack_connect, remote_team_ids_json, status, client_joined_at)
values (pg_temp.tid(60), pg_temp.tid(22), pg_temp.du('probe-connected', 'installation_id'),
  'C0EXTERN1', 'client-made', true, '["T0CLIENT9"]', 'connected', now());

set local role provena_worker;
insert into tr select 'probe-invalid', to_jsonb(r) from private.record_slack_connection_probe(
  'disconnected', 'token_invalid', null, null, null, null, null) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('probe-invalid', 'outcome') = 'recorded'
  and (select status = 'disconnected' and last_error_code = 'token_invalid' and connected_at is not null
       from app.provider_connections where id = pg_temp.du('probe-invalid', 'connection_id'))
  and (select status = 'disconnected' from app.slack_installations
       where id = pg_temp.du('probe-connected', 'installation_id'))
  and (select pg_catalog.count(*) filter (where status = 'disconnected' and health_reason = 'token_invalid') = 2
         and pg_catalog.count(*) filter (where retired_at is not null and status = 'revoked') = 1
       from app.slack_channels),
  'a refused token disconnects the connection, the installation and every live channel, and leaves the retired one alone');

set local role provena_worker;
insert into tr select 'probe-back', to_jsonb(r) from private.record_slack_connection_probe(
  'connected', null, 'T0SYNTH01', null, 'U0SYNBOT1', 'Provena synthetic', 'A0SYNTH01') as r;
insert into tr select 'ob-extern-back', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.tid(60), 'healthy', null, '["T0CLIENT9"]'::jsonb, pg_temp.tid(900)) as r;
insert into tr select 'ob-new-back', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.du('st-replace', 'slack_channel_id'), 'healthy', null, null, pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('probe-back', 'installation_id') = pg_temp.dv('probe-connected', 'installation_id')
  and (select pg_catalog.count(*) = 1 from app.slack_installations)
  and (select status = 'connected' from app.slack_installations
       where id = pg_temp.du('probe-connected', 'installation_id'))
  and pg_temp.dv('ob-extern-back', 'transitioned') = 'disconnected->connected'
  and pg_temp.dv('ob-new-back', 'transitioned') = 'disconnected->pending'
  and (select status = 'connected' from app.slack_channels where id = pg_temp.tid(60))
  and (select status = 'pending' and invite_state = 'declined'
       from app.slack_channels where id = pg_temp.du('st-replace', 'slack_channel_id')),
  'a connected probe keeps the one installation; a healthy check with a remote team returns a joined channel to connected, and one without returns an unjoined channel to pending');

-- The worker learns from an invitation that the bot is no longer in the channel.
set local role provena_worker;
insert into tr select 'ms-not-in', pg_catalog.jsonb_build_object('outcome', r.outcome)
  from private.settle_slack_channel_member_invite(pg_temp.du('st-replace', 'slack_channel_id'),
    array['U0CLIENT5'], 'failed', 'not_in_channel', pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ms-not-in', 'outcome') = 'settled'
  and (select status = 'disconnected' and health_reason = 'bot_removed'
       from app.slack_channels where id = pg_temp.du('st-replace', 'slack_channel_id'))
  and exists(select 1 from app.operator_tasks where status = 'open' and type = 'slack_channel_unhealthy'
       and dedupe_key = 'slack_channel_unhealthy:' || pg_temp.dv('st-replace', 'slack_channel_id')),
  'an invitation refused because the bot is gone disconnects the channel and raises its task');

-- ---------------------------------------------------------------------------
-- Webhook claims are scoped to a provider
-- ---------------------------------------------------------------------------

insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(70), 'instantly', 'global', 'global', 'Synthetic sending',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,created_by_member_id)
values(pg_temp.tid(71),pg_temp.tid(20),pg_temp.tid(31),'slack-webhook.example.test','ready',pg_temp.tid(11));
insert into app.sending_inboxes(id,company_id,sending_domain_id,local_part,email,first_name,last_name,title,provider_connection_id)
values(pg_temp.tid(72),pg_temp.tid(20),pg_temp.tid(71),'sender','sender@slack-webhook.example.test','Synthetic','Sender','Recruiter',pg_temp.tid(70));
create temporary table tpub(public_id uuid) on commit drop;
grant select on tpub to provena_worker;
insert into tpub select public_id from app.provider_connections where id = pg_temp.tid(70);
set local role provena_worker;
insert into tr select 'wh-instantly', to_jsonb(r) from private.accept_webhook_event(
  'instantly', (select public_id from tpub),
  'reply_received', pg_catalog.jsonb_build_object('event_type','reply_received',
    'email_account','sender@slack-webhook.example.test','timestamp',now()::text), pg_catalog.repeat('b', 64),
  'instantly:synthetic:1', now(), now(), pg_temp.tid(900)) as r;
set local role provena_web;
insert into tr select 'wh-slack', to_jsonb(r) from private.accept_slack_event(
  'message:message_changed', 'Ev0LATE001',
  '{"type": "event_callback", "event": {"type": "message", "subtype": "message_changed", "channel": "C0EXTERN1"}}'::jsonb,
  pg_catalog.repeat('c', 64), now(), pg_temp.tid(900)) as r;
insert into tr select 'wh-slack-internal', to_jsonb(r) from private.accept_slack_event(
  'message', 'Ev0LATE002',
  '{"type": "event_callback", "event": {"type": "message", "channel": "C0INTERNAL1", "text": "Interested reply"}}'::jsonb,
  pg_catalog.repeat('d', 64), now(), pg_temp.tid(900)) as r;
insert into tr select 'wh-slack-no-channel', to_jsonb(r) from private.accept_slack_event(
  'message:bot_message', 'Ev0LATE003', '{"type": "event_callback", "event": {"type": "message"}}'::jsonb,
  pg_catalog.repeat('e', 64), now(), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'claim-instantly', coalesce(pg_catalog.jsonb_agg(r.provider || ':' || r.webhook_inbox_id::text), '[]'::jsonb)
  from private.claim_webhook_deliveries('worker-1', 10, 300, pg_temp.tid(8001), now()) as r;
insert into tr select 'claim-slack', coalesce(pg_catalog.jsonb_agg(r.provider || ':' || r.webhook_inbox_id::text
    order by r.webhook_inbox_id::text), '[]'::jsonb)
  from private.claim_webhook_deliveries('slack', 'worker-2', 10, 300, pg_temp.tid(8002), now()) as r;
insert into tr select 'claim-slack-again', coalesce(pg_catalog.jsonb_agg(r.webhook_inbox_id), '[]'::jsonb)
  from private.claim_webhook_deliveries('slack', 'worker-2', 10, 300, pg_temp.tid(8003), now()) as r;
set local role provena_migrator;
select throws_ok(
  $$select * from private.claim_webhook_deliveries('heyreach', 'worker-1', 10, 300, '17000000-0000-4000-8000-000000008001', now())$$,
  '22023', null, 'a webhook claim names one of the two providers with an intake');
select ok(
  pg_temp.dv('wh-instantly', 'outcome') = 'accepted' and pg_temp.dv('wh-slack', 'outcome') = 'accepted'
  and pg_temp.d('claim-instantly') = pg_catalog.jsonb_build_array('instantly:' || pg_temp.dv('wh-instantly', 'webhook_inbox_id'))
  and pg_temp.d('claim-slack') = (select pg_catalog.jsonb_agg(value order by value) from pg_catalog.unnest(array[
    'slack:' || pg_temp.dv('ev-early', 'webhook_inbox_id'), 'slack:' || pg_temp.dv('wh-slack', 'webhook_inbox_id')]) as value)
  and pg_temp.d('claim-slack-again') = '[]'::jsonb,
  'the Instantly claim never returns a Slack delivery and the Slack claim never returns an Instantly one');
select ok(
  pg_temp.dv('wh-slack-internal', 'outcome') = 'not_client_channel'
  and pg_temp.dv('wh-slack-internal', 'webhook_inbox_id') is null
  and pg_temp.dv('wh-slack-internal', 'outbox_event_id') is null
  and pg_temp.dv('wh-slack-no-channel', 'outcome') = 'not_client_channel'
  and (select pg_catalog.count(*) = 2 from app.webhook_inbox where provider = 'slack'),
  'a message outside every client channel, or naming none, is refused and stores nothing');

select throws_ok(
  $$update app.slack_channels set status = 'disconnected' where id = '17000000-0000-4000-8000-000000000060'$$,
  '23514', null, 'a channel cannot be disconnected without a reason');
select throws_ok(
  pg_catalog.format($$insert into app.slack_channels(company_id, slack_installation_id, channel_id, remote_team_ids_json)
    values (%L, %L, 'C0SECOND1', '[]')$$, pg_temp.tid(22), pg_temp.du('probe-connected', 'installation_id')),
  '23505', null, 'a Company cannot hold two live channels');
select throws_ok(
  pg_catalog.format($$insert into app.slack_channel_requests(company_id, requested_name, invite_email,
    requested_by_member_id, idempotency_key, correlation_id, status)
    values (%L, 'ok-name', 'x@example.test', %L, %L, %L, 'created')$$,
    pg_temp.tid(22), pg_temp.tid(11), pg_temp.tid(5900), pg_temp.tid(900)),
  '23514', null, 'a created request must name its channel');
select throws_ok(
  $$select private.raise_slack_operator_task('provider_failure', 'x:1', 'slack_channel', '17000000-0000-4000-8000-000000000060', 'x', '17000000-0000-4000-8000-000000000022', null, null, null)$$,
  '22023', null, 'the Slack task writer accepts only the two Slack types');

select * from finish();
rollback;
