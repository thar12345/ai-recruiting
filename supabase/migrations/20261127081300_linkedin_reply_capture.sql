begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create table app.linkedin_inbound_dispositions (
  observation_id uuid not null,
  provider_connection_id uuid not null,
  identity_sha256 text not null,
  poll_id uuid not null,
  disposition text not null,
  reason_code text,
  message_id uuid,
  company_id uuid not null,
  role_id uuid not null,
  candidacy_id uuid not null,
  person_id uuid not null,
  enrollment_id uuid not null,
  conversation_id uuid,
  sender_account_id uuid not null,
  physical_sender_id uuid not null,
  occurred_at timestamptz not null,
  reduced_at timestamptz not null default pg_catalog.clock_timestamp(),
  correlation_id uuid not null,
  review_version bigint not null default 1,
  constraint linkedin_inbound_dispositions_pkey primary key(observation_id),
  constraint linkedin_inbound_dispositions_identity_key unique(provider_connection_id,identity_sha256),
  constraint linkedin_inbound_dispositions_message_key unique(message_id),
  constraint linkedin_inbound_dispositions_observation_fkey foreign key(observation_id) references app.linkedin_message_observations(id) on delete restrict,
  constraint linkedin_inbound_dispositions_poll_fkey foreign key(poll_id) references app.linkedin_inbox_polls(id) on delete restrict,
  constraint linkedin_inbound_dispositions_enrollment_fkey foreign key(enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint linkedin_inbound_dispositions_message_fkey foreign key(message_id) references app.messages(id) on delete restrict,
  constraint linkedin_inbound_dispositions_conversation_fkey foreign key(conversation_id) references app.conversations(id) on delete restrict,
  constraint linkedin_inbound_dispositions_disposition_check check(disposition in ('attributed','pre_boundary_history','quarantined','outbound_echo')),
  constraint linkedin_inbound_dispositions_reason_check check(
    (disposition='quarantined')=(reason_code is not null)
    and (reason_code is null or reason_code in ('direction_unproven','thread_contested','poll_conflict','evidence_redacted','control_inventory_incomplete','scope_mismatch','reduction_failed'))),
  constraint linkedin_inbound_dispositions_message_check check((disposition='attributed')=(message_id is not null)),
  constraint linkedin_inbound_dispositions_attributed_check check(disposition<>'attributed' or conversation_id is not null),
  constraint linkedin_inbound_dispositions_hash_check check(identity_sha256 ~ '^[a-f0-9]{64}$'),
  constraint linkedin_inbound_dispositions_version_check check(review_version in (1,2) and (disposition='quarantined' or review_version=1))
);
comment on table app.linkedin_inbound_dispositions is 'One immutable reducer decision per persisted managed-thread observation. Attribution is the original poll snapshot, never display name, email or current Role. Quarantine holds and stops candidate work and never enters Triage until a Member links it.';
comment on column app.linkedin_inbound_dispositions.company_id is 'Original bound-poll snapshot. Company/Role/candidacy/person/sender identifiers intentionally carry no ancestor FKs: the reducer already holds those rows, and extra key locks would add ordering edges.';
comment on column app.linkedin_inbound_dispositions.review_version is 'Optimistic quarantine review version: 1 while pending, 2 once a Member resolution is recorded. The only mutable fact.';
create index linkedin_inbound_dispositions_enrollment_idx on app.linkedin_inbound_dispositions(enrollment_id,occurred_at);
create index linkedin_inbound_dispositions_poll_idx on app.linkedin_inbound_dispositions(poll_id);
create index linkedin_inbound_dispositions_conversation_idx on app.linkedin_inbound_dispositions(conversation_id);
create index linkedin_inbound_dispositions_pending_idx on app.linkedin_inbound_dispositions(occurred_at,observation_id) where disposition='quarantined' and review_version=1;

create table app.linkedin_reply_quarantine_resolutions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  observation_id uuid not null,
  decision text not null,
  enrollment_id uuid,
  message_id uuid,
  actor_member_id uuid not null,
  note text,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  resolved_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_reply_quarantine_resolutions_pkey primary key(id),
  constraint linkedin_reply_quarantine_resolutions_observation_key unique(observation_id),
  constraint linkedin_reply_quarantine_resolutions_message_key unique(message_id),
  constraint linkedin_reply_quarantine_resolutions_disposition_fkey foreign key(observation_id) references app.linkedin_inbound_dispositions(observation_id) on delete restrict,
  constraint linkedin_reply_quarantine_resolutions_enrollment_fkey foreign key(enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint linkedin_reply_quarantine_resolutions_message_fkey foreign key(message_id) references app.messages(id) on delete restrict,
  constraint linkedin_reply_quarantine_resolutions_member_fkey foreign key(actor_member_id) references app.members(id) on delete restrict,
  constraint linkedin_reply_quarantine_resolutions_decision_check check(
    (decision='link' and enrollment_id is not null and message_id is not null and note is null)
    or (decision='dismiss' and enrollment_id is null and message_id is null)),
  constraint linkedin_reply_quarantine_resolutions_note_check check(note is null or (note=pg_catalog.btrim(note) and pg_catalog.char_length(note) between 1 and 2000))
);
comment on table app.linkedin_reply_quarantine_resolutions is 'Append-only Member review receipt for one quarantined LinkedIn observation. Link captures the reply onto one offered original enrollment; dismiss resumes nothing and keeps every stop terminal.';
create index linkedin_reply_quarantine_resolutions_enrollment_idx on app.linkedin_reply_quarantine_resolutions(enrollment_id);
create index linkedin_reply_quarantine_resolutions_member_idx on app.linkedin_reply_quarantine_resolutions(actor_member_id);

create index linkedin_message_observations_received_idx on app.linkedin_message_observations(first_received_at,id);
create index linkedin_inbox_polls_identity_idx on app.linkedin_inbox_polls(provider_account_id,profile_url,history_start_at);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['linkedin_inbound_dispositions','linkedin_reply_quarantine_resolutions'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using(true)',table_name);
  end loop;
end
$tables$;

create function private.guard_linkedin_inbound_disposition() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then raise exception using errcode='55000',message='LinkedIn inbound disposition is retained'; end if;
  if (pg_catalog.to_jsonb(new)-'review_version') is distinct from (pg_catalog.to_jsonb(old)-'review_version')
    or not (new.review_version=old.review_version or (old.review_version=1 and new.review_version=2 and old.disposition='quarantined'))
  then raise exception using errcode='55000',message='LinkedIn inbound disposition is immutable'; end if;
  return new;
end
$function$;
comment on function private.guard_linkedin_inbound_disposition() is 'A reducer decision and its original attribution snapshot never change; only a pending quarantine review version may advance once.';
create trigger linkedin_inbound_dispositions_immutable before update or delete on app.linkedin_inbound_dispositions for each row execute function private.guard_linkedin_inbound_disposition();

create function private.guard_linkedin_reply_quarantine_resolution() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  raise exception using errcode='55000',message='LinkedIn quarantine resolution is append-only';
end
$function$;
comment on function private.guard_linkedin_reply_quarantine_resolution() is 'Member review receipts cannot be rewritten or erased.';
create trigger linkedin_reply_quarantine_resolutions_immutable before update or delete on app.linkedin_reply_quarantine_resolutions for each row execute function private.guard_linkedin_reply_quarantine_resolution();

create function private.linkedin_inbound_marker_is_proven(p_marker text) returns boolean
language sql immutable security definer set search_path='' as $function$
  select coalesce(p_marker=any('{CORRESPONDENT}'::text[]),false);
$function$;
comment on function private.linkedin_inbound_marker_is_proven(text) is 'Closed allowlist of provider sender markers proven to mean the managed recipient wrote the message. CORRESPONDENT is the public GetChatroom marker observed on November 23, 2026 for every message the recipient wrote in a managed thread, matching the dashboard sender enum. Any other non-ME marker quarantines as direction_unproven. ME is outbound and never inbound.';

create function private.linkedin_enrollment_contact_start(p_enrollment_id uuid) returns timestamptz
language sql stable security definer set search_path='' as $function$
  select least(
    (select pg_catalog.min(coalesce(action.actual_sent_at,action.provider_attempted_at)) from app.linkedin_enrollment_actions action
      where action.sequence_enrollment_id=p_enrollment_id and action.kind in ('request','message')
        and (action.actual_sent_at is not null or action.provider_attempted_at is not null)),
    (select pg_catalog.min(coalesce(subject.possible_dispatch_at,subject.acknowledged_at,subject.unknown_at)) from app.linkedin_stage_participations participant
      join app.linkedin_delivery_effect_members member on member.participation_id=participant.id
      join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id
      where participant.enrollment_id=p_enrollment_id));
$function$;
comment on function private.linkedin_enrollment_contact_start(uuid) is 'Earliest managed contact evidence for an enrollment: an attempted or sent invitation or message, or a possibly dispatched delivery subject. Independent of inbox polls, which are created lazily.';

create function private.linkedin_profile_enrollments(p_provider_account_id text,p_profile_url text) returns table(enrollment_id uuid,contact_start timestamptz)
language sql stable security definer set search_path='' as $function$
  select enrollment.id,private.linkedin_enrollment_contact_start(enrollment.id)
  from app.linkedin_sender_accounts account
  join app.sequence_enrollments enrollment on enrollment.linkedin_sender_account_id=account.id and enrollment.channel='linkedin'
    and enrollment.linkedin_version_id is not null and pg_catalog.rtrim(enrollment.linkedin_profile_url,'/')||'/'=p_profile_url
  where account.provider_account_id=p_provider_account_id;
$function$;
comment on function private.linkedin_profile_enrollments(text,text) is 'Safety set: every managed enrollment across all provider connections, Companies and Roles sharing one sender provider account and canonical recipient profile, with its contact start.';

create function private.linkedin_thread_contest_start(p_poll_id uuid) returns timestamptz
language sql stable security definer set search_path='' as $function$
  select pg_catalog.min(greatest(other.contact_start,poll.history_start_at))
  from app.linkedin_inbox_polls poll
  cross join lateral private.linkedin_profile_enrollments(poll.provider_account_id,poll.profile_url) other
  where poll.id=p_poll_id and other.enrollment_id<>poll.enrollment_id and other.contact_start is not null;
$function$;
comment on function private.linkedin_thread_contest_start(uuid) is 'First instant another managed enrollment had contact with the same sender account and profile, whether or not it has an inbox poll yet. A message at or after it could belong to either Role and is never attributed automatically.';

create function private.linkedin_reply_candidates(p_observation_id uuid) returns table(enrollment_id uuid)
language sql stable security definer set search_path='' as $function$
  select poll.enrollment_id from app.linkedin_message_observations observation
  join app.linkedin_inbox_polls poll on poll.id=observation.poll_id where observation.id=p_observation_id
  union
  select other.enrollment_id from app.linkedin_message_observations observation
  join app.linkedin_inbox_polls poll on poll.id=observation.poll_id
  cross join lateral private.linkedin_profile_enrollments(poll.provider_account_id,poll.profile_url) other
  where observation.id=p_observation_id and other.contact_start<=observation.occurred_at;
$function$;
comment on function private.linkedin_reply_candidates(uuid) is 'Safety set: every enrollment a LinkedIn observation could belong to, its bound poll enrollment plus every managed enrollment on the same sender provider account and profile in any connection or Company with contact at or before the message (the inclusive contest rule). All are held and stopped; any member besides the bound enrollment makes the message contested.';

create function private.linkedin_reply_link_choices(p_observation_id uuid) returns table(enrollment_id uuid)
language sql stable security definer set search_path='' as $function$
  select candidate.enrollment_id from private.linkedin_reply_candidates(p_observation_id) candidate
  join app.sequence_enrollments enrollment on enrollment.id=candidate.enrollment_id
  join app.linkedin_message_observations observation on observation.id=p_observation_id
  where enrollment.provider_connection_id=observation.provider_connection_id;
$function$;
comment on function private.linkedin_reply_link_choices(uuid) is 'Capturable subset of the safety set: enrollments on the observation''s own provider connection. Other connections are held and stopped but never offered.';

create function private.linkedin_observation_reply_body(p_observation_id uuid) returns text
language sql stable security definer set search_path='' as $function$
  select case when observation.kind='text' and observation.redacted_at is null
      and observation.payload_json->'isInMail'='false'::jsonb and observation.payload_json->'postLink'='null'::jsonb
      and observation.payload_json->'providerType'='null'::jsonb and coalesce(observation.payload_json->>'body','')<>''
    then observation.payload_json->>'body' end
  from app.linkedin_message_observations observation where observation.id=p_observation_id;
$function$;
comment on function private.linkedin_observation_reply_body(uuid) is 'Ordinary unredacted text only. Voice, media, InMail, post shares and unknown kinds are content-unavailable replies.';

create function private.lock_linkedin_reply_scope(p_enrollment_ids uuid[],p_poll_ids uuid[]) returns void
language plpgsql volatile security definer set search_path='' as $function$
declare person_ids uuid[]; company_ids uuid[];
begin
  -- record_reply order: connection, Company, Role, campaign, provider campaign,
  -- Person, candidacies, contact methods, memberships, enrollments, step
  -- executions, then LinkedIn descendants and the polls. The Role advisory
  -- fence is never taken here.
  select pg_catalog.array_agg(distinct enrollment.person_id),pg_catalog.array_agg(distinct role.company_id)
  into person_ids,company_ids
  from app.sequence_enrollments enrollment
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  join app.roles role on role.id=membership.role_id
  where enrollment.id=any(p_enrollment_ids);
  perform 1 from app.provider_connections connection
  where connection.id in (select enrollment.provider_connection_id from app.sequence_enrollments enrollment where enrollment.id=any(p_enrollment_ids)
    union select poll.provider_connection_id from app.linkedin_inbox_polls poll where poll.id=any(p_poll_ids))
  order by connection.id for no key update;
  perform 1 from app.companies company where company.id=any(company_ids) order by company.id for no key update;
  perform 1 from app.roles role where role.id in (select membership.role_id from app.campaign_memberships membership
    join app.roles scoped on scoped.id=membership.role_id
    where membership.person_id=any(person_ids) and scoped.company_id=any(company_ids)) order by role.id for no key update;
  perform 1 from app.campaigns campaign where campaign.id in (select membership.campaign_id from app.campaign_memberships membership
    join app.roles scoped on scoped.id=membership.role_id
    where membership.person_id=any(person_ids) and scoped.company_id=any(company_ids)) order by campaign.id for no key update;
  perform 1 from app.provider_campaigns provider_campaign where provider_campaign.campaign_id in (select membership.campaign_id from app.campaign_memberships membership
    join app.roles scoped on scoped.id=membership.role_id
    where membership.person_id=any(person_ids) and scoped.company_id=any(company_ids)) order by provider_campaign.id for key share;
  perform 1 from app.people person where person.id=any(person_ids) order by person.id for no key update;
  perform 1 from app.candidacies candidacy join app.roles role on role.id=candidacy.role_id
  where candidacy.person_id=any(person_ids) and role.company_id=any(company_ids) order by candidacy.id for update of candidacy;
  perform 1 from app.contact_methods contact where contact.person_id=any(person_ids) order by contact.id for update;
  perform 1 from app.campaign_memberships membership join app.roles role on role.id=membership.role_id
  where membership.person_id=any(person_ids) and role.company_id=any(company_ids) order by membership.id for update of membership;
  perform 1 from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  join app.roles role on role.id=membership.role_id
  where enrollment.person_id=any(person_ids) and role.company_id=any(company_ids) order by enrollment.id for update of enrollment;
  perform 1 from app.sequence_step_executions execution join app.sequence_enrollments enrollment on enrollment.id=execution.sequence_enrollment_id
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id join app.roles role on role.id=membership.role_id
  where enrollment.person_id=any(person_ids) and role.company_id=any(company_ids) order by execution.id for update of execution;
  perform 1 from app.linkedin_enrollment_actions action join app.sequence_enrollments enrollment on enrollment.id=action.sequence_enrollment_id
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id join app.roles role on role.id=membership.role_id
  where enrollment.person_id=any(person_ids) and role.company_id=any(company_ids) order by action.id for update of action;
  perform 1 from app.linkedin_inbox_polls poll where poll.id=any(p_poll_ids) or poll.enrollment_id=any(p_enrollment_ids) order by poll.id for update;
end
$function$;
comment on function private.lock_linkedin_reply_scope(uuid[],uuid[]) is 'Canonical reply lock prefix for LinkedIn capture and quarantine review, matching record_reply and inbox settlement (candidacy, membership, enrollment, poll). Callers then take the per-identity message advisory, the observation and the conversation.';

create function private.capture_linkedin_reply_internal(p_observation_id uuid,p_enrollment_id uuid,p_correlation_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  observation_row app.linkedin_message_observations%rowtype;
  poll_row app.linkedin_inbox_polls%rowtype;
  enrollment_row app.sequence_enrollments%rowtype;
  membership_row app.campaign_memberships%rowtype;
  conversation_row app.conversations%rowtype;
  candidacy_role_id uuid;
  conversation_id_value uuid;
  body_value text;
  new_message_id uuid:=pg_catalog.gen_random_uuid();
  new_outbox_id uuid:=pg_catalog.gen_random_uuid();
begin
  -- Caller holds lock_linkedin_reply_scope for this enrollment, the message
  -- advisory and the observation row. P0617 from the cascade aborts the caller.
  select * into observation_row from app.linkedin_message_observations where id=p_observation_id;
  select * into poll_row from app.linkedin_inbox_polls where id=observation_row.poll_id;
  select * into enrollment_row from app.sequence_enrollments where id=p_enrollment_id and channel='linkedin' and linkedin_version_id is not null;
  if observation_row.id is null or enrollment_row.id is null or observation_row.direction<>'unknown' or observation_row.message_id is not null
    or enrollment_row.provider_connection_id<>observation_row.provider_connection_id then
    raise exception using errcode='23514',message='LinkedIn reply capture scope invalid';
  end if;
  select * into membership_row from app.campaign_memberships where id=enrollment_row.campaign_membership_id;
  select role_id into candidacy_role_id from app.candidacies where id=enrollment_row.candidacy_id;
  if p_enrollment_id=poll_row.enrollment_id and poll_row.conversation_id is not null then
    conversation_id_value:=poll_row.conversation_id;
  else
    select conversation_id into conversation_id_value from app.enrollment_conversations where sequence_enrollment_id=p_enrollment_id;
    if conversation_id_value is null then
      select ensured.conversation_id into conversation_id_value from private.ensure_enrollment_conversation(p_enrollment_id,p_correlation_id) ensured;
    end if;
  end if;
  select * into conversation_row from app.conversations where id=conversation_id_value for update;
  if conversation_row.id is null or conversation_row.channel<>'linkedin' or conversation_row.provider_connection_id<>observation_row.provider_connection_id
    or conversation_row.company_id is distinct from enrollment_row.company_id or conversation_row.candidacy_id is distinct from enrollment_row.candidacy_id
    or conversation_row.role_id is distinct from candidacy_role_id then
    raise exception using errcode='23514',message='LinkedIn reply conversation scope invalid';
  end if;
  body_value:=private.linkedin_observation_reply_body(p_observation_id);
  insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_person_id,
    subject,body_text,content_availability,external_message_id,provider_connection_id,delivery_status,occurred_at)
  values(new_message_id,conversation_row.id,conversation_row.company_id,conversation_row.role_id,conversation_row.candidacy_id,enrollment_row.person_id,
    'linkedin','inbound','person'::app.actor_kind,enrollment_row.person_id,null,coalesce(body_value,''),
    case when body_value is null then 'unavailable' else 'available' end,null,observation_row.provider_connection_id,'delivered',observation_row.occurred_at);
  update app.linkedin_message_observations set message_id=new_message_id where id=p_observation_id;
  insert into app.replies(message_id,campaign_id,match_status,triage_status,received_at,last_activity_at,address_differs,sending_observation_id,external_thread_id_evidence)
  values(new_message_id,membership_row.campaign_id,'matched','unread',observation_row.occurred_at,observation_row.occurred_at,false,null,observation_row.external_thread_id);
  -- Content-unavailable replies wait for content that never arrives, so the
  -- existing classifier never runs on them and no interested alert follows.
  insert into app.reply_classification_handoffs(message_id,state,correlation_id,current_outbox_event_id)
  values(new_message_id,'pending',p_correlation_id,new_outbox_id);
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
  values(new_outbox_id,'reply',new_message_id,'provena/reply.classify.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'correlationId',p_correlation_id,'causationId',null,'outboxEventId',new_outbox_id,'dispatchGeneration',1,
      'companyId',conversation_row.company_id,'roleId',conversation_row.role_id,'candidacyId',conversation_row.candidacy_id,'recordId',new_message_id),
    1,'reply.classify.requested.v1:'||new_message_id::text||':1',p_correlation_id);
  insert into app.reply_handoff_dispatches(message_id,dispatch_generation,outbox_event_id) values(new_message_id,1,new_outbox_id);
  perform 1 from private.apply_reply_stop_cascade(p_enrollment_id,observation_row.occurred_at,p_correlation_id);
  return pg_catalog.jsonb_build_object('messageId',new_message_id,'conversationId',conversation_row.id);
end
$function$;
comment on function private.capture_linkedin_reply_internal(uuid,uuid,uuid) is 'Atomic LinkedIn reply capture onto one original enrollment: inbound Person message, matched reply with thread evidence, Triage handoff and outbox, and the shared reply stop cascade (Email holds plus LinkedIn local holds and remote Stop intents). Never grants eligibility elsewhere.';

create function private.hold_linkedin_reply_candidates(p_observation_id uuid,p_enrollment_ids uuid[],p_correlation_id uuid) returns integer
language plpgsql volatile security definer set search_path='' as $function$
declare enrollment_id_value uuid; created_count integer:=0;
begin
  foreach enrollment_id_value in array (select pg_catalog.array_agg(id order by id) from pg_catalog.unnest(p_enrollment_ids) id) loop
    created_count:=created_count+private.append_linkedin_enrollment_control(enrollment_id_value,'reply','quarantine:'||p_observation_id::text,p_correlation_id);
  end loop;
  return created_count;
end
$function$;
comment on function private.hold_linkedin_reply_candidates(uuid,uuid[],uuid) is 'Quarantine safety: every enrollment the message could belong to stops locally and appends original remote Stop intents under the reply cause. Nothing enters Triage.';

create function private.hold_linkedin_reply_people_without_controls(p_observation_id uuid,p_enrollment_ids uuid[],p_company_id uuid,p_reason text) returns void
language plpgsql volatile security definer set search_path='' as $function$
begin
  update app.linkedin_enrollment_actions action set state='held'
  from app.sequence_enrollments enrollment
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  join app.roles role on role.id=membership.role_id
  where action.sequence_enrollment_id=enrollment.id and enrollment.channel='linkedin'
    and (enrollment.person_id,role.company_id) in (select candidate.person_id,candidate_role.company_id from app.sequence_enrollments candidate
      join app.campaign_memberships candidate_membership on candidate_membership.id=candidate.campaign_membership_id
      join app.roles candidate_role on candidate_role.id=candidate_membership.role_id where candidate.id=any(p_enrollment_ids))
    and action.kind in ('request','message') and action.state in ('waiting','ready') and action.actual_sent_at is null;
  insert into app.operator_tasks(type,company_id,dedupe_key)
  values('manual_triage',p_company_id,'linkedin_reply_'||p_reason||':'||p_observation_id::text)
  on conflict (dedupe_key) where status='open' do nothing;
end
$function$;
comment on function private.hold_linkedin_reply_people_without_controls(uuid,uuid[],uuid,text) is 'Fail-closed fallback when controls cannot be appended (incomplete inventory or a failed reduction): hold the Person''s unsent LinkedIn work for every candidate Company and raise operator work. No intent is fabricated.';

create function private.reduce_linkedin_inbound_observation(p_correlation_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  observation_id_value uuid;
  observation_row app.linkedin_message_observations%rowtype;
  poll_row app.linkedin_inbox_polls%rowtype;
  existing_row app.linkedin_inbound_dispositions%rowtype;
  conversation_row app.conversations%rowtype;
  candidate_ids uuid[];
  locked_ids uuid[];
  disposition_value text;
  reason_value text;
  capture_value jsonb;
  contest_start timestamptz;
  intents_created integer:=0;
  failure_state text;
begin
  if p_correlation_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  for observation_id_value in select observation.id from app.linkedin_message_observations observation
    where not exists(select 1 from app.linkedin_inbound_dispositions disposition where disposition.observation_id=observation.id)
    order by observation.first_received_at,observation.id limit 25
  loop
    exit when pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('linkedin-reduce:'||observation_id_value::text,0));
    observation_id_value:=null;
  end loop;
  if observation_id_value is null then return '{"outcome":"idle"}'::jsonb; end if;
  select * into observation_row from app.linkedin_message_observations where id=observation_id_value;
  select * into poll_row from app.linkedin_inbox_polls where id=observation_row.poll_id;
  select pg_catalog.array_agg(candidate.enrollment_id order by candidate.enrollment_id) into candidate_ids from private.linkedin_reply_candidates(observation_id_value) candidate;
  perform private.lock_linkedin_reply_scope(candidate_ids,array[poll_row.id]);
  select pg_catalog.array_agg(candidate.enrollment_id order by candidate.enrollment_id) into locked_ids from private.linkedin_reply_candidates(observation_id_value) candidate;
  -- A contesting contact that appeared after discovery is outside the locked
  -- scope; leave the observation undisposed (still a positive-effect hold).
  if locked_ids is distinct from candidate_ids then return '{"outcome":"idle"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin-message:'||observation_row.provider_connection_id::text||':'||observation_row.identity_sha256,0));
  select * into observation_row from app.linkedin_message_observations where id=observation_id_value for update;
  select * into poll_row from app.linkedin_inbox_polls where id=observation_row.poll_id;
  select * into existing_row from app.linkedin_inbound_dispositions where observation_id=observation_id_value;
  if found then
    return pg_catalog.jsonb_build_object('outcome','reduced','observationId',existing_row.observation_id,'disposition',existing_row.disposition,
      'reasonCode',existing_row.reason_code,'messageId',existing_row.message_id,'conversationId',case when existing_row.disposition='attributed' then existing_row.conversation_id end,'intentsCreated',0);
  end if;
  begin
    if poll_row.conversation_id is not null then select * into conversation_row from app.conversations where id=poll_row.conversation_id for update; end if;
    contest_start:=private.linkedin_thread_contest_start(poll_row.id);
    if observation_row.direction='outbound' then disposition_value:='outbound_echo';
    elsif observation_row.occurred_at<=poll_row.history_start_at then disposition_value:='pre_boundary_history';
    elsif observation_row.redacted_at is not null then disposition_value:='quarantined'; reason_value:='evidence_redacted';
    elsif poll_row.mode<>'thread' or poll_row.boundary_ambiguous or poll_row.hold_reasons && array['thread_conflict','message_conflict','boundary_conflict']::text[] then
      disposition_value:='quarantined'; reason_value:='poll_conflict';
    elsif observation_row.external_thread_id is distinct from poll_row.external_thread_id or observation_row.provider_account_id<>poll_row.provider_account_id
      or observation_row.provider_connection_id<>poll_row.provider_connection_id or conversation_row.id is null
      or conversation_row.channel<>'linkedin' or conversation_row.external_thread_id is distinct from poll_row.external_thread_id
      or conversation_row.company_id is distinct from poll_row.company_id or conversation_row.role_id is distinct from poll_row.role_id
      or conversation_row.candidacy_id is distinct from poll_row.candidacy_id
      or not exists(select 1 from app.enrollment_conversations mapping where mapping.sequence_enrollment_id=poll_row.enrollment_id and mapping.conversation_id=poll_row.conversation_id) then
      disposition_value:='quarantined'; reason_value:='scope_mismatch';
    elsif contest_start is not null and observation_row.occurred_at>=contest_start then disposition_value:='quarantined'; reason_value:='thread_contested';
    elsif not private.linkedin_inbound_marker_is_proven(observation_row.payload_json->>'senderMarker') then disposition_value:='quarantined'; reason_value:='direction_unproven';
    else disposition_value:='attributed'; end if;

    if disposition_value in ('attributed','quarantined') then
      begin
        if disposition_value='attributed' then
          capture_value:=private.capture_linkedin_reply_internal(observation_id_value,poll_row.enrollment_id,p_correlation_id);
          select pg_catalog.count(*)::integer into intents_created from app.linkedin_control_intents
          where correlation_id=p_correlation_id and requested_at=pg_catalog.transaction_timestamp();
        else
          intents_created:=private.hold_linkedin_reply_candidates(observation_id_value,candidate_ids,p_correlation_id);
        end if;
      exception when sqlstate 'P0617' then
        capture_value:=null;
        intents_created:=0;
        disposition_value:='quarantined';
        reason_value:='control_inventory_incomplete';
        perform private.hold_linkedin_reply_people_without_controls(observation_id_value,candidate_ids,poll_row.company_id,'capture_incomplete');
      end;
    end if;
    insert into app.linkedin_inbound_dispositions(observation_id,provider_connection_id,identity_sha256,poll_id,disposition,reason_code,message_id,
      company_id,role_id,candidacy_id,person_id,enrollment_id,conversation_id,sender_account_id,physical_sender_id,occurred_at,correlation_id)
    select observation_row.id,observation_row.provider_connection_id,observation_row.identity_sha256,poll_row.id,disposition_value,reason_value,
      (capture_value->>'messageId')::uuid,poll_row.company_id,poll_row.role_id,poll_row.candidacy_id,enrollment.person_id,poll_row.enrollment_id,
      coalesce((capture_value->>'conversationId')::uuid,poll_row.conversation_id),poll_row.sender_account_id,poll_row.physical_sender_id,observation_row.occurred_at,p_correlation_id
    from app.sequence_enrollments enrollment where enrollment.id=poll_row.enrollment_id;
  exception when others then
    -- Fail closed per observation so one bad row can never block every later
    -- reduction: record it, hold unsent work and raise operator work.
    get stacked diagnostics failure_state=returned_sqlstate;
    capture_value:=null;
    intents_created:=0;
    disposition_value:='quarantined';
    reason_value:='reduction_failed';
    perform private.hold_linkedin_reply_people_without_controls(observation_id_value,candidate_ids,poll_row.company_id,'reduction_failed');
    insert into app.linkedin_inbound_dispositions(observation_id,provider_connection_id,identity_sha256,poll_id,disposition,reason_code,message_id,
      company_id,role_id,candidacy_id,person_id,enrollment_id,conversation_id,sender_account_id,physical_sender_id,occurred_at,correlation_id)
    select observation_row.id,observation_row.provider_connection_id,observation_row.identity_sha256,poll_row.id,disposition_value,reason_value,null,
      poll_row.company_id,poll_row.role_id,poll_row.candidacy_id,enrollment.person_id,poll_row.enrollment_id,poll_row.conversation_id,
      poll_row.sender_account_id,poll_row.physical_sender_id,observation_row.occurred_at,p_correlation_id
    from app.sequence_enrollments enrollment where enrollment.id=poll_row.enrollment_id;
  end;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.inbound_reduced','linkedin_message_observation',observation_row.id,'system',p_correlation_id,
    pg_catalog.jsonb_build_object('disposition',disposition_value,'reasonCode',reason_value,'pollId',poll_row.id,'intentsCreated',intents_created,'failureSqlstate',failure_state),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','reduced','observationId',observation_row.id,'disposition',disposition_value,'reasonCode',reason_value,
    'messageId',capture_value->>'messageId','conversationId',capture_value->>'conversationId','intentsCreated',intents_created);
