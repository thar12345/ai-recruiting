-- SND-11/M12: authenticated webhook intake — accept, dedupe, claim, finalize.
-- Synthetic fixtures only. No provider is contacted, nothing sends, and no
-- webhook subscription exists.
--
-- One assertion per statement, deliberately: a set-returning assertion counts
-- once to the runner and N times to a call-counting shim, and this suite's
-- declared plan must not depend on which rule the reader applies.
--
-- A declared plan rather than no_plan(). A suite that raises mid-way stops
-- producing results, and only a declared plan makes the missing ones visible:
-- with no_plan() the count is emitted by finish(), which a raise never reaches.
begin;
select plan(105);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.wh(n integer) returns uuid language sql immutable as $fn$
  select ('48000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.wh(1));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Revision and compatibility floor
-- ---------------------------------------------------------------------------

select ok(
  exists(
    select 1 from app.schema_revisions
    where revision = '20260908050000'
      and minimum_runtime_revision = '20260908022000'),
  'M12 advances MAX and carries the highest floor already applied, because stored floors may not step backwards');

-- Scoped to M12's own row on purpose. The ledger-wide monotonicity assertion
-- belongs to suite 01; repeating it here would make this suite fail for a
-- predecessor's recorded floor rather than for anything M12 did.
select ok(
  (select revision.minimum_runtime_revision from app.schema_revisions as revision
   where revision.revision = '20260908050000')
  >= (select pg_catalog.max(revision.minimum_runtime_revision)
      from app.schema_revisions as revision
      where revision.revision < '20260908050000'),
  'M12 records a floor no lower than any already applied before it');

-- ---------------------------------------------------------------------------
-- Ownership, row-level security and grants
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_class
   where oid in ('app.sending_observations'::regclass,
     'app.enrollment_conversations'::regclass,
     'app.reply_classification_handoffs'::regclass)
     and relrowsecurity),
  3,
  'all three new tables enable row level security');

select is(
  (select pg_catalog.count(distinct relowner)::integer from pg_catalog.pg_class
   where oid in ('app.sending_observations'::regclass,
     'app.enrollment_conversations'::regclass,
     'app.reply_classification_handoffs'::regclass)
     and relowner = 'provena_migrator'::regrole),
  1,
  'all three new tables keep the non-login migration owner');

-- Deliberately not scoped to "today". M13 owns the Member-facing reads over
-- this state, and the repository's rule is that a runtime role reaches a table
-- through a protected function rather than a grant — so this assertion must
-- still hold once M13 lands. If it ever fails, the answer is a `private.load_*`
-- function, not a wider grant.
select ok(
  not exists(
    select 1
    from pg_catalog.unnest(array['app.sending_observations', 'app.enrollment_conversations',
      'app.reply_classification_handoffs']) as target(name)
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'provena_web', 'provena_worker']) as caller(name)
    where pg_catalog.has_table_privilege(caller.name, target.name, 'SELECT')
      or pg_catalog.has_table_privilege(caller.name, target.name, 'INSERT')
      or pg_catalog.has_table_privilege(caller.name, target.name, 'UPDATE')
      or pg_catalog.has_table_privilege(caller.name, target.name, 'DELETE')),
  'no runtime role reads or writes the new tables directly');

select is(
  (select pg_catalog.count(*)::integer
   from pg_catalog.unnest(array['app.sending_observations', 'app.enrollment_conversations',
     'app.reply_classification_handoffs']) as target(name)
   where pg_catalog.has_table_privilege('provena_backup', target.name, 'SELECT')),
  3,
  'backup reads all three for classification, and nothing else does');

select ok(
  not exists(
    select 1
    from pg_catalog.unnest(array['app.sending_observations', 'app.enrollment_conversations',
      'app.reply_classification_handoffs']) as target(name)
    where pg_catalog.has_table_privilege('provena_backup', target.name, 'INSERT')
      or pg_catalog.has_table_privilege('provena_backup', target.name, 'UPDATE')
      or pg_catalog.has_table_privilege('provena_backup', target.name, 'DELETE')),
  'backup reads and never writes');

