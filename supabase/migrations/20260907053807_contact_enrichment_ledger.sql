begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create table app.enrichment_policy (
  singleton boolean primary key default true check((singleton) is true),
  reuse_freshness_days integer not null default 90 check((reuse_freshness_days > 0) is true),
  pending_slow_after_minutes integer not null default 15 check((pending_slow_after_minutes > 0) is true),
  retry_budget_attempts integer not null default 5 check((retry_budget_attempts > 0) is true),
  retry_budget_hours integer not null default 24 check((retry_budget_hours > 0) is true),
  attempt_lease_minutes integer not null default 10 check((attempt_lease_minutes > 0) is true),
  call_spacing_seconds integer not null default 6 check((call_spacing_seconds >= 6) is true),
  call_permit_seconds integer not null default 40 check((call_permit_seconds > 30) is true),
  person_call_spacing_seconds integer not null default 60 check((person_call_spacing_seconds >= 60) is true),
  dispatch_recovery_limit integer not null default 2 check((dispatch_recovery_limit >= 0) is true),
  dispatch_recovery_after_minutes integer not null default 15 check((dispatch_recovery_after_minutes > 0) is true),
  credit_price_minor bigint,
  currency text,
  updated_by_member_id uuid references app.members(id) on delete restrict,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint enrichment_policy_price_check check((
    (credit_price_minor is null and currency is null) or
    (credit_price_minor between 0 and 9007199254740991 and currency ~ '^[A-Z]{3}$')) is true)
);
insert into app.enrichment_policy(singleton) values(true);

alter table app.campaign_publication_batches
  add column enrichment_generation bigint not null default 0,
  add column enrichment_request_outbox_id uuid references app.outbox_events(id) on delete restrict deferrable initially deferred,
  add column enrichment_retry_idempotency_key text,
  add column enrichment_dispatch_state text not null default 'unbound',
  add column enrichment_generation_started_at timestamptz,
  add column enrichment_registered_at timestamptz,
  add column enrichment_parent_claimed_at timestamptz,
  add column enrichment_delivery_ordinal bigint not null default 0,
  add column enrichment_delivery_correlation_id uuid,
  add column enrichment_dispatch_acknowledged_at timestamptz,
  add column enrichment_recovery_count integer not null default 0,
  add column enrichment_recovery_at timestamptz,
  add column enrichment_halt_code text,
  add column enrichment_halted_at timestamptz,
  add constraint enrichment_batch_generation_check check((enrichment_generation between 0 and 9007199254740991) is true),
  add constraint enrichment_batch_dispatch_check check((enrichment_dispatch_state in ('unbound','queued','registered','held','exhausted')) is true),
  add constraint enrichment_batch_recovery_check check((enrichment_delivery_ordinal between 0 and 9007199254740991 and enrichment_recovery_count >= 0) is true),
  add constraint enrichment_batch_request_check check((
    (enrichment_generation=0 and enrichment_retry_idempotency_key is null) or
    (enrichment_generation>0 and enrichment_request_outbox_id is not null and enrichment_retry_idempotency_key ~ '^[A-Za-z0-9._:-]{1,200}$')) is true),
  add constraint enrichment_batch_halt_check check((
    (enrichment_halt_code is null and enrichment_halted_at is null) or
    (enrichment_halt_code in ('role_inactive','provider_not_configured','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed','dispatch_failed') and enrichment_halted_at is not null)) is true);

create function private.guard_enrichment_batch_fields()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'DELETE' or
    (new.id,new.campaign_id,new.campaign_version_id,new.published_by_member_id,new.idempotency_key,
     new.confirmed_at,new.created_at,new.request_hash,new.excluded_json) is distinct from
    (old.id,old.campaign_id,old.campaign_version_id,old.published_by_member_id,old.idempotency_key,
     old.confirmed_at,old.created_at,old.request_hash,old.excluded_json)
  then raise exception using errcode='55000', message='Publication history is immutable.'; end if;
  return new;
end
$function$;
drop trigger campaign_publication_batches_immutable on app.campaign_publication_batches;
create trigger campaign_publication_batches_immutable before update or delete on app.campaign_publication_batches
for each row execute function private.guard_enrichment_batch_fields();

alter table app.campaign_memberships add constraint campaign_memberships_enrichment_scope_key
  unique(id,publication_batch_id,person_id);
create table app.enrichment_work_items (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  campaign_membership_id uuid not null,
  publication_batch_id uuid not null references app.campaign_publication_batches(id) on delete restrict,
  person_id uuid not null references app.people(id) on delete restrict,
  generation bigint not null check((generation between 0 and 9007199254740991) is true),
  request_outbox_id uuid not null references app.outbox_events(id) on delete restrict deferrable initially deferred,
  state text not null default 'queued', reason_code text,
  current_attempt_id uuid,
  claim_token uuid, lease_expires_at timestamptz,
  next_eligible_at timestamptz,
  resolved_contact_method_id uuid,
  delivery_ordinal bigint not null default 0 check((delivery_ordinal between 0 and 9007199254740991) is true),
  delivery_correlation_id uuid,
  dispatch_acknowledged_at timestamptz,
  last_claimed_delivery_ordinal bigint,
  last_claimed_at timestamptz,
  recovery_count integer not null default 0 check((recovery_count>=0) is true),
  recovery_at timestamptz,
  ambiguity_replacements_used smallint not null default 0 check((ambiguity_replacements_used in(0,1)) is true),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint enrichment_work_member_generation_key unique(campaign_membership_id,generation),
  constraint enrichment_work_attempt_scope_key unique(id,generation,campaign_membership_id,person_id),
  -- The PK already guarantees this tuple; an explicit key makes Prisma's
  -- inferred one-to-one current-attempt relation representable.
  constraint enrichment_work_current_attempt_key unique(current_attempt_id,id,generation),
  constraint enrichment_work_membership_fkey foreign key(campaign_membership_id,publication_batch_id,person_id)
    references app.campaign_memberships(id,publication_batch_id,person_id) on delete restrict,
  constraint enrichment_work_contact_fkey foreign key(resolved_contact_method_id,person_id)
    references app.contact_methods(id,person_id) on delete restrict,
  constraint enrichment_work_claim_delivery_check check((
    (last_claimed_delivery_ordinal is null and last_claimed_at is null) or
    (last_claimed_delivery_ordinal between 0 and delivery_ordinal and last_claimed_at is not null)) is true),
  constraint enrichment_work_owner_check check((
    (state='processing' and current_attempt_id is not null and claim_token is not null and lease_expires_at is not null) or
    (state<>'processing' and claim_token is null and lease_expires_at is null)) is true),
  constraint enrichment_work_state_check check((
    (state='queued' and reason_code is null and next_eligible_at is null and resolved_contact_method_id is null) or
    (state='processing' and reason_code is null and next_eligible_at is null and resolved_contact_method_id is null) or
    (state='waiting' and reason_code in ('retry_budget','person_spacing','person_in_flight','call_gate','provider_cooldown','publication_order','provider_rate_limited','provider_unavailable') and next_eligible_at is not null and resolved_contact_method_id is null) or
    (state='completed' and reason_code is null and resolved_contact_method_id is not null and next_eligible_at is null) or
    (state='miss' and reason_code in ('unverified','invalid','work_only','not_found') and next_eligible_at is null and resolved_contact_method_id is null) or
    (state='blocked' and reason_code='suppressed' and next_eligible_at is null and resolved_contact_method_id is null) or
    (state='held' and reason_code in ('role_inactive','provider_not_configured','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed','dispatch_failed') and next_eligible_at is null and resolved_contact_method_id is null) or
    (state='failed' and reason_code in ('provider_not_configured','provider_invalid_request','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_rate_limited','provider_unavailable','provider_timeout','provider_response_malformed','missing_identifier','dispatch_failed','ambiguous','retries_exhausted') and resolved_contact_method_id is null)) is true)
);
create index enrichment_work_batch_page_idx on app.enrichment_work_items(publication_batch_id,generation,id);
create index enrichment_work_recovery_idx on app.enrichment_work_items(recovery_at,id);
create index enrichment_work_person_idx on app.enrichment_work_items(person_id,id);

create table app.enrichment_call_gate (
  singleton boolean primary key default true check((singleton) is true),
  permit_id uuid, work_item_id uuid references app.enrichment_work_items(id) on delete restrict,
  claim_token uuid, acquired_at timestamptz, expires_at timestamptz,
  last_released_at timestamptz,
  next_allowed_at timestamptz not null default '-infinity',
  cooldown_until timestamptz,
  constraint enrichment_gate_permit_check check((
    (permit_id is null and work_item_id is null and claim_token is null and acquired_at is null and expires_at is null) or
    (permit_id is not null and work_item_id is not null and claim_token is not null and acquired_at is not null and expires_at>acquired_at)) is true)
);

alter table app.enrichment_attempts
  add column provider_credits_used numeric,
  add column provider_request_id text,
  add column provider_status text,
  add column identity_match text,
  add column work_item_id uuid,
  add column work_generation bigint,
  add column claim_token uuid,
  add column call_admitted_at timestamptz,
  add column call_permit_id uuid,
  add column provider_dispatched boolean,
  add column active_person_id uuid generated always as (case when status in ('pending','processing') then person_id else null::uuid end) stored,
  add constraint enrichment_attempt_work_scope_fkey foreign key(work_item_id,work_generation,campaign_membership_id,person_id)
    references app.enrichment_work_items(id,generation,campaign_membership_id,person_id) on delete restrict deferrable initially deferred,
  add constraint enrichment_attempt_current_scope_key unique(id,work_item_id,work_generation),
  add constraint enrichment_attempt_evidence_check check((
    (work_item_id is null and work_generation is null and claim_token is null and call_admitted_at is null and call_permit_id is null) or
    (work_item_id is not null and work_generation is not null and claim_token is not null and call_admitted_at is not null and call_permit_id is not null and provider='crust' and raw_payload_ref is null)) is true),
  add constraint enrichment_attempt_credits_check check((provider_credits_used is null or (provider_credits_used >= 0 and provider_credits_used <= 9007199254740991)) is true),
  add constraint enrichment_attempt_request_check check((provider_request_id is null or provider_request_id ~ '^[A-Za-z0-9._:-]{1,200}$') is true),
  add constraint enrichment_attempt_status_check check((provider_status is null or provider_status in ('deliverable','catch_all','unknown','invalid','unrecognized')) is true),
  add constraint enrichment_attempt_identity_check check((identity_match is null or identity_match in ('matched','none','uncertain')) is true),
  add constraint enrichment_attempt_terminal_check check((work_item_id is null or
    ((status in ('pending','processing') and error_code is null and outcome is null and identity_match is null and contact_method_id is null) or
     (status='succeeded' and error_code is null and outcome in ('verified_personal','work_only','unverified','not_found','invalid') and identity_match is not null and (outcome='verified_personal')=(contact_method_id is not null)) or
     (status in ('failed','dead_lettered') and outcome='error' and error_code in ('provider_not_configured','provider_invalid_request','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_rate_limited','provider_unavailable','provider_timeout','provider_response_malformed','ambiguous') and identity_match is null and contact_method_id is null))) is true);
create unique index enrichment_attempt_active_person_key on app.enrichment_attempts(active_person_id);
create index enrichment_attempt_person_admitted_idx on app.enrichment_attempts(person_id,call_admitted_at,id);
create index enrichment_attempt_member_budget_idx on app.enrichment_attempts(campaign_membership_id,call_admitted_at,id);
create index enrichment_attempt_success_cohort_idx on app.enrichment_attempts(provider,completed_at,id);
alter table app.enrichment_work_items add constraint enrichment_work_current_attempt_fkey
  foreign key(current_attempt_id,id,generation) references app.enrichment_attempts(id,work_item_id,work_generation)
  deferrable initially deferred;

create function private.guard_enrichment_attempt()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if old.work_item_id is not null and (tg_op='DELETE' or old.status in ('succeeded','failed','dead_lettered') or
    (new.id,new.campaign_membership_id,new.candidacy_id,new.person_id,new.provider_connection_id,new.provider,
     new.attempt_number,new.idempotency_key,new.work_item_id,new.work_generation,new.claim_token,new.call_admitted_at,new.call_permit_id,new.requested_at)
    is distinct from
    (old.id,old.campaign_membership_id,old.candidacy_id,old.person_id,old.provider_connection_id,old.provider,
     old.attempt_number,old.idempotency_key,old.work_item_id,old.work_generation,old.claim_token,old.call_admitted_at,old.call_permit_id,old.requested_at))
  then raise exception using errcode='55000',message='Enrichment attempt history is immutable.'; end if;
  if tg_op='DELETE' then return old;end if;
  return new;
