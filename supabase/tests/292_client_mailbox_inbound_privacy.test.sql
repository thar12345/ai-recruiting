begin;
select plan(45);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('29200000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'unmatched-cpl-one@example.test', 'Privacy synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'unmatched-cpl-two@example.test', 'Privacy second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'unmatched-cpl-revoked@example.test', 'Privacy revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Privacy Company A', 'mailbox-privacy-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'Privacy Company B', 'mailbox-privacy-company-b', 'UTC', pg_temp.tid(11));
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
  p_enrol boolean default true, p_client boolean default false)
returns void language plpgsql as $fn$
declare
  person uuid := pg_temp.tid(9000 + coalesce(p_person_slot, p_slot));
  email text := 'lead.u' || coalesce(p_person_slot, p_slot) || '@example.test';
  local_part text := 'linker' || p_slot;
  domain_name text := 'mailbox-privacy-' || p_slot || '.example.test';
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
    values (rid, p_company, 'Privacy fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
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
  update app.campaigns set current_version_id = vid where id = cid;

  if p_person_slot is null then
    insert into app.people(id, full_name) values (person, 'Privacy person ' || p_slot);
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
    values (bid, cid, vid, pg_temp.tid(11), 'mailbox-privacy-fixture-' || p_slot,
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
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, domain_name, pg_temp.tid(11), pg_temp.tid(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id, origin, warmup_enabled, client_connection_status)
    values (iid, case when p_slot=1 or p_client then null else did end, p_company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.tid(30),
      case when p_slot=1 or p_client then 'client_connected' else 'provisioned' end, not (p_slot=1 or p_client),
      case when p_slot=1 or p_client then 'connected' end);
  if p_slot=1 or p_client then
    insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
    values(iid,p_company,rid,pg_temp.tid(11));
  end if;
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.tid(30), 'campaign', 'provider_campaign', pcid,
      'mailbox-privacy-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.tid(30), pmid);
  if p_enrol then
    insert into app.sequence_enrollments(
      id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
      channel, contact_method_id, status, provider_connection_id, company_id,
      sending_inbox_id, enrolled_at, idempotency_key)
      values (eid, mid, vid, candidacy, person, 'email', ctid, 'active',
        pg_temp.tid(30), p_company, iid, now() - interval '90 minutes',
        'mailbox-privacy-enrollment-' || p_slot);
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(email), person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into ts values (p_slot, p_company, rid, cid, vid, mid, candidacy, person,
    case when p_enrol then eid end, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;


select pg_temp.slot(1, pg_temp.tid(20));
select pg_temp.slot(2, pg_temp.tid(21));
create temporary table privacy_counts as select
  (select count(*) from app.webhook_inbox) as inboxes,
  (select count(*) from app.webhook_dedupe_keys) as dedupe,
  (select count(*) from app.outbox_events) as outbox,
  (select count(*) from app.sending_observations) as observations,
  (select count(*) from app.messages) as messages;

-- The wrapper discovers the public ID only; the runtime still calls the admission door.
grant select on privacy_counts to provena_worker;
create temporary table privacy_connection as select public_id from app.provider_connections where id=pg_temp.tid(30);
grant select on privacy_connection to provena_worker;
create or replace function pg_temp.admit(mailbox text, recipient text, occurred timestamptz, label text)
returns text language sql as $fn$
  select outcome from private.accept_instantly_webhook(
    (select public_id from privacy_connection), 'reply_received',
    pg_catalog.jsonb_build_object('event_type','reply_received','timestamp',occurred,
      'email_account',mailbox,'lead_email',recipient,'email',recipient,
      'reply_text','Synthetic private body','thread_id','existing-untrusted-thread'),
    pg_temp.sha(label),pg_temp.sha(label),now(),now(),pg_temp.tid(900),mailbox,recipient,recipient,occurred);
$fn$;

grant execute on function pg_temp.admit(text,text,timestamptz,text) to provena_worker;

select ok(exists(select 1 from app.schema_revisions where revision='20261115010335'
  and minimum_runtime_revision='20261115010335'),'privacy revision requires its runtime');
select ok(pg_catalog.has_function_privilege('provena_worker',
 'private.accept_instantly_webhook(uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid,text,text,text,timestamptz)','EXECUTE'),
 'worker can admit authenticated webhooks');
select ok(not exists(select 1 from pg_catalog.unnest(array['anon','authenticated','service_role','provena_web','provena_backup']) caller(name)
 where pg_catalog.has_function_privilege(caller.name,
 'private.accept_instantly_webhook(uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid,text,text,text,timestamptz)','EXECUTE')),
 'other runtimes cannot admit webhooks');
select ok(not pg_catalog.has_function_privilege('provena_worker',
 'private.sending_mail_is_in_scope(uuid,text,text,text,timestamptz)','EXECUTE'),'privacy helper is internal');

set local role provena_worker;
select is(pg_temp.admit('linker1@mailbox-privacy-1.example.test','personal@example.test',now(),'personal'),
 'ignored','unrelated client mail is ignored even with a thread hint');
select is(pg_temp.admit('unknown@example.test','lead.u1@example.test',now(),'unknown'),
 'ignored','unknown or wrong-account OAuth mailboxes are ignored');
select is(pg_temp.admit('linker1@mailbox-privacy-1.example.test','lead.u1@example.test',now()-interval '2 hours','before'),
 'ignored','mail before historical recipient ownership is ignored');
select is((select outcome from private.accept_webhook_event('instantly',
 (select public_id from privacy_connection),'reply_received',
 '{"timestamp":"invalid","email_account":"linker1@mailbox-privacy-1.example.test"}',
 pg_temp.sha('invalid'),pg_temp.sha('invalid'),now(),now(),pg_temp.tid(900))),
 'ignored','the legacy door also fails closed for malformed evidence');
select is((select outcome from private.record_sending_observation(pg_temp.tid(30),
 'unattributed_inbound','reconcile',null,'email','private-email',now(),now(),
 pg_temp.sha('private-observation'),null,null,pg_temp.tid(900),null,'guessed-campaign',
 'linker1@mailbox-privacy-1.example.test','personal@example.test',null,
 'private-email','existing-untrusted-thread','Synthetic private body',false,'Private subject','personal@example.test',false)),
 'ignored','direct history observation door cannot persist private mail');
reset role;
set local role provena_migrator;
select is((select count(*) from app.webhook_inbox),(select inboxes from privacy_counts),'ignored mail retains no webhook payload');
select is((select count(*) from app.webhook_dedupe_keys),(select dedupe from privacy_counts),'ignored mail retains no dedupe metadata');
select is((select count(*) from app.outbox_events),(select outbox from privacy_counts),'ignored mail schedules no processing');
select is((select count(*) from app.sending_observations),(select observations from privacy_counts),'ignored history retains no observation or digest');
select is((select count(*) from app.messages),(select messages from privacy_counts),'ignored history retains no message');
set local role provena_worker;
select is(pg_temp.admit(' LINKER1@MAILBOX-PRIVACY-1.EXAMPLE.TEST ',' LEAD.U1@EXAMPLE.TEST ',now(),'legitimate'),
 'accepted','a legitimate historical reply is admitted with normalized addresses');
select is(pg_temp.admit('linker2@mailbox-privacy-2.example.test','unmatched@example.test',now(),'provisioned'),
 'accepted','provisioned inbox unmatched mail remains available for triage');
set local role provena_migrator;
select is((select count(*) from app.webhook_inbox),(select inboxes+2 from privacy_counts),'only admitted payloads are stored');
select is((select count(*) from app.outbox_events),(select outbox+2 from privacy_counts),'only admitted payloads schedule work');
update app.sequence_enrollments set status='completed_no_response',completed_at=now() where id=pg_temp.tid(1009);
insert into app.sequence_enrollments(
 id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,contact_method_id,
 status,provider_connection_id,company_id,sending_inbox_id,enrolled_at,idempotency_key)
select pg_temp.tid(5009),campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,
 contact_method_id,'active',provider_connection_id,company_id,sending_inbox_id,now(),'privacy-second-owner'
from app.sequence_enrollments where id=pg_temp.tid(1009);
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,person_id,
 provider_campaign_id,sequence_enrollment_id,predecessor_ownership_id)
select sending_inbox_id,company_id,normalized_email,person_id,provider_campaign_id,pg_temp.tid(5009),id
from app.sending_address_ownership where sequence_enrollment_id=pg_temp.tid(1009);
select is((select count(*) from private.reply_ownership_candidates(pg_temp.tid(30),
 'linker1@mailbox-privacy-1.example.test','lead.u1@example.test',null)),2::bigint,
 'the fixture has multiple historical owners for one client mailbox and recipient');
update app.client_mailbox_assignments set ended_at=now() where sending_inbox_id=pg_temp.tid(1007);
update app.sending_inboxes set client_connection_status='disconnected' where id=pg_temp.tid(1007);
set local role provena_worker;
select is(pg_temp.admit('linker1@mailbox-privacy-1.example.test','lead.u1@example.test',now(),'late'),
 'accepted','late outreach replies survive role reassignment and disconnect');
select is((select outcome from private.record_sending_observation(pg_temp.tid(30),
 'unattributed_inbound','reconcile',null,'email','legitimate-email',now(),now(),
 pg_temp.sha('legitimate-observation'),null,null,pg_temp.tid(900),null,null,
 'linker1@mailbox-privacy-1.example.test','lead.u1@example.test',null,
 'legitimate-email','thread','Synthetic outreach reply',false,'Role','lead.u1@example.test',false)),
 'attribution_pending','legitimate history is retained without guessing campaign ownership');
set local role provena_migrator;
select is((select count(*) from app.sending_observations),(select observations+1 from privacy_counts),'only the legitimate history observation is retained');
select ok(not private.sending_mail_is_in_scope(pg_temp.tid(31),
 'linker1@mailbox-privacy-1.example.test','lead.u1@example.test','lead.u1@example.test',now()),
 'a different provider connection cannot borrow historical recipients');
select ok(private.sending_mail_is_in_scope(pg_temp.tid(30),
 'linker1@mailbox-privacy-1.example.test',null,'lead.u1@example.test',now()),
 'sender evidence can prove historical recipient scope without a provider lead hint');
insert into app.sending_observations(id,provider_connection_id,provider,kind,source,
 provider_resource_type,provider_resource_id,observed_mailbox_address,observed_lead_email,
 occurred_at,evidence_sha256,reply_content_sha256,application_state,correlation_id)
values(pg_temp.tid(6000),pg_temp.tid(30),'instantly','unattributed_inbound','reconcile',
 'email','legacy-private','linker1@mailbox-privacy-1.example.test','private@example.test',
 now(),pg_temp.sha('legacy-private'),pg_temp.sha('legacy-body'),'pending',pg_temp.tid(900));
set local role provena_worker;
select is((select outcome from private.record_unattributed_inbound(pg_temp.tid(6000),
 'legacy-private','thread','Synthetic private body',false,'Private','private@example.test',
 'linker1@mailbox-privacy-1.example.test',now(),pg_temp.tid(900),false)),
 'observation_mismatch','legacy observations cannot bypass the ownerless writer admission');
select is((select outcome from private.record_reply_content(pg_temp.tid(6000),pg_temp.tid(30),
 'legacy-private','thread','Synthetic private body','Private','private@example.test',
 'linker1@mailbox-privacy-1.example.test',now(),false,pg_temp.tid(900))),
 'observation_mismatch','legacy observations cannot attach private message content');
select is((select outcome from private.record_reply(pg_temp.tid(5009),pg_temp.tid(6000),
 pg_temp.tid(30),pg_temp.tid(1008),'private@example.test','linker1@mailbox-privacy-1.example.test',
 null,'legacy-private','thread','Synthetic private body',false,'Private',now(),false,null,
 pg_temp.tid(900),'private@example.test')),
 'observation_mismatch','a guessed enrollment cannot bypass direct reply admission');
set local role provena_migrator;
select is((select count(*) from app.messages),(select messages from privacy_counts),'legacy writer refusals retain no message');
select is((select count(*) from app.outbox_events),(select outbox+3 from privacy_counts),'legacy writer refusals schedule no classification');
set local role provena_worker;
select is((select outcome from private.accept_webhook_event('instantly',
 (select public_id from privacy_connection),'lead_not_interested',
 pg_catalog.jsonb_build_object('event_type','lead_not_interested','timestamp',now(),
 'campaign_id','mailbox-privacy-campaign-2','lead_email','lead.u2@example.test',
 'reply_text','Never retain this control payload body','arbitrary','Private metadata'),
 pg_temp.sha('control'),pg_temp.sha('control'),now(),now(),pg_temp.tid(900))),
 'accepted','mailbox-less provisioned control uses an exact mapped campaign');
select is((select outcome from private.accept_webhook_event('instantly',
 (select public_id from privacy_connection),'lead_not_interested',
 pg_catalog.jsonb_build_object('event_type','lead_not_interested','timestamp',now(),
 'campaign_id','mailbox-privacy-campaign-1','lead_email','lead.u1@example.test'),
 pg_temp.sha('client-control'),pg_temp.sha('client-control'),now(),now(),pg_temp.tid(900))),
 'ignored','client controls cannot infer a mailbox from a campaign hint');
set local role provena_migrator;
select ok(not exists(select 1 from app.webhook_inbox where event_type='lead_not_interested'
 and provider_connection_id=pg_temp.tid(30) and (payload_json ? 'reply_text' or payload_json ? 'arbitrary')),
 'provisioned control strips message and arbitrary payload fields');
select is((select payload_json ->> 'email_account' from app.webhook_inbox where event_type='lead_not_interested'
 and provider_connection_id=pg_temp.tid(30)),'linker2@mailbox-privacy-2.example.test',
 'control envelope retains only the known provisioned mailbox');
set local role provena_worker;
select is((select outcome from private.recover_outbound_history_send(pg_temp.tid(30),
 'private-outgoing',null,null,'linker1@mailbox-privacy-1.example.test','personal@example.test',
 now(),now(),pg_temp.sha('private-outgoing'),pg_temp.tid(900))),
 'ignored','outbound history drops unrelated client recipient metadata even without a campaign');
set local role provena_migrator;
select is((select count(*) from app.sending_observations where provider_resource_id='private-outgoing'),0::bigint,
 'private outgoing mail creates no sending observation');

select pg_temp.slot(3,pg_temp.tid(20),null,true,true);
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
 values(pg_temp.tid(4001),pg_temp.tid(20),'Reassigned mailbox destination','active','UTC',pg_temp.tid(11));
update app.sequence_enrollments set status='completed_no_response',completed_at=now()
 where id=pg_temp.tid(3009);
create temporary table reassigned_reply_observation(id uuid) on commit drop;
create temporary table reassigned_reply_capture(outcome text,message_id uuid) on commit drop;
grant select,insert on reassigned_reply_observation,reassigned_reply_capture to provena_worker;
set local role provena_web;
select is(private.command_client_mailbox(pg_temp.tid(11),pg_temp.tid(1),
 pg_catalog.jsonb_build_object('action','assign','companyId',pg_temp.tid(20),
  'roleId',pg_temp.tid(4001),'resourceId',pg_temp.tid(3007),'expectedLockVersion',0,
  'idempotencyKey',pg_temp.tid(4100),'correlationId',pg_temp.tid(900),'followupPolicy','finish'))->>'outcome',
 'accepted','the Member command reassigns an existing mailbox before a late reply arrives');
set local role provena_migrator;
select is((select role_id from app.client_mailbox_assignments
 where sending_inbox_id=pg_temp.tid(3007) and ended_at is null),pg_temp.tid(4001),
 'the destination role owns new outreach before reply ingestion');
select ok(exists(select 1 from app.client_mailbox_assignments
 where sending_inbox_id=pg_temp.tid(3007) and role_id=pg_temp.tid(3001) and ended_at is not null),
 'reassignment retains the original role assignment as history');
set local role provena_worker;
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
 'mailbox-privacy-campaign-3','lead.u3@example.test',null,
 'linker3@mailbox-privacy-3.example.test')),'matched',
 'a late reply still matches its sole historical owner after the assignment changes');