select ok(
  pg_catalog.has_function_privilege('provena_worker', 'private.' || signature, 'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_web', 'private.' || signature, 'EXECUTE')
    and not pg_catalog.has_function_privilege('authenticated', 'private.' || signature, 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'private.' || signature, 'EXECUTE'),
  'worker-only exact signature ' || signature)
  from pg_catalog.unnest(array[
    'has_instantly_webhook_connection(uuid)',
    'accept_webhook_event(text,uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid)',
    'claim_webhook_deliveries(text,integer,integer,uuid,timestamptz)',
    'redact_expired_webhook_payloads(integer,timestamptz)',
    'finalize_webhook_delivery(uuid,uuid,text,timestamptz)',
    'record_webhook_failure(uuid,uuid,text,boolean,timestamptz,timestamptz)',
    'find_enrollment_for_webhook(uuid,text,text,uuid)',
    'record_sending_observation(uuid,text,text,uuid,text,text,timestamptz,timestamptz,text,uuid,text,uuid,integer,text,text,text,uuid,text,text,text,boolean,text,text,boolean)',
    'mark_sending_observation_applied(uuid,timestamptz)',
    'ensure_enrollment_conversation(uuid,uuid)',
    'bind_sending_conversation_thread(uuid,text,uuid)',
    'record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)',
    'record_send_confirmed(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)',
    'record_sequence_completed(uuid,uuid,timestamptz,uuid)',
    'load_send_confirmation_snapshot(uuid)',
    'load_sequence_completion_snapshot(uuid)',
    'record_hard_bounce(uuid,uuid)',
    'record_spam_complaint(uuid,uuid)',
    'record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)',
    'record_stop_echo(uuid,uuid)',
    'settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz)',
    'acknowledge_reply_handoff(uuid,integer,timestamptz)',
    'claim_sending_resource_cursor(uuid,text,text,integer,timestamptz)',
    'settle_sending_resource_cursor(uuid,text,jsonb,timestamptz,text,timestamptz)'
  ]) as s(signature);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_worker', 'private.lock_sequence_membership_channel(uuid,text)', 'EXECUTE')
  and not pg_catalog.has_function_privilege(
    'provena_web', 'private.lock_sequence_membership_channel(uuid,text)', 'EXECUTE')
  and pg_catalog.strpos(pg_catalog.obj_description(
      'private.lock_sequence_membership_channel(uuid,text)'::regprocedure, 'pg_proc'),
    'future SND-16 reassignment writer') > 0,
  'the exported lock helper documents the mandatory future SND-16 protocol but grants no reassignment command');

select ok(
  not pg_catalog.has_function_privilege('provena_web', 'private.protect_sending_observation()', 'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_worker', 'private.protect_sending_observation()', 'EXECUTE')
    and not pg_catalog.has_function_privilege('authenticated', 'private.protect_sending_observation()', 'EXECUTE'),
  'the immutability trigger function stays ungranted to every runtime role');