end
$function$;
create trigger enrichment_attempt_immutable before update or delete on app.enrichment_attempts
for each row execute function private.guard_enrichment_attempt();

create function private.enrichment_timestamp(p_value timestamptz)
returns text language sql immutable strict set search_path = '' as $function$
  select pg_catalog.to_char(p_value at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$function$;
create function private.current_enrichment_policy()
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('reuseFreshnessDays',reuse_freshness_days,'pendingSlowAfterMinutes',pending_slow_after_minutes,
    'retryBudgetAttempts',retry_budget_attempts,'retryBudgetHours',retry_budget_hours,'attemptLeaseMinutes',attempt_lease_minutes,
    'callSpacingSeconds',call_spacing_seconds,'callPermitSeconds',call_permit_seconds,'personCallSpacingSeconds',person_call_spacing_seconds,
    'dispatchRecoveryLimit',dispatch_recovery_limit,'dispatchRecoveryAfterMinutes',dispatch_recovery_after_minutes,
    'creditPriceMinor',credit_price_minor,'currency',currency,'updatedByMemberId',updated_by_member_id,
    'updatedAt',private.enrichment_timestamp(updated_at)) from app.enrichment_policy where singleton;
$function$;
create function private.enrichment_work_state(p_work app.enrichment_work_items)
returns jsonb language sql immutable set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('state',p_work.state) || case p_work.state
    when 'processing' then pg_catalog.jsonb_build_object('attemptId',p_work.current_attempt_id,'claimToken',p_work.claim_token,'leaseExpiresAt',private.enrichment_timestamp(p_work.lease_expires_at))
    when 'waiting' then pg_catalog.jsonb_build_object('reasonCode',p_work.reason_code,'nextEligibleAt',private.enrichment_timestamp(p_work.next_eligible_at))
    when 'completed' then pg_catalog.jsonb_build_object('contactMethodId',p_work.resolved_contact_method_id)
    when 'failed' then pg_catalog.jsonb_build_object('reasonCode',p_work.reason_code,'nextEligibleAt',private.enrichment_timestamp(p_work.next_eligible_at))
    when 'queued' then '{}'::jsonb
    else pg_catalog.jsonb_build_object('reasonCode',p_work.reason_code) end;
$function$;
-- Each runtime door returns one closed JSON document consumed by the strict adapter.

create function private.load_enrichment_intent(p_batch_id uuid, p_request_outbox_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  batch_record app.campaign_publication_batches%rowtype;
  event_record app.outbox_events%rowtype;
  company_id_value uuid;
  role_id_value uuid;
  retry_key text;
  expected_key text;
begin
  if p_batch_id is null or p_request_outbox_id is null then
    raise exception using errcode = '22023', message = 'Invalid enrichment intent identifiers.';
  end if;
  select batch.* into batch_record from app.campaign_publication_batches as batch where batch.id = p_batch_id;
  if not found then return pg_catalog.jsonb_build_object('outcome', 'not_found'); end if;
  select campaign.company_id, campaign.role_id into company_id_value, role_id_value
    from app.campaigns as campaign join app.roles as role
      on role.id = campaign.role_id and role.company_id = campaign.company_id
    where campaign.id = batch_record.campaign_id;
  if not found then return pg_catalog.jsonb_build_object('outcome', 'unavailable'); end if;
  if batch_record.enrichment_request_outbox_id is not null
    and batch_record.enrichment_request_outbox_id <> p_request_outbox_id then
    return pg_catalog.jsonb_build_object('outcome', 'stale_generation');
  end if;
  if batch_record.enrichment_generation > 0 and batch_record.enrichment_request_outbox_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  retry_key := batch_record.enrichment_retry_idempotency_key;
  expected_key := 'publication.enrich.requested.v1:' || p_batch_id::text;
  if batch_record.enrichment_generation = 0 then
    if retry_key is not null then return pg_catalog.jsonb_build_object('outcome', 'unavailable'); end if;
  else
    if retry_key is null or retry_key !~ '^[A-Za-z0-9._:-]{1,200}$' then
      return pg_catalog.jsonb_build_object('outcome', 'unavailable');
    end if;
    expected_key := expected_key || ':retry:' || retry_key;
  end if;
  select event.* into event_record from app.outbox_events as event where event.id = p_request_outbox_id;
  if not found or event_record.event_type <> 'provena/publication.enrich.requested.v1'
    or event_record.aggregate_type <> 'campaign_publication_batch'
    or event_record.aggregate_id <> p_batch_id or event_record.payload_schema_version <> 1
    or event_record.idempotency_key <> expected_key
    or (batch_record.enrichment_generation = 0 and event_record.causation_id is not null)
    or event_record.payload_json <> pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'outboxEventId', event_record.id, 'recordId', p_batch_id,
      'companyId', company_id_value, 'roleId', role_id_value, 'candidacyId', null,
      'causationId', event_record.causation_id, 'correlationId', event_record.correlation_id)
  then return pg_catalog.jsonb_build_object('outcome', 'unavailable'); end if;
  return pg_catalog.jsonb_build_object('outcome', 'available', 'intent', pg_catalog.jsonb_build_object(
    'batchId', p_batch_id, 'generation', batch_record.enrichment_generation,
    'requestOutboxId', p_request_outbox_id, 'eventType', event_record.event_type,
    'aggregateType', event_record.aggregate_type, 'aggregateId', event_record.aggregate_id,
    'idempotencyKey', event_record.idempotency_key, 'retryIdempotencyKey', retry_key,
    'envelope', event_record.payload_json));
end
$function$;

create function private.list_enrichment_work(
  p_batch_id uuid, p_request_outbox_id uuid, p_generation bigint,
  p_after_work_item_id uuid, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  intent jsonb;
  items jsonb;
  last_id uuid;
  more boolean;
begin
  if p_generation is null or p_generation < 0 or p_generation > 9007199254740991
    or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'Invalid enrichment work page.';
  end if;
  intent := private.load_enrichment_intent(p_batch_id, p_request_outbox_id);
  if intent ->> 'outcome' <> 'available' then return intent; end if;
  if (intent #>> '{intent,generation}')::bigint <> p_generation then
    return pg_catalog.jsonb_build_object('outcome', 'stale_generation');
  end if;
  -- Registration is a distinct durable command, not a side effect of reading.
  if not exists(select 1 from app.campaign_publication_batches as batch where batch.id = p_batch_id
    and batch.enrichment_registered_at is not null) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', 'child', 'workItemId', work.id, 'membershipId', work.campaign_membership_id,
      'generation', work.generation, 'requestOutboxId', work.request_outbox_id) order by work.id), '[]'::jsonb),
    (pg_catalog.array_agg(work.id order by work.id desc))[1]
    into items, last_id
  from (select current_work.* from app.enrichment_work_items as current_work
    where current_work.publication_batch_id = p_batch_id and current_work.generation = p_generation
      and current_work.request_outbox_id = p_request_outbox_id
      and (p_after_work_item_id is null or current_work.id > p_after_work_item_id)
    order by current_work.id limit p_limit) as work;
  more := last_id is not null and exists(select 1 from app.enrichment_work_items as work
    where work.publication_batch_id = p_batch_id and work.generation = p_generation
      and work.request_outbox_id = p_request_outbox_id and work.id > last_id);
  return pg_catalog.jsonb_build_object('outcome', 'available', 'batchId', p_batch_id,
    'generation', p_generation, 'requestOutboxId', p_request_outbox_id, 'items', items,
    'nextWorkItemId', case when more then last_id else null::uuid end);
end
$function$;

-- Internal helper: ancestors are discovered without trusting state, then locked
-- in shared rank order. It takes no gate/attempt/effect lock. Those follow work.
create function private.lock_enrichment_work(p_work_item_id uuid)
returns app.enrichment_work_items language plpgsql volatile set search_path = ''
as $function$
declare
  discovered record;
  work_record app.enrichment_work_items%rowtype;
begin
  select work.publication_batch_id, work.campaign_membership_id, work.person_id,
    batch.campaign_id, campaign.role_id, campaign.company_id into discovered
  from app.enrichment_work_items as work
    join app.campaign_publication_batches as batch on batch.id = work.publication_batch_id
    join app.campaigns as campaign on campaign.id = batch.campaign_id
  where work.id = p_work_item_id;
  if not found then return null; end if;
  perform 1 from app.companies where id = discovered.company_id for share;
  perform 1 from app.roles where id = discovered.role_id for share;
  perform 1 from app.campaigns where id = discovered.campaign_id for no key update;
  perform 1 from app.campaign_publication_batches where id = discovered.publication_batch_id for no key update;
  -- Account failure may hold every unadmitted sibling. Lock the bounded batch
  -- Person set up front; no sibling Person is acquired after a work row.
  perform 1 from app.people as person where person.id in(select member.person_id from app.campaign_memberships as member
    where member.publication_batch_id=discovered.publication_batch_id) order by person.id for no key update;
  perform 1 from app.contact_methods as contact where contact.person_id in(select member.person_id from app.campaign_memberships as member
    where member.publication_batch_id=discovered.publication_batch_id) order by contact.id for update;
  perform 1 from app.campaign_memberships where publication_batch_id=discovered.publication_batch_id order by id for update;
  perform 1 from app.enrichment_work_items where publication_batch_id=discovered.publication_batch_id order by id for update;
  select work.* into work_record from app.enrichment_work_items as work where work.id = p_work_item_id for update;
  if work_record.id is null or work_record.person_id <> discovered.person_id
    or work_record.publication_batch_id <> discovered.publication_batch_id
    or work_record.campaign_membership_id <> discovered.campaign_membership_id
    or not exists(select 1 from app.campaign_memberships as member
      join app.campaign_publication_batches as batch on batch.id = member.publication_batch_id
      join app.campaigns as campaign on campaign.id = batch.campaign_id
      join app.roles as role on role.id = campaign.role_id and role.company_id = campaign.company_id
      where member.id = work_record.campaign_membership_id and member.person_id = work_record.person_id
        and member.publication_batch_id = work_record.publication_batch_id
        and member.campaign_id = discovered.campaign_id and member.role_id = discovered.role_id
        and campaign.company_id = discovered.company_id)
  then raise exception using errcode = '40001', message = 'Enrichment root identity changed.'; end if;
  return work_record;
end
$function$;

