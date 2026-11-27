begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create function private.linkedin_delivery_member_id_valid(p_value text) returns boolean
language sql immutable security definer set search_path='' as $function$
  select coalesce(pg_catalog.length(p_value) between 1 and 4096 and p_value !~ '[[:cntrl:]]'
    and pg_catalog.btrim(p_value,E' \t\n\r\f' || pg_catalog.chr(11) || pg_catalog.chr(160) || pg_catalog.chr(65279) || pg_catalog.chr(5760) || pg_catalog.chr(8192) || pg_catalog.chr(8193) || pg_catalog.chr(8194) || pg_catalog.chr(8195) || pg_catalog.chr(8196) || pg_catalog.chr(8197) || pg_catalog.chr(8198) || pg_catalog.chr(8199) || pg_catalog.chr(8200) || pg_catalog.chr(8201) || pg_catalog.chr(8202) || pg_catalog.chr(8232) || pg_catalog.chr(8233) || pg_catalog.chr(8239) || pg_catalog.chr(8287) || pg_catalog.chr(12288))=p_value,false);
$function$;
comment on function private.linkedin_delivery_member_id_valid(text) is 'Opaque LinkedIn Stop identities must already be nonempty, unpadded and free of control characters. Reject malformed values instead of silently changing provider identity.';

create table app.linkedin_stage_participations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  stage_id uuid not null,
  enrollment_id uuid not null,
  company_id uuid not null,
  role_id uuid not null,
  version_id uuid not null,
  review_id uuid not null,
  sender_context_id uuid not null,
  sender_account_id uuid not null,
  physical_sender_id uuid not null,
  provider_connection_id uuid not null,
  provider_workspace_id text not null,
  provider_account_id text not null,
  profile_url text not null,
  rendering_fingerprint text not null,
  provider_list_id text,
  provider_campaign_id text,
  campaign_lead_id text,
  member_id text,
  membership_observed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_stage_participations_pkey primary key(id),
  constraint linkedin_stage_participations_binding_key unique(stage_id,enrollment_id),
  constraint linkedin_stage_participations_stage_fkey foreign key(stage_id) references app.linkedin_campaign_stages(id) on delete restrict,
  constraint linkedin_stage_participations_enrollment_fkey foreign key(enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint linkedin_stage_participations_role_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict,
  constraint linkedin_stage_participations_version_fkey foreign key(version_id) references app.linkedin_sequence_versions(id) on delete restrict,
  constraint linkedin_stage_participations_review_fkey foreign key(review_id) references app.linkedin_sequence_reviews(id) on delete restrict,
  constraint linkedin_stage_participations_context_fkey foreign key(sender_context_id) references app.linkedin_sequence_sender_contexts(id) on delete restrict,
  constraint linkedin_stage_participations_account_fkey foreign key(sender_account_id) references app.linkedin_sender_accounts(id) on delete restrict,
  constraint linkedin_stage_participations_physical_fkey foreign key(physical_sender_id) references app.linkedin_physical_senders(id) on delete restrict,
  constraint linkedin_stage_participations_connection_fkey foreign key(provider_connection_id) references app.provider_connections(id) on delete restrict,
  constraint linkedin_stage_participations_fingerprint_check check(rendering_fingerprint ~ '^[a-f0-9]{64}$'),
  constraint linkedin_stage_participations_profile_check check(profile_url ~ '^https://www[.]linkedin[.]com/in/[^/?#]+/$'),
  constraint linkedin_stage_participations_numeric_check check(provider_workspace_id ~ '^[1-9][0-9]{0,18}$' and provider_account_id ~ '^[1-9][0-9]{0,18}$'
    and (provider_list_id is null or provider_list_id ~ '^[1-9][0-9]{0,15}$') and (provider_campaign_id is null or provider_campaign_id ~ '^[1-9][0-9]{0,15}$')
    and (campaign_lead_id is null or campaign_lead_id ~ '^[1-9][0-9]{0,15}$')),
  constraint linkedin_stage_participations_member_check check(member_id is null or private.linkedin_delivery_member_id_valid(member_id)),
  constraint linkedin_stage_participations_membership_check check((membership_observed_at is null)=(campaign_lead_id is null and member_id is null)
    and ((campaign_lead_id is null)=(member_id is null)))
);
comment on table app.linkedin_stage_participations is 'Immutable original enrollment-to-stage lineage. Stored resources and exact observed campaign-lead/LinkedIn-member IDs remain distinct; association alone grants no delivery authority.';
comment on column app.linkedin_stage_participations.rendering_fingerprint is 'SHA256 of the entire immutable enrollment rendering JSON, including candidate first name; distinct from the stage fixed-input cohort hash.';
create index linkedin_stage_participations_role_idx on app.linkedin_stage_participations(role_id,enrollment_id,id);