-- ---------------------------------------------------------------------------
-- The connection's public routing segment
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.wh(11), pg_temp.wh(1), 'intake-cpl@example.test', 'Intake synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
  values (pg_temp.wh(20), 'Intake synthetic Company', 'webhook-intake-test', 'UTC', pg_temp.wh(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, created_by_member_id)
  values
  (pg_temp.wh(30), 'instantly', 'global', 'global', 'Synthetic sending', 'connected', now(), '{}', '{}', null),
  (pg_temp.wh(31), 'instantly', 'workspace', 'revoked-workspace', 'Synthetic revoked', 'disconnected', now(), '{}', '{}', pg_temp.wh(11)),
  (pg_temp.wh(33), 'instantly', 'workspace', 'malformed-workspace', 'Malformed workspace proof', 'connected', now(), '{}', '{}', pg_temp.wh(11));
create function pg_temp.known_mailbox(connection_id uuid, n integer) returns void language plpgsql as $fn$
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
  values (pg_temp.wh(1000+n), pg_temp.wh(20), 'Intake mailbox ' || n, 'active', 'UTC', pg_temp.wh(11));
  insert into app.sending_domains(id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
  values (pg_temp.wh(2000+n), pg_temp.wh(20), pg_temp.wh(1000+n), 'intake-' || n || '.example.test', pg_temp.wh(11), connection_id);
  insert into app.sending_inboxes(id, sending_domain_id, company_id, local_part, email, first_name, last_name, title, provider_connection_id)
  values (pg_temp.wh(3000+n), pg_temp.wh(2000+n), pg_temp.wh(20), 'sender', 'sender@intake-' || n || '.example.test', 'Synthetic', 'Sender', 'Recruiter', connection_id);
end $fn$;
select pg_temp.known_mailbox(pg_temp.wh(30), 30);

update app.provider_connections
set status = 'revoked', revoked_at = now() where id = pg_temp.wh(31);

-- The worker cannot read app.provider_connections, which is the point: the
-- route resolves the segment through the command, not by querying the table.
-- Reading the segments here as the migrator keeps the fixture honest about that.
create temporary table wh_conn(label text primary key, public_id uuid) on commit drop;
insert into wh_conn
select 'live', public_id from app.provider_connections where id = pg_temp.wh(30);
insert into wh_conn
select 'revoked', public_id from app.provider_connections where id = pg_temp.wh(31);
insert into wh_conn
select 'malformed', public_id from app.provider_connections where id = pg_temp.wh(33);
grant select on wh_conn to provena_web, provena_worker;

select ok(
  (select public_id from app.provider_connections where id = pg_temp.wh(30)) is not null
    and (select public_id from app.provider_connections where id = pg_temp.wh(30))
      <> (select public_id from app.provider_connections where id = pg_temp.wh(31)),
  'every connection is given its own routing segment without one being supplied');

select throws_ok(
  pg_catalog.format(
    'update app.provider_connections set public_id = %L where id = %L',
    (select public_id from app.provider_connections where id = pg_temp.wh(31)),
    pg_temp.wh(30)),
  '23505',
  null,
  'two connections cannot share a routing segment');

select isnt(
  (select public_id::text from app.provider_connections where id = pg_temp.wh(30)),
  pg_temp.wh(30)::text,
  'the routing segment is not the connection id, so the path leaks no internal identifier');

set local role provena_worker;
select ok(private.has_instantly_webhook_connection(
  (select public_id from wh_conn where label = 'live')),
  'the worker resolves a live route through the protected function');
select ok(not private.has_instantly_webhook_connection(
  (select public_id from wh_conn where label = 'revoked')),
  'the protected route lookup hides a revoked connection exactly like an unknown one');
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Accept
-- ---------------------------------------------------------------------------

create temporary table wh_result(label text primary key, outcome text,
  inbox_id uuid, outbox_id uuid) on commit drop;
grant select, insert on wh_result to provena_web, provena_worker;

set local role provena_worker;

insert into wh_result
select 'first', accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from private.accept_webhook_event(
  'instantly',
  (select public_id from wh_conn where label = 'live'),
  'email_sent',
  '{"timestamp":"2026-09-10T12:00:00Z","email_account":"sender@intake-30.example.test","event_type":"email_sent","campaign_id":"c-1","lead_email":"lead@example.test","workspace":"workspace-48"}'::jsonb,
  pg_temp.sha('payload-one'),
  pg_temp.sha('delivery-one'),
  now() - interval '10 minutes',
  now() - interval '10 minutes',
  '48000000-0000-4000-8000-000000000900') as accepted;
insert into wh_result
select 'malformed-workspace', accepted.outcome, accepted.webhook_inbox_id,
  accepted.outbox_event_id
from private.accept_webhook_event(
  'instantly',
  (select public_id from wh_conn where label = 'malformed'),
  'future_provider_event',
  '{"event_type":"future_provider_event","workspace":42}'::jsonb,
  pg_temp.sha('malformed-workspace-payload'),
  pg_temp.sha('malformed-workspace-delivery'),
  now(), now(),
  '48000000-0000-4000-8000-000000000902') as accepted;

set local role provena_migrator;

select is((select outcome from wh_result where label = 'first'), 'accepted',
  'an authenticated delivery for a live connection is accepted');

select is(
  (select config_json ->> 'workspace_id' from app.provider_connections where id = pg_temp.wh(30)),
  'workspace-48',
  'the first authenticated callback persists its non-secret workspace identity on the existing connection');

select is((select outcome from wh_result where label = 'malformed-workspace'), 'ignored',
  'an authenticated unknown event without known mailbox identity is ignored before retention');
select is(
  (select config_json ->> 'workspace_id' from app.provider_connections where id = pg_temp.wh(33)),
  null,
  'a malformed non-string workspace can never poison the latched connection identity');

delete from app.outbox_events
where aggregate_id = (select inbox_id from wh_result where label = 'malformed-workspace');
update app.webhook_dedupe_keys set latest_webhook_inbox_id = null
where provider_connection_id = pg_temp.wh(33);
delete from app.webhook_inbox where provider_connection_id = pg_temp.wh(33);
delete from app.webhook_dedupe_keys where provider_connection_id = pg_temp.wh(33);
delete from app.provider_connections where id = pg_temp.wh(33);

select is(
  (select pg_catalog.count(*)::integer from app.webhook_inbox
   where id = (select inbox_id from wh_result where label = 'first')
     and status = 'pending' and outcome_code is null
     and payload_json ? 'lead_email'),
  1,
  'accept stores the delivery pending, with its payload, and names no outcome yet');

select is(
  (select pg_catalog.count(*)::integer from app.outbox_events
   where id = (select outbox_id from wh_result where label = 'first')
     and event_type = 'provena/webhook.process.requested.v1'
     and aggregate_type = 'webhook_inbox'),
  1,
  'accept appends exactly one processing wake for the delivery');

select is(
  (select payload_json - 'providerConnectionId' from app.outbox_events
   where id = (select outbox_id from wh_result where label = 'first')),
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'correlationId', pg_temp.wh(900)::text,
    'causationId', null,
    'outboxEventId', (select outbox_id from wh_result where label = 'first')::text,
    'companyId', null,
    'roleId', null,
    'candidacyId', null,
    'recordId', (select inbox_id from wh_result where label = 'first')::text),
  'the envelope carries identifiers only, and no aggregate is guessed before a match');

select is(
  (select payload_json ->> 'providerConnectionId' from app.outbox_events
   where id = (select outbox_id from wh_result where label = 'first')),
  pg_temp.wh(30)::text,
  'the envelope routes by connection, which is the only scope known at accept');

select ok(
  not exists(
    select 1 from app.outbox_events
    where id = (select outbox_id from wh_result where label = 'first')
      and payload_json::text like '%lead@example.test%'),
  'no address reaches the event, which carries identifiers rather than content');

-- Retention. Asserted against the supplied receipt time rather than now(), so a
-- suite run at any clock still pins the two windows.
select is(
  (select (retention_expires_at - received_at)::text from app.webhook_inbox
   where id = (select inbox_id from wh_result where label = 'first')),
  '30 days',
  'the delivery payload is retained thirty days from its own receipt');

select is(
  (select (key_row.expires_at - inbox.received_at)::text
   from app.webhook_dedupe_keys as key_row
   inner join app.webhook_inbox as inbox on inbox.webhook_dedupe_key_id = key_row.id
   where inbox.id = (select inbox_id from wh_result where label = 'first')),
  '7 days',
  'the dedupe identity expires after seven days, above the provider''s three-day retention');

select ok(
  (select retention_expires_at from app.webhook_inbox
   where id = (select inbox_id from wh_result where label = 'first'))
  > (select key_row.expires_at from app.webhook_dedupe_keys as key_row
     inner join app.webhook_inbox as inbox on inbox.webhook_dedupe_key_id = key_row.id
     where inbox.id = (select inbox_id from wh_result where label = 'first')),
  'disposable transport identity expires before the payload it guarded');

-- ---------------------------------------------------------------------------
-- Dedupe is content identity, not transport metadata
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into wh_result
select 'replay', accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from private.accept_webhook_event(
  'instantly',
  (select public_id from wh_conn where label = 'live'),
  'email_sent',
  '{"timestamp":"2026-09-10T12:00:00Z","email_account":"sender@intake-30.example.test","event_type":"email_sent","campaign_id":"c-1","lead_email":"lead@example.test","workspace":"workspace-48"}'::jsonb,
  pg_temp.sha('payload-one'),
  pg_temp.sha('delivery-one'),
  -- A different receipt time and a different correlation id: the transport
  -- metadata moved, the content did not.
  now(),
  now(),
  '48000000-0000-4000-8000-000000000901') as accepted;
set local role provena_migrator;

select is((select outcome from wh_result where label = 'replay'), 'duplicate',
  'a redelivery differing only in transport metadata is a duplicate');

select is(
  (select inbox_id from wh_result where label = 'replay'),
  (select inbox_id from wh_result where label = 'first'),
  'the duplicate answers with the delivery already stored');

select is(
  (select pg_catalog.count(*)::integer from app.webhook_inbox
   where provider_connection_id = pg_temp.wh(30)),
  1,
  'a redelivery stores no second copy of the delivery');

select is(
  (select pg_catalog.count(*)::integer from app.outbox_events
   where event_type = 'provena/webhook.process.requested.v1'),
  1,
  'a redelivery wakes no second processing attempt');

select is((select outbox_id from wh_result where label = 'replay'), null,
  'the duplicate reports no new wake, so a caller cannot mistake it for fresh work');

-- The replay window really expires. Use an isolated connection so this proof
-- cannot perturb the claim/finalization counts below.
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, created_by_member_id)
values (pg_temp.wh(32), 'instantly', 'workspace', 'expiry-proof', 'Expiry proof',
  'connected', now(), '{}', '{}', pg_temp.wh(11));