end
$function$;
comment on function private.reduce_linkedin_inbound_observation(uuid) is 'Worker-only. Reduce the oldest undisposed managed-thread observation exactly once under the canonical reply lock order. Ignores the provider gate. Unproven direction, contested/conflicting/redacted evidence or scope mismatch quarantines with hold and remote Stop; an incomplete control inventory rolls the capture back, holds unsent LinkedIn work and raises operator work; any other failure is recorded as reduction_failed with the same fail-closed hold, so later observations keep reducing.';

create function private.linkedin_reply_quarantine_visible(p_observation_id uuid,p_actor_member_id uuid,p_scope text,p_company_id uuid,p_role_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.linkedin_inbound_dispositions disposition
    join app.roles role on role.id=disposition.role_id
    where disposition.observation_id=p_observation_id and disposition.disposition='quarantined'
      and disposition.review_version=1
      and (p_scope='all_roles' or role.assigned_member_id=p_actor_member_id)
      and (p_company_id is null or disposition.company_id=p_company_id)
      and (p_role_id is null or disposition.role_id=p_role_id));
$function$;
comment on function private.linkedin_reply_quarantine_visible(uuid,uuid,text,uuid,uuid) is 'Pending LinkedIn review scope: the original bound-poll Role, filtered like the Triage inbox.';