create function private.fail_unadmitted_enrichment_work(
  p_work_item_id uuid, p_expected_generation bigint, p_expected_claim_token uuid,
  p_request_outbox_id uuid, p_expected_delivery_ordinal bigint,
  p_error_code text, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  work_record app.enrichment_work_items%rowtype;
  intent jsonb;
begin
  if p_work_item_id is null or p_request_outbox_id is null or p_correlation_id is null
    or p_expected_generation is null or p_expected_generation not between 0 and 9007199254740991
    or p_expected_delivery_ordinal is null or p_expected_delivery_ordinal not between 0 and 9007199254740991
    or p_error_code is distinct from 'dispatch_failed' then
    raise exception using errcode = '22023', message = 'Invalid unadmitted enrichment failure.';
  end if;
  work_record := private.lock_enrichment_work(p_work_item_id);
  if work_record.id is null then return pg_catalog.jsonb_build_object('outcome', 'unavailable'); end if;
  intent := private.load_enrichment_intent(work_record.publication_batch_id, p_request_outbox_id);
  if intent ->> 'outcome' <> 'available'
    or (intent #>> '{intent,generation}')::bigint <> p_expected_generation
    or work_record.generation <> p_expected_generation
    or work_record.request_outbox_id <> p_request_outbox_id
    or work_record.claim_token is distinct from p_expected_claim_token
    or work_record.delivery_ordinal <> p_expected_delivery_ordinal
  then return pg_catalog.jsonb_build_object('outcome', 'stale'); end if;
  if work_record.state = 'processing' or exists(select 1 from app.enrichment_attempts as attempt
    where attempt.work_item_id = work_record.id and attempt.status in ('pending','processing')) then
    return pg_catalog.jsonb_build_object('outcome', 'stale');
  end if;
  if not exists(select 1 from app.campaign_memberships as member where member.id = work_record.campaign_membership_id
    and member.status = 'pending_enrichment') then return pg_catalog.jsonb_build_object('outcome', 'stale'); end if;
  if work_record.state = 'failed' and work_record.reason_code = 'dispatch_failed' then
    return pg_catalog.jsonb_build_object('outcome', 'replayed');
  end if;
  if work_record.state not in ('queued', 'waiting') then return pg_catalog.jsonb_build_object('outcome', 'stale'); end if;
  update app.enrichment_work_items set state = 'failed', reason_code = 'dispatch_failed',
    next_eligible_at = null, updated_at = pg_catalog.transaction_timestamp()
  where id = work_record.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('enrichment.work_failed','enrichment_work_item',work_record.id,'system',p_correlation_id,
      pg_catalog.jsonb_build_object('membershipId',work_record.campaign_membership_id,'generation',work_record.generation,
        'requestOutboxId',work_record.request_outbox_id,'deliveryOrdinal',work_record.delivery_ordinal,'outcome','failed','reasonCode','dispatch_failed'),
      pg_catalog.clock_timestamp());
  return pg_catalog.jsonb_build_object('outcome', 'failed');
end
$function$;

create function private.lock_enrichment_batch(p_batch_id uuid)
returns app.campaign_publication_batches language plpgsql volatile set search_path = '' as $function$
declare discovered record; batch_record app.campaign_publication_batches%rowtype;
begin
  select campaign.id as campaign_id,campaign.role_id,campaign.company_id into discovered
  from app.campaign_publication_batches as batch join app.campaigns as campaign on campaign.id=batch.campaign_id where batch.id=p_batch_id;
  if not found then return null; end if;
  perform 1 from app.companies where id=discovered.company_id for share;
  perform 1 from app.roles where id=discovered.role_id for share;
  perform 1 from app.campaigns where id=discovered.campaign_id for no key update;
  select batch.* into batch_record from app.campaign_publication_batches as batch where batch.id=p_batch_id for no key update;
  if batch_record.id is null or batch_record.campaign_id<>discovered.campaign_id or not exists(
    select 1 from app.campaigns as campaign join app.roles as role on role.id=campaign.role_id and role.company_id=campaign.company_id
    where campaign.id=discovered.campaign_id and campaign.role_id=discovered.role_id and campaign.company_id=discovered.company_id)
  then raise exception using errcode='40001',message='Enrichment batch identity changed.'; end if;
  return batch_record;
end
$function$;

create function private.bind_enrichment_work(p_batch_id uuid,p_request_outbox_id uuid,p_generation bigint,p_parent_claimed boolean)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare batch_record app.campaign_publication_batches%rowtype; intent jsonb; policy app.enrichment_policy%rowtype; count_value integer;
begin
  if p_batch_id is null or p_request_outbox_id is null or p_generation is null or p_generation not between 0 and 9007199254740991 then
    raise exception using errcode='22023',message='Invalid enrichment registration.'; end if;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  batch_record:=private.lock_enrichment_batch(p_batch_id);
  if batch_record.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  intent:=private.load_enrichment_intent(p_batch_id,p_request_outbox_id);
  if intent->>'outcome'<>'available' then return pg_catalog.jsonb_build_object('outcome',intent->>'outcome'); end if;
  if batch_record.enrichment_generation<>p_generation then return pg_catalog.jsonb_build_object('outcome','stale_generation'); end if;
  if batch_record.enrichment_registered_at is not null then
    if p_parent_claimed and batch_record.enrichment_parent_claimed_at is null then
      update app.campaign_publication_batches set enrichment_parent_claimed_at=pg_catalog.clock_timestamp(),
        enrichment_dispatch_state=case when enrichment_halt_code is null then 'registered' else enrichment_dispatch_state end,
        enrichment_recovery_at=null where id=p_batch_id;
    end if;
    select pg_catalog.count(*)::integer into count_value from app.enrichment_work_items where publication_batch_id=p_batch_id and generation=p_generation;
    return pg_catalog.jsonb_build_object('outcome','replayed','batchId',p_batch_id,'requestOutboxId',p_request_outbox_id,'generation',p_generation,'workItemCount',count_value);
  end if;
  -- Retry creates its complete exact subset in its own transaction. Never enlarge it here.
  if p_generation>0 then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  perform 1 from app.people as person where person.id in(select member.person_id from app.campaign_memberships as member where member.publication_batch_id=p_batch_id)
    order by person.id for no key update;
  perform 1 from app.campaign_memberships where publication_batch_id=p_batch_id order by id for update;
  insert into app.enrichment_work_items(campaign_membership_id,publication_batch_id,person_id,generation,request_outbox_id,recovery_at)
    select member.id,p_batch_id,member.person_id,0,p_request_outbox_id,
      pg_catalog.transaction_timestamp()+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes)
    from app.campaign_memberships as member where member.publication_batch_id=p_batch_id and member.status='pending_enrichment'
    order by member.id;
  get diagnostics count_value=row_count;
  update app.campaign_publication_batches set enrichment_request_outbox_id=p_request_outbox_id,
    enrichment_generation_started_at=coalesce(enrichment_generation_started_at,pg_catalog.transaction_timestamp()),
    enrichment_registered_at=pg_catalog.clock_timestamp(),
    enrichment_parent_claimed_at=case when p_parent_claimed then pg_catalog.clock_timestamp() end,
    enrichment_dispatch_state=case when p_parent_claimed then 'registered' else 'queued' end,
    enrichment_recovery_at=case when p_parent_claimed then null else coalesce(enrichment_recovery_at,confirmed_at+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes)) end where id=p_batch_id;
  return pg_catalog.jsonb_build_object('outcome','registered','batchId',p_batch_id,'requestOutboxId',p_request_outbox_id,'generation',p_generation,'workItemCount',count_value);
end
$function$;

create function private.register_enrichment_work(p_batch_id uuid,p_request_outbox_id uuid,p_generation bigint)
returns jsonb language sql security definer set search_path = '' as $function$
  select private.bind_enrichment_work(p_batch_id,p_request_outbox_id,p_generation,true);
$function$;

-- Gate cleanup runs after work and before attempts. It never reacquires an ancestor.
create function private.release_enrichment_permit(p_work_id uuid,p_claim_token uuid,p_retry_after_ms bigint)
returns void language plpgsql volatile set search_path = '' as $function$
declare gate app.enrichment_call_gate%rowtype; spacing integer; now_value timestamptz:=pg_catalog.clock_timestamp(); boundary timestamptz;
begin
  select call_spacing_seconds into spacing from app.enrichment_policy where singleton;
  -- Lazy creation keeps this exported table empty after migrations; restored
  -- permits/cooldowns are never replaced by a seeded default.
  insert into app.enrichment_call_gate(singleton) values(true) on conflict(singleton) do nothing;
  select * into gate from app.enrichment_call_gate where singleton for update;
  now_value:=pg_catalog.clock_timestamp();
  if gate.permit_id is not null and (gate.expires_at<=now_value or (gate.work_item_id=p_work_id and gate.claim_token=p_claim_token)) then
    boundary:=case when gate.expires_at<=now_value then gate.expires_at else now_value end;
    update app.enrichment_call_gate set permit_id=null,work_item_id=null,claim_token=null,acquired_at=null,expires_at=null,
      last_released_at=boundary,next_allowed_at=greatest(next_allowed_at,boundary+pg_catalog.make_interval(secs=>spacing)),
      cooldown_until=case when p_retry_after_ms is null then cooldown_until else greatest(cooldown_until,now_value+p_retry_after_ms*interval '1 millisecond') end
    where singleton;
  elsif p_retry_after_ms is not null then
    update app.enrichment_call_gate set cooldown_until=greatest(cooldown_until,now_value+p_retry_after_ms*interval '1 millisecond') where singleton;
  end if;
end
$function$;

-- M5 is the sole writer of this proof from a complete CE02 available discovery.
-- Partial/failed/billed discovery clears it; diagnostic partial evidence lives
-- separately. Status alone never proves either required field grant. The reader
-- is deliberately closed and inert until that later writer exists.
create function private.enrichment_admission_proof(p_value jsonb,p_now timestamptz)
returns jsonb language plpgsql immutable set search_path = '' as $function$
declare key text; observed timestamptz; expires timestamptz; rpm numeric:=10; known_rate numeric;
begin
  if p_now is null or not private.enrichment_json_keys(p_value,array['schemaVersion','observedAt','expiresAt','endpointGranted',
    'personalEmailGranted','personalEmailStatusGranted','creditsRemaining','effectiveRateLimitRpm','tokenLimitRpm'])
    or p_value->'schemaVersion' is distinct from '1'::jsonb or p_value->'endpointGranted' is distinct from 'true'::jsonb
    or p_value->'personalEmailGranted' is distinct from 'true'::jsonb or p_value->'personalEmailStatusGranted' is distinct from 'true'::jsonb
    then return null;end if;
  foreach key in array array['observedAt','expiresAt'] loop
    if pg_catalog.jsonb_typeof(p_value->key) is distinct from 'string' or p_value->>key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
      then return null;end if;
  end loop;
  observed:=(p_value->>'observedAt')::timestamptz;expires:=(p_value->>'expiresAt')::timestamptz;
  if private.enrichment_timestamp(observed)<>p_value->>'observedAt' or private.enrichment_timestamp(expires)<>p_value->>'expiresAt'
    or expires<=observed or expires>observed+interval '15 minutes' or observed>p_now or expires<=p_now then return null;end if;
  if p_value->'creditsRemaining'<>'null'::jsonb and not private.enrichment_json_number(p_value->'creditsRemaining',9007199254740991,false) then return null;end if;
  foreach key in array array['effectiveRateLimitRpm','tokenLimitRpm'] loop
    if p_value->key<>'null'::jsonb then
      if not private.enrichment_json_number(p_value->key,9007199254740991,true) then return null;end if;
      known_rate:=(p_value->>key)::numeric;rpm:=least(rpm,known_rate);
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('creditsRemaining',p_value->'creditsRemaining','rateLimitRpm',rpm);
exception when data_exception then return null;
end
$function$;