select pg_temp.known_mailbox(pg_temp.wh(32), 32);
insert into wh_conn
select 'expiry', public_id from app.provider_connections where id = pg_temp.wh(32);

set local role provena_worker;
insert into wh_result
select 'expiry-first', accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from private.accept_webhook_event(
  'instantly', (select public_id from wh_conn where label = 'expiry'), 'email_sent',
  '{"timestamp":"2026-09-10T12:00:00Z","email_account":"sender@intake-32.example.test","event_type":"email_sent","workspace":"workspace-expiry"}'::jsonb,
  pg_temp.sha('expiry-payload'), pg_temp.sha('expiry-delivery'), now(),
  now(), pg_temp.wh(920)) as accepted;
set local role provena_migrator;

select is((select outcome from wh_result where label = 'expiry-first'), 'accepted',
  'the isolated replay-window fixture is accepted');

update app.webhook_dedupe_keys
set created_at = now() - interval '8 days',
    expires_at = now() - interval '1 day'
where provider_connection_id = pg_temp.wh(32);

set local role provena_worker;
insert into wh_result
select 'expiry-reuse', accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from private.accept_webhook_event(
  'instantly', (select public_id from wh_conn where label = 'expiry'), 'email_sent',
  '{"timestamp":"2026-09-10T12:00:00Z","email_account":"sender@intake-32.example.test","event_type":"email_sent","workspace":"workspace-expiry"}'::jsonb,
  pg_temp.sha('expiry-payload'), pg_temp.sha('expiry-delivery'), now(), now(), pg_temp.wh(921)) as accepted;
set local role provena_migrator;