create function private.linkedin_reply_review_count(p_actor_member_id uuid,p_scope text,p_company_id uuid,p_role_id uuid) returns integer
language sql stable security definer set search_path='' as $function$
  select pg_catalog.count(*)::integer from app.linkedin_inbound_dispositions disposition
  where disposition.disposition='quarantined' and disposition.review_version=1
    and private.linkedin_reply_quarantine_visible(disposition.observation_id,p_actor_member_id,p_scope,p_company_id,p_role_id);
$function$;
comment on function private.linkedin_reply_review_count(uuid,text,uuid,uuid) is 'Count of pending LinkedIn quarantines an actor sees under a Triage scope. Search does not apply.';

create function private.linkedin_reply_candidate_choices(p_observation_id uuid) returns jsonb
language sql stable security definer set search_path='' as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'enrollmentId',enrollment.id,'candidacyId',enrollment.candidacy_id,'candidateName',person.full_name,
      'companyId',role.company_id,'companyName',company.name,'roleId',role.id,'roleTitle',role.title,
      'enrollmentStatus',enrollment.status) order by enrollment.id),'[]'::jsonb)
  from private.linkedin_reply_link_choices(p_observation_id) candidate
  join app.sequence_enrollments enrollment on enrollment.id=candidate.enrollment_id
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  join app.roles role on role.id=membership.role_id
  join app.companies company on company.id=role.company_id
  join app.people person on person.id=enrollment.person_id;