create table app.linkedin_delivery_effect_subjects (
  id uuid not null default pg_catalog.gen_random_uuid(),
  stage_id uuid not null,
  operation text not null,
  scope_fingerprint text not null,
  request_fingerprint text not null,
  provider_list_id text not null,
  provider_campaign_id text not null,
  revision bigint not null default 0,
  possible_dispatch_at timestamptz,
  acknowledged_at timestamptz,
  unknown_at timestamptz,
  unknown_reason text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_delivery_effect_subjects_pkey primary key(id),
  constraint linkedin_delivery_effect_subjects_stage_fkey foreign key(stage_id) references app.linkedin_campaign_stages(id) on delete restrict,
  constraint linkedin_delivery_effect_subjects_scope_key unique(stage_id,operation,scope_fingerprint),
  constraint linkedin_delivery_effect_subjects_operation_check check(operation in ('import','start')),
  constraint linkedin_delivery_effect_subjects_fingerprints_check check(scope_fingerprint ~ '^[a-f0-9]{64}$' and request_fingerprint ~ '^[a-f0-9]{64}$'),
  constraint linkedin_delivery_effect_subjects_resources_check check(provider_list_id ~ '^[1-9][0-9]{0,15}$' and provider_campaign_id ~ '^[1-9][0-9]{0,15}$'),
  constraint linkedin_delivery_effect_subjects_revision_check check(revision>=0),
  constraint linkedin_delivery_effect_subjects_unknown_check check((unknown_at is null)=(unknown_reason is null)
    and (unknown_reason is null or unknown_reason in ('mutation_unresolved','read_unavailable','scope_mismatch','membership_conflict'))),
  constraint linkedin_delivery_effect_subjects_risk_check check((acknowledged_at is null and unknown_at is null) or possible_dispatch_at is not null)
);
comment on table app.linkedin_delivery_effect_subjects is 'Restrictive immutable import/Start subjects, independent of generic provider claim retention. Receipts and possible dispatch are not membership, contact or send permits. One Start scope cannot be replaced after uncertainty.';
create unique index linkedin_delivery_effect_subjects_start_key on app.linkedin_delivery_effect_subjects(stage_id,operation) where operation='start';