select is((select outcome from wh_result where label = 'expiry-reuse'), 'accepted',
  'identical content is accepted again after its seven-day dedupe window');
select isnt(
  (select inbox_id from wh_result where label = 'expiry-reuse'),
  (select inbox_id from wh_result where label = 'expiry-first'),
  'expiry creates a fresh inbox delivery rather than returning the old one');

delete from app.outbox_events where aggregate_id in (
  select inbox_id from wh_result where label in ('expiry-first', 'expiry-reuse'));
update app.webhook_dedupe_keys set latest_webhook_inbox_id = null
where provider_connection_id = pg_temp.wh(32);
delete from app.webhook_inbox where provider_connection_id = pg_temp.wh(32);
delete from app.webhook_dedupe_keys where provider_connection_id = pg_temp.wh(32);
delete from app.sending_inboxes where id = pg_temp.wh(3032);
delete from app.sending_domains where id = pg_temp.wh(2032);
delete from app.roles where id = pg_temp.wh(1032);
delete from app.provider_connections where id = pg_temp.wh(32);

-- The control for the three assertions above: different content under the same
-- transport must NOT collapse, or "duplicate" would mean nothing.
set local role provena_worker;
insert into wh_result
select 'distinct', accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from private.accept_webhook_event(
  'instantly',
  (select public_id from wh_conn where label = 'live'),
  'email_bounced',
  '{"timestamp":"2026-09-10T12:00:00Z","email_account":"sender@intake-30.example.test","event_type":"email_bounced","campaign_id":"c-1","lead_email":"lead@example.test"}'::jsonb,
  pg_temp.sha('payload-two'),
  pg_temp.sha('delivery-two'),
  now(), now(),
  '48000000-0000-4000-8000-000000000902') as accepted;
set local role provena_migrator;

select is((select outcome from wh_result where label = 'distinct'), 'accepted',
  'a different fact under the same connection is not swallowed as a duplicate');

select is(
  (select pg_catalog.count(*)::integer from app.webhook_inbox
   where provider_connection_id = pg_temp.wh(30)),
  2,
  'the distinct delivery is stored beside the first');

-- ---------------------------------------------------------------------------
-- Accept refuses what it cannot place
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into wh_result
select 'unknown', accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from private.accept_webhook_event(
  'instantly', '48000000-0000-4000-8000-0000000000ff'::uuid, 'email_sent',
  '{}'::jsonb, pg_temp.sha('payload-three'), pg_temp.sha('delivery-three'),
  now(), now(), '48000000-0000-4000-8000-000000000903') as accepted;

insert into wh_result
select 'revoked', accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from private.accept_webhook_event(
  'instantly',
  (select public_id from wh_conn where label = 'revoked'),
  'email_sent', '{}'::jsonb, pg_temp.sha('payload-four'), pg_temp.sha('delivery-four'),
  now(), now(), '48000000-0000-4000-8000-000000000904') as accepted;

insert into wh_result
select 'wrongprovider', accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from private.accept_webhook_event(
  'heyreach',
  (select public_id from wh_conn where label = 'live'),
  'email_sent', '{}'::jsonb, pg_temp.sha('payload-five'), pg_temp.sha('delivery-five'),
  now(), now(), '48000000-0000-4000-8000-000000000905') as accepted;
set local role provena_migrator;

select is((select outcome from wh_result where label = 'unknown'), 'connection_not_found',
  'an unknown routing segment is refused');

select is((select outcome from wh_result where label = 'revoked'), 'connection_not_found',
  'a revoked connection is refused, and is answered exactly as an unknown one is');

select is((select outcome from wh_result where label = 'wrongprovider'), 'connection_not_found',
  'a segment belonging to another provider is refused');

select is(
  (select pg_catalog.count(*)::integer from app.webhook_inbox),
  2,
  'no refused delivery reaches durable storage');

select is(
  (select pg_catalog.count(*)::integer from app.webhook_dedupe_keys),
  2,
  'a refused delivery claims no dedupe identity, so a later valid one is not swallowed');

-- ---------------------------------------------------------------------------
-- Claim: bound, lease and fencing
-- ---------------------------------------------------------------------------

create temporary table wh_claim(label text primary key, claimed integer) on commit drop;
grant select, insert on wh_claim to provena_web, provena_worker;

-- Three more pending deliveries, so the batch bound can be exceeded rather than
-- only approached. A bound tested below the bound is not tested.
set local role provena_worker;
insert into wh_result
select 'bulk' || n, accepted.outcome, accepted.webhook_inbox_id, accepted.outbox_event_id
from pg_catalog.generate_series(1, 3) as n
cross join lateral private.accept_webhook_event(
  'instantly',
  (select public_id from wh_conn where label = 'live'),
  'email_sent',
  pg_catalog.jsonb_build_object('event_type', 'email_sent', 'campaign_id', 'c-' || n,
    'email_account', 'sender@intake-30.example.test', 'timestamp', '2026-09-10T12:00:00Z'),
  pg_temp.sha('bulk-payload-' || n), pg_temp.sha('bulk-delivery-' || n),
  now(), now(), '48000000-0000-4000-8000-000000000906') as accepted;
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.webhook_inbox where status = 'pending'),
  5,
  'five deliveries are pending, which is more than the batch about to be claimed');