create function private.claim_enrichment_attempt(p_work_item_id uuid,p_expected_generation bigint,p_expected_delivery_ordinal bigint,p_expected_claim_token uuid,p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  work app.enrichment_work_items%rowtype; member app.campaign_memberships%rowtype; batch app.campaign_publication_batches%rowtype;
  policy app.enrichment_policy%rowtype; gate app.enrichment_call_gate%rowtype; connection app.provider_connections%rowtype;
  person_contact app.contact_methods%rowtype; prior_attempt app.enrichment_attempts%rowtype;
  intent jsonb; suppression_id uuid; role_id_value uuid; company_id_value uuid; profile_url text;
  now_value timestamptz:=pg_catalog.clock_timestamp(); wait_at timestamptz; wait_code text; halt_code text;
  attempt_id uuid; token uuid; permit_id_value uuid; attempt_number_value integer; effect record; admission_count integer; budget_at timestamptz; proof jsonb; effective_spacing integer;
begin
  if p_work_item_id is null or p_expected_generation is null or p_expected_generation not between 0 and 9007199254740991 or p_expected_delivery_ordinal is null or p_expected_delivery_ordinal not between 0 and 9007199254740991 or p_correlation_id is null then
    raise exception using errcode='22023',message='Invalid enrichment claim.'; end if;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  work:=private.lock_enrichment_work(p_work_item_id);
  if work.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  now_value:=pg_catalog.clock_timestamp();
  select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
  intent:=private.load_enrichment_intent(batch.id,work.request_outbox_id);
  if intent->>'outcome'<>'available' or batch.enrichment_generation<>p_expected_generation or work.generation<>p_expected_generation
    or work.delivery_ordinal<>p_expected_delivery_ordinal or work.claim_token is distinct from p_expected_claim_token then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  if work.state='processing' then
    return pg_catalog.jsonb_build_object('outcome','reconciliation_required','workItemId',work.id,'fence',
      pg_catalog.jsonb_build_object('attemptId',work.current_attempt_id,'expectedGeneration',work.generation,'claimToken',work.claim_token));
  end if;
  if work.state not in ('queued','waiting') then return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work)); end if;
  select * into member from app.campaign_memberships where id=work.campaign_membership_id;
  select campaign.role_id,campaign.company_id into role_id_value,company_id_value from app.campaigns as campaign where campaign.id=batch.campaign_id;
  if batch.enrichment_halt_code is not null then halt_code:=batch.enrichment_halt_code;
  elsif not exists(select 1 from app.roles as role join app.companies as company on company.id=role.company_id
    join app.campaigns as campaign on campaign.role_id=role.id where role.id=role_id_value and role.status<>'archived' and company.status='active' and campaign.status<>'archived') then halt_code:='role_inactive'; end if;
  if halt_code is not null then
    update app.campaign_publication_batches set enrichment_halt_code=halt_code,enrichment_halted_at=coalesce(enrichment_halted_at,now_value),enrichment_dispatch_state='held' where id=batch.id;
    update app.enrichment_work_items set state='held',reason_code=halt_code,next_eligible_at=null,updated_at=now_value
      where publication_batch_id=batch.id and generation=batch.enrichment_generation and state in ('queued','waiting');
    select * into work from app.enrichment_work_items where id=p_work_item_id;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  update app.enrichment_work_items set last_claimed_delivery_ordinal=delivery_ordinal,last_claimed_at=pg_catalog.clock_timestamp(),
    recovery_count=0 where id=work.id;
  -- Every earlier still-pending publication is a barrier, even before its parent
  -- registered work. A held/failed earlier batch cannot be overtaken.
  if exists(select 1 from app.campaign_memberships as earlier_member
    join app.campaign_publication_batches as earlier_batch on earlier_batch.id=earlier_member.publication_batch_id
    where earlier_batch.campaign_id=batch.campaign_id and earlier_member.status='pending_enrichment'
      and (earlier_batch.confirmed_at,earlier_batch.id,earlier_member.published_at,earlier_member.id)<(batch.confirmed_at,batch.id,member.published_at,member.id)) then
    wait_code:='publication_order'; wait_at:=now_value+interval '1 minute';
  end if;
  suppression_id:=private.find_person_suppression(company_id_value,work.person_id);
  if member.status='blocked' or suppression_id is not null then
    if suppression_id is not null then
      update app.campaign_memberships set status='blocked',blocked_reason='suppressed',selected_contact_method_id=null where id=member.id;
      insert into app.contact_safety_checks(company_id,person_id,candidacy_id,role_id,phase,matched_suppression_id,outcome,checked_identifier_hashes_json,checked_at,correlation_id)
        values(company_id_value,work.person_id,member.candidacy_id,role_id_value,'publish',suppression_id,'blocked','[]',now_value,p_correlation_id);
    end if;
    update app.enrichment_work_items set state='blocked',reason_code='suppressed',next_eligible_at=null,updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  if member.status<>'pending_enrichment' then
    if member.selected_contact_method_id is not null then
      update app.enrichment_work_items set state='completed',reason_code=null,next_eligible_at=null,resolved_contact_method_id=member.selected_contact_method_id,updated_at=now_value where id=work.id returning * into work;
    else update app.enrichment_work_items set state='miss',reason_code='not_found',next_eligible_at=null,updated_at=now_value where id=work.id returning * into work; end if;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  select contact.* into person_contact from app.contact_methods as contact where contact.person_id=work.person_id and contact.kind='email'
    and contact.classification='personal' and contact.verification_status='verified' and contact.invalidated_at is null
    and contact.verified_at>=now_value-pg_catalog.make_interval(days=>policy.reuse_freshness_days)
    order by contact.verified_at desc,contact.id limit 1;
  if person_contact.id is not null then
    update app.campaign_memberships set status='email_eligible',selected_contact_method_id=person_contact.id,enrichment_completed_at=now_value where id=member.id;
    update app.enrichment_work_items set state='completed',reason_code=null,next_eligible_at=null,resolved_contact_method_id=person_contact.id,updated_at=now_value where id=work.id returning * into work;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
      values('enrichment.contact_reused','campaign_membership',member.id,'system',p_correlation_id,
        pg_catalog.jsonb_build_object('contactMethodId',person_contact.id,'workItemId',work.id),now_value);
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  select 'https://' || private.normalize_linkedin_url(identifier.raw_value) into profile_url from app.person_identifiers as identifier
    where identifier.person_id=work.person_id and identifier.kind='linkedin_url' and private.normalize_linkedin_url(identifier.raw_value) is not null
    order by identifier.is_primary desc,identifier.first_seen_at,identifier.id limit 1;
  if profile_url is null then
    update app.enrichment_work_items set state='failed',reason_code='missing_identifier',next_eligible_at=null,recovery_at=null,updated_at=now_value where id=work.id returning * into work;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
      values('enrichment.work_failed','enrichment_work_item',work.id,'system',p_correlation_id,
        pg_catalog.jsonb_build_object('membershipId',work.campaign_membership_id,'generation',work.generation,'outcome','failed','reasonCode','missing_identifier'),now_value);
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  -- The shared gate precedes the global connection row. M5 owns only that row
  -- and must never acquire the gate behind it. Hold the connection through
  -- admission so billing/revocation cannot commit between proof and attempt.
  perform private.release_enrichment_permit(null,null,null);
  select * into gate from app.enrichment_call_gate where singleton for update;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select * into connection from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global' for update;
  now_value:=pg_catalog.clock_timestamp();
  proof:=private.enrichment_admission_proof(connection.config_json->'contactEnrichmentAdmissionV1',now_value);
  if connection.id is null or connection.status not in ('connected','degraded')
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.last_error_code in ('provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed')
    or proof->'creditsRemaining'='0'::jsonb then
    halt_code:=case when connection.config_json ? 'contactEnrichmentBillingV1' then 'provider_discovery_billed'
      when proof->'creditsRemaining'='0'::jsonb then 'provider_credits_exhausted'
      when connection.last_error_code in ('provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed') then connection.last_error_code else 'provider_not_configured' end;
    update app.campaign_publication_batches set enrichment_halt_code=halt_code,enrichment_halted_at=coalesce(enrichment_halted_at,now_value),enrichment_dispatch_state='held' where id=batch.id;
    update app.enrichment_work_items set state='held',reason_code=halt_code,next_eligible_at=null,updated_at=now_value
      where publication_batch_id=batch.id and generation=batch.enrichment_generation and state in ('queued','waiting');
    select * into work from app.enrichment_work_items where id=p_work_item_id;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  if proof is null then
    update app.enrichment_work_items set state='waiting',reason_code='provider_unavailable',next_eligible_at=now_value+interval '1 minute',
      recovery_at=now_value+interval '1 minute',updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  if (proof->>'rateLimitRpm')::numeric=0 then
    wait_code:='provider_cooldown';wait_at:=now_value+interval '15 minutes';effective_spacing:=policy.call_spacing_seconds;
  else effective_spacing:=greatest(policy.call_spacing_seconds,(59+(proof->>'rateLimitRpm')::integer)/(proof->>'rateLimitRpm')::integer);end if;
  select pg_catalog.count(*)::integer,min(call_admitted_at)+pg_catalog.make_interval(hours=>policy.retry_budget_hours) into admission_count,budget_at
    from app.enrichment_attempts where campaign_membership_id=member.id and call_admitted_at>now_value-pg_catalog.make_interval(hours=>policy.retry_budget_hours);
  if admission_count>=policy.retry_budget_attempts then wait_code:='retry_budget';wait_at:=greatest(wait_at,budget_at);end if;
  select * into prior_attempt from app.enrichment_attempts where person_id=work.person_id order by call_admitted_at desc nulls last,id desc limit 1;
  if prior_attempt.status in ('pending','processing') then wait_code:='person_in_flight';wait_at:=greatest(wait_at,now_value+interval '1 second',prior_attempt.call_admitted_at+pg_catalog.make_interval(mins=>policy.attempt_lease_minutes));
  elsif prior_attempt.call_admitted_at+pg_catalog.make_interval(secs=>policy.person_call_spacing_seconds)>now_value then
    wait_code:=coalesce(wait_code,'person_spacing');wait_at:=greatest(wait_at,prior_attempt.call_admitted_at+pg_catalog.make_interval(secs=>policy.person_call_spacing_seconds)); end if;
  if work.next_eligible_at>now_value then wait_code:=coalesce(wait_code,work.reason_code);wait_at:=greatest(wait_at,work.next_eligible_at);end if;
  if gate.cooldown_until>now_value then wait_code:=coalesce(wait_code,'provider_cooldown');wait_at:=greatest(wait_at,gate.cooldown_until);end if;
  if gate.permit_id is not null or greatest(gate.next_allowed_at,gate.last_released_at+pg_catalog.make_interval(secs=>effective_spacing))>now_value then
    wait_code:=coalesce(wait_code,'call_gate');wait_at:=greatest(wait_at,gate.next_allowed_at,gate.last_released_at+pg_catalog.make_interval(secs=>effective_spacing),gate.expires_at+pg_catalog.make_interval(secs=>effective_spacing));end if;
  if wait_code is not null then
    update app.enrichment_work_items set state='waiting',reason_code=wait_code,next_eligible_at=wait_at,recovery_at=wait_at,updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  select coalesce(max(attempt_number),0)+1 into attempt_number_value from app.enrichment_attempts where campaign_membership_id=member.id and provider='crust';
  -- Any preceding database read can consume the proof's remaining lifetime.
  -- Sample after all preflight reads and refuse expiry before writing a permit,
  -- attempt or provider effect. The held connection prevents concurrent changes.
  now_value:=pg_catalog.clock_timestamp();
  if private.enrichment_admission_proof(connection.config_json->'contactEnrichmentAdmissionV1',now_value) is null then
    update app.enrichment_work_items set state='waiting',reason_code='provider_unavailable',next_eligible_at=now_value+interval '1 minute',
      recovery_at=now_value+interval '1 minute',updated_at=now_value where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object('outcome','resolved','workState',private.enrichment_work_state(work));
  end if;
  attempt_id:=pg_catalog.gen_random_uuid();token:=pg_catalog.gen_random_uuid();permit_id_value:=pg_catalog.gen_random_uuid();
  update app.enrichment_call_gate set permit_id=permit_id_value,work_item_id=work.id,claim_token=token,
    acquired_at=now_value,expires_at=now_value+pg_catalog.make_interval(secs=>policy.call_permit_seconds) where singleton;
  insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,attempt_number,status,
    requested_at,idempotency_key,work_item_id,work_generation,claim_token,call_admitted_at,call_permit_id)
    values(attempt_id,member.id,member.candidacy_id,work.person_id,connection.id,'crust',attempt_number_value,'processing',now_value,
      'v1|enrich_personal_email|'||attempt_id::text,work.id,work.generation,token,now_value,permit_id_value);
  select * into effect from private.claim_provider_effect('provider_effect:crust','v1|enrich_personal_email|'||attempt_id::text,'v1|enrich_personal_email|'||attempt_id::text,120);
  if effect.outcome<>'claimed' then raise exception using errcode='55000',message='Enrichment effect admission unavailable.';end if;
  update app.enrichment_work_items set state='processing',reason_code=null,next_eligible_at=null,current_attempt_id=attempt_id,claim_token=token,
    lease_expires_at=now_value+pg_catalog.make_interval(mins=>policy.attempt_lease_minutes),
    recovery_at=now_value+pg_catalog.make_interval(mins=>policy.attempt_lease_minutes),updated_at=now_value where id=work.id;
  return pg_catalog.jsonb_build_object('outcome','admitted','workItemId',work.id,'profileUrl',profile_url,
    'fence',pg_catalog.jsonb_build_object('attemptId',attempt_id,'expectedGeneration',work.generation,'claimToken',token),
    'permit',pg_catalog.jsonb_build_object('permitId',permit_id_value,'acquiredAt',private.enrichment_timestamp(now_value),
      'expiresAt',private.enrichment_timestamp(now_value+pg_catalog.make_interval(secs=>policy.call_permit_seconds))));
end
$function$;

create function private.enrichment_json_keys(p_value jsonb,p_keys text[])
returns boolean language sql immutable set search_path = '' as $function$
  select case when pg_catalog.jsonb_typeof(p_value)='object' then
    coalesce((select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(p_value) as keys(key)),array[]::text[])=
      coalesce((select pg_catalog.array_agg(key order by key) from pg_catalog.unnest(p_keys) as keys(key)),array[]::text[]) else false end;
$function$;
create function private.enrichment_json_number(p_value jsonb,p_max numeric,p_integer boolean)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare number_value numeric;
begin
  if pg_catalog.jsonb_typeof(p_value) is distinct from 'number' then return false;end if;
  number_value:=p_value::numeric;
  return number_value between 0 and p_max and (not p_integer or number_value=pg_catalog.trunc(number_value));