create table app.linkedin_delivery_effect_members (
  subject_id uuid not null,
  participation_id uuid not null,
  membership_observed_at timestamptz,
  constraint linkedin_delivery_effect_members_pkey primary key(subject_id,participation_id),
  constraint linkedin_delivery_effect_members_subject_fkey foreign key(subject_id) references app.linkedin_delivery_effect_subjects(id) on delete restrict,
  constraint linkedin_delivery_effect_members_participation_fkey foreign key(participation_id) references app.linkedin_stage_participations(id) on delete restrict
);
comment on table app.linkedin_delivery_effect_members is 'Frozen complete effect recipient scope. Shared Start includes every possibly imported retained recipient, including unknown and terminal work. Positive admission must revalidate this scope before any future HTTP.';
create index linkedin_delivery_effect_members_participation_idx on app.linkedin_delivery_effect_members(participation_id,subject_id);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['linkedin_stage_participations','linkedin_delivery_effect_subjects','linkedin_delivery_effect_members'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using(true)',table_name);
  end loop;
end
$tables$;

create function private.guard_linkedin_delivery_ledger() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then raise exception using errcode='55000',message='LinkedIn delivery lineage is retained'; end if;
  if tg_table_name='linkedin_stage_participations' then
    if (pg_catalog.to_jsonb(new)-array['provider_list_id','provider_campaign_id','campaign_lead_id','member_id','membership_observed_at'])
      is distinct from (pg_catalog.to_jsonb(old)-array['provider_list_id','provider_campaign_id','campaign_lead_id','member_id','membership_observed_at'])
      or (old.provider_list_id is not null and new.provider_list_id is distinct from old.provider_list_id)
      or (old.provider_campaign_id is not null and new.provider_campaign_id is distinct from old.provider_campaign_id)
      or (old.membership_observed_at is not null and (new.campaign_lead_id,new.member_id,new.membership_observed_at) is distinct from (old.campaign_lead_id,old.member_id,old.membership_observed_at))
    then raise exception using errcode='55000',message='LinkedIn participation identity is immutable'; end if;
  elsif tg_table_name='linkedin_delivery_effect_subjects' then
    if (pg_catalog.to_jsonb(new)-array['revision','possible_dispatch_at','acknowledged_at','unknown_at','unknown_reason'])
      is distinct from (pg_catalog.to_jsonb(old)-array['revision','possible_dispatch_at','acknowledged_at','unknown_at','unknown_reason'])
      or new.revision<old.revision
      or (old.possible_dispatch_at is not null and new.possible_dispatch_at is distinct from old.possible_dispatch_at)
      or (old.acknowledged_at is not null and new.acknowledged_at is distinct from old.acknowledged_at)
      or (old.unknown_at is not null and (new.unknown_at,new.unknown_reason) is distinct from (old.unknown_at,old.unknown_reason))
    then raise exception using errcode='55000',message='LinkedIn effect scope and uncertainty are immutable'; end if;
  elsif (new.subject_id,new.participation_id) is distinct from (old.subject_id,old.participation_id)
    or (old.membership_observed_at is not null and new.membership_observed_at is distinct from old.membership_observed_at) then
    raise exception using errcode='55000',message='LinkedIn effect membership is immutable';
  end if;
  return new;
end
$function$;
comment on function private.guard_linkedin_delivery_ledger() is 'Keep immutable original scope and sticky risk independent of expiring/deleted generic claims. Resource and membership identities can be established once, never retargeted.';
create trigger linkedin_stage_participations_immutable before update or delete on app.linkedin_stage_participations for each row execute function private.guard_linkedin_delivery_ledger();
create trigger linkedin_delivery_effect_subjects_immutable before update or delete on app.linkedin_delivery_effect_subjects for each row execute function private.guard_linkedin_delivery_ledger();
create trigger linkedin_delivery_effect_members_immutable before update or delete on app.linkedin_delivery_effect_members for each row execute function private.guard_linkedin_delivery_ledger();

create function private.linkedin_stage_participation_json(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $function$
  select pg_catalog.jsonb_build_object('participationId',id,'enrollmentId',enrollment_id,'stageId',stage_id,'companyId',company_id,'roleId',role_id,
    'versionId',version_id,'reviewId',review_id,'senderContextId',sender_context_id,'senderAccountId',sender_account_id,'physicalSenderId',physical_sender_id,
    'providerConnectionId',provider_connection_id,'workspaceId',provider_workspace_id,'providerAccountId',provider_account_id,'profileUrl',profile_url,
    'renderingFingerprint',rendering_fingerprint,'providerListId',provider_list_id,'providerCampaignId',provider_campaign_id,'campaignLeadId',campaign_lead_id,'memberId',member_id)
  from app.linkedin_stage_participations where id=p_id;
$function$;
comment on function private.linkedin_stage_participation_json(uuid) is 'Closed original participation view; distinct campaign-lead/member IDs remain nullable until exact positive membership evidence.';

create function private.linkedin_delivery_effect_subject_json(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $function$
  select pg_catalog.jsonb_build_object('subjectId',subject.id,'stageId',subject.stage_id,'operation',subject.operation,
    'participationIds',coalesce((select pg_catalog.jsonb_agg(member.participation_id order by member.participation_id) from app.linkedin_delivery_effect_members member where member.subject_id=subject.id),'[]'::jsonb),
    'scopeFingerprint',subject.scope_fingerprint,'requestFingerprint',subject.request_fingerprint,'revision',subject.revision,
    'possibleDispatchAt',subject.possible_dispatch_at,'acknowledgedAt',subject.acknowledged_at,'unknownAt',subject.unknown_at)
  from app.linkedin_delivery_effect_subjects subject where subject.id=p_id;
$function$;
comment on function private.linkedin_delivery_effect_subject_json(uuid) is 'Closed restrictive subject history. A receipt, risk marker or imported membership never grants contact authority.';

create function private.ensure_linkedin_stage_participation(p_enrollment_id uuid,p_stage_id uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  enrollment_row app.sequence_enrollments%rowtype;
  stage_row app.linkedin_campaign_stages%rowtype;
  participation_row app.linkedin_stage_participations%rowtype;
  account_row app.linkedin_sender_accounts%rowtype;
  role_id_value uuid;
  campaign_id_value uuid;
  fingerprint text;
  created boolean:=false;
begin
  if p_enrollment_id is null or p_stage_id is null or p_correlation_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select membership.role_id,membership.campaign_id into role_id_value,campaign_id_value
  from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  where enrollment.id=p_enrollment_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||role_id_value::text,0));
  perform 1 from app.roles where id=role_id_value for update;
  perform 1 from app.campaigns where id=campaign_id_value and role_id=role_id_value for update;
  select * into stage_row from app.linkedin_campaign_stages where id=p_stage_id for update;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  select * into enrollment_row from app.sequence_enrollments where id=p_enrollment_id for update;
  select * into account_row from app.linkedin_sender_accounts where id=enrollment_row.linkedin_sender_account_id;
  fingerprint:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(enrollment_row.linkedin_rendering_json::text,'UTF8')),'hex');
  if stage_row.company_id is distinct from enrollment_row.company_id or stage_row.role_id<>role_id_value or stage_row.campaign_id<>campaign_id_value
    or stage_row.version_id is distinct from enrollment_row.linkedin_version_id or stage_row.review_id is distinct from enrollment_row.linkedin_review_id
    or stage_row.sender_context_id is distinct from enrollment_row.linkedin_sender_context_id or stage_row.sender_account_id is distinct from enrollment_row.linkedin_sender_account_id
    or stage_row.provider_connection_id is distinct from enrollment_row.provider_connection_id or stage_row.physical_sender_id is distinct from account_row.physical_sender_id
    or stage_row.provider_connection_id is distinct from account_row.provider_connection_id or account_row.company_id is distinct from enrollment_row.company_id
    or stage_row.rendering_fingerprint is distinct from private.linkedin_stage_fixed_input_fingerprint((enrollment_row.linkedin_rendering_json->'inputs')-'{first_name}')
  then return '{"outcome":"conflict"}'::jsonb; end if;
  select * into participation_row from app.linkedin_stage_participations where stage_id=p_stage_id and enrollment_id=p_enrollment_id for update;
  if not found then
    insert into app.linkedin_stage_participations(stage_id,enrollment_id,company_id,role_id,version_id,review_id,sender_context_id,sender_account_id,physical_sender_id,provider_connection_id,provider_workspace_id,provider_account_id,profile_url,rendering_fingerprint,provider_list_id,provider_campaign_id)
    values(stage_row.id,enrollment_row.id,stage_row.company_id,stage_row.role_id,stage_row.version_id,stage_row.review_id,stage_row.sender_context_id,stage_row.sender_account_id,stage_row.physical_sender_id,stage_row.provider_connection_id,stage_row.provider_workspace_id,account_row.provider_account_id,pg_catalog.rtrim(enrollment_row.linkedin_profile_url,'/')||'/',fingerprint,stage_row.provider_list_id,stage_row.provider_campaign_id)
    returning * into participation_row;
    created:=true;
  elsif participation_row.rendering_fingerprint<>fingerprint or participation_row.provider_account_id<>account_row.provider_account_id
    or (participation_row.provider_list_id is not null and participation_row.provider_list_id is distinct from stage_row.provider_list_id)
    or (participation_row.provider_campaign_id is not null and participation_row.provider_campaign_id is distinct from stage_row.provider_campaign_id) then
    return '{"outcome":"conflict"}'::jsonb;
  else
    update app.linkedin_stage_participations set provider_list_id=coalesce(provider_list_id,stage_row.provider_list_id),provider_campaign_id=coalesce(provider_campaign_id,stage_row.provider_campaign_id)
    where id=participation_row.id;
  end if;
  if created then
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('linkedin.stage_participation_registered','linkedin_stage_participation',participation_row.id,'system',p_correlation_id,pg_catalog.jsonb_build_object('stageId',p_stage_id,'enrollmentId',p_enrollment_id),pg_catalog.transaction_timestamp());
  end if;
  return pg_catalog.jsonb_build_object('outcome',case when created then 'created' else 'replayed' end,'participation',private.linkedin_stage_participation_json(participation_row.id));
