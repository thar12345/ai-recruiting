-- Mailbox-less completion repair uses scoped synthetic identity fixtures.
begin;
select plan(24);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.ob(n integer) returns uuid language sql immutable as $fn$
  select ('49000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.ob(1));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.ob(11), pg_temp.ob(1), 'observations-cpl@example.test', 'Observation synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.ob(20), 'Observation Company A', 'observation-company-a', 'UTC', pg_temp.ob(11)),
  (pg_temp.ob(21), 'Observation Company B', 'observation-company-b', 'UTC', pg_temp.ob(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
  values
    (pg_temp.ob(30), 'instantly', 'global', 'global', 'Synthetic sending',
      'connected', now(), '{}', '{}', null, pg_temp.ob(11)),
    (pg_temp.ob(31), 'instantly', 'company', pg_temp.ob(21)::text,
      'Synthetic foreign sending', 'connected', now(), '{}', '{}',
      pg_temp.ob(21), pg_temp.ob(11));

create temporary table ob_slot(
  slot integer primary key, role_id uuid, campaign_id uuid, version_id uuid,
  batch_id uuid, membership_id uuid, candidacy_id uuid, person_id uuid,
  enrollment_id uuid, inbox_id uuid, provider_campaign_id uuid,
  lead_email text, mailbox_address text) on commit drop;
grant select on ob_slot to provena_web, provena_worker;

-- One published candidate per slot, carried through the checked candidacy doors
-- so no membership exists without a real published candidate, then released
-- into an enrollment with the Company and mailbox M10 requires.
create function pg_temp.ob_slot(
  p_slot integer, p_company uuid, p_person uuid, p_email text, p_local text,
  p_claim_address boolean default true)
returns void language plpgsql as $fn$
declare
  rid uuid := pg_temp.ob(p_slot * 1000 + 1);
  cid uuid := pg_temp.ob(p_slot * 1000 + 2);
  vid uuid := pg_temp.ob(p_slot * 1000 + 3);
  bid uuid := pg_temp.ob(p_slot * 1000 + 4);
  mid uuid := pg_temp.ob(p_slot * 1000 + 5);
  did uuid := pg_temp.ob(p_slot * 1000 + 6);
  iid uuid := pg_temp.ob(p_slot * 1000 + 7);
  pcid uuid := pg_temp.ob(p_slot * 1000 + 8);
  eid uuid := pg_temp.ob(p_slot * 1000 + 9);
  ctid uuid := pg_temp.ob(p_slot * 1000 + 10);
  pmid uuid := pg_temp.ob(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Observation fixture ' || p_slot, 'active', 'UTC', pg_temp.ob(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.ob(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.ob(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (p_person, 'Observation person ' || p_slot)
    on conflict (id) do nothing;
  insert into app.contact_methods(
    id, person_id, classification, value, normalized_value, verification_status,
    verified_at, first_seen_at, last_seen_at)
    values (ctid, p_person, 'personal', p_email, private.normalize_email(p_email),
      'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, p_person, 'system', null, null, null, null,
    'observation_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.ob(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.ob(11), 'observation-fixture-' || p_slot,
      now() - interval '2 hours',
      private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, p_person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.ob(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, 'observation-' || p_slot || '.example', pg_temp.ob(11), pg_temp.ob(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, p_local, p_local || '@observation-' || p_slot || '.example',
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.ob(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.ob(30), 'campaign', 'provider_campaign', pcid,
      'provider-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.ob(30), pmid);

  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, p_person, 'email', ctid, 'active',
      pg_temp.ob(30), p_company, iid, now() - interval '90 minutes',
      'observation-enrollment-' || p_slot);
  if p_claim_address then
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(p_email), p_person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into ob_slot values (
    p_slot, rid, cid, vid, bid, mid, candidacy, p_person, eid, iid, pcid,
    private.normalize_email(p_email), p_local || '@observation-' || p_slot || '.example');
end
$fn$;

select pg_temp.ob_slot(5, pg_temp.ob(20), pg_temp.ob(9005), 'completion.reply@example.test', 'reply');
update app.sequence_enrollments set status='replied',completed_at=now()
where id=(select enrollment_id from ob_slot where slot=5);
create temporary table ob_obs(label text primary key,observation_id uuid) on commit drop;

-- A completion can omit mailbox identity without overriding a terminal reply.
set local role provena_migrator;
select pg_temp.ob_slot(71, pg_temp.ob(20), pg_temp.ob(9071), 'completion.done@example.test', 'complete');
select pg_temp.ob_slot(72, pg_temp.ob(20), pg_temp.ob(9072), 'completion.active@example.test', 'pending');
update app.sequence_enrollments set status='completed_no_response',completed_at=now()
where id=(select enrollment_id from ob_slot where slot=71);
create function pg_temp.completion_case(n integer, target_slot integer default 5,
  mailbox text default null, custom_id uuid default null,
  transport_patch jsonb default '{}'::jsonb, redacted boolean default false)
returns uuid language plpgsql as $fn$
declare key_id uuid; result_id uuid; slot_row record;
begin
 select * into slot_row from ob_slot where slot=target_slot;
 insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
 values(pg_temp.ob(30),'campaign_completed_for_lead_without_reply',pg_temp.sha(n::text),pg_temp.sha('completion-'||n::text),now()+interval '7 days') returning id into key_id;
 insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id,payload_redacted_at)
 values(pg_temp.ob(n),pg_temp.ob(30),'instantly',key_id,'campaign_completed_for_lead_without_reply',
   pg_catalog.jsonb_build_object('event_type','campaign_completed_for_lead_without_reply','campaign_id','provider-campaign-'||target_slot,'lead_email',slot_row.lead_email,'email_account',mailbox,'provena_enrollment_id',coalesce(custom_id,slot_row.enrollment_id))||transport_patch,
   pg_temp.sha(n::text),now(),now(),now(),now()+interval '30 days',pg_temp.ob(900),case when redacted then now() end);
 -- Retained pre-admission evidence is inserted directly for this migration-only repair.
 insert into app.sending_observations(provider_connection_id, provider, kind, source,
   webhook_inbox_id, occurred_at, evidence_sha256, association_state, conflict_reason,
   application_state, correlation_id, observed_provider_campaign_external_id,
   observed_mailbox_address, observed_lead_email, observed_provena_enrollment_id)
 values(pg_temp.ob(30), 'instantly', 'sequence_completed', 'webhook', pg_temp.ob(n), now(),
   pg_temp.sha('completion-observation-'||n::text), 'conflict', 'sending_identity_conflict',
   'pending', pg_temp.ob(900), 'provider-campaign-'||target_slot, mailbox,
   slot_row.lead_email, coalesce(custom_id,slot_row.enrollment_id)) returning id into result_id;
 return result_id;
end $fn$;
insert into ob_obs values ('completion-replied',pg_temp.completion_case(9900));
select private.raise_operator_task('provider_failure','sending_identity_conflict:'||pg_temp.ob(9900)::text,'webhook_inbox',pg_temp.ob(9900),'sending_identity_conflict');
select private.raise_operator_task('provider_failure','sending_identity_conflict:unrelated','webhook_inbox',pg_temp.ob(9900),'sending_identity_conflict');
create temporary table completion_side_effect_counts as
 select (select count(*) from app.messages) messages,
 (select count(*) from app.enrollment_control_transitions) controls,
 (select coalesce(sum(sent_count),0) from app.mailbox_send_ledger) sends;
select has_function('private','reconcile_missing_mailbox_sequence_completion',array['uuid'],'historical repair has one narrow identifier input');
select ok(exists(select 1 from app.schema_revisions where revision='20261027235255' and minimum_runtime_revision='20261021042258'),'completion repair preserves the runtime floor');
select is(private.reconcile_missing_mailbox_sequence_completion((select observation_id from ob_obs where label='completion-replied')),'reconciled','unique terminal completion clears the false identity conflict');
select is((select association_state from app.sending_observations where id=(select observation_id from ob_obs where label='completion-replied')),'attributed','completion identity is attributed');
select is((select application_state from app.sending_observations where id=(select observation_id from ob_obs where label='completion-replied')),'applied','terminal completion is acknowledged');
select is((select status::text from app.sequence_enrollments where id=(select enrollment_id from ob_slot where slot=5)),'replied','completion does not replace a reply outcome');
select is(private.reconcile_missing_mailbox_sequence_completion((select observation_id from ob_obs where label='completion-replied')),'not_applicable','completion repair replay is inert');
select is((select count(*)::integer from app.audit_events where action='sending.completion_identity_reconciled' and resource_id=(select observation_id from ob_obs where label='completion-replied')),1,'one historical repair leaves one audit receipt');
select is((select status::text from app.operator_tasks where dedupe_key='sending_identity_conflict:'||pg_temp.ob(9900)::text),'completed','only the repaired conflict alert is closed');
select is((select status::text from app.operator_tasks where dedupe_key='sending_identity_conflict:unrelated'),'open','unrelated alerts remain open');
select ok((select messages=(select count(*) from app.messages) and controls=(select count(*) from app.enrollment_control_transitions) and sends=(select coalesce(sum(sent_count),0) from app.mailbox_send_ledger) from completion_side_effect_counts),'repair creates no message, provider control or send count');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9901,target_slot=>71)),'reconciled','already completed enrollment accepts the late callback');
select is((select status::text from app.sequence_enrollments where id=(select enrollment_id from ob_slot where slot=71)),'completed_no_response','already completed outcome remains unchanged');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9902,target_slot=>72)),'completion_unconfirmed','active enrollment cannot complete through historical repair');
select is((select status::text from app.sequence_enrollments where id=(select enrollment_id from ob_slot where slot=72)),'active','missing send proof remains active');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9903,transport_patch=>'{"workspace":"other-workspace"}')),'identity_conflict','completion workspace disagreement remains visible');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9904,mailbox=>'other@example.test')),'not_applicable','contradictory mailbox evidence is not repaired');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9905,custom_id=>pg_temp.ob(9999))),'identity_conflict','contradictory enrollment is not repaired');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9906,transport_patch=>'{"campaign_id":"other-campaign"}')),'identity_conflict','retained campaign evidence must agree');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9907,transport_patch=>'{"lead_email":"other@example.test"}')),'identity_conflict','retained lead evidence must agree');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9908,transport_patch=>'{"email_account":"other@example.test"}')),'identity_conflict','retained mailbox contradiction must not be discarded');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9909,transport_patch=>'{"event_type":"email_sent"}')),'identity_conflict','retained event must actually be completion');
select is(private.reconcile_missing_mailbox_sequence_completion(pg_temp.completion_case(9910,redacted=>true)),'evidence_unavailable','redacted evidence prevents historical repair');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','provena_web','provena_worker','provena_backup','provena_release_operator']) as runtime(role_name) where has_function_privilege(runtime.role_name,'private.reconcile_missing_mailbox_sequence_completion(uuid)','EXECUTE')),'historical repair is unavailable to every runtime role');

select * from finish();
rollback;