exception when data_exception then return false;
end
$function$;
create function private.enrichment_result_valid(p_value jsonb,p_accepted boolean)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare metadata jsonb; value jsonb; observation jsonb; observed_status text; mapped text; unknown_count integer:=0;
begin
  if p_accepted is null then return false;end if;
  if p_accepted then
    if not private.enrichment_json_keys(p_value,array['outcome','value','metadata','dispatched'])
      or p_value->>'outcome' is distinct from 'accepted' or p_value->'dispatched' is distinct from 'true'::jsonb then return false;end if;
  else
    if not private.enrichment_json_keys(p_value,array['outcome','errorCode','metadata','dispatched'])
      or pg_catalog.jsonb_typeof(p_value->'outcome') is distinct from 'string' or p_value->>'outcome' not in ('failed','ambiguous')
      or pg_catalog.jsonb_typeof(p_value->'dispatched') is distinct from 'boolean'
      or pg_catalog.jsonb_typeof(p_value->'errorCode') is distinct from 'string'
      or p_value->>'errorCode' not in ('provider_not_configured','provider_invalid_request','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_rate_limited','provider_unavailable','provider_timeout','provider_response_malformed')
      or (p_value->>'outcome'='ambiguous' and (p_value->'dispatched' is distinct from 'true'::jsonb or p_value->>'errorCode' not in ('provider_timeout','provider_unavailable')))
    then return false;end if;
  end if;
  metadata:=p_value->'metadata';
  if not private.enrichment_json_keys(metadata,array['creditsUsed','requestId','retryAfterMs','rateRemaining']) then return false;end if;
  if metadata->'creditsUsed'<>'null'::jsonb and not private.enrichment_json_number(metadata->'creditsUsed',9007199254740991,false) then return false;end if;
  if metadata->'requestId'<>'null'::jsonb and (pg_catalog.jsonb_typeof(metadata->'requestId') is distinct from 'string' or metadata->>'requestId' !~ '^[A-Za-z0-9._:-]{1,200}$') then return false;end if;
  if metadata->'retryAfterMs'<>'null'::jsonb and not private.enrichment_json_number(metadata->'retryAfterMs',86400250,true) then return false;end if;
  if metadata->'rateRemaining'<>'null'::jsonb and not private.enrichment_json_number(metadata->'rateRemaining',9007199254740991,true) then return false;end if;
  if not p_accepted then return true;end if;
  value:=p_value->'value';
  if not private.enrichment_json_keys(value,array['identityMatch','personalObservations','discardedBusinessCount','unrecognizedStatusCount'])
    or pg_catalog.jsonb_typeof(value->'identityMatch') is distinct from 'string' or value->>'identityMatch' not in ('matched','none','uncertain')
    or pg_catalog.jsonb_typeof(value->'personalObservations') is distinct from 'array'
    or not private.enrichment_json_number(value->'discardedBusinessCount',100,true)
    or not private.enrichment_json_number(value->'unrecognizedStatusCount',50,true) then return false;end if;
  if pg_catalog.jsonb_array_length(value->'personalObservations')>50 then return false;end if;
  if value->>'identityMatch'<>'matched' and (pg_catalog.jsonb_array_length(value->'personalObservations')<>0 or (value->>'discardedBusinessCount')::numeric<>0) then return false;end if;
  for observation in select item from pg_catalog.jsonb_array_elements(value->'personalObservations') as items(item) loop
    if not private.enrichment_json_keys(observation,array['emailAddress','normalizedValue','providerStatus','verification'])
      or pg_catalog.jsonb_typeof(observation->'emailAddress') is distinct from 'string' or pg_catalog.jsonb_typeof(observation->'normalizedValue') is distinct from 'string'
      or pg_catalog.jsonb_typeof(observation->'providerStatus') is distinct from 'string' or pg_catalog.jsonb_typeof(observation->'verification') is distinct from 'string' then return false;end if;
    observed_status:=observation->>'providerStatus';
    mapped:=case observed_status when 'deliverable' then 'verified' when 'catch_all' then 'risky' when 'unknown' then 'unverified' when 'invalid' then 'invalid' when 'unrecognized' then 'unverified' end;
    if mapped is null or observation->>'verification' is distinct from mapped or private.normalize_email(observation->>'emailAddress') is null
      or observation->>'normalizedValue' is distinct from private.normalize_email(observation->>'emailAddress') then return false;end if;
    if observed_status='unrecognized' then unknown_count:=unknown_count+1;end if;
  end loop;
  return (value->>'unrecognizedStatusCount')::numeric=unknown_count;
exception when data_exception then return false;
end
$function$;

-- Single settlement implementation: wrappers select the accepted/failure schema,
-- and this function takes the shared locks once before any effect/business write.
create function private.settle_enrichment_attempt(p_attempt_id uuid,p_expected_generation bigint,p_claim_token uuid,p_result jsonb,p_correlation_id uuid,p_accepted boolean)
returns jsonb language plpgsql volatile set search_path = '' as $function$
declare
  attempt app.enrichment_attempts%rowtype; work app.enrichment_work_items%rowtype; member app.campaign_memberships%rowtype;
  batch app.campaign_publication_batches%rowtype; policy app.enrichment_policy%rowtype; effect app.idempotency_records%rowtype;
  contact app.contact_methods%rowtype; item jsonb; normalized text; observed text; mapped app.contact_verification;
  selected_id uuid; disposition text; status_value text; identity_value text; failure_code text; hold_code text;
  now_value timestamptz:=pg_catalog.clock_timestamp(); retry_at timestamptz; metadata jsonb;
  credit_value numeric; price_value bigint; currency_value text; retry_ms bigint; company_id_value uuid;
  effect_ok boolean; admitted_count integer; first_admission timestamptz; working_accepted boolean:=p_accepted;