set local role provena_worker;
insert into wh_claim
select 'bounded', pg_catalog.count(*)::integer
from private.claim_webhook_deliveries(
  'worker-a', 4, 60, '48000000-0000-4000-8000-000000000a01', now());
set local role provena_migrator;

select is((select claimed from wh_claim where label = 'bounded'), 4,
  'a batch of four claims exactly four of the five pending deliveries');

select is(
  (select pg_catalog.count(*)::integer from app.webhook_inbox where status = 'pending'),
  1,
  'the fifth delivery is left for the next pass rather than claimed over the bound');

select is(
  (select pg_catalog.count(distinct attempt_count)::integer from app.webhook_inbox
   where status = 'processing'),
  1,
  'every claimed delivery counted the same single attempt');

select is(
  (select pg_catalog.min(attempt_count)::integer from app.webhook_inbox where status = 'processing'),
  1,
  'claiming counts the attempt, so an unbounded retry loop is visible in the row');

select ok(
  (select pg_catalog.bool_and(lease_expires_at > now()) from app.webhook_inbox
   where status = 'processing'),
  'each claimed delivery holds a lease into the future');

-- A second worker must not take work the first still holds.
set local role provena_worker;
insert into wh_claim
select 'contended', pg_catalog.count(*)::integer
from private.claim_webhook_deliveries(
  'worker-b', 4, 60, '48000000-0000-4000-8000-000000000a02', now());
set local role provena_migrator;

select is((select claimed from wh_claim where label = 'contended'), 1,
  'a second worker takes only the delivery the first left, never a leased one');

-- Recovery. The processor's one-minute scan exists to re-drive a crashed claim,
-- and this is the database half of that: an expired lease is reclaimable.
update app.webhook_inbox
set lease_expires_at = now() - interval '1 minute'
where claim_token = pg_temp.wh(2561);

update app.webhook_inbox
set lease_expires_at = now() - interval '1 minute', next_attempt_at = now() - interval '1 minute'
where claimed_by = 'worker-a';

set local role provena_worker;
insert into wh_claim
select 'recovered', pg_catalog.count(*)::integer
from private.claim_webhook_deliveries(
  'worker-c', 10, 60, '48000000-0000-4000-8000-000000000a03', now());
set local role provena_migrator;

select is((select claimed from wh_claim where label = 'recovered'), 4,
  'an expired lease is reclaimable, so a crashed worker cannot hold work for ever');

select is(
  (select pg_catalog.count(*)::integer from app.webhook_inbox
   where claimed_by = 'worker-c' and attempt_count = 2),
  4,
  'a reclaim counts a second attempt rather than resetting the budget');

-- ---------------------------------------------------------------------------
-- Finalize: token fencing and the outcome vocabulary
-- ---------------------------------------------------------------------------

-- The worker cannot read app.webhook_inbox, so the deliveries these calls act
-- on are chosen here, as the migrator, and handed over by id. That is also how
-- the processor works: it receives ids from claim and never queries the table.
create temporary table wh_pick(label text primary key, inbox_id uuid) on commit drop;
insert into wh_pick
select 'held' || row_number() over (order by inbox.id), inbox.id
from app.webhook_inbox as inbox where inbox.claimed_by = 'worker-c';
insert into wh_pick
select 'other', inbox.id from app.webhook_inbox as inbox where inbox.claimed_by = 'worker-b';
grant select on wh_pick to provena_web, provena_worker;

create temporary table wh_final(label text primary key, outcome text) on commit drop;
grant select, insert on wh_final to provena_web, provena_worker;

set local role provena_worker;
insert into wh_final
select 'stale', settled.outcome
from private.finalize_webhook_delivery(
  (select inbox_id from wh_pick where label = 'held1'),
  '48000000-0000-4000-8000-000000000a01',
  'applied', now()) as settled;
set local role provena_migrator;

select is((select outcome from wh_final where label = 'stale'), 'claim_lost',
  'a worker whose lease was reclaimed cannot finalize the delivery it lost');

select is(
  (select status::text from app.webhook_inbox
   where id = (select inbox_id from wh_pick where label = 'held1')),
  'processing',
  'the refused finalization left the delivery exactly as the current holder had it');

set local role provena_worker;
insert into wh_final
select 'applied', settled.outcome
from private.finalize_webhook_delivery(
  (select inbox_id from wh_pick where label = 'held1'),
  '48000000-0000-4000-8000-000000000a03',
  'applied', now()) as settled;
set local role provena_migrator;

select is((select outcome from wh_final where label = 'applied'), 'finalized',
  'the current claim holder finalizes the delivery');

