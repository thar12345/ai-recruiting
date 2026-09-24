-- Mixed Sending/Triage admissions use real protected operands. No HTTP.
-- Fixture roots follow suite144; ambiguity age simulates elapsed time. Every
-- role grant and fixture row is confined to this rolled-back transaction.
begin;
select plan(41);
grant provena_web,provena_worker to postgres with inherit false,set true;
set local time zone 'UTC';
create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
 select ('96000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
 select pg_catalog.encode(pg_catalog.sha256(seed::bytea),'hex');
$fn$;
insert into auth.users(id) values(pg_temp.tid(1)),(pg_temp.tid(2)),(pg_temp.tid(3));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'reply-cpl-one@example.test', 'Reply synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'reply-cpl-two@example.test', 'Reply second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'reply-cpl-revoked@example.test', 'Reply revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id, primary_domain) values
  (pg_temp.tid(20), 'Reply Company A', 'triage-reply-company-a', 'UTC', pg_temp.tid(11), 'reply-company.example');
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(30), 'instantly', 'global', 'global', 'Synthetic sending',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));

create temporary table ts(
  slot integer primary key, company_id uuid, role_id uuid, campaign_id uuid, version_id uuid,
  membership_id uuid, candidacy_id uuid, person_id uuid, enrollment_id uuid,
  inbox_id uuid, provider_campaign_id uuid, lead_email text, mailbox_address text)
  on commit drop;
grant select on ts to provena_web, provena_worker;
create temporary table tm(label text primary key, message_id uuid not null) on commit drop;
grant select, insert on tm to provena_web, provena_worker;
create temporary table tk(label text primary key, id uuid, n bigint) on commit drop;
grant select, insert, update on tk to provena_web, provena_worker;
create temporary table tr(label text primary key, doc jsonb) on commit drop;
grant select, insert on tr to provena_web, provena_worker;

create function pg_temp.m(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select message_id from tm where label = p_label); end $fn$;
create function pg_temp.k(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select id from tk where label = p_label); end $fn$;
create function pg_temp.kn(p_label text) returns bigint language plpgsql stable as $fn$
begin return (select n from tk where label = p_label); end $fn$;
create function pg_temp.d(p_label text) returns jsonb language plpgsql stable as $fn$
begin return (select doc from tr where label = p_label); end $fn$;
create function pg_temp.dv(p_label text, p_key text) returns text language plpgsql stable as $fn$
begin return (select doc ->> p_key from tr where label = p_label); end $fn$;
create function pg_temp.du(p_label text, p_key text) returns uuid language plpgsql stable as $fn$
begin return (select (doc ->> p_key)::uuid from tr where label = p_label); end $fn$;
create function pg_temp.keep(p_label text, p_id uuid, p_n bigint) returns void
language plpgsql as $fn$
begin
  insert into tk(label, id, n) values (p_label, p_id, p_n)
  on conflict (label) do update set id = excluded.id, n = excluded.n;
end $fn$;
create function pg_temp.conv(p_message uuid) returns uuid language plpgsql stable as $fn$
begin return (select conversation_id from app.messages where id = p_message); end $fn$;
create function pg_temp.keep_thread(p_label text, p_conversation uuid) returns void
language plpgsql as $fn$
begin
  perform pg_temp.keep(p_label, conversation.id, conversation.triage_lock_version)
  from app.conversations as conversation where conversation.id = p_conversation;
end $fn$;
create function pg_temp.s(p_slot integer, p_column text) returns uuid language plpgsql stable as $fn$
declare found_value uuid;
begin
  execute pg_catalog.format('select %I from ts where slot = $1', p_column) into found_value using p_slot;
  return found_value;
end $fn$;
create function pg_temp.send(p_slot integer) returns app.triage_reply_sends language plpgsql stable as $fn$
begin
  return (select send_row from app.triage_reply_sends as send_row
    where send_row.candidacy_id = pg_temp.s(p_slot, 'candidacy_id')
    order by send_row.created_at desc, send_row.id desc limit 1);