end
$function$;
comment on function private.ensure_linkedin_stage_participation(uuid,uuid,uuid) is 'Register exact immutable enrollment/stage lineage under Role then campaign ordering. Historical paused/closed work remains recoverable; this door grants no provider authority.';

create function private.ensure_linkedin_delivery_effect_subject(p_operation text,p_stage_id uuid,p_participation_ids uuid[],p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  stage_row app.linkedin_campaign_stages%rowtype;
  subject_row app.linkedin_delivery_effect_subjects%rowtype;
  participation_row app.linkedin_stage_participations%rowtype;
  role_id_value uuid;
  expected_ids uuid[];
  sorted_ids uuid[];
  scope_fingerprint_value text;
  request_fingerprint_value text;
  enrollment_id_value uuid;
begin
  if p_operation is null or p_operation not in ('import','start') or p_stage_id is null or p_correlation_id is null or p_participation_ids is null
    or pg_catalog.cardinality(p_participation_ids) not between 1 and 1000 or pg_catalog.array_position(p_participation_ids,null) is not null
    or pg_catalog.array_ndims(p_participation_ids)<>1
  then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select pg_catalog.array_agg(distinct id order by id) into sorted_ids from pg_catalog.unnest(p_participation_ids) id;
  if pg_catalog.cardinality(sorted_ids)<>pg_catalog.cardinality(p_participation_ids) or (p_operation='import' and pg_catalog.cardinality(sorted_ids)<>1) then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select role_id into role_id_value from app.linkedin_campaign_stages where id=p_stage_id;
  if not found then return '{"outcome":"not_ready"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||role_id_value::text,0));
  perform 1 from app.roles where id=role_id_value for update;
  perform 1 from app.campaigns where role_id=role_id_value for update;
  select * into stage_row from app.linkedin_campaign_stages where id=p_stage_id for update;
  if stage_row.provider_list_id is null or stage_row.provider_campaign_id is null then return '{"outcome":"not_ready"}'::jsonb; end if;
  if (select pg_catalog.count(*) from app.linkedin_stage_participations where id=any(sorted_ids) and stage_id=p_stage_id)<>pg_catalog.cardinality(sorted_ids) then return '{"outcome":"conflict"}'::jsonb; end if;
  if p_operation='start' then
    select pg_catalog.array_agg(distinct member.participation_id order by member.participation_id) into expected_ids
    from app.linkedin_delivery_effect_members member join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id
    where subject.stage_id=p_stage_id and subject.operation='import';
    if expected_ids is null then return '{"outcome":"not_ready"}'::jsonb; end if;
    if expected_ids is distinct from sorted_ids then return '{"outcome":"conflict"}'::jsonb; end if;
  end if;
  -- Share the enrollment fence with pre-contact release, without acquiring a
  -- Company ancestor after the Role/campaign locks. No HTTP follows this door.
  for enrollment_id_value in select enrollment_id from app.linkedin_stage_participations where id=any(sorted_ids) order by enrollment_id loop
    perform 1 from app.sequence_enrollments where id=enrollment_id_value for update;
  end loop;
  for participation_row in select * from app.linkedin_stage_participations where id=any(sorted_ids) order by id for update loop
    if participation_row.provider_list_id is not null and participation_row.provider_list_id<>stage_row.provider_list_id
      or participation_row.provider_campaign_id is not null and participation_row.provider_campaign_id<>stage_row.provider_campaign_id then return '{"outcome":"conflict"}'::jsonb; end if;
  end loop;
  scope_fingerprint_value:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.to_jsonb(sorted_ids)::text,'UTF8')),'hex');
  request_fingerprint_value:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object('stageId',stage_row.id,'operation',p_operation,'listId',stage_row.provider_list_id,'campaignId',stage_row.provider_campaign_id,
    'members',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',id,'rendering',rendering_fingerprint,'profile',profile_url,'account',provider_account_id) order by id) from app.linkedin_stage_participations where id=any(sorted_ids)))::text,'UTF8')),'hex');
  select * into subject_row from app.linkedin_delivery_effect_subjects where stage_id=p_stage_id and operation=p_operation and (scope_fingerprint=scope_fingerprint_value or p_operation='start') for update;
  if found then
    if subject_row.scope_fingerprint<>scope_fingerprint_value or subject_row.request_fingerprint<>request_fingerprint_value then return '{"outcome":"conflict"}'::jsonb; end if;
    return pg_catalog.jsonb_build_object('outcome','replayed','subject',private.linkedin_delivery_effect_subject_json(subject_row.id));
  end if;
  if exists(select 1 from app.outreach_person_reservations reservation join app.linkedin_stage_participations participant on participant.enrollment_id=reservation.enrollment_id
    where participant.id=any(sorted_ids) and reservation.released_at is not null) then return '{"outcome":"not_ready"}'::jsonb; end if;
  insert into app.linkedin_delivery_effect_subjects(stage_id,operation,scope_fingerprint,request_fingerprint,provider_list_id,provider_campaign_id)
  values(p_stage_id,p_operation,scope_fingerprint_value,request_fingerprint_value,stage_row.provider_list_id,stage_row.provider_campaign_id) returning * into subject_row;
  insert into app.linkedin_delivery_effect_members(subject_id,participation_id) select subject_row.id,id from pg_catalog.unnest(sorted_ids) id;
  update app.linkedin_stage_participations set provider_list_id=coalesce(provider_list_id,stage_row.provider_list_id),provider_campaign_id=coalesce(provider_campaign_id,stage_row.provider_campaign_id) where id=any(sorted_ids);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.delivery_subject_registered','linkedin_delivery_effect_subject',subject_row.id,'system',p_correlation_id,pg_catalog.jsonb_build_object('stageId',p_stage_id,'operation',p_operation,'memberCount',pg_catalog.cardinality(sorted_ids)),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','created','subject',private.linkedin_delivery_effect_subject_json(subject_row.id));