$function$;
comment on function private.linkedin_reply_candidate_choices(uuid) is 'The exact offered link choices for one quarantined observation, shared by the list and detail reads.';

create function private.load_linkedin_reply_quarantines(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_scope text,p_company_id uuid,p_role_id uuid,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare rows_value jsonb; fetched integer;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_scope is null or p_scope not in ('my_roles','all_roles') or p_limit is null or p_limit not between 1 and 50 then return '{"outcome":"invalid_request"}'::jsonb; end if;
  with page as (
    select disposition.*,pg_catalog.row_number() over (order by disposition.occurred_at desc,disposition.observation_id desc) as ordinal
    from app.linkedin_inbound_dispositions disposition
    where disposition.disposition='quarantined' and disposition.review_version=1
      and private.linkedin_reply_quarantine_visible(disposition.observation_id,p_actor_member_id,p_scope,p_company_id,p_role_id)
    order by disposition.occurred_at desc,disposition.observation_id desc limit p_limit+1
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'observationId',page.observation_id,'version',page.review_version,'reasonCode',page.reason_code,
      'occurredAt',page.occurred_at,'reducedAt',page.reduced_at,
      'contentAvailable',private.linkedin_observation_reply_body(page.observation_id) is not null,
      'companyId',page.company_id,'companyName',company.name,'roleId',page.role_id,'roleTitle',role.title,'candidateName',person.full_name,
      'candidates',private.linkedin_reply_candidate_choices(page.observation_id))
      order by page.ordinal) filter (where page.ordinal<=p_limit),'[]'::jsonb),pg_catalog.count(*)::integer
  into rows_value,fetched
  from page
  left join app.companies company on company.id=page.company_id
  left join app.roles role on role.id=page.role_id
  left join app.people person on person.id=page.person_id;
  return pg_catalog.jsonb_build_object('outcome','loaded','rows',rows_value,'truncated',fetched>p_limit);