select is(
  (select status::text || ':' || outcome_code from app.webhook_inbox
   where id = (select inbox_id from wh_pick where label = 'held1')),
  'succeeded:applied',
  'a delivery that changed state records why it succeeded');

select ok(
  (select claim_token is null and lease_expires_at is null and processed_at is not null
   from app.webhook_inbox where id = (select inbox_id from wh_pick where label = 'held1')),
  'finalizing releases the claim and records when it was processed');

-- The three non-applying outcomes are distinct values rather than one bucket.
set local role provena_worker;
insert into wh_final
select 'informational', settled.outcome
from private.finalize_webhook_delivery(
  (select inbox_id from wh_pick where label = 'held2'),
  '48000000-0000-4000-8000-000000000a03', 'informational', now()) as settled;
insert into wh_final
select 'unknown', settled.outcome
from private.finalize_webhook_delivery(
  (select inbox_id from wh_pick where label = 'held3'),
  '48000000-0000-4000-8000-000000000a03', 'unknown_event', now()) as settled;
insert into wh_final
select 'unmatched', settled.outcome
from private.finalize_webhook_delivery(
  (select inbox_id from wh_pick where label = 'held4'),
  '48000000-0000-4000-8000-000000000a03', 'unmatched', now()) as settled;
insert into wh_final
select 'bogus', settled.outcome
from private.finalize_webhook_delivery(
  (select inbox_id from wh_pick where label = 'other'),
  '48000000-0000-4000-8000-000000000a02', 'made_up', now()) as settled;
set local role provena_migrator;

select is(
  (select pg_catalog.string_agg(outcome_code, ',' order by outcome_code)
   from app.webhook_inbox where status = 'succeeded'),
  'applied,informational,unknown_event,unmatched',
  'the four success outcomes stay four distinct values rather than collapsing');

select is((select outcome from wh_final where label = 'bogus'), 'invalid_outcome',
  'an outcome outside the vocabulary is refused');

select is(
  (select pg_catalog.count(*)::integer from app.webhook_inbox where status = 'succeeded'),
  4,
  'the refused outcome finalized nothing, even holding the right claim token');

select is(
  (select status::text from app.webhook_inbox
   where id = (select inbox_id from wh_pick where label = 'other')),
  'processing',
  'the delivery whose outcome was refused is still held, not lost');

select throws_ok(
  pg_catalog.format(
    'update app.webhook_inbox set outcome_code = ''applied'' where id = %L',
    (select inbox_id from wh_pick where label = 'other')),
  '23514',
  null,
  'a delivery that has not succeeded cannot claim a success outcome, whatever writes to it');

select throws_ok(
  'update app.webhook_inbox set outcome_code = null where status = ''succeeded''',
  '23514',
  null,
  'a succeeded delivery cannot lose the outcome that explains it');

-- ---------------------------------------------------------------------------
-- Failure: retryable and terminal stay distinct from a success
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into wh_final
select 'retry', failed.outcome
from private.record_webhook_failure(
  (select inbox_id from wh_pick where label = 'other'),
  '48000000-0000-4000-8000-000000000a02',
  'webhook_handler_failed', false, now() + interval '5 seconds', now()) as failed;
set local role provena_migrator;

select is((select outcome from wh_final where label = 'retry'), 'recorded',
  'a retryable failure is recorded');

select is(
  (select status::text from app.webhook_inbox where last_error_code = 'webhook_handler_failed'),
  'pending',
  'a retryable failure returns the delivery to the queue rather than ending it');

select ok(
  (select next_attempt_at > now() and outcome_code is null and claim_token is null
   from app.webhook_inbox where last_error_code = 'webhook_handler_failed'),
  'the retry is scheduled forward, holds no claim, and names no success outcome');

-- A stale token cannot record a failure either, and the delivery keeps the
-- cause the real holder recorded.
set local role provena_worker;
insert into wh_final
select 'failstale', failed.outcome
from private.record_webhook_failure(
  (select inbox_id from wh_pick where label = 'other'),
  '48000000-0000-4000-8000-000000000a01',
  'webhook_wrong_cause', false, now(), now()) as failed;
set local role provena_migrator;

select is((select outcome from wh_final where label = 'failstale'), 'claim_lost',
  'recording a failure is fenced on the claim token exactly as finalizing is');

select is(
  (select last_error_code from app.webhook_inbox
   where id = (select inbox_id from wh_pick where label = 'other')),
  'webhook_handler_failed',
  'the refused failure did not overwrite the recorded cause');

-- The same delivery, claimed again and failed permanently this time.
set local role provena_worker;
insert into wh_claim
select 'fordeadletter', pg_catalog.count(*)::integer
from private.claim_webhook_deliveries(
  'worker-e', 1, 60, '48000000-0000-4000-8000-000000000a05',
  now() + interval '1 minute');