end $fn$;
create function pg_temp.slot(p_slot integer) returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.tid(20);
  person uuid := pg_temp.tid(9000 + p_slot);
  email text := 'lead.r' || p_slot || '@example.test';
  local_part text := 'replier' || p_slot;
  domain_name text := 'triage-reply-' || p_slot || '.example.test';
  rid uuid := pg_temp.tid(p_slot * 1000 + 1);
  cid uuid := pg_temp.tid(p_slot * 1000 + 2);
  vid uuid := pg_temp.tid(p_slot * 1000 + 3);
  bid uuid := pg_temp.tid(p_slot * 1000 + 4);
  mid uuid := pg_temp.tid(p_slot * 1000 + 5);
  did uuid := pg_temp.tid(p_slot * 1000 + 6);
  iid uuid := pg_temp.tid(p_slot * 1000 + 7);
  pcid uuid := pg_temp.tid(p_slot * 1000 + 8);
  eid uuid := pg_temp.tid(p_slot * 1000 + 9);
  ctid uuid := pg_temp.tid(p_slot * 1000 + 10);
  pmid uuid := pg_temp.tid(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id, scheduling_url)
    values (rid, company, 'Reply fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11),
      'https://calendar.example/reply-' || p_slot);
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, company, rid, pg_temp.tid(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, company, 1, 1, pg_temp.tid(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (person, 'Reply person ' || p_slot);
  insert into app.contact_methods(
    id, person_id, classification, value, normalized_value, verification_status,
    verified_at, first_seen_at, last_seen_at)
    values (ctid, person, 'personal', email, private.normalize_email(email),
      'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, person, 'system', null, null, null, null,
    'triage_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.tid(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);
  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.tid(11), 'triage-reply-fixture-' || p_slot,
      now() - interval '2 hours', private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.tid(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, status, created_by_member_id, provider_connection_id)
    values (did, company, rid, domain_name, 'ready', pg_temp.tid(11), pg_temp.tid(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic' || p_slot, 'Head of Talent', pg_temp.tid(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.tid(30), 'campaign', 'provider_campaign', pcid,
      'triage-reply-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, company, iid, pg_temp.tid(30), pmid);
  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, person, 'email', ctid, 'active',
      pg_temp.tid(30), company, iid, now() - interval '90 minutes',
      'triage-reply-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into ts values (p_slot, company, rid, cid, vid, mid, candidacy, person, eid, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

create function pg_temp.reply(p_slot integer, p_key text, p_body text, p_at timestamptz)
returns void language plpgsql as $fn$
declare
  s ts;
  observation uuid;
  recorded record;
begin
  select * into s from ts where slot = p_slot;
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'reply-msg-' || p_key,
    p_at, null, pg_temp.sha('reply-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'triage-reply-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'reply-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'reply-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

-- Sending's send confirmation: the first step's outbound message on the thread.
create function pg_temp.outbound(p_slot integer, p_label text) returns void language plpgsql as $fn$
begin
  insert into app.messages(
    id, conversation_id, company_id, role_id, candidacy_id, person_id, channel, direction,
    sender_actor_kind, sender_sending_inbox_id, sender_provider_connection_id, subject,
    body_text, provider_connection_id, delivery_status, occurred_at)
  select pg_temp.tid(700 + p_slot), pg_temp.conv(pg_temp.m(p_label)), slot.company_id, slot.role_id,
    slot.candidacy_id, slot.person_id, 'email', 'outbound', 'provider', slot.inbox_id, pg_temp.tid(30),
    'Synthetic subject', 'Synthetic outreach body.', pg_temp.tid(30), 'delivered', now() - interval '1 day'
  from ts as slot where slot.slot = p_slot;
end
$fn$;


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

select pg_temp.slot(1);
\ir fixtures/sending-mailbox-identity.psql

set constraints all immediate;
set constraints all deferred;
set local role provena_worker;
select pg_temp.reply(1,'r1','Synthetic reply.',now()-interval '3 hours');
set local role provena_migrator;
select pg_temp.outbound(1,'r1');
update app.conversations set external_thread_id='budget-thread' where id=pg_temp.conv(pg_temp.m('r1'));
select pg_temp.keep_thread('c1',pg_temp.conv(pg_temp.m('r1')));
set local role provena_web;
insert into tr select 'request',to_jsonb(r) from private.request_triage_reply_send(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),pg_temp.kn('c1'),pg_temp.tid(6100),pg_temp.tid(900),
 'Synthetic answer.',null,true) r;
set local role provena_worker;
insert into tr select 'claim',to_jsonb(r) from private.claim_triage_reply_send(pg_temp.du('request','send_id')) r;
insert into tr select 'settle',to_jsonb(r) from private.settle_triage_reply_send(
 pg_temp.du('request','send_id'),pg_temp.du('claim','claim_token'),'ambiguous','provider_timeout') r;
set local role provena_migrator;
update app.triage_reply_sends set ambiguous_at=clock_timestamp()-interval '6 minutes'
 where id=pg_temp.du('request','send_id');
insert into app.integration_sync_cursors(id,provider_connection_id,resource_type,cursor_json,watermark_at,lease_owner,lease_expires_at)
values(pg_temp.tid(40),pg_temp.tid(30),
 private.sending_history_resource_key(pg_temp.tid(30),'outbound',pg_temp.tid(41)::text,'sender@example.test'),
 jsonb_build_object('schemaVersion',2,'kind','outbound','mailboxEmail','sender@example.test',
 'providerCampaignId',pg_temp.tid(41)::text,'cursor','page-7','previousCursors','[]'::jsonb,
 'scanLowerBound','2026-09-01T00:00:00Z','scanUpperBound','2026-09-02T00:00:00Z','retryAt',null),
 '2026-09-01T00:00:00Z',pg_temp.tid(42)::text,clock_timestamp()+interval '4 minutes');
create temporary table baseline on commit drop as
 select cursor_json,watermark_at from app.integration_sync_cursors where id=pg_temp.tid(40);
-- A duration, not a deadline: the database derives the instant it judges.
create function pg_temp.admit_triage() returns text language sql volatile as $fn$
 select outcome from private.admit_triage_reply_history_read(pg_temp.du('request','send_id'),
 'replier1@triage-reply-1.example.test','budget-thread',60000);
$fn$;
create function pg_temp.admit_sending() returns text language plpgsql volatile as $fn$
begin
 return (select outcome from private.admit_sending_history_email_read(pg_temp.tid(40),pg_temp.tid(42)::text));
end $fn$;
-- A loop, not a lateral over generate_series: twenty admissions inside one
-- outer statement share that statement's snapshot of the ledger and each
-- appends to the same stale array, which reads as a window that never fills.
-- Each loop iteration is its own statement, as each page read is in a run.
create function pg_temp.front_load_sending(p_count integer) returns integer
language plpgsql volatile as $fn$
declare admitted integer:=0; i integer;
begin
 for i in 1..p_count loop
  if pg_temp.admit_sending()='admitted' then admitted:=admitted+1; end if;
 end loop;
 return admitted;
end $fn$;
create function pg_temp.admit_mixed(n integer) returns text language plpgsql volatile as $fn$
begin
 if n%2=0 then return pg_temp.admit_triage(); end if;
 return (select outcome from private.admit_sending_history_email_read(pg_temp.tid(40),pg_temp.tid(42)::text));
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
set local role provena_migrator;

select is(pg_temp.dv('request','outcome'),'queued','fixture has protected durable reply intent');
select is(pg_temp.dv('claim','outcome'),'claimed','fixture was claimed by the protected worker');
select is((select status from app.triage_reply_sends where id=pg_temp.du('request','send_id')),'ambiguous','fixture is an ambiguous send, not a new send claim');
select ok(has_function_privilege('provena_worker','private.admit_triage_reply_history_read(uuid,text,text,integer)','execute'),'worker can admit scoped reads');
select ok(has_function_privilege('provena_worker','private.record_triage_reply_history_cooldown(uuid,timestamptz)','execute'),'worker can record a scoped cooldown');
select ok(not exists(select 1 from unnest(array['provena_web','anon','authenticated','provena_backup']) r
 cross join unnest(array['private.admit_triage_reply_history_read(uuid,text,text,integer)',
 'private.record_triage_reply_history_cooldown(uuid,timestamptz)']) f where has_function_privilege(r,f,'execute')),'non-worker roles cannot call either wrapper');
-- A worker wall clock cannot judge a deadline the database compares against
-- its own; the signature that took one is gone, not merely unused.
select is((select pg_catalog.array_agg(pg_catalog.format_type(p.proargtypes[3],null) order by 1)
 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 where n.nspname='private' and p.proname='admit_triage_reply_history_read'),
 array['integer'],'the admission takes a budget alone; the deadline signature is retired, not overloaded');
select ok(not exists(select 1 from unnest(array['provena_worker','provena_web','anon','authenticated','provena_backup']) r
 cross join unnest(array['private.lock_sending_email_endpoint_budget(uuid)',
 'private.sending_email_endpoint_cooldown(uuid)','private.sending_email_endpoint_cooldown_horizon()',
 'private.admit_sending_email_endpoint_read_internal(uuid,timestamptz)']) f
 where has_function_privilege(r,f,'execute')),'connection-only helpers stay owner-only');
set local role provena_worker;
select is((select count(*)::integer from generate_series(1,20) n
 cross join lateral (select pg_temp.admit_mixed(n) outcome) a
 where outcome='admitted'),20,'mixed consumers spend twenty slots in one window');
select is(pg_temp.admit_triage(),'deferred','Triage cannot spend a twenty-first slot');
-- Alternating admissions cannot see front-loading. Sending's three resources
-- run first in a reconcile run, so the ledger alone leaves Triage nothing: the
-- reservation the worker holds back is what keeps this lane alive.
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json='{"schemaVersion":1,"admittedAt":[]}'
 where resource_type='sending_email_endpoint_budget_v1' and provider_connection_id=pg_temp.tid(30);
set local role provena_worker;
select is(pg_temp.front_load_sending(20),20,'Sending alone can front-load the whole window');
select is(pg_temp.admit_triage(),'deferred','a front-loaded window leaves Triage nothing');
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json='{"schemaVersion":1,"admittedAt":[]}'
 where resource_type='sending_email_endpoint_budget_v1' and provider_connection_id=pg_temp.tid(30);
set local role provena_worker;
select is((select count(*)::integer from generate_series(1,20) n
 cross join lateral (select pg_temp.admit_mixed(n) outcome) a
 where outcome='admitted'),20,'the window refills once the alternating ledger is cleared');
select is(pg_temp.admit_sending(),'deferred','Sending cannot spend a twenty-first slot either');
set local role provena_migrator;
select is((select jsonb_array_length(cursor_json->'admittedAt') from app.integration_sync_cursors
 where provider_connection_id=pg_temp.tid(30) and resource_type='sending_email_endpoint_budget_v1'),20,'shared ledger has exactly twenty entries');
select ok((select c.cursor_json=b.cursor_json and c.watermark_at=b.watermark_at
 from app.integration_sync_cursors c cross join baseline b where c.id=pg_temp.tid(40)),'admission never advances or rewrites Sending page progress');
select is((select reconcile_pass_count::integer from app.triage_reply_sends where id=pg_temp.du('request','send_id')),0,'admission never counts an unmatched Triage pass');
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json='{"schemaVersion":1,"admittedAt":[]}'
 where resource_type='sending_email_endpoint_budget_v1' and provider_connection_id=pg_temp.tid(30);
set local role provena_worker;
select is((select outcome from private.admit_triage_reply_history_read(pg_temp.du('request','send_id'),
 'other@example.test','budget-thread',60000)),'unavailable','another mailbox cannot borrow a send');
select is((select outcome from private.admit_triage_reply_history_read(pg_temp.du('request','send_id'),
 'replier1@triage-reply-1.example.test','wrong-thread',60000)),'unavailable','another thread cannot borrow a send');
select throws_ok(format('select * from private.admit_triage_reply_history_read(%L::uuid,%L,%L,0)',
 pg_temp.du('request','send_id'),'replier1@triage-reply-1.example.test','budget-thread'),
 '22023','Triage history admission input is invalid.','an unusable budget refuses before reserving');
select is((select outcome from private.admit_triage_reply_history_read(pg_temp.tid(999),
 'replier1@triage-reply-1.example.test','budget-thread',60000)),'unavailable','missing send cannot admit');
set local role provena_migrator;
select is((select jsonb_array_length(cursor_json->'admittedAt') from app.integration_sync_cursors
 where provider_connection_id=pg_temp.tid(30) and resource_type='sending_email_endpoint_budget_v1'),0,'denied scope and an unusable budget spend no slots');
set local role provena_worker;
-- Real quota limiters answer `Retry-After: 2592000`. Nothing clears this row on
-- a committed page, so guidance past the horizon is bounded on the way in.
select lives_ok(format('select private.record_triage_reply_history_cooldown(%L::uuid,clock_timestamp()+interval ''2 days'')',
 pg_temp.du('request','send_id')),'Triage persists long Retry-After guidance');
select is(pg_temp.admit_sending(),'deferred','Triage cooldown blocks Sending');
select ok((select retry_at>clock_timestamp() and retry_at<=clock_timestamp()+interval '1 hour'
 from private.admit_triage_reply_history_read(
 pg_temp.du('request','send_id'),'replier1@triage-reply-1.example.test','budget-thread',60000)),
 'Triage cooldown also blocks Triage, bounded at the one-hour horizon');
select private.record_triage_reply_history_cooldown(pg_temp.du('request','send_id'),clock_timestamp()+interval '1 minute');
set local role provena_migrator;
select ok((select (cursor_json->>'retryAt')::timestamptz from app.integration_sync_cursors where provider_connection_id=pg_temp.tid(30) and resource_type='sending_email_endpoint_cooldown_v1')>clock_timestamp()+interval '55 minutes','a later shorter Retry-After cannot shorten the shared cooldown');
set local role provena_migrator;
delete from app.integration_sync_cursors where resource_type='sending_email_endpoint_cooldown_v1' and provider_connection_id=pg_temp.tid(30);
update app.integration_sync_cursors set cursor_json=jsonb_set(cursor_json,'{retryAt}',to_jsonb(clock_timestamp()+interval '2 hours')) where id=pg_temp.tid(40);
set local role provena_worker;
select is(pg_temp.admit_triage(),'deferred','legacy Sending per-page cooldown blocks Triage too');
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json=jsonb_set(cursor_json,'{retryAt}','null') where id=pg_temp.tid(40);
update app.integration_sync_cursors set cursor_json='{"schemaVersion":1,"admittedAt":["today"]}'
 where resource_type='sending_email_endpoint_budget_v1' and provider_connection_id=pg_temp.tid(30);
set local role provena_worker;
select throws_ok('select pg_temp.admit_triage()','22023','History admission state is invalid.','malformed ledger cannot be treated as an unused budget');
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json='{"schemaVersion":1,"admittedAt":[]}'
 where resource_type='sending_email_endpoint_budget_v1' and provider_connection_id=pg_temp.tid(30);
insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
 values(pg_temp.tid(30),'sending_email_endpoint_cooldown_v1','{"schemaVersion":1,"retryAt":"today"}');
set local role provena_worker;
select throws_ok('select pg_temp.admit_triage()','22023','History cooldown state is invalid.','malformed shared cooldown blocks Triage');
select throws_ok(format('select * from private.admit_sending_history_email_read(%L::uuid,%L)',pg_temp.tid(40),pg_temp.tid(42)),
 '22023','History cooldown state is invalid.','malformed shared cooldown blocks Sending');
select throws_ok(format('select private.record_triage_reply_history_cooldown(%L::uuid,clock_timestamp()+interval ''1 hour'')',pg_temp.du('request','send_id')),
 '22023','History cooldown state is invalid.','a publisher cannot silently replace corrupted cooldown state');
set local role provena_migrator;
delete from app.integration_sync_cursors where resource_type='sending_email_endpoint_cooldown_v1' and provider_connection_id=pg_temp.tid(30);
update app.integration_sync_cursors set lease_expires_at=clock_timestamp()-interval '1 second' where id=pg_temp.tid(40);
set local role provena_worker;
select is((select outcome from private.admit_sending_history_email_read(pg_temp.tid(40),pg_temp.tid(42)::text)),
 'lease_lost','existing Sending lease fencing remains intact');
select throws_ok(format('select private.record_triage_reply_history_cooldown(%L::uuid,clock_timestamp()+interval ''1 hour'')',pg_temp.tid(999)),
 '22023','Triage history cooldown scope is invalid.','unknown send cannot publish connection-wide cooldown');
set local role provena_migrator;
update app.provider_connections set status='revoked',revoked_at=clock_timestamp() where id=pg_temp.tid(30);
set local role provena_worker;
select throws_ok('select pg_temp.admit_triage()','22023','History admission scope is invalid.','revoked connection cannot admit Triage history');
set local role provena_migrator;
update app.provider_connections set status='connected',revoked_at=null where id=pg_temp.tid(30);
-- Protected negative-evidence settlement, with two independently counted passes.
set local role provena_worker;
select * from private.settle_unmatched_ambiguous_triage_reply_send(pg_temp.du('request','send_id'),pg_temp.tid(80),clock_timestamp());
select * from private.settle_unmatched_ambiguous_triage_reply_send(pg_temp.du('request','send_id'),pg_temp.tid(81),clock_timestamp()+interval '16 minutes');
select is(pg_temp.admit_triage(),'unavailable','settled send cannot admit further history');
select lives_ok(format('select private.record_triage_reply_history_cooldown(%L::uuid,clock_timestamp()+interval ''3 hours'')',pg_temp.du('request','send_id')),
 'an already admitted late429 remains durable after concurrent settlement');
set local role provena_migrator;
select ok((select (cursor_json->>'retryAt')::timestamptz between clock_timestamp()+interval '55 minutes' and clock_timestamp()+interval '1 hour'
 from app.integration_sync_cursors where provider_connection_id=pg_temp.tid(30) and resource_type='sending_email_endpoint_cooldown_v1'),
 'late429 retains exact immutable connection scope, bounded at the horizon');
select is((select status from app.triage_reply_sends where id=pg_temp.du('request','send_id')),'failed','cooldown publication never resurrects a settled send');
select is((select reconcile_pass_count::integer from app.triage_reply_sends where id=pg_temp.du('request','send_id')),2,'cooldown publication never changes counted evidence passes');
select ok(not has_table_privilege('provena_worker','app.integration_sync_cursors','UPDATE'),'worker still has no direct cursor write');
set local role provena_web;
select throws_ok(format('select * from private.admit_triage_reply_history_read(%L::uuid,%L,%L,60000)',
 pg_temp.du('request','send_id'),'replier1@triage-reply-1.example.test','budget-thread'),'42501',null,'web execution is refused');
set local role provena_migrator;
select * from finish();
rollback;