end
$function$;
comment on function private.load_linkedin_reply_quarantines(uuid,uuid,text,uuid,uuid,integer) is 'Member read of pending LinkedIn quarantines with their exact offered link choices. Carries no message body.';

create function private.load_linkedin_reply_quarantine_detail(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_observation_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare disposition_row app.linkedin_inbound_dispositions%rowtype; body_value text;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_observation_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  if not private.linkedin_reply_quarantine_visible(p_observation_id,p_actor_member_id,'all_roles',null,null) then return '{"outcome":"not_found"}'::jsonb; end if;
  select * into disposition_row from app.linkedin_inbound_dispositions where observation_id=p_observation_id;
  body_value:=private.linkedin_observation_reply_body(p_observation_id);
  return pg_catalog.jsonb_build_object('outcome','loaded','observationId',p_observation_id,'version',disposition_row.review_version,
    'reasonCode',disposition_row.reason_code,'occurredAt',disposition_row.occurred_at,
    'companyId',disposition_row.company_id,'companyName',(select name from app.companies where id=disposition_row.company_id),
    'roleId',disposition_row.role_id,'roleTitle',(select title from app.roles where id=disposition_row.role_id),
    'contentAvailable',body_value is not null,'body',body_value,'candidates',private.linkedin_reply_candidate_choices(p_observation_id));
end
$function$;
comment on function private.load_linkedin_reply_quarantine_detail(uuid,uuid,uuid) is 'The only read that returns a quarantined LinkedIn body, for one pending observation and only while its retained text is unredacted, with its offered link choices so any pending review is resolvable beyond the list page.';

create function private.resolve_linkedin_reply_quarantine(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_observation_id uuid,p_decision text,p_enrollment_id uuid,
  p_note text,p_expected_version bigint,p_idempotency_key uuid,p_correlation_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  disposition_row app.linkedin_inbound_dispositions%rowtype;
  observation_row app.linkedin_message_observations%rowtype;
  receipt app.idempotency_records%rowtype;
  normalized_note text;
  command_hash text;
  scope_value text;
  candidate_ids uuid[];
  capture_value jsonb;
  response_value jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  normalized_note:=nullif(pg_catalog.btrim(pg_catalog.normalize(coalesce(p_note,''),'NFC')),'');
  if p_observation_id is null or p_decision is null or p_decision not in ('link','dismiss') or p_expected_version is null or p_expected_version<1
    or p_idempotency_key is null or p_correlation_id is null
    or (p_decision='link' and (p_enrollment_id is null or normalized_note is not null))
    or (p_decision='dismiss' and p_enrollment_id is not null)
    or pg_catalog.char_length(normalized_note)>2000 then
    return '{"outcome":"invalid_request"}'::jsonb;
  end if;
  scope_value:='linkedin_reply_quarantine:'||p_observation_id::text;
  command_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object('actor',p_actor_member_id,'observation',p_observation_id,
    'decision',p_decision,'enrollment',p_enrollment_id,'note',normalized_note,'version',p_expected_version)::text,'UTF8')),'hex');
  select * into receipt from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
  if found then
    if receipt.request_hash<>command_hash then return '{"outcome":"idempotency_conflict"}'::jsonb; end if;
    return receipt.response_json||'{"replayed":true}'::jsonb;
  end if;
  select * into disposition_row from app.linkedin_inbound_dispositions where observation_id=p_observation_id and disposition='quarantined';
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  select pg_catalog.array_agg(candidate.enrollment_id order by candidate.enrollment_id) into candidate_ids from private.linkedin_reply_candidates(p_observation_id) candidate;
  perform private.lock_linkedin_reply_scope(candidate_ids,array[disposition_row.poll_id]);
  select * into observation_row from app.linkedin_message_observations where id=p_observation_id;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin-message:'||observation_row.provider_connection_id::text||':'||observation_row.identity_sha256,0));
  select * into observation_row from app.linkedin_message_observations where id=p_observation_id for update;
  select * into disposition_row from app.linkedin_inbound_dispositions where observation_id=p_observation_id for update;
  select * into receipt from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
  if found then
    if receipt.request_hash<>command_hash then return '{"outcome":"idempotency_conflict"}'::jsonb; end if;
    return receipt.response_json||'{"replayed":true}'::jsonb;
  end if;
  if exists(select 1 from app.linkedin_reply_quarantine_resolutions where observation_id=p_observation_id) then return '{"outcome":"already_resolved"}'::jsonb; end if;
  if disposition_row.review_version<>p_expected_version then
    return pg_catalog.jsonb_build_object('outcome','quarantine_conflict','version',disposition_row.review_version);
  end if;
  if p_decision='link' then
    if not exists(select 1 from private.linkedin_reply_link_choices(p_observation_id) choice where choice.enrollment_id=p_enrollment_id) then return '{"outcome":"enrollment_not_offered"}'::jsonb; end if;
    capture_value:=private.capture_linkedin_reply_internal(p_observation_id,p_enrollment_id,p_correlation_id);
  end if;
  insert into app.linkedin_reply_quarantine_resolutions(observation_id,decision,enrollment_id,message_id,actor_member_id,note,idempotency_key,correlation_id)
  values(p_observation_id,p_decision,p_enrollment_id,(capture_value->>'messageId')::uuid,p_actor_member_id,normalized_note,p_idempotency_key,p_correlation_id);
  update app.linkedin_inbound_dispositions set review_version=2 where observation_id=p_observation_id;
  response_value:=pg_catalog.jsonb_build_object('outcome','resolved','decision',p_decision,'conversationId',capture_value->>'conversationId','version',2,'replayed',false);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,response_json,started_at,completed_at,expires_at)
  values(scope_value,p_idempotency_key::text,command_hash,'completed',response_value,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values('linkedin.reply_quarantine_resolved','linkedin_message_observation',p_observation_id,'member',p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('decision',p_decision,'enrollmentId',p_enrollment_id,'messageId',capture_value->>'messageId','noted',normalized_note is not null),pg_catalog.transaction_timestamp());
  return response_value;
exception when sqlstate 'P0617' then
  return '{"outcome":"incomplete"}'::jsonb;
end
$function$;
comment on function private.resolve_linkedin_reply_quarantine(uuid,uuid,uuid,text,uuid,text,bigint,uuid,uuid) is 'Any active Member links one quarantined LinkedIn observation to an offered original enrollment (same internal capture as attribution) or dismisses it. Idempotent, version-checked and audited. Dismiss resumes nothing; stops stay terminal. Incomplete control inventory rolls back everything.';

-- Triage read doors gain a channel discriminator. The Email cores keep their
-- exact text; LinkedIn rows blank Email-only address, subject and send facts.
alter function private.load_triage_inbox(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer) rename to load_triage_inbox_without_channel;
alter function private.load_triage_counts(uuid,uuid,text,uuid,uuid,text) rename to load_triage_counts_without_channel;
alter function private.load_triage_badge(uuid,uuid) rename to load_triage_badge_without_channel;
alter function private.load_triage_thread(uuid,uuid,uuid) rename to load_triage_thread_without_channel;

create function private.load_triage_inbox(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_scope text,p_tab text,p_company_id uuid,p_role_id uuid,
  p_search text,p_include_closed boolean,p_cursor jsonb,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare original jsonb; rows_value jsonb;
begin
  original:=private.load_triage_inbox_without_channel(p_actor_member_id,p_actor_auth_user_id,p_scope,p_tab,p_company_id,p_role_id,p_search,p_include_closed,p_cursor,p_limit);
  if original->>'outcome' is distinct from 'loaded' then return original; end if;
  select coalesce(pg_catalog.jsonb_agg(case when conversation.channel='linkedin'
      then page.row_doc||pg_catalog.jsonb_build_object('channel','linkedin','senderAddress',null,'receivingMailboxAddress',null,'subject',null,
        'facts',(page.row_doc->'facts')||'{"latestReplyFromDifferentAddress":false,"providerStopPending":false}'::jsonb)
      else page.row_doc||'{"channel":"email"}'::jsonb end order by page.ordinal),'[]'::jsonb)
  into rows_value
  from pg_catalog.jsonb_array_elements(original->'rows') with ordinality page(row_doc,ordinal)
  left join app.conversations conversation on conversation.id=(page.row_doc->>'conversationId')::uuid;
  return pg_catalog.jsonb_set(original,'{rows}',rows_value,false);
end
$function$;
comment on function private.load_triage_inbox(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer) is 'Triage inbox rows with a channel discriminator. Email rows are the unchanged core rows plus channel; LinkedIn threads carry no Email address, subject or provider-stop facts.';

create function private.load_triage_counts(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_scope text,p_company_id uuid,p_role_id uuid,p_search text) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare original jsonb;
begin
  original:=private.load_triage_counts_without_channel(p_actor_member_id,p_actor_auth_user_id,p_scope,p_company_id,p_role_id,p_search);
  if original->>'outcome' is distinct from 'loaded' then return original; end if;
  return original||pg_catalog.jsonb_build_object('linkedinReviewCount',private.linkedin_reply_review_count(p_actor_member_id,p_scope,p_company_id,p_role_id));
end
$function$;
comment on function private.load_triage_counts(uuid,uuid,text,uuid,uuid,text) is 'Unchanged Triage tab counts plus pending LinkedIn quarantine reviews under the same scope and filters.';

create function private.load_triage_badge(p_actor_member_id uuid,p_actor_auth_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare original jsonb;
begin
  original:=private.load_triage_badge_without_channel(p_actor_member_id,p_actor_auth_user_id);
  if original->>'outcome' is distinct from 'loaded' then return original; end if;
  return original||pg_catalog.jsonb_build_object('linkedinReviewCount',private.linkedin_reply_review_count(p_actor_member_id,
    case when exists(select 1 from app.roles where assigned_member_id=p_actor_member_id) then 'my_roles' else 'all_roles' end,null,null));
end
$function$;
comment on function private.load_triage_badge(uuid,uuid) is 'Unchanged Triage badge count plus pending LinkedIn quarantine reviews under the badge default scope.';

-- Outbound LinkedIn messages are recorded as provider-sent with no name; they
-- went out as the conversation's LinkedIn sender, so that account names them.
create function private.linkedin_conversation_sender_name(p_conversation_id uuid) returns text
language sql stable security definer set search_path='' as $function$
  select account.full_name
  from app.conversations conversation
  join app.campaign_memberships membership on membership.candidacy_id=conversation.candidacy_id and membership.role_id=conversation.role_id
  join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id and enrollment.channel='linkedin'
  join app.linkedin_sender_accounts account on account.id=enrollment.linkedin_sender_account_id and account.company_id=conversation.company_id
  where conversation.id=p_conversation_id and conversation.channel='linkedin'
  order by enrollment.created_at desc,enrollment.id limit 1;
$function$;
comment on function private.linkedin_conversation_sender_name(uuid) is 'Full name of the LinkedIn sender account a LinkedIn conversation''s enrollment uses; null for other channels.';

create function private.load_triage_thread(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_conversation_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare original jsonb; channel_value text; messages_value jsonb; sender_name text;
begin
  original:=private.load_triage_thread_without_channel(p_actor_member_id,p_actor_auth_user_id,p_conversation_id);
  if original->>'outcome' is distinct from 'loaded' then return original; end if;
  select channel::text into channel_value from app.conversations where id=p_conversation_id;
  if channel_value is distinct from 'linkedin' then
    return pg_catalog.jsonb_set(original,'{thread}',(original->'thread')||'{"channel":"email"}'::jsonb,false);
  end if;
  sender_name:=private.linkedin_conversation_sender_name(p_conversation_id);
  select coalesce(pg_catalog.jsonb_agg(page.message_doc||'{"senderAddress":null,"recipientAddress":null}'::jsonb
      ||case when page.message_doc->>'direction'='outbound' and page.message_doc->>'senderDisplayName' is null and sender_name is not null
        then pg_catalog.jsonb_build_object('senderDisplayName',sender_name) else '{}'::jsonb end
      order by page.ordinal),'[]'::jsonb)
  into messages_value from pg_catalog.jsonb_array_elements(original#>'{thread,messages}') with ordinality page(message_doc,ordinal);
  return pg_catalog.jsonb_set(original,'{thread}',(original->'thread')||pg_catalog.jsonb_build_object('channel','linkedin','subject',null,
    'receivingMailboxAddress',null,'actionRow',null,'messages',messages_value,
    'submissionInFlight',coalesce((original#>>'{thread,actionRow,submissionInFlight}')::boolean,false),
    'availability',(original#>'{thread,availability}')||'{"replySend":false,"unmatchedLinking":false}'::jsonb,
    'ownerActive',coalesce(private.triage_thread_owner_is_live(p_conversation_id),false)),false);
end
$function$;
comment on function private.load_triage_thread(uuid,uuid,uuid) is 'Triage thread with a channel discriminator. A LinkedIn thread has no Email reply composer, send facts, unmatched linking or Email addresses; it carries Submit availability with submissionInFlight, ownerActive (the shared Triage owner guard) and names outbound messages after the LinkedIn sender.';

do $reply_send_channel$
declare definition_value text; anchor_value text:=$anchor$  if p_intro is null then
    raise exception using errcode='22023', message='Intro selection is invalid.';
  end if;
$anchor$;
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1 then raise exception 'Triage reply send channel anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,anchor_value||$guard$  if exists(select 1 from app.members member_row where member_row.id=p_actor_member_id and member_row.auth_user_id=p_actor_auth_user_id and member_row.status='active')
    and exists(select 1 from app.conversations conversation_row where conversation_row.id=p_conversation_id and conversation_row.channel='linkedin') then
    return query select 'channel_unsupported'::text,null::uuid,null::uuid,false;
    return;
  end if;
$guard$);
end
$reply_send_channel$;

-- The Slack card's transcript names provider-sent LinkedIn messages after the
-- conversation's LinkedIn sender rather than "Unknown".
do $transcript_author$
declare definition_value text; anchor_value text:=$anchor$sender_participant.display_name_snapshot, sender_participant.address_snapshot, 'Unknown'),$anchor$;
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.slack_transcript_line(uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1 then raise exception 'Slack transcript author anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,$new$sender_participant.display_name_snapshot, sender_participant.address_snapshot,
        case when message.channel = 'linkedin' and message.direction = 'outbound'
          then private.linkedin_conversation_sender_name(message.conversation_id) end, 'Unknown'),$new$);
end
$transcript_author$;

do $member_facts$
declare definition_value text; anchor_value text:=$anchor$'conversationId',null,'repliedAt',null) end) as value$anchor$;
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1 then raise exception 'LinkedIn Members reply anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,$new$'conversationId',replies.first_conversation_id,'repliedAt',replies.first_replied_at,
    'replyActivity',case when replies.first_replied_at is null then null else pg_catalog.jsonb_build_object('lastRepliedAt',replies.last_replied_at,'count',replies.reply_count) end) end) as value$new$);
  definition_value:=pg_catalog.pg_get_functiondef('private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure);
  anchor_value:=$anchor$  left join lateral (select action_values.value->'request' as request,action_values.value->'acceptance' as acceptance,action_values.value->'message' as message) actions on true$anchor$;
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1 then raise exception 'LinkedIn Members reply join anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,anchor_value||$new$
  left join lateral (
   select (pg_catalog.array_agg(captured.conversation_id order by captured.occurred_at,captured.message_id))[1] as first_conversation_id,
    pg_catalog.min(captured.occurred_at) as first_replied_at,pg_catalog.max(captured.occurred_at) as last_replied_at,pg_catalog.count(*)::integer as reply_count
   from (
    select message.id as message_id,message.conversation_id,message.occurred_at from app.linkedin_inbound_dispositions disposition
    join app.messages message on message.id=disposition.message_id where disposition.enrollment_id=enrollment.id and disposition.disposition='attributed'
    union all
    select message.id,message.conversation_id,message.occurred_at from app.linkedin_reply_quarantine_resolutions resolution
    join app.messages message on message.id=resolution.message_id where resolution.enrollment_id=enrollment.id and resolution.decision='link'
   ) captured having pg_catalog.count(*)>0
  ) replies on true$new$);