end
$function$;
comment on function private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid) is 'Freeze one import target or the complete retained possibly-imported Start scope. Scope changes conflict forever; neither registration nor replay authorizes HTTP or continuation.';

create function private.linkedin_delivery_json_keys(p_value jsonb,p_keys text[]) returns boolean
language sql immutable security definer set search_path='' as $function$
  select coalesce(pg_catalog.jsonb_typeof(p_value)='object' and p_value ?& p_keys
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(case when pg_catalog.jsonb_typeof(p_value)='object' then p_value else '{}'::jsonb end))=pg_catalog.cardinality(p_keys),false);
$function$;
comment on function private.linkedin_delivery_json_keys(jsonb,text[]) is 'Reject additional/missing evidence fields before storing restrictive provider facts.';

create function private.record_linkedin_delivery_effect_evidence(p_subject_id uuid,p_expected_revision bigint,p_evidence jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  subject_row app.linkedin_delivery_effect_subjects%rowtype;
  stage_row app.linkedin_campaign_stages%rowtype;
  participation_row app.linkedin_stage_participations%rowtype;
  role_id_value uuid;
  enrollment_id_value uuid;
  evidence_kind text;
  observed_at_value timestamptz;
  conflict_value boolean:=false;
  member_observed_at timestamptz;
begin
  if p_subject_id is null or p_expected_revision is null or p_expected_revision<0 or pg_catalog.jsonb_typeof(p_evidence) is distinct from 'object' then return '{"outcome":"invalid_request","revision":null}'::jsonb; end if;
  evidence_kind:=p_evidence->>'kind';
  if evidence_kind is null or evidence_kind not in ('dispatch_risk','acknowledgment','membership','unknown') then return '{"outcome":"invalid_request","revision":null}'::jsonb; end if;
  if not private.linkedin_delivery_json_keys(p_evidence,case evidence_kind
    when 'dispatch_risk' then array['kind','observedAt']
    when 'acknowledgment' then array['kind','observedAt','providerCampaignId']
    when 'membership' then array['kind','observedAt','participationId','providerCampaignId','providerAccountId','profileUrl','campaignLeadId','memberId']
    else array['kind','observedAt','reasonCode'] end)
    or pg_catalog.jsonb_typeof(p_evidence->'observedAt') is distinct from 'string'
    or coalesce(p_evidence->>'observedAt','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([.][0-9]+)?(Z|[+-]\d{2}:\d{2})$'
    or pg_catalog.length(p_evidence->>'observedAt')>64
  then return '{"outcome":"invalid_request","revision":null}'::jsonb; end if;
  observed_at_value:=(p_evidence->>'observedAt')::timestamptz;
  if observed_at_value>pg_catalog.clock_timestamp() then return '{"outcome":"invalid_request","revision":null}'::jsonb; end if;
  if evidence_kind='unknown' and coalesce(p_evidence->>'reasonCode','') not in ('mutation_unresolved','read_unavailable','scope_mismatch','membership_conflict') then return '{"outcome":"invalid_request","revision":null}'::jsonb; end if;
  if evidence_kind='membership' and (coalesce(p_evidence->>'participationId','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    or coalesce(p_evidence->>'campaignLeadId','') !~ '^[1-9][0-9]{0,15}$'
    or pg_catalog.jsonb_typeof(p_evidence->'memberId') is distinct from 'string' or not private.linkedin_delivery_member_id_valid(p_evidence->>'memberId')) then return '{"outcome":"invalid_request","revision":null}'::jsonb; end if;
  select stage.role_id into role_id_value from app.linkedin_delivery_effect_subjects subject join app.linkedin_campaign_stages stage on stage.id=subject.stage_id where subject.id=p_subject_id;
  if not found then return '{"outcome":"stale","revision":null}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||role_id_value::text,0));
  perform 1 from app.roles where id=role_id_value for update;
  perform 1 from app.campaigns where role_id=role_id_value for update;
  select stage.* into stage_row from app.linkedin_campaign_stages stage join app.linkedin_delivery_effect_subjects subject on subject.stage_id=stage.id where subject.id=p_subject_id for update of stage;
  for enrollment_id_value in select participant.enrollment_id from app.linkedin_stage_participations participant join app.linkedin_delivery_effect_members member on member.participation_id=participant.id where member.subject_id=p_subject_id order by participant.enrollment_id loop
    perform 1 from app.sequence_enrollments where id=enrollment_id_value for update;
  end loop;
  perform 1 from app.linkedin_stage_participations participant join app.linkedin_delivery_effect_members member on member.participation_id=participant.id where member.subject_id=p_subject_id order by participant.id for update of participant;
  select * into subject_row from app.linkedin_delivery_effect_subjects where id=p_subject_id for update;
  if evidence_kind in ('acknowledgment','membership') and p_evidence->>'providerCampaignId' is distinct from subject_row.provider_campaign_id then return pg_catalog.jsonb_build_object('outcome','conflict','revision',subject_row.revision); end if;
  if evidence_kind='membership' then
    select participant.* into participation_row
    from app.linkedin_stage_participations participant join app.linkedin_delivery_effect_members member on member.participation_id=participant.id
    where member.subject_id=p_subject_id and participant.id=(p_evidence->>'participationId')::uuid;
    member_observed_at:=(select membership_observed_at from app.linkedin_delivery_effect_members where subject_id=p_subject_id and participation_id=participation_row.id);
    if participation_row.id is null or p_evidence->>'providerAccountId' is distinct from participation_row.provider_account_id or p_evidence->>'profileUrl' is distinct from participation_row.profile_url then return pg_catalog.jsonb_build_object('outcome','conflict','revision',subject_row.revision); end if;
    conflict_value:=participation_row.membership_observed_at is not null and (participation_row.campaign_lead_id,participation_row.member_id) is distinct from (p_evidence->>'campaignLeadId',p_evidence->>'memberId');
    if not conflict_value and member_observed_at is not null then return pg_catalog.jsonb_build_object('outcome','replayed','revision',subject_row.revision); end if;
  elsif (evidence_kind='dispatch_risk' and subject_row.possible_dispatch_at is not null)
    or (evidence_kind='acknowledgment' and subject_row.acknowledged_at is not null)
    or (evidence_kind='unknown' and subject_row.unknown_at is not null) then return pg_catalog.jsonb_build_object('outcome','replayed','revision',subject_row.revision);
  end if;
  if subject_row.revision<>p_expected_revision then return pg_catalog.jsonb_build_object('outcome','stale','revision',subject_row.revision); end if;
  if evidence_kind='membership' and not conflict_value then
    update app.linkedin_stage_participations set campaign_lead_id=coalesce(campaign_lead_id,p_evidence->>'campaignLeadId'),member_id=coalesce(member_id,p_evidence->>'memberId'),membership_observed_at=coalesce(membership_observed_at,observed_at_value) where id=participation_row.id;
    update app.linkedin_delivery_effect_members set membership_observed_at=observed_at_value where subject_id=p_subject_id and participation_id=participation_row.id;
  end if;
  update app.linkedin_delivery_effect_subjects set revision=revision+1,possible_dispatch_at=coalesce(possible_dispatch_at,observed_at_value),
    acknowledged_at=case when evidence_kind='acknowledgment' then coalesce(acknowledged_at,observed_at_value) else acknowledged_at end,
    unknown_at=case when evidence_kind='unknown' or conflict_value then coalesce(unknown_at,observed_at_value) else unknown_at end,
    unknown_reason=case when conflict_value then coalesce(unknown_reason,'membership_conflict') when evidence_kind='unknown' then coalesce(unknown_reason,p_evidence->>'reasonCode') else unknown_reason end
  where id=p_subject_id returning * into subject_row;
  return pg_catalog.jsonb_build_object('outcome',case when conflict_value then 'conflict' else 'recorded' end,'revision',subject_row.revision);
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then
  return '{"outcome":"invalid_request","revision":null}'::jsonb;
end
$function$;
comment on function private.record_linkedin_delivery_effect_evidence(uuid,bigint,jsonb) is 'CAS closed restrictive facts against immutable sender/profile/resource scope, including late evidence after stop/closure. Acknowledgment, membership and uncertainty never change contact/acceptance clocks or permit another effect.';

create function private.load_linkedin_delivery_control_targets(p_role_id uuid,p_enrollment_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare targets_value jsonb;
begin
  if p_role_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  if not exists(select 1 from app.roles where id=p_role_id) or (p_enrollment_id is not null and not exists(select 1 from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where enrollment.id=p_enrollment_id and membership.role_id=p_role_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null)) then return '{"outcome":"not_found"}'::jsonb; end if;
  if (select pg_catalog.count(*) from app.linkedin_stage_participations where role_id=p_role_id and (p_enrollment_id is null or enrollment_id=p_enrollment_id))>1000 then return '{"outcome":"incomplete"}'::jsonb; end if;
  select coalesce(pg_catalog.jsonb_agg(private.linkedin_stage_participation_json(participant.id)||pg_catalog.jsonb_build_object(
    'state',case when participant.membership_observed_at is not null then 'membership_observed' when exists(select 1 from app.linkedin_delivery_effect_members member join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id where member.participation_id=participant.id and subject.operation='import') then 'possible_import' else 'not_attempted' end,
    'subjects',coalesce((select pg_catalog.jsonb_agg(private.linkedin_delivery_effect_subject_json(subject.id) order by subject.id) from app.linkedin_delivery_effect_subjects subject join app.linkedin_delivery_effect_members member on member.subject_id=subject.id where member.participation_id=participant.id),'[]'::jsonb)
  ) order by participant.id),'[]'::jsonb) into targets_value
  from app.linkedin_stage_participations participant where participant.role_id=p_role_id and (p_enrollment_id is null or participant.enrollment_id=p_enrollment_id);
  return pg_catalog.jsonb_build_object('outcome','loaded','targets',targets_value);
end
$function$;
comment on function private.load_linkedin_delivery_control_targets(uuid,uuid) is 'All retained original targets across versions/senders/terminal states, independent of current provider health. Unknown member IDs stay explicit. Oversized scope is incomplete, never a false empty/partial control inventory.';

create function private.repair_linkedin_stage_participations(p_stage_id uuid,p_correlation_id uuid) returns void
language plpgsql volatile security definer set search_path='' as $function$
declare enrollment_id_value uuid; result_value jsonb;
begin
  for enrollment_id_value in
    select enrollment.id from app.sequence_enrollments enrollment
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    join app.linkedin_campaign_stages stage on stage.id=p_stage_id and stage.company_id=enrollment.company_id and stage.role_id=membership.role_id and stage.campaign_id=membership.campaign_id
      and stage.version_id=enrollment.linkedin_version_id and stage.review_id=enrollment.linkedin_review_id and stage.sender_context_id=enrollment.linkedin_sender_context_id
      and stage.sender_account_id=enrollment.linkedin_sender_account_id and stage.provider_connection_id=enrollment.provider_connection_id
      and stage.rendering_fingerprint=private.linkedin_stage_fixed_input_fingerprint((enrollment.linkedin_rendering_json->'inputs')-'{first_name}')
    where enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null order by enrollment.id
  loop
    result_value:=private.ensure_linkedin_stage_participation(enrollment_id_value,p_stage_id,p_correlation_id);
    if result_value->>'outcome' not in ('created','replayed') then
      raise exception using errcode='23514',message='Original LinkedIn stage participation cannot be reconciled';
    end if;
  end loop;
end
$function$;
comment on function private.repair_linkedin_stage_participations(uuid,uuid) is 'Internal transactional binding repair for every exact frozen cohort member, including retained terminal enrollments. No current sender replacement or status filter can migrate history.';

alter function private.install_linkedin_campaign_stage(uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid) rename to install_linkedin_campaign_stage_without_participations;
revoke all on function private.install_linkedin_campaign_stage_without_participations(uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create function private.install_linkedin_campaign_stage(p_role_id uuid,p_version_id uuid,p_sender_context_id uuid,p_review_id uuid,p_sender_account_id uuid,p_fixed_inputs jsonb,p_stage text,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare result_value jsonb;
begin
  result_value:=private.install_linkedin_campaign_stage_without_participations(p_role_id,p_version_id,p_sender_context_id,p_review_id,p_sender_account_id,p_fixed_inputs,p_stage,p_correlation_id);
  if result_value->>'outcome'='accepted' then perform private.repair_linkedin_stage_participations((result_value->>'stageId')::uuid,p_correlation_id); end if;
  return result_value;
end
$function$;
comment on function private.install_linkedin_campaign_stage(uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid) is 'Preserve the inactive-stage request wire contract while atomically binding exact original enrollments before commit. No delivery authority is added.';

alter function private.request_linkedin_stage_preparation(uuid,uuid,jsonb) rename to request_linkedin_stage_preparation_without_participations;
revoke all on function private.request_linkedin_stage_preparation_without_participations(uuid,uuid,jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create function private.request_linkedin_stage_preparation(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare result_value jsonb;
begin
  result_value:=private.request_linkedin_stage_preparation_without_participations(p_actor_member_id,p_actor_auth_user_id,p_command);
  if result_value->>'outcome'='accepted' then
    perform private.repair_linkedin_stage_participations((result_value->>'stageId')::uuid,(p_command->>'correlationId')::uuid);
  end if;
  return result_value;
end
$function$;
comment on function private.request_linkedin_stage_preparation(uuid,uuid,jsonb) is 'Retain Member scope/idempotency/CAS behavior and repair association on accepted receipt replay in the same transaction. No caller-supplied recipient/sender identity is accepted.';

alter function private.request_linkedin_stage_for_enrollment(uuid,text,uuid) rename to request_linkedin_stage_for_enrollment_without_participations;
revoke all on function private.request_linkedin_stage_for_enrollment_without_participations(uuid,text,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create function private.request_linkedin_stage_for_enrollment(p_enrollment_id uuid,p_stage text,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare result_value jsonb; stage_id_value uuid;
begin
  result_value:=private.request_linkedin_stage_for_enrollment_without_participations(p_enrollment_id,p_stage,p_correlation_id);
  if result_value->>'outcome'='accepted' then return result_value; end if;
  if p_enrollment_id is null or p_stage not in ('invite','message') or p_correlation_id is null then return result_value; end if;
  select stage.id into stage_id_value from app.linkedin_campaign_stages stage
  join app.sequence_enrollments enrollment on enrollment.id=p_enrollment_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id=stage.version_id
    and enrollment.linkedin_sender_context_id=stage.sender_context_id and enrollment.linkedin_sender_account_id=stage.sender_account_id and enrollment.linkedin_review_id=stage.review_id
    and enrollment.company_id=stage.company_id and enrollment.provider_connection_id=stage.provider_connection_id
    and private.linkedin_stage_fixed_input_fingerprint((enrollment.linkedin_rendering_json->'inputs')-'{first_name}')=stage.rendering_fingerprint
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id and membership.role_id=stage.role_id and membership.campaign_id=stage.campaign_id
  where stage.stage=p_stage;
  if found then
    perform private.repair_linkedin_stage_participations(stage_id_value,p_correlation_id);
  end if;
  return result_value;
end
$function$;
comment on function private.request_linkedin_stage_for_enrollment(uuid,text,uuid) is 'Original worker stage request preserves exact response semantics. Existing historical cohort associations can be repaired after stop/closure without requesting, resuming or authorizing provider work.';

create or replace function private.enrollment_has_no_dispatch_proof(p_enrollment_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.sequence_enrollments enrollment where enrollment.id=p_enrollment_id and (
    (enrollment.channel='email' and exists(select 1 from app.send_release_batch_members member where member.sequence_enrollment_id=enrollment.id and member.outcome='not_dispatched'))
    or (enrollment.channel='linkedin' and enrollment.status in ('stopped','failed')
      and (select pg_catalog.count(*) from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id)=3
      and not exists(select 1 from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id and (action.provider_attempted_at is not null or action.actual_sent_at is not null or action.state='unknown'))
      and not exists(select 1 from app.linkedin_stage_participations participant join app.linkedin_delivery_effect_members member on member.participation_id=participant.id join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id where participant.enrollment_id=enrollment.id))
  ));
$function$;
comment on function private.enrollment_has_no_dispatch_proof(uuid) is 'Canonical email proof remains unchanged. Terminal never-attempted LinkedIn actions also require no unresolved durable delivery subject. Registration alone is not contact, but an unresolved subject cannot prove absence after generic claim deletion.';

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.linkedin_delivery_member_id_valid(text)',
    'private.guard_linkedin_delivery_ledger()',
    'private.linkedin_stage_participation_json(uuid)',
    'private.linkedin_delivery_effect_subject_json(uuid)',
    'private.linkedin_delivery_json_keys(jsonb,text[])',
    'private.repair_linkedin_stage_participations(uuid,uuid)',
    'private.install_linkedin_campaign_stage(uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid)',
    'private.request_linkedin_stage_preparation(uuid,uuid,jsonb)',
    'private.request_linkedin_stage_for_enrollment(uuid,text,uuid)',
    'private.ensure_linkedin_stage_participation(uuid,uuid,uuid)',
    'private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid)',
    'private.record_linkedin_delivery_effect_evidence(uuid,bigint,jsonb)',
    'private.load_linkedin_delivery_control_targets(uuid,uuid)',
    'private.enrollment_has_no_dispatch_proof(uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.request_linkedin_stage_preparation(uuid,uuid,jsonb) to provena_web;
grant execute on function private.request_linkedin_stage_for_enrollment(uuid,text,uuid),private.ensure_linkedin_stage_participation(uuid,uuid,uuid),private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid),private.record_linkedin_delivery_effect_evidence(uuid,bigint,jsonb),private.load_linkedin_delivery_control_targets(uuid,uuid) to provena_worker;

do $check$
begin
  if not pg_catalog.has_function_privilege('provena_worker','private.ensure_linkedin_stage_participation(uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.request_linkedin_stage_for_enrollment_without_participations(uuid,text,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.record_linkedin_delivery_effect_evidence(uuid,bigint,jsonb)','EXECUTE')
  then raise exception 'LinkedIn delivery ledger grants invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261127080900','20261117030958',null);
reset search_path;
reset role;
commit;