select is((select sequence_enrollment_id from private.find_enrollment_for_reply(pg_temp.tid(30),
 'mailbox-privacy-campaign-3','lead.u3@example.test',null,
 'linker3@mailbox-privacy-3.example.test')),pg_temp.tid(3009),
 'reply matching returns the original enrollment instead of the current assigned role');
insert into reassigned_reply_observation
 select observation_id from private.record_sending_observation(pg_temp.tid(30),
  'reply','reconcile',null,'email','reassigned-late-reply',now(),now(),
  pg_temp.sha('reassigned-late-reply'),pg_temp.tid(3009),null,pg_temp.tid(900),
  p_observed_provider_campaign_external_id=>'mailbox-privacy-campaign-3',
  p_observed_mailbox_address=>'linker3@mailbox-privacy-3.example.test',
  p_observed_lead_email=>'lead.u3@example.test',
  p_reply_external_message_id=>'reassigned-late-reply',
  p_reply_body_text=>'Synthetic late reply after mailbox reassignment',
  p_reply_content_unavailable=>false,p_reply_address_differs=>false);
insert into reassigned_reply_capture
 select outcome,message_id from private.record_reply(pg_temp.tid(3009),
  (select id from reassigned_reply_observation),pg_temp.tid(30),pg_temp.tid(3008),
  'lead.u3@example.test','linker3@mailbox-privacy-3.example.test',null,
  'reassigned-late-reply',null,'Synthetic late reply after mailbox reassignment',
  false,null,now(),false,null,pg_temp.tid(900));