end
$member_facts$;

create or replace function private.linkedin_inbound_is_unsettled(p_enrollment_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.sequence_enrollments enrollment
    join app.linkedin_inbox_polls poll on poll.enrollment_id=enrollment.id
      or (poll.profile_url=pg_catalog.rtrim(enrollment.linkedin_profile_url,'/')||'/' and exists(select 1 from app.linkedin_sender_accounts account
        where account.id=enrollment.linkedin_sender_account_id and account.provider_account_id=poll.provider_account_id))
    join app.linkedin_message_observations observation on observation.poll_id=poll.id and observation.direction<>'outbound'
    left join app.linkedin_inbound_dispositions disposition on disposition.observation_id=observation.id
    where enrollment.id=p_enrollment_id
      and (poll.enrollment_id=enrollment.id or private.linkedin_enrollment_contact_start(enrollment.id)<=observation.occurred_at)
      and (disposition.observation_id is null or (disposition.disposition='quarantined' and disposition.review_version=1)));
$function$;
comment on function private.linkedin_inbound_is_unsettled(uuid) is 'Any persisted non-ME observation whose candidate set includes this enrollment and which is undisposed or a pending quarantine (including incomplete or failed reductions) holds every positive LinkedIn effect for that recipient.';

create or replace function private.linkedin_positive_effect_is_current(p_subject_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select coalesce((
    select subject.activation_generation is not null and activation.enabled and activation.generation=subject.activation_generation
      and not exists(select 1 from app.linkedin_control_executions execution where execution.operation='pause_campaign' and execution.stage_id=subject.stage_id and execution.closed_by_resume_id is null)
      and not exists(select 1 from app.linkedin_delivery_effect_members member join app.linkedin_stage_participations participant on participant.id=member.participation_id
        where member.subject_id=subject.id and (
          exists(select 1 from app.linkedin_control_executions execution where execution.operation='stop_lead' and (execution.participation_id=participant.id or execution.sequence_enrollment_id=participant.enrollment_id))
          or exists(select 1 from app.linkedin_control_intents intent where intent.kind in ('stop','local_stop') and (intent.participation_id=participant.id or intent.sequence_enrollment_id=participant.enrollment_id))
          or private.linkedin_inbound_is_unsettled(participant.enrollment_id)))
    from app.linkedin_delivery_effect_subjects subject
    join app.linkedin_campaign_stages stage on stage.id=subject.stage_id
    join app.linkedin_role_activations activation on activation.role_id=stage.role_id
    where subject.id=p_subject_id),false);
$function$;
comment on function private.linkedin_positive_effect_is_current(uuid) is 'Stale-positive fence for any future positive dispatch: the subject must carry the current enabled activation generation, with no open stage pause execution and no stop execution, stop intent or unsettled inbound observation on any frozen recipient. Missing facts are never current. No runtime grant.';

do $effect_subject_inbound$
declare definition_value text; anchor_value text:='  if exists(select 1 from app.linkedin_role_activations activation where activation.role_id=stage_row.role_id and not activation.enabled)';
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1 then raise exception 'LinkedIn delivery inbound fence anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,
    $guard$  if exists(select 1 from app.linkedin_stage_participations participant where participant.id=any(sorted_ids) and private.linkedin_inbound_is_unsettled(participant.enrollment_id)) then return '{"outcome":"not_ready"}'::jsonb; end if;
$guard$||anchor_value);
end
$effect_subject_inbound$;

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.guard_linkedin_inbound_disposition()',
    'private.guard_linkedin_reply_quarantine_resolution()',
    'private.linkedin_inbound_marker_is_proven(text)',
    'private.linkedin_thread_contest_start(uuid)',
    'private.linkedin_reply_candidates(uuid)',
    'private.linkedin_observation_reply_body(uuid)',
    'private.lock_linkedin_reply_scope(uuid[],uuid[])',
    'private.capture_linkedin_reply_internal(uuid,uuid,uuid)',
    'private.hold_linkedin_reply_candidates(uuid,uuid[],uuid)',
    'private.hold_linkedin_reply_people_without_controls(uuid,uuid[],uuid,text)',
    'private.linkedin_enrollment_contact_start(uuid)',
    'private.linkedin_profile_enrollments(text,text)',
    'private.linkedin_reply_link_choices(uuid)',
    'private.reduce_linkedin_inbound_observation(uuid)',
    'private.linkedin_reply_quarantine_visible(uuid,uuid,text,uuid,uuid)',
    'private.linkedin_reply_review_count(uuid,text,uuid,uuid)',
    'private.linkedin_reply_candidate_choices(uuid)',
    'private.load_linkedin_reply_quarantines(uuid,uuid,text,uuid,uuid,integer)',
    'private.load_linkedin_reply_quarantine_detail(uuid,uuid,uuid)',
    'private.resolve_linkedin_reply_quarantine(uuid,uuid,uuid,text,uuid,text,bigint,uuid,uuid)',
    'private.load_triage_inbox_without_channel(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer)',
    'private.load_triage_counts_without_channel(uuid,uuid,text,uuid,uuid,text)',
    'private.load_triage_badge_without_channel(uuid,uuid)',
    'private.load_triage_thread_without_channel(uuid,uuid,uuid)',
    'private.load_triage_inbox(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer)',
    'private.load_triage_counts(uuid,uuid,text,uuid,uuid,text)',
    'private.load_triage_badge(uuid,uuid)',
    'private.load_triage_thread(uuid,uuid,uuid)',
    'private.linkedin_inbound_is_unsettled(uuid)',
    'private.linkedin_positive_effect_is_current(uuid)',
    'private.linkedin_conversation_sender_name(uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.reduce_linkedin_inbound_observation(uuid) to provena_worker;
