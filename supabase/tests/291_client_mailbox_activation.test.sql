-- Synthetic historical owners exercise durable ambiguity holds without provider calls.
begin;
select no_plan();
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('27900000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'hold-cpl-one@example.test', 'Activation synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'hold-cpl-two@example.test', 'Activation second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'hold-cpl-revoked@example.test', 'Activation revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Activation Company A', 'client-activation-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'Activation Company B', 'client-activation-company-b', 'UTC', pg_temp.tid(11));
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
create function pg_temp.slot(p_slot integer, p_company uuid, p_person_slot integer default null,
  p_enrol boolean default true)
returns void language plpgsql as $fn$
declare
  person uuid := pg_temp.tid(9000 + coalesce(p_person_slot, p_slot));
  email text := 'lead.u' || coalesce(p_person_slot, p_slot) || '@example.test';
  local_part text := 'linker' || p_slot;
  domain_name text := 'client-activation-' || p_slot || '.example.test';
  rid uuid := pg_temp.tid(p_slot * 1000 + 1);
  cid uuid := pg_temp.tid(p_slot * 1000 + 2);
  vid uuid := pg_temp.tid(p_slot * 1000 + 3);
  bid uuid := pg_temp.tid(p_slot * 1000 + 4);
  mid uuid := pg_temp.tid(p_slot * 1000 + 5);
  did uuid := pg_temp.tid(p_slot * 1000 + 6);
  iid uuid := pg_temp.tid(p_slot * 1000 + 7);
  pcid uuid := pg_temp.tid(p_slot * 1000 + 8);
  eid uuid := pg_temp.tid(p_slot * 1000 + 9);
  ctid uuid := pg_temp.tid(coalesce(p_person_slot, p_slot) * 1000 + 10);
  pmid uuid := pg_temp.tid(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Activation fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.tid(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.tid(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid, client_reviewed_version_id=vid, client_reviewed_by_member_id=pg_temp.tid(11),client_reviewed_at=now() where id = cid;

  if p_person_slot is null then
    insert into app.people(id, full_name, first_name) values (person, 'Activation person ' || p_slot, 'Synthetic');
    insert into app.contact_methods(
      id, person_id, classification, value, normalized_value, verification_status,
      verified_at, first_seen_at, last_seen_at)
      values (ctid, person, 'personal', email, private.normalize_email(email),
        'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');
  end if;

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, person, 'system', null, null, null, null,
    'triage_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.tid(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);
  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.tid(11), 'client-activation-fixture-' || p_slot,
      now() - interval '2 hours', private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.tid(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id, origin, client_connection_status,
    warmup_enabled,warmup_status,health_status,last_health_sync_at,slow_ramp_enabled,provider_reported_daily_cap)
    values (iid, null, p_company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.tid(30),'client_connected','connected',
      false,'ready','healthy',now(),false,75);
  insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
    values(iid,p_company,rid,pg_temp.tid(11));

  insert into ts values (p_slot, p_company, rid, cid, vid, mid, candidacy, person,
    case when p_enrol then eid end, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

select pg_temp.slot(1,pg_temp.tid(20),null,false);
select pg_temp.slot(2,pg_temp.tid(20),null,false);
\ir fixtures/sending-mailbox-identity.psql

select ok(private.sending_inbox_is_usable(pg_temp.tid(1007),now()),'fresh connected mailbox is usable without warmup');
savepoint client_identity_gate;
update app.sending_inboxes set identity_observation_status='pending',identity_verified_revision=null where id=pg_temp.tid(1007);
select ok(not private.sending_inbox_is_usable(pg_temp.tid(1007),now()),'client connections cannot use provisioned evidence compatibility to bypass identity');
rollback to client_identity_gate;
select is((select warmup_started_at from app.sending_inboxes where id=pg_temp.tid(1007)),null::timestamptz,'no warmup clock is manufactured');
select ok(private.sending_inbox_is_assigned_to_role(pg_temp.tid(1007),pg_temp.tid(1001)),'active assignment admits current Role');
select ok(not private.sending_inbox_is_assigned_to_role(pg_temp.tid(1007),pg_temp.tid(2001)),'another Role cannot use the mailbox');
select ok(not private.sending_inbox_is_usable(pg_temp.tid(1007),now()+interval '30 minutes 0.001 seconds'),'stale health blocks positive sends');
select ok(private.sending_inbox_is_usable(pg_temp.tid(1007),now()+interval '30 minutes'),'exact health age boundary is usable');
select ok(private.sending_inbox_is_usable(pg_temp.tid(1007),now()-interval '1 minute'),'one minute clock skew is tolerated');
select ok(not private.sending_inbox_is_usable(pg_temp.tid(1007),now()-interval '1 minute 0.001 seconds'),'larger future observation skew fails closed');
update app.sending_inboxes set client_connection_status='disconnecting' where id=pg_temp.tid(1007);
select ok(not private.sending_inbox_is_usable(pg_temp.tid(1007),now()),'disconnect intent immediately blocks positive sends');
update app.sending_inboxes set client_connection_status='connected',slow_ramp_enabled=true where id=pg_temp.tid(1007);
select ok(not private.sending_inbox_is_usable(pg_temp.tid(1007),now()),'enabled or indeterminate ramp blocks sends');
update app.sending_inboxes set slow_ramp_enabled=false,provider_reported_daily_cap=null where id=pg_temp.tid(1007);
select ok(not private.sending_inbox_is_usable(pg_temp.tid(1007),now()),'missing provider capacity blocks sends');
update app.sending_inboxes set provider_reported_daily_cap=75 where id=pg_temp.tid(1007);

set local role provena_web;
select is((select inbox_client_connection_status from private.load_role_sending_inboxes_for_activation(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(1001))),'connected','Member projection includes connection lifecycle');
select is((select count(*) from private.load_role_sending_inboxes_for_activation(pg_temp.tid(13),pg_temp.tid(3),pg_temp.tid(1001))),0::bigint,'revoked Member cannot read connected inbox');
create temporary table launched as select * from private.launch_campaign(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(1002),null,pg_temp.tid(80));
select is((select outcome from launched),'launched','domain-less client mailbox launches reviewed campaign');
select is((select effective_daily_cap::integer from launched),75,'client launch exposes 75 cap');
select is((select provider_campaign_count from launched),1,'launch persists exactly one provider intent');
reset role;
set local role provena_migrator;
select is((select count(*) from app.provider_campaigns where sending_inbox_id=pg_temp.tid(1007)),1::bigint,'provider campaign links the real connected mailbox');
update app.client_mailbox_assignments set ended_at=now() where sending_inbox_id=pg_temp.tid(1007) and ended_at is null;
select ok(not private.sending_inbox_is_assigned_to_role(pg_temp.tid(1007),pg_temp.tid(1001)),'ending assignment immediately closes new-outreach ownership');
select is(private.triage_reply_mailbox_refusal(pg_temp.tid(1007),pg_temp.tid(30)),null::text,'historical human reply does not require a current assignment');
select lives_ok($$update app.provider_campaigns set desired_state='inactive' where sending_inbox_id=pg_temp.tid(1007)$$,'existing campaign retains historical mailbox for cleanup');
select throws_ok($$insert into app.provider_campaigns(campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id) values(pg_temp.tid(2002),pg_temp.tid(2001),pg_temp.tid(20),pg_temp.tid(1007),pg_temp.tid(30))$$,'23514','Provider campaign mailbox belongs to a different Role.','new campaign cannot claim unassigned mailbox');
select is(private.sending_inbox_current_role(pg_temp.tid(1007)),null::uuid,'unassigned receiving mailbox has no invented Role');

select ok(has_function_privilege('provena_web','private.load_role_sending_inboxes_for_activation(uuid,uuid,uuid)','execute'),'web can read activation projection');
select ok(not has_function_privilege('provena_worker','private.load_role_sending_inboxes_for_activation(uuid,uuid,uuid)','execute'),'worker cannot call Member reader');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','provena_web','provena_worker','provena_backup','provena_release_operator']) as r(name) where has_function_privilege(r.name,'private.sending_inbox_is_usable(uuid,timestamptz)','execute') or has_function_privilege(r.name,'private.sending_inbox_is_assigned_to_role(uuid,uuid)','execute') or has_function_privilege(r.name,'private.sending_inbox_current_role(uuid)','execute')),'internal availability helpers have no runtime grants');
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261117030957'),'20261117030957','activation declares its runtime floor');
update app.sending_inboxes set last_health_sync_at=null where id=pg_temp.tid(2007);
set local role provena_worker;
select is((select count(*) from private.list_client_mailboxes_needing_initial_sync(10)),1::bigint,'initial sync picks only unobserved connected client mailbox');
select throws_ok($$select * from private.list_client_mailboxes_needing_initial_sync(11)$$,'22023','Provider sync batch size must be between 1 and 10.','initial sync bound cannot expand to production-wide batches');
reset role;
select * from finish();
rollback;