insert into wh_final
select 'deadletter', failed.outcome
from private.record_webhook_failure(
  (select inbox_id from wh_pick where label = 'other'),
  '48000000-0000-4000-8000-000000000a05',
  'webhook_payload_invalid', true, null, now()) as failed;
set local role provena_migrator;

select is((select claimed from wh_claim where label = 'fordeadletter'), 1,
  'the retried delivery becomes claimable again once its next attempt is due');

select is((select outcome from wh_final where label = 'deadletter'), 'recorded',
  'a permanent failure is recorded');

select is(
  (select status::text from app.webhook_inbox
   where id = (select inbox_id from wh_pick where label = 'other')),
  'dead_lettered',
  'an invalid known payload ends as dead-lettered rather than retried for ever');

select ok(
  (select outcome_code is null from app.webhook_inbox
   where id = (select inbox_id from wh_pick where label = 'other')),
  'a dead-lettered delivery names no success outcome, so it can never read as handled');

select ok(
  (select payload_json is not null and payload_json <> '{}'::jsonb
   from app.webhook_inbox where id = (select inbox_id from wh_pick where label = 'other')),
  'a dead-lettered delivery keeps its payload, which is the only copy that exists');

update app.webhook_inbox
set received_at = now() - interval '31 days',
    retention_expires_at = now() - interval '1 day'
where id = (select inbox_id from wh_pick where label = 'other');
set local role provena_worker;
insert into wh_claim
select 'redacted', redacted_count
from private.redact_expired_webhook_payloads(1, now());
insert into wh_claim
select 'redacted-replay', redacted_count
from private.redact_expired_webhook_payloads(1, now());
set local role provena_migrator;

select is((select claimed from wh_claim where label = 'redacted'), 1,
  'the retention command redacts at most its requested batch');
select is(
  (select payload_json from app.webhook_inbox where id = (select inbox_id from wh_pick where label = 'other')),
  '{"redacted":true}'::jsonb,
  'expired raw callback content is replaced with a content-free marker');
select ok(
  (select payload_redacted_at is not null and status = 'dead_lettered'
   from app.webhook_inbox where id = (select inbox_id from wh_pick where label = 'other')),
  'redaction preserves terminal state and records when content was removed');
select is((select claimed from wh_claim where label = 'redacted-replay'), 0,
  'a redaction replay is a no-op rather than rewriting retained evidence');

select is(
  (select pg_catalog.count(distinct status)::integer from app.webhook_inbox),
  2,
  'the statuses in play are exactly the two terminal ones, so nothing is left mid-flight');

-- ---------------------------------------------------------------------------
-- The operator task subject
-- ---------------------------------------------------------------------------

select ok(
  exists(
    select 1 from pg_catalog.pg_attribute
    where attrelid = 'app.operator_tasks'::regclass
      and attname = 'webhook_inbox_id' and not attisdropped),
  'an operator task can name the delivery it could not place');

select throws_ok(
  'insert into app.operator_tasks(type, status, dedupe_key, webhook_inbox_id)
   values (''sending_attention'', ''open'', ''48-orphan'',
     ''48000000-0000-4000-8000-0000000000fe'')',
  '23503',
  null,
  'a task cannot name a delivery that does not exist');

-- The two assertions above both passed while nothing could write the column:
-- `raise_operator_task` validated `p_subject_id` and then discarded it. So the
-- writer is asserted through the command rather than through a direct insert,
-- which is the only form that would have failed before.
set local role provena_worker;
insert into wh_final
select 'unmatchedtask',
  private.raise_operator_task(
    'sending_attention',
    'webhook_unmatched:' || (select inbox_id from wh_pick where label = 'held4'),
    'webhook_inbox',
    (select inbox_id from wh_pick where label = 'held4'),
    'webhook_identity_unmatched')::text;
insert into wh_final
select 'otherdomaintask',
  private.raise_operator_task(
    'provider_failure', '48-other-subject', 'sending_domain',
    '48000000-0000-4000-8000-000000000030', 'provider_unavailable')::text;
set local role provena_migrator;

select is(
  (select webhook_inbox_id from app.operator_tasks
   where id = (select outcome from wh_final where label = 'unmatchedtask')::uuid),
  (select inbox_id from wh_pick where label = 'held4'),
  'a task raised for a webhook subject records the delivery it could not place');

select is(
  (select webhook_inbox_id from app.operator_tasks
   where id = (select outcome from wh_final where label = 'otherdomaintask')::uuid),
  null,
  'a task raised for any other subject records no delivery, so existing callers are unchanged');

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker', 'private.raise_operator_task(text,text,text,uuid,text)', 'EXECUTE')
  and not pg_catalog.has_function_privilege(
    'provena_web', 'private.raise_operator_task(text,text,text,uuid,text)', 'EXECUTE')
  and not pg_catalog.has_function_privilege(
    'authenticated', 'private.raise_operator_task(text,text,text,uuid,text)', 'EXECUTE'),
  'replacing the task writer preserved its grants rather than re-deriving them');

select * from finish();
rollback;