select is((select outcome from reassigned_reply_capture),'recorded',
 'the worker ingests the late reply after canonical reassignment');
select is((select outcome from private.record_reply(pg_temp.tid(3009),
 (select id from reassigned_reply_observation),pg_temp.tid(30),pg_temp.tid(3008),
 'lead.u3@example.test','linker3@mailbox-privacy-3.example.test',null,
 'reassigned-late-reply',null,'Synthetic late reply after mailbox reassignment',
 false,null,now(),false,null,pg_temp.tid(900))),'duplicate',
 'replaying a post-reassignment late reply does not create another message');
set local role provena_migrator;
select results_eq($$select m.company_id,m.role_id,m.candidacy_id,r.campaign_id
 from app.messages m join app.replies r on r.message_id=m.id
 where m.id=(select message_id from reassigned_reply_capture)$$,
 $$select company_id,role_id,candidacy_id,campaign_id from ts where slot=3$$,
 'the ingested reply retains the original company, role, candidacy and campaign');
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(3009)),
 'completed_no_response','late ingestion preserves the original terminal enrollment disposition');
select is((select role_id from app.client_mailbox_assignments
 where sending_inbox_id=pg_temp.tid(3007) and ended_at is null),pg_temp.tid(4001),
 'historical reply ingestion does not move the mailbox back from its new role');
reset role;
select * from finish();
rollback;