grant execute on function private.load_linkedin_reply_quarantines(uuid,uuid,text,uuid,uuid,integer),private.load_linkedin_reply_quarantine_detail(uuid,uuid,uuid),
  private.resolve_linkedin_reply_quarantine(uuid,uuid,uuid,text,uuid,text,bigint,uuid,uuid),
  private.load_triage_inbox(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer),private.load_triage_counts(uuid,uuid,text,uuid,uuid,text),
  private.load_triage_badge(uuid,uuid),private.load_triage_thread(uuid,uuid,uuid) to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.append_linkedin_enrollment_control(uuid,text,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.apply_reply_stop_cascade(uuid,timestamptz,uuid)') is null
    or pg_catalog.to_regprocedure('private.ensure_enrollment_conversation(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_triage_thread_with_client_state(uuid,uuid,uuid)') is null
    or not pg_catalog.has_function_privilege('provena_worker','private.reduce_linkedin_inbound_observation(uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.reduce_linkedin_inbound_observation(uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.resolve_linkedin_reply_quarantine(uuid,uuid,uuid,text,uuid,text,bigint,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.capture_linkedin_reply_internal(uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.load_triage_inbox_without_channel(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web','private.load_triage_thread(uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.linkedin_conversation_sender_name(uuid)','EXECUTE')
    or pg_catalog.has_table_privilege('provena_worker','app.linkedin_inbound_dispositions','SELECT')
    or private.linkedin_inbound_marker_is_proven('ME')
  then raise exception 'LinkedIn reply capture objects or grants invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261127081300','20261127081300',null);
reset search_path;
reset role;
commit;