begin
  if p_attempt_id is null or p_claim_token is null or p_correlation_id is null or p_expected_generation is null
    or p_expected_generation not between 0 and 9007199254740991 or private.enrichment_result_valid(p_result,p_accepted) is distinct from true
  then raise exception using errcode='22023',message='Invalid enrichment settlement.';end if;
  select * into attempt from app.enrichment_attempts where id=p_attempt_id;
  if attempt.id is null or attempt.work_item_id is null then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  work:=private.lock_enrichment_work(attempt.work_item_id);
  if work.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
  if attempt.work_generation<>p_expected_generation or attempt.claim_token<>p_claim_token or batch.enrichment_generation<>p_expected_generation
    or work.generation<>p_expected_generation or work.current_attempt_id<>p_attempt_id
  then return pg_catalog.jsonb_build_object('outcome','stale');end if;
  if attempt.status not in ('pending','processing') then return pg_catalog.jsonb_build_object('outcome','replayed');end if;
  if work.state<>'processing' or work.claim_token is distinct from p_claim_token then return pg_catalog.jsonb_build_object('outcome','stale');end if;
  select * into member from app.campaign_memberships where id=work.campaign_membership_id;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  select company_id into company_id_value from app.campaigns where id=batch.campaign_id;
  perform 1 from app.enrichment_call_gate where singleton for update;
  select * into attempt from app.enrichment_attempts where id=p_attempt_id for update;
  select * into effect from app.idempotency_records where scope='provider_effect:crust' and idempotency_key=attempt.idempotency_key for update;
  effect_ok:=effect.id is not null and effect.status='processing' and effect.request_hash=attempt.idempotency_key;
  metadata:=p_result->'metadata';credit_value:=(metadata->>'creditsUsed')::numeric;retry_ms:=(metadata->>'retryAfterMs')::bigint;
  -- A proven price is kept separately; unknown credits or price never become zero currency.
  if credit_value is not null and policy.credit_price_minor is not null
    and credit_value*policy.credit_price_minor<=9007199254740991 then
    price_value:=pg_catalog.round(credit_value*policy.credit_price_minor)::bigint;currency_value:=policy.currency;end if;
  if not effect_ok then working_accepted:=false;failure_code:='ambiguous';
  elsif not p_accepted then failure_code:=case when p_result->>'outcome'='ambiguous' then 'ambiguous' else p_result->>'errorCode' end;end if;
  if working_accepted then
    identity_value:=p_result#>>'{value,identityMatch}';
    for item in select value from pg_catalog.jsonb_array_elements(p_result#>'{value,personalObservations}') loop
      normalized:=private.normalize_email(item->>'emailAddress');observed:=item->>'providerStatus';
      mapped:=(item->>'verification')::app.contact_verification;
      select * into contact from app.contact_methods where person_id=work.person_id and normalized_value=normalized::extensions.citext;
      if contact.id is null then
        insert into app.contact_methods(person_id,kind,classification,value,normalized_value,verification_status,verified_at,
          verification_provider_connection_id,source_provider_connection_id,first_seen_at,last_seen_at,invalidated_at,invalid_reason)
          values(work.person_id,'email','personal',item->>'emailAddress',normalized,mapped,
            case when mapped='verified' then now_value end,attempt.provider_connection_id,attempt.provider_connection_id,now_value,now_value,
            case when mapped='invalid' then now_value end,case when mapped='invalid' then 'provider_invalid' end) returning * into contact;
      elsif contact.invalidated_at is null and contact.verification_status<>'invalid' and observed<>'invalid'
        and not(contact.verification_status='verified' and observed<>'deliverable' and exists(select 1 from app.campaign_memberships where selected_contact_method_id=contact.id)) then
        update app.contact_methods set classification='personal',value=item->>'emailAddress',verification_status=mapped,
          verified_at=case when mapped='verified' then now_value end,verification_provider_connection_id=attempt.provider_connection_id,
          last_seen_at=greatest(last_seen_at,now_value) where id=contact.id returning * into contact;
      end if;
      if status_value is null then status_value:=observed;end if;
    end loop;
    for item in select value from pg_catalog.jsonb_array_elements(p_result#>'{value,personalObservations}') loop
      if item->>'providerStatus'='deliverable' then
        select id into selected_id from app.contact_methods where person_id=work.person_id
          and normalized_value=private.normalize_email(item->>'emailAddress')::extensions.citext
          and classification='personal' and verification_status='verified' and invalidated_at is null;
        if selected_id is not null then status_value:='deliverable';exit;end if;
      end if;
    end loop;
    disposition:=case when identity_value<>'matched' then 'not_found' when selected_id is not null then 'verified_personal'
      when pg_catalog.jsonb_array_length(p_result#>'{value,personalObservations}')>0 then
        case when not exists(select 1 from pg_catalog.jsonb_array_elements(p_result#>'{value,personalObservations}') as o(value) where value->>'providerStatus'<>'invalid') then 'invalid' else 'unverified' end
      when (p_result#>>'{value,discardedBusinessCount}')::integer>0 then 'work_only' else 'not_found' end;
    update app.enrichment_attempts set status='succeeded',outcome=disposition,contact_method_id=selected_id,completed_at=now_value,
      provider_credits_used=credit_value,provider_request_id=metadata->>'requestId',provider_status=status_value,identity_match=identity_value,
      provider_dispatched=true,provider_cost_minor=price_value,currency=currency_value where id=attempt.id;
    perform private.complete_provider_effect('provider_effect:crust',attempt.idempotency_key,attempt.id::text,'enrichment_attempt');
    if member.status='blocked' or private.find_person_suppression(company_id_value,work.person_id) is not null then
      if member.status<>'blocked' then
        update app.campaign_memberships set status='blocked',blocked_reason='suppressed',selected_contact_method_id=null where id=member.id;
        insert into app.contact_safety_checks(company_id,person_id,candidacy_id,role_id,phase,matched_suppression_id,outcome,checked_identifier_hashes_json,checked_at,correlation_id)
          values(company_id_value,work.person_id,member.candidacy_id,member.role_id,'publish',private.find_person_suppression(company_id_value,work.person_id),'blocked','[]',now_value,p_correlation_id);
      end if;
      update app.enrichment_work_items set state='blocked',reason_code='suppressed',claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif batch.enrichment_halt_code is not null or not exists(select 1 from app.campaigns as campaign
      join app.roles as role on role.id=campaign.role_id join app.companies as company on company.id=role.company_id
      where campaign.id=batch.campaign_id and campaign.status<>'archived' and role.status<>'archived' and company.status='active') then
      hold_code:=coalesce(batch.enrichment_halt_code,'role_inactive');
      update app.campaign_publication_batches set enrichment_halt_code=hold_code,enrichment_halted_at=coalesce(enrichment_halted_at,now_value),enrichment_dispatch_state='held' where id=batch.id;
      update app.enrichment_work_items set state='held',reason_code=hold_code,next_eligible_at=null,updated_at=now_value
        where publication_batch_id=batch.id and generation=batch.enrichment_generation and state in ('queued','waiting');
      update app.enrichment_work_items set state='held',reason_code=hold_code,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif selected_id is not null then
      update app.campaign_memberships set status='email_eligible',selected_contact_method_id=selected_id,enrichment_completed_at=now_value where id=member.id and status='pending_enrichment';
      update app.enrichment_work_items set state='completed',reason_code=null,resolved_contact_method_id=selected_id,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    else
      update app.campaign_memberships set status='linkedin_only',selected_contact_method_id=null,linkedin_only_at=now_value,enrichment_completed_at=now_value where id=member.id and status='pending_enrichment';
      update app.enrichment_work_items set state='miss',reason_code=disposition,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    end if;
  else
    update app.enrichment_attempts set status='failed',outcome='error',error_code=failure_code,completed_at=now_value,
      provider_credits_used=credit_value,provider_request_id=metadata->>'requestId',provider_dispatched=(p_result->>'dispatched')::boolean,
      provider_cost_minor=price_value,currency=currency_value where id=attempt.id;
    if effect_ok then
      if failure_code='ambiguous' then perform private.mark_provider_effect_ambiguous('provider_effect:crust',attempt.idempotency_key,'ambiguous');
      else perform private.fail_provider_effect('provider_effect:crust',attempt.idempotency_key,failure_code);end if;
    end if;
    if failure_code in ('provider_not_configured','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled') then hold_code:=failure_code;
    elsif batch.enrichment_halt_code is not null then hold_code:=batch.enrichment_halt_code;
    elsif not exists(select 1 from app.campaigns as campaign join app.roles as role on role.id=campaign.role_id
      join app.companies as company on company.id=role.company_id where campaign.id=batch.campaign_id
      and campaign.status<>'archived' and role.status<>'archived' and company.status='active') then hold_code:='role_inactive';end if;
    if hold_code is not null then
      update app.campaign_publication_batches set enrichment_halt_code=hold_code,enrichment_halted_at=coalesce(enrichment_halted_at,now_value),enrichment_dispatch_state='held' where id=batch.id;
      update app.enrichment_work_items set state='held',reason_code=hold_code,next_eligible_at=null,updated_at=now_value
        where publication_batch_id=batch.id and generation=batch.enrichment_generation and state in ('queued','waiting');
    end if;
    select pg_catalog.count(*)::integer,min(call_admitted_at) into admitted_count,first_admission from app.enrichment_attempts
      where campaign_membership_id=member.id and call_admitted_at>now_value-pg_catalog.make_interval(hours=>policy.retry_budget_hours);
    if hold_code is not null then
      update app.enrichment_work_items set state='held',reason_code=hold_code,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif member.status='blocked' then
      update app.enrichment_work_items set state='blocked',reason_code='suppressed',claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif failure_code='ambiguous' and work.ambiguity_replacements_used=1 then
      update app.enrichment_work_items set state='failed',reason_code='ambiguous',claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    elsif admitted_count>=policy.retry_budget_attempts then
      update app.enrichment_work_items set state='failed',reason_code='retries_exhausted',claim_token=null,lease_expires_at=null,
        next_eligible_at=first_admission+pg_catalog.make_interval(hours=>policy.retry_budget_hours),updated_at=now_value where id=work.id;
    elsif failure_code in ('ambiguous','provider_rate_limited','provider_unavailable') then
      retry_at:=greatest(now_value+pg_catalog.make_interval(secs=>policy.person_call_spacing_seconds),now_value+coalesce(retry_ms,0)*interval '1 millisecond');
      update app.enrichment_work_items set state='waiting',reason_code=case when failure_code='ambiguous' then 'provider_unavailable' else failure_code end,
        ambiguity_replacements_used=case when failure_code='ambiguous' then 1 else ambiguity_replacements_used end,
        claim_token=null,lease_expires_at=null,next_eligible_at=retry_at,updated_at=now_value where id=work.id;
    else
      update app.enrichment_work_items set state='failed',reason_code=failure_code,claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value where id=work.id;
    end if;
  end if;
  -- The gate lock was acquired before attempts/effects; this helper reacquires
  -- only that same row and changes no earlier-ranked ancestor.
  perform private.release_enrichment_permit(work.id,p_claim_token,retry_ms);
  update app.enrichment_work_items set recovery_at=case when state='waiting' then next_eligible_at else null end where id=work.id;
  select * into work from app.enrichment_work_items as current_work where current_work.id=work.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values(case when working_accepted then 'enrichment.attempt_completed' else 'enrichment.attempt_failed' end,
      'enrichment_attempt',attempt.id,'system',p_correlation_id,
      pg_catalog.jsonb_build_object('workItemId',work.id,'membershipId',work.campaign_membership_id,'generation',work.generation,
        'attemptNumber',attempt.attempt_number,'outcome',case when working_accepted then disposition else 'error' end,
        'reasonCode',failure_code,'workState',work.state,
        'unrecognizedStatusCount',case when p_accepted then (p_result#>>'{value,unrecognizedStatusCount}')::integer end),now_value);
  return pg_catalog.jsonb_build_object('outcome','settled','workState',private.enrichment_work_state(work));
end
$function$;
create function private.complete_enrichment_attempt(p_attempt_id uuid,p_expected_generation bigint,p_claim_token uuid,p_result jsonb,p_correlation_id uuid)
returns jsonb language sql security definer set search_path = '' as $function$
  select private.settle_enrichment_attempt(p_attempt_id,p_expected_generation,p_claim_token,p_result,p_correlation_id,true);
$function$;
create function private.fail_enrichment_attempt(p_attempt_id uuid,p_expected_generation bigint,p_claim_token uuid,p_result jsonb,p_correlation_id uuid)
returns jsonb language sql security definer set search_path = '' as $function$
  select private.settle_enrichment_attempt(p_attempt_id,p_expected_generation,p_claim_token,p_result,p_correlation_id,false);
$function$;

create function private.halt_enrichment_batch(p_batch_id uuid,p_expected_generation bigint,p_error_code text,p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare batch app.campaign_publication_batches%rowtype; now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_batch_id is null or p_expected_generation is null or p_expected_generation not between 0 and 9007199254740991 or p_correlation_id is null
    or p_error_code is null or p_error_code not in ('role_inactive','provider_not_configured','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed','dispatch_failed')
  then raise exception using errcode='22023',message='Invalid enrichment halt.';end if;
  batch:=private.lock_enrichment_batch(p_batch_id);
  if batch.id is null then return pg_catalog.jsonb_build_object('outcome','not_found');end if;
  if batch.enrichment_generation<>p_expected_generation then return pg_catalog.jsonb_build_object('outcome','stale_generation');end if;
  if batch.enrichment_halt_code is not null then return pg_catalog.jsonb_build_object('outcome','replayed');end if;
  perform 1 from app.people as person where person.id in(select member.person_id from app.campaign_memberships as member where member.publication_batch_id=p_batch_id) order by person.id for no key update;
  perform 1 from app.campaign_memberships where publication_batch_id=p_batch_id order by id for update;
  perform 1 from app.enrichment_work_items where publication_batch_id=p_batch_id order by id for update;
  update app.campaign_publication_batches set enrichment_halt_code=p_error_code,enrichment_halted_at=now_value,
    enrichment_dispatch_state=case when p_error_code='dispatch_failed' then 'exhausted' else 'held' end where id=p_batch_id;
  update app.enrichment_work_items set state='held',reason_code=p_error_code,next_eligible_at=null,updated_at=now_value
    where publication_batch_id=p_batch_id and generation=p_expected_generation and state in ('queued','waiting');
  return pg_catalog.jsonb_build_object('outcome','halted');
end
$function$;

create function private.retry_enrichment_batch(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_batch_id uuid,p_expected_generation bigint,p_idempotency_key text,p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare batch app.campaign_publication_batches%rowtype; policy app.enrichment_policy%rowtype; replay app.idempotency_records%rowtype;
  intent jsonb; result jsonb; company_id_value uuid; role_id_value uuid; new_request uuid; next_generation bigint;
  pending_count integer; retry_count integer; next_allowed timestamptz; now_value timestamptz:=pg_catalog.clock_timestamp(); fingerprint text;
begin
  perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
  if not found then return pg_catalog.jsonb_build_object('outcome','actor_forbidden');end if;
  if p_batch_id is null or p_expected_generation is null or p_expected_generation not between 0 and 9007199254740990
    or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{1,200}$' or p_correlation_id is null
  then return pg_catalog.jsonb_build_object('outcome','invalid_request');end if;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable','reasonCode','recovering');end if;
  batch:=private.lock_enrichment_batch(p_batch_id);
  if batch.id is null then return pg_catalog.jsonb_build_object('outcome','not_found');end if;
  fingerprint:=pg_catalog.jsonb_build_object('batchId',p_batch_id,'expectedGeneration',p_expected_generation)::text;
  -- Campaign/batch ownership serializes creation. Read replay before current halt/lifecycle;
  -- no effect-row lock is held while later Person ranks are acquired.
  select * into replay from app.idempotency_records where scope='enrichment_batch_retry:'||p_batch_id::text and idempotency_key=p_idempotency_key;
  if replay.id is not null then
    if replay.request_hash<>fingerprint then return pg_catalog.jsonb_build_object('outcome','idempotency_conflict');end if;
    if replay.status<>'completed' then return pg_catalog.jsonb_build_object('outcome','unavailable','reasonCode','recovering');end if;
    return replay.response_json||pg_catalog.jsonb_build_object('outcome','replayed');
  end if;
  if batch.enrichment_generation<>p_expected_generation then return pg_catalog.jsonb_build_object('outcome','stale_generation');end if;
  intent:=private.load_enrichment_intent(batch.id,batch.enrichment_request_outbox_id);
  if intent->>'outcome'<>'available' or batch.enrichment_registered_at is null then return pg_catalog.jsonb_build_object('outcome','unavailable','reasonCode','recovering');end if;
  select campaign.company_id,campaign.role_id into company_id_value,role_id_value from app.campaigns as campaign
    join app.roles as role on role.id=campaign.role_id join app.companies as company on company.id=role.company_id
    where campaign.id=batch.campaign_id and campaign.status<>'archived' and role.status<>'archived' and company.status='active';
  if not found then return pg_catalog.jsonb_build_object('outcome','not_found');end if;
  perform 1 from app.people as person where person.id in(select member.person_id from app.campaign_memberships as member where member.publication_batch_id=p_batch_id) order by person.id for no key update;
  perform 1 from app.campaign_memberships where publication_batch_id=p_batch_id order by id for update;
  perform 1 from app.enrichment_work_items where publication_batch_id=p_batch_id order by id for update;
  select pg_catalog.count(*)::integer into pending_count from app.campaign_memberships where publication_batch_id=p_batch_id and status='pending_enrichment';
  if pending_count=0 then return pg_catalog.jsonb_build_object('outcome','nothing_to_retry');end if;
  select pg_catalog.count(*)::integer into retry_count from app.enrichment_work_items as work join app.campaign_memberships as member on member.id=work.campaign_membership_id
    where work.publication_batch_id=p_batch_id and work.generation=p_expected_generation and member.status='pending_enrichment' and work.state in ('failed','held');
  if pending_count<>retry_count or exists(select 1 from app.enrichment_attempts as attempt join app.enrichment_work_items as work on work.id=attempt.work_item_id
    where work.publication_batch_id=p_batch_id and work.generation=p_expected_generation and attempt.status in ('pending','processing'))
  then return pg_catalog.jsonb_build_object('outcome','unavailable','reasonCode','batch_in_progress');end if;
  select max(due.at) into next_allowed from (
    select min(attempt.call_admitted_at)+pg_catalog.make_interval(hours=>policy.retry_budget_hours) as at
    from app.enrichment_attempts as attempt join app.campaign_memberships as member on member.id=attempt.campaign_membership_id
    where member.publication_batch_id=p_batch_id and member.status='pending_enrichment'
      and attempt.call_admitted_at>now_value-pg_catalog.make_interval(hours=>policy.retry_budget_hours)
    group by member.id having pg_catalog.count(*)>=policy.retry_budget_attempts) as due;
  if next_allowed>now_value then return pg_catalog.jsonb_build_object('outcome','retry_after','nextEligibleAt',private.enrichment_timestamp(next_allowed));end if;
  next_generation:=p_expected_generation+1;new_request:=pg_catalog.gen_random_uuid();
  insert into app.enrichment_work_items(campaign_membership_id,publication_batch_id,person_id,generation,request_outbox_id,recovery_at)
    select work.campaign_membership_id,p_batch_id,work.person_id,next_generation,new_request,
      now_value+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes)
    from app.enrichment_work_items as work join app.campaign_memberships as member on member.id=work.campaign_membership_id
    where work.publication_batch_id=p_batch_id and work.generation=p_expected_generation and member.status='pending_enrichment' and work.state in ('failed','held') order by work.id;
  update app.campaign_publication_batches set enrichment_generation=next_generation,enrichment_request_outbox_id=new_request,
    enrichment_retry_idempotency_key=p_idempotency_key,enrichment_dispatch_state='queued',enrichment_generation_started_at=now_value,
    enrichment_registered_at=now_value,enrichment_parent_claimed_at=null,enrichment_delivery_ordinal=0,enrichment_delivery_correlation_id=null,
    enrichment_dispatch_acknowledged_at=null,enrichment_recovery_count=0,enrichment_recovery_at=now_value+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes),
    enrichment_halt_code=null,enrichment_halted_at=null where id=p_batch_id;
  result:=pg_catalog.jsonb_build_object('outcome','retried','batchId',p_batch_id,'generation',next_generation,'requestOutboxId',new_request,'retriedCount',retry_count);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,response_json,started_at,completed_at,expires_at)
    values('enrichment_batch_retry:'||p_batch_id::text,p_idempotency_key,fingerprint,'completed',result,now_value,now_value,now_value+interval '30 days');
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id,causation_id)
    values(new_request,'campaign_publication_batch',p_batch_id,'provena/publication.enrich.requested.v1',
      pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',new_request,'recordId',p_batch_id,'companyId',company_id_value,'roleId',role_id_value,
        'candidacyId',null,'causationId',batch.enrichment_request_outbox_id,'correlationId',p_correlation_id),1,
      'publication.enrich.requested.v1:'||p_batch_id::text||':retry:'||p_idempotency_key,p_correlation_id,batch.enrichment_request_outbox_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
    values('enrichment.batch_retried','campaign_publication_batch',p_batch_id,'member',p_actor_member_id,p_correlation_id,
      pg_catalog.jsonb_build_object('generation',next_generation,'requestOutboxId',new_request,'retriedCount',retry_count),now_value);
  return result;
end
$function$;
-- Delivery identities are transport-only. Canonical intent, generation and
-- membership are rechecked under locks before a current ordinal can be reused.
create function private.enrichment_delivery_target_valid(p_target jsonb)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare key text;
begin
  if p_target->>'kind'='parent' then
    if not private.enrichment_json_keys(p_target,array['kind','batchId','generation','requestOutboxId']) then return false;end if;
  elsif p_target->>'kind'='child' then
    if not private.enrichment_json_keys(p_target,array['kind','workItemId','membershipId','generation','requestOutboxId']) then return false;end if;
  else return false;end if;
  if not private.enrichment_json_number(p_target->'generation',9007199254740991,true) then return false;end if;
  foreach key in array case when p_target->>'kind'='parent' then array['batchId','requestOutboxId'] else array['workItemId','membershipId','requestOutboxId'] end loop
    if pg_catalog.jsonb_typeof(p_target->key) is distinct from 'string'
      or p_target->>key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false;end if;
  end loop;
  return true;
end
$function$;
create function private.reserve_enrichment_delivery(p_target jsonb,p_expected_delivery_ordinal bigint,p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare batch app.campaign_publication_batches%rowtype; work app.enrichment_work_items%rowtype;
  policy app.enrichment_policy%rowtype; intent jsonb; correlation_value uuid; ordinal_value bigint;
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if private.enrichment_delivery_target_valid(p_target) is distinct from true or p_expected_delivery_ordinal is null
    or p_expected_delivery_ordinal not between 0 and 9007199254740991 or p_correlation_id is null then
    raise exception using errcode='22023',message='Invalid enrichment delivery.';end if;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  if p_target->>'kind'='parent' then
    batch:=private.lock_enrichment_batch((p_target->>'batchId')::uuid);
    if batch.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  else
    work:=private.lock_enrichment_work((p_target->>'workItemId')::uuid);
    if work.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
    select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
    if work.campaign_membership_id<>(p_target->>'membershipId')::uuid or work.generation<>(p_target->>'generation')::bigint
      or work.request_outbox_id<>(p_target->>'requestOutboxId')::uuid then return pg_catalog.jsonb_build_object('outcome','stale');end if;
  end if;
  intent:=private.load_enrichment_intent(batch.id,(p_target->>'requestOutboxId')::uuid);
  if intent->>'outcome' is distinct from 'available' or batch.enrichment_generation<>(p_target->>'generation')::bigint
    then return pg_catalog.jsonb_build_object('outcome','stale');end if;
  if batch.enrichment_halt_code is not null then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
  if p_target->>'kind'='parent' then
    if batch.enrichment_parent_claimed_at is not null then return pg_catalog.jsonb_build_object('outcome','stale');end if;
    ordinal_value:=batch.enrichment_delivery_ordinal;
    if ordinal_value<>p_expected_delivery_ordinal then return pg_catalog.jsonb_build_object('outcome','stale');end if;
    correlation_value:=coalesce(batch.enrichment_delivery_correlation_id,p_correlation_id);
    update app.campaign_publication_batches set enrichment_request_outbox_id=(p_target->>'requestOutboxId')::uuid,
      enrichment_generation_started_at=coalesce(enrichment_generation_started_at,now_value),enrichment_dispatch_state='queued',
      enrichment_delivery_correlation_id=correlation_value,
      enrichment_recovery_at=coalesce(enrichment_recovery_at,now_value+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes)) where id=batch.id;
  else
    if work.state not in ('queued','waiting') or work.next_eligible_at>now_value then return pg_catalog.jsonb_build_object('outcome','unavailable');end if;
    ordinal_value:=work.delivery_ordinal;
    if ordinal_value<>p_expected_delivery_ordinal then return pg_catalog.jsonb_build_object('outcome','stale');end if;
    correlation_value:=coalesce(work.delivery_correlation_id,p_correlation_id);
    update app.enrichment_work_items set delivery_correlation_id=correlation_value,
      recovery_at=coalesce(recovery_at,now_value+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes)) where id=work.id;
  end if;
  return pg_catalog.jsonb_build_object('outcome','reserved','reservation',pg_catalog.jsonb_build_object(
    'target',p_target,'deliveryOrdinal',ordinal_value,'correlationId',correlation_value));
end
$function$;
create function private.acknowledge_enrichment_delivery(p_target jsonb,p_expected_delivery_ordinal bigint,p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare batch app.campaign_publication_batches%rowtype; work app.enrichment_work_items%rowtype; intent jsonb;
begin
  if private.enrichment_delivery_target_valid(p_target) is distinct from true or p_expected_delivery_ordinal is null
    or p_expected_delivery_ordinal not between 0 and 9007199254740991 or p_correlation_id is null then
    raise exception using errcode='22023',message='Invalid enrichment delivery acknowledgement.';end if;
  if p_target->>'kind'='parent' then
    batch:=private.lock_enrichment_batch((p_target->>'batchId')::uuid);
  else
    work:=private.lock_enrichment_work((p_target->>'workItemId')::uuid);
    if work.id is null or work.campaign_membership_id<>(p_target->>'membershipId')::uuid or work.generation<>(p_target->>'generation')::bigint
      or work.request_outbox_id<>(p_target->>'requestOutboxId')::uuid then return pg_catalog.jsonb_build_object('outcome','stale');end if;
    select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
  end if;
  if batch.id is null or batch.enrichment_generation<>(p_target->>'generation')::bigint then return pg_catalog.jsonb_build_object('outcome','stale');end if;
  intent:=private.load_enrichment_intent(batch.id,(p_target->>'requestOutboxId')::uuid);
  if intent->>'outcome' is distinct from 'available' then return pg_catalog.jsonb_build_object('outcome','stale');end if;
  if p_target->>'kind'='parent' then
    if batch.enrichment_delivery_ordinal<>p_expected_delivery_ordinal or batch.enrichment_delivery_correlation_id is distinct from p_correlation_id then return pg_catalog.jsonb_build_object('outcome','stale');end if;
    if batch.enrichment_dispatch_acknowledged_at is not null then return pg_catalog.jsonb_build_object('outcome','replayed');end if;
    update app.campaign_publication_batches set enrichment_dispatch_acknowledged_at=pg_catalog.clock_timestamp() where id=batch.id;
  else
    if work.delivery_ordinal<>p_expected_delivery_ordinal or work.delivery_correlation_id is distinct from p_correlation_id then return pg_catalog.jsonb_build_object('outcome','stale');end if;
    if work.dispatch_acknowledged_at is not null then return pg_catalog.jsonb_build_object('outcome','replayed');end if;
    update app.enrichment_work_items set dispatch_acknowledged_at=pg_catalog.clock_timestamp() where id=work.id;
  end if;
  -- Acknowledgement does not remove the no-claim recovery deadline.
  return pg_catalog.jsonb_build_object('outcome','acknowledged');
end
$function$;

-- A recovery transaction handles several subjects. Discover its complete bounded
-- lock set before taking any descendant lock; per-item helpers then reacquire
-- only rows already owned by this transaction. Newly registered rows are private
-- until commit. No second batch is discovered behind a gate/attempt/effect lock.
create function private.lock_enrichment_batches(p_batch_ids uuid[])
returns void language plpgsql volatile set search_path = '' as $function$
begin
  perform 1 from app.companies as company where company.id in(select campaign.company_id from app.campaigns as campaign
    join app.campaign_publication_batches as batch on batch.campaign_id=campaign.id where batch.id=any(p_batch_ids)) order by company.id for share;
  perform 1 from app.roles as role where role.id in(select campaign.role_id from app.campaigns as campaign
    join app.campaign_publication_batches as batch on batch.campaign_id=campaign.id where batch.id=any(p_batch_ids)) order by role.id for share;
  perform 1 from app.campaigns as campaign where campaign.id in(select batch.campaign_id from app.campaign_publication_batches as batch
    where batch.id=any(p_batch_ids)) order by campaign.id for no key update;
  perform 1 from app.campaign_publication_batches where id=any(p_batch_ids) order by id for no key update;
  perform 1 from app.people as person where person.id in(select member.person_id from app.campaign_memberships as member
    where member.publication_batch_id=any(p_batch_ids)) order by person.id for no key update;
  perform 1 from app.contact_methods as contact where contact.person_id in(select member.person_id from app.campaign_memberships as member
    where member.publication_batch_id=any(p_batch_ids)) order by contact.id for update;
  perform 1 from app.campaign_memberships where publication_batch_id=any(p_batch_ids) order by id for update;
  perform 1 from app.enrichment_work_items where publication_batch_id=any(p_batch_ids) order by id for update;
end
$function$;
create function private.recover_enrichment_work(p_batch_limit integer,p_work_item_limit integer,p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  policy app.enrichment_policy%rowtype; batch app.campaign_publication_batches%rowtype;
  work app.enrichment_work_items%rowtype; attempt app.enrichment_attempts%rowtype; effect app.idempotency_records%rowtype;
  parent_ids uuid[]; work_ids uuid[]; all_batches uuid[]; subject_id uuid; canonical_request uuid;
  now_value timestamptz:=pg_catalog.clock_timestamp(); retry_boundary timestamptz; intent jsonb; reservation jsonb; ignored jsonb;
  parents jsonb:='[]'; children jsonb:='[]'; batches_examined integer:=0; work_examined integer:=0;
  failure jsonb:=pg_catalog.jsonb_build_object('outcome','ambiguous','errorCode','provider_unavailable','dispatched',true,
    'metadata',pg_catalog.jsonb_build_object('creditsUsed',null,'requestId',null,'retryAfterMs',null,'rateRemaining',null));
begin
  if p_batch_limit is null or p_batch_limit not between 1 and 100 or p_work_item_limit is null or p_work_item_limit not between 1 and 100 or p_correlation_id is null
    then raise exception using errcode='22023',message='Invalid enrichment recovery bounds.';end if;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('batchesExamined',0,'workItemsExamined',0,'parentDeliveries',parents,'childDeliveries',children);end if;
  select coalesce(pg_catalog.array_agg(id order by due,id),array[]::uuid[]) into parent_ids from (
    select id,coalesce(enrichment_recovery_at,confirmed_at+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes)) as due
    from app.campaign_publication_batches where enrichment_parent_claimed_at is null and enrichment_halt_code is null
      and coalesce(enrichment_recovery_at,confirmed_at+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes))<=now_value
    order by due,id limit p_batch_limit) as selected;
  select coalesce(pg_catalog.array_agg(id order by due,id),array[]::uuid[]) into work_ids from (
    select selected_work.id,case when selected_work.state='processing' then selected_work.lease_expires_at else selected_work.recovery_at end as due
    from app.enrichment_work_items as selected_work join app.campaign_publication_batches as selected_batch
      on selected_batch.id=selected_work.publication_batch_id and selected_batch.enrichment_generation=selected_work.generation
    where (selected_work.state='processing' and selected_work.lease_expires_at<=now_value)
      or (selected_work.state in ('queued','waiting') and selected_batch.enrichment_halt_code is null and selected_work.recovery_at<=now_value)
    order by due,selected_work.id limit p_work_item_limit) as selected;
  select coalesce(pg_catalog.array_agg(distinct id order by id),array[]::uuid[]) into all_batches from (
    select pg_catalog.unnest(parent_ids) as id union select publication_batch_id from app.enrichment_work_items where id=any(work_ids)) as ids;
  perform private.lock_enrichment_batches(all_batches);
  -- Registration may add work but never widens this sweep's child transport list.
  foreach subject_id in array parent_ids loop
    select * into batch from app.campaign_publication_batches where id=subject_id;
    batches_examined:=batches_examined+1;
    if batch.enrichment_parent_claimed_at is not null or batch.enrichment_halt_code is not null
      or coalesce(batch.enrichment_recovery_at,batch.confirmed_at+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes))>now_value then continue;end if;
    canonical_request:=batch.enrichment_request_outbox_id;
    if canonical_request is null and batch.enrichment_generation=0 then
      select id into canonical_request from app.outbox_events where idempotency_key='publication.enrich.requested.v1:'||batch.id::text;
    end if;
    intent:=case when canonical_request is null then null else private.load_enrichment_intent(batch.id,canonical_request) end;
    if intent->>'outcome' is distinct from 'available' then
      -- Absent intent remains absent. Moving the inspection deadline provides fair
      -- bounded rotation without manufacturing business work or hiding evidence.
      update app.campaign_publication_batches set enrichment_recovery_at=now_value+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes) where id=batch.id;
      continue;
    end if;
    ignored:=private.bind_enrichment_work(batch.id,canonical_request,batch.enrichment_generation,false);
    select * into batch from app.campaign_publication_batches where id=subject_id;
    if ignored->>'outcome' not in ('registered','replayed') then continue;end if;
    if not exists(select 1 from app.campaigns as campaign join app.roles as role on role.id=campaign.role_id
      join app.companies as company on company.id=role.company_id where campaign.id=batch.campaign_id
      and campaign.status<>'archived' and role.status<>'archived' and company.status='active') then
      ignored:=private.halt_enrichment_batch(batch.id,batch.enrichment_generation,'role_inactive',p_correlation_id);continue;
    end if;
    if batch.enrichment_recovery_count>=policy.dispatch_recovery_limit or batch.enrichment_delivery_ordinal=9007199254740991 then
      ignored:=private.halt_enrichment_batch(batch.id,batch.enrichment_generation,'dispatch_failed',p_correlation_id);continue;
    end if;
    update app.campaign_publication_batches set enrichment_delivery_ordinal=enrichment_delivery_ordinal+1,
      enrichment_recovery_count=enrichment_recovery_count+1,enrichment_delivery_correlation_id=p_correlation_id,
      enrichment_dispatch_acknowledged_at=null,enrichment_recovery_at=now_value+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes)
      where id=batch.id returning * into batch;
    reservation:=pg_catalog.jsonb_build_object('target',pg_catalog.jsonb_build_object('kind','parent','batchId',batch.id,
      'generation',batch.enrichment_generation,'requestOutboxId',canonical_request),'deliveryOrdinal',batch.enrichment_delivery_ordinal,'correlationId',p_correlation_id);
    parents:=parents||pg_catalog.jsonb_build_array(reservation);
  end loop;
  -- All ancestor/work locks are now owned, including any newly registered work.
  perform private.release_enrichment_permit(null,null,null);
  perform 1 from app.enrichment_attempts where work_item_id in(select id from app.enrichment_work_items where publication_batch_id=any(all_batches)) order by id for update;
  perform 1 from app.idempotency_records as selected_effect where selected_effect.scope='provider_effect:crust' and selected_effect.idempotency_key in(
    select selected_attempt.idempotency_key from app.enrichment_attempts as selected_attempt join app.enrichment_work_items as selected_work on selected_work.id=selected_attempt.work_item_id
    where selected_work.publication_batch_id=any(all_batches)) order by selected_effect.id for update;
  foreach subject_id in array work_ids loop
    work_examined:=work_examined+1;
    select * into work from app.enrichment_work_items where id=subject_id;
    select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
    if work.generation<>batch.enrichment_generation then continue;end if;
    intent:=private.load_enrichment_intent(batch.id,work.request_outbox_id);
    if intent->>'outcome' is distinct from 'available' then
      update app.enrichment_work_items set recovery_at=now_value+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes) where id=work.id;continue;
    end if;
    if work.state='processing' then
      if work.lease_expires_at>now_value then continue;end if;
      select * into attempt from app.enrichment_attempts where id=work.current_attempt_id;
      select * into effect from app.idempotency_records where scope='provider_effect:crust' and idempotency_key=attempt.idempotency_key;
      if effect.status='processing' and effect.started_at+interval '120 seconds'>now_value then
        update app.enrichment_work_items set lease_expires_at=effect.started_at+interval '120 seconds',recovery_at=effect.started_at+interval '120 seconds' where id=work.id;continue;
      end if;
      -- Atomic success cannot leave its attempt processing. Missing, failed or
      -- inconsistent completion evidence cannot reconstruct addresses or a bill.
      -- Fence the old admission as ambiguous and retain its historical effect.
      ignored:=private.settle_enrichment_attempt(attempt.id,work.generation,work.claim_token,failure,p_correlation_id,false);
      continue;
    end if;
    if work.state not in ('queued','waiting') or batch.enrichment_halt_code is not null or work.recovery_at>now_value then continue;end if;
    if not exists(select 1 from app.campaigns as campaign join app.roles as role on role.id=campaign.role_id
      join app.companies as company on company.id=role.company_id where campaign.id=batch.campaign_id
      and campaign.status<>'archived' and role.status<>'archived' and company.status='active') then
      ignored:=private.halt_enrichment_batch(batch.id,batch.enrichment_generation,'role_inactive',p_correlation_id);continue;
    end if;
    if work.next_eligible_at>now_value then continue;end if;
    if work.delivery_ordinal=9007199254740991 or (work.last_claimed_delivery_ordinal is distinct from work.delivery_ordinal and work.recovery_count>=policy.dispatch_recovery_limit) then
      ignored:=private.fail_unadmitted_enrichment_work(work.id,work.generation,work.claim_token,work.request_outbox_id,work.delivery_ordinal,'dispatch_failed',p_correlation_id);continue;
    end if;
    -- A durable wait was claimed, so waking it is not lost-fanout recovery. Only
    -- unclaimed ordinals consume the two-redrive budget; transport replay never
    -- increments an ordinal. Every later call still passes fresh admission.
    update app.enrichment_work_items set delivery_ordinal=delivery_ordinal+1,
      recovery_count=case when last_claimed_delivery_ordinal=delivery_ordinal then 0 else recovery_count+1 end,
      delivery_correlation_id=p_correlation_id,dispatch_acknowledged_at=null,
      recovery_at=now_value+pg_catalog.make_interval(mins=>policy.dispatch_recovery_after_minutes),updated_at=now_value
      where id=work.id returning * into work;
    reservation:=pg_catalog.jsonb_build_object('target',pg_catalog.jsonb_build_object('kind','child','workItemId',work.id,
      'membershipId',work.campaign_membership_id,'generation',work.generation,'requestOutboxId',work.request_outbox_id),
      'deliveryOrdinal',work.delivery_ordinal,'correlationId',p_correlation_id);
    children:=children||pg_catalog.jsonb_build_array(reservation);
  end loop;
  return pg_catalog.jsonb_build_object('batchesExamined',batches_examined,'workItemsExamined',work_examined,'parentDeliveries',parents,'childDeliveries',children);
end
$function$;

-- Bind only exact committed M2 initial evidence. This does not register work,
-- create another event, or mark its parent delivered/claimed. Later M2 writes
-- take the same initialization lazily through the protected registration door.
update app.campaign_publication_batches as batch
set enrichment_request_outbox_id=event.id,enrichment_generation_started_at=batch.confirmed_at,
  enrichment_dispatch_state='queued',enrichment_recovery_at=batch.confirmed_at+interval '15 minutes'
from app.outbox_events as event
where event.idempotency_key='publication.enrich.requested.v1:'||batch.id::text
  and private.load_enrichment_intent(batch.id,event.id)->>'outcome'='available';

comment on table app.enrichment_policy is
  'Migration-recreated defaults for enrichment freshness, pacing and retry. After restore, review/reapply operator policy and effective credit price before activation. Attempt cost evidence is exported; unknown price/currency stay null.';
comment on table app.enrichment_work_items is
  'Current-generation member work and fenced transport/admission ownership. No provider input, raw output, price estimate or competing paid-attempt ledger.';
comment on table app.enrichment_call_gate is
  'One current global contact-enrichment permit; release/expiry spacing and provider cooldown. Never a future booking or remote cancellation guarantee.';
comment on column app.campaign_publication_batches.enrichment_parent_claimed_at is
  'A parent has executed registration for this exact generation. Distinct from Retry/recovery precreating its registered work subset; acknowledgement alone cannot set this.';
comment on column app.enrichment_work_items.last_claimed_delivery_ordinal is
  'Last transport ordinal that reached guarded admission. Recorded waits are real claims, so their later wake does not consume lost-fanout redrives.';
comment on column app.enrichment_attempts.provider_credits_used is
  'Finite nonnegative observed credits, including safe failure/ambiguity evidence; null remains unknown. Never converted to currency without a known policy price.';
comment on function private.enrichment_admission_proof(jsonb,timestamptz) is
  'Closed M4 read contract for config_json.contactEnrichmentAdmissionV1. M5 alone writes full CE02 available evidence, clearing it on every failure/billed discovery. The at-most-fifteen-minute lease is a conservative engineering bound matching probe cadence, not a provider guarantee.';

alter table app.enrichment_policy enable row level security;
revoke all privileges on table app.enrichment_policy
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

alter table app.enrichment_work_items enable row level security;
revoke all privileges on table app.enrichment_work_items
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.enrichment_work_items to provena_backup;
create policy enrichment_work_items_backup_select on app.enrichment_work_items
as permissive for select to provena_backup using (true);

alter table app.enrichment_call_gate enable row level security;
revoke all privileges on table app.enrichment_call_gate
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.enrichment_call_gate to provena_backup;
create policy enrichment_call_gate_backup_select on app.enrichment_call_gate
as permissive for select to provena_backup using (true);

revoke all privileges on function private.guard_enrichment_batch_fields()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.guard_enrichment_attempt()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.enrichment_timestamp(timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.current_enrichment_policy()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.current_enrichment_policy() to provena_worker;

revoke all privileges on function private.enrichment_work_state(app.enrichment_work_items)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.load_enrichment_intent(uuid,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_enrichment_intent(uuid,uuid) to provena_worker;

revoke all privileges on function private.list_enrichment_work(uuid,uuid,bigint,uuid,integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.list_enrichment_work(uuid,uuid,bigint,uuid,integer) to provena_worker;

revoke all privileges on function private.lock_enrichment_work(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.fail_unadmitted_enrichment_work(uuid,bigint,uuid,uuid,bigint,text,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.fail_unadmitted_enrichment_work(uuid,bigint,uuid,uuid,bigint,text,uuid) to provena_worker;

revoke all privileges on function private.lock_enrichment_batch(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.bind_enrichment_work(uuid,uuid,bigint,boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.register_enrichment_work(uuid,uuid,bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.register_enrichment_work(uuid,uuid,bigint) to provena_worker;

revoke all privileges on function private.release_enrichment_permit(uuid,uuid,bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.enrichment_admission_proof(jsonb,timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.claim_enrichment_attempt(uuid,bigint,bigint,uuid,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.claim_enrichment_attempt(uuid,bigint,bigint,uuid,uuid) to provena_worker;

revoke all privileges on function private.enrichment_json_keys(jsonb,text[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.enrichment_json_number(jsonb,numeric,boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.enrichment_result_valid(jsonb,boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.settle_enrichment_attempt(uuid,bigint,uuid,jsonb,uuid,boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.complete_enrichment_attempt(uuid,bigint,uuid,jsonb,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.complete_enrichment_attempt(uuid,bigint,uuid,jsonb,uuid) to provena_worker;

revoke all privileges on function private.fail_enrichment_attempt(uuid,bigint,uuid,jsonb,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.fail_enrichment_attempt(uuid,bigint,uuid,jsonb,uuid) to provena_worker;

revoke all privileges on function private.halt_enrichment_batch(uuid,bigint,text,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.halt_enrichment_batch(uuid,bigint,text,uuid) to provena_worker;

revoke all privileges on function private.retry_enrichment_batch(uuid,uuid,uuid,bigint,text,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.retry_enrichment_batch(uuid,uuid,uuid,bigint,text,uuid) to provena_web;

revoke all privileges on function private.enrichment_delivery_target_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.reserve_enrichment_delivery(jsonb,bigint,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.reserve_enrichment_delivery(jsonb,bigint,uuid) to provena_worker;

revoke all privileges on function private.acknowledge_enrichment_delivery(jsonb,bigint,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.acknowledge_enrichment_delivery(jsonb,bigint,uuid) to provena_worker;

revoke all privileges on function private.lock_enrichment_batches(uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.recover_enrichment_work(integer,integer,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.recover_enrichment_work(integer,integer,uuid) to provena_worker;

-- M4 changes the worker command/state contract. The web minimum stays at M3;
-- this database floor prevents an older worker from silently ignoring M4 work.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260907053807','20260907053807',null);
reset search_path;
reset role;
commit;
