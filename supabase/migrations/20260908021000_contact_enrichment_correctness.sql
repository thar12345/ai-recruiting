begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- Preserve the reviewed M4 implementations behind inaccessible compatibility
-- names. The public worker contracts below add the narrow corrections without
-- creating a second ledger or settlement path.
alter function private.claim_enrichment_attempt(uuid,bigint,bigint,uuid,uuid)
  rename to claim_enrichment_attempt_before_correctness;
alter function private.settle_enrichment_attempt(uuid,bigint,uuid,jsonb,uuid,boolean)
  rename to settle_enrichment_attempt_before_correctness;
alter function private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid)
  rename to invalidate_contact_method_for_bounce_before_correctness;

-- A retry is exponential from the stored per-person spacing, bounded by the
-- rolling retry window and spread by the repository-wide +/-20% convention.
-- The attempt UUID makes the jitter deterministic under replay.
create function private.enrichment_retry_delay(
  p_attempt_id uuid,
  p_attempt_number integer,
  p_base_seconds integer,
  p_cap_seconds bigint
)
returns interval language plpgsql immutable strict set search_path = '' as $function$
declare
  jitter_basis_points integer;
  base_delay numeric;
  delayed_seconds numeric;
begin
  if p_attempt_number < 1 or p_base_seconds < 1 or p_cap_seconds < 1 then
    return null;
  end if;
  jitter_basis_points := (pg_catalog.hashtextextended(p_attempt_id::text, 0) & 2147483647) % 4001 - 2000;
  base_delay := least(
    p_cap_seconds::numeric,
    p_base_seconds::numeric * pg_catalog.power(2::numeric, least(p_attempt_number - 1, 30))
  );
  delayed_seconds := least(
    p_cap_seconds::numeric,
    base_delay * (1 + jitter_basis_points::numeric / 10000)
  );
  return pg_catalog.make_interval(secs => delayed_seconds::double precision);
end
$function$;

create function private.claim_enrichment_attempt(
  p_work_item_id uuid,
  p_expected_generation bigint,
  p_expected_delivery_ordinal bigint,
  p_expected_claim_token uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  work app.enrichment_work_items%rowtype;
  member app.campaign_memberships%rowtype;
  batch app.campaign_publication_batches%rowtype;
  policy app.enrichment_policy%rowtype;
  intent jsonb;
  now_value timestamptz;
  primary_profile_url text;
  result jsonb;
begin
  -- Let the original command retain authority over malformed inputs and every
  -- state outside the two corrected pre-admission branches.
  if p_work_item_id is null or p_expected_generation is null
    or p_expected_delivery_ordinal is null or p_correlation_id is null then
    return private.claim_enrichment_attempt_before_correctness(
      p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
      p_expected_claim_token,p_correlation_id);
  end if;

  work := private.lock_enrichment_work(p_work_item_id);
  if work.id is null or work.state not in ('queued','waiting') then
    return private.claim_enrichment_attempt_before_correctness(
      p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
      p_expected_claim_token,p_correlation_id);
  end if;
  select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
  intent := private.load_enrichment_intent(batch.id,work.request_outbox_id);
  if intent->>'outcome'<>'available' or batch.enrichment_generation<>p_expected_generation
    or work.generation<>p_expected_generation
    or work.delivery_ordinal<>p_expected_delivery_ordinal
    or work.claim_token is distinct from p_expected_claim_token then
    return private.claim_enrichment_attempt_before_correctness(
      p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
      p_expected_claim_token,p_correlation_id);
  end if;
  select * into member from app.campaign_memberships where id=work.campaign_membership_id;

  -- Lifecycle/account holds outrank publication ordering exactly as before.
  if batch.enrichment_halt_code is not null or not exists(
    select 1 from app.roles as role
    join app.companies as company on company.id=role.company_id
    join app.campaigns as campaign on campaign.role_id=role.id
    where campaign.id=batch.campaign_id and role.status<>'archived'
      and company.status='active' and campaign.status<>'archived'
  ) then
    return private.claim_enrichment_attempt_before_correctness(
      p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
      p_expected_claim_token,p_correlation_id);
  end if;

  -- Ordering is a barrier before suppression, reuse, identifier failure or a
  -- paid admission. A no-call result cannot overtake an earlier publication.
  if exists(
    select 1 from app.campaign_memberships as earlier_member
    join app.campaign_publication_batches as earlier_batch
      on earlier_batch.id=earlier_member.publication_batch_id
    where earlier_batch.campaign_id=batch.campaign_id
      and earlier_member.status='pending_enrichment'
      and (earlier_batch.confirmed_at,earlier_batch.id,earlier_member.published_at,earlier_member.id)
        < (batch.confirmed_at,batch.id,member.published_at,member.id)
  ) then
    now_value := pg_catalog.clock_timestamp();
    update app.enrichment_work_items set
      last_claimed_delivery_ordinal=delivery_ordinal,
      last_claimed_at=now_value,
      recovery_count=0,
      state='waiting',reason_code='publication_order',
      next_eligible_at=now_value+interval '1 minute',
      recovery_at=now_value+interval '1 minute',updated_at=now_value
    where id=work.id returning * into work;
    return pg_catalog.jsonb_build_object(
      'outcome','resolved','workState',private.enrichment_work_state(work));
  end if;

  select identifier.raw_value into primary_profile_url
  from app.person_identifiers as identifier
  where identifier.person_id=work.person_id and identifier.kind='linkedin_url'
    and identifier.is_primary
  order by identifier.first_seen_at,identifier.id limit 1;

  -- A secondary normalized identifier cannot substitute for the exact primary
  -- identifier. Preserve suppression/reuse precedence before failing.
  if (primary_profile_url is null
      or private.normalize_linkedin_url(primary_profile_url) is null)
    and member.status='pending_enrichment'
    and private.find_person_suppression((select company_id from app.campaigns where id=batch.campaign_id),work.person_id) is null then
    select * into policy from app.enrichment_policy where singleton;
    if not found then
      return private.claim_enrichment_attempt_before_correctness(
        p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
        p_expected_claim_token,p_correlation_id);
    end if;
    if not exists(
      select 1 from app.contact_methods as contact
      where contact.person_id=work.person_id and contact.kind='email'
        and contact.classification='personal'
        and contact.verification_status='verified'
        and contact.invalidated_at is null
        and contact.verified_at>=pg_catalog.clock_timestamp()-pg_catalog.make_interval(days=>policy.reuse_freshness_days)
    ) then
      now_value := pg_catalog.clock_timestamp();
      update app.enrichment_work_items set state='failed',reason_code='identifier_missing',
        next_eligible_at=null,recovery_at=null,updated_at=now_value
      where id=work.id returning * into work;
      insert into app.audit_events(action,resource_type,resource_id,actor_kind,
        correlation_id,after_json,occurred_at)
      values('enrichment.work_failed','enrichment_work_item',work.id,'system',
        p_correlation_id,pg_catalog.jsonb_build_object(
          'membershipId',work.campaign_membership_id,'generation',work.generation,
          'outcome','failed','reasonCode','identifier_missing'),now_value);
      return pg_catalog.jsonb_build_object(
        'outcome','resolved','workState',private.enrichment_work_state(work));
    end if;
  end if;

  result := private.claim_enrichment_attempt_before_correctness(
    p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
    p_expected_claim_token,p_correlation_id);
  if result->>'outcome'='admitted' then
    -- Raw primary value only: no canonicalization, scheme synthesis or fallback.
    result := pg_catalog.jsonb_set(result,'{profileUrl}',pg_catalog.to_jsonb(primary_profile_url));
  end if;
  return result;
end
$function$;

create function private.settle_enrichment_attempt(
  p_attempt_id uuid,
  p_expected_generation bigint,
  p_claim_token uuid,
  p_result jsonb,
  p_correlation_id uuid,
  p_accepted boolean
)
returns jsonb language plpgsql set search_path = '' as $function$
declare
  attempt app.enrichment_attempts%rowtype;
  work app.enrichment_work_items%rowtype;
  member app.campaign_memberships%rowtype;
  batch app.campaign_publication_batches%rowtype;
  policy app.enrichment_policy%rowtype;
  connection app.provider_connections%rowtype;
  effect app.idempotency_records%rowtype;
  failure_code text;
  hold_code text;
  retry_at timestamptz;
  now_value timestamptz := pg_catalog.clock_timestamp();
  admitted_count integer;
  first_admission timestamptz;
  retry_ms bigint;
  metadata jsonb;
  credit_value numeric;
  price_value bigint;
  currency_value text;
  company_id_value uuid;
  effect_ok boolean;
  retryable_failure boolean;
begin
  -- Accepted results retain the reviewed M4 contact-selection path. Failures
  -- settle below in one transaction so retry state and audit evidence agree.
  if p_accepted then
    return private.settle_enrichment_attempt_before_correctness(
      p_attempt_id,p_expected_generation,p_claim_token,p_result,p_correlation_id,true);
  end if;
  if p_attempt_id is null or p_claim_token is null or p_correlation_id is null
    or p_expected_generation is null
    or p_expected_generation not between 0 and 9007199254740991
    or private.enrichment_result_valid(p_result,false) is distinct from true
  then
    raise exception using errcode='22023',message='Invalid enrichment settlement.';
  end if;
  select * into attempt from app.enrichment_attempts where id=p_attempt_id;
  if attempt.id is null or attempt.work_item_id is null then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  work := private.lock_enrichment_work(attempt.work_item_id);
  if work.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select * into batch from app.campaign_publication_batches where id=work.publication_batch_id;
  if attempt.work_generation<>p_expected_generation or attempt.claim_token<>p_claim_token
    or batch.enrichment_generation<>p_expected_generation
    or work.generation<>p_expected_generation or work.current_attempt_id<>p_attempt_id
  then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  if attempt.status not in ('pending','processing') then
    return pg_catalog.jsonb_build_object('outcome','replayed');
  end if;
  if work.state<>'processing' or work.claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  select * into member from app.campaign_memberships where id=work.campaign_membership_id;
  select * into policy from app.enrichment_policy where singleton;
  if not found then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select company_id into company_id_value from app.campaigns where id=batch.campaign_id;
  perform 1 from app.enrichment_call_gate where singleton for update;
  select * into connection from app.provider_connections
    where provider='crust' and scope_type='global' and scope_key='global' for update;
  select * into attempt from app.enrichment_attempts where id=p_attempt_id for update;
  select * into effect from app.idempotency_records
    where scope='provider_effect:crust' and idempotency_key=attempt.idempotency_key for update;
  effect_ok := effect.id is not null and effect.status='processing'
    and effect.request_hash=attempt.idempotency_key;
  metadata := p_result->'metadata';
  credit_value := (metadata->>'creditsUsed')::numeric;
  retry_ms := (metadata->>'retryAfterMs')::bigint;
  if credit_value is not null and policy.credit_price_minor is not null
    and credit_value*policy.credit_price_minor<=9007199254740991 then
    price_value := pg_catalog.round(credit_value*policy.credit_price_minor)::bigint;
    currency_value := policy.currency;
  end if;
  failure_code := case when not effect_ok then 'ambiguous'
    when p_result->>'outcome'='ambiguous' then 'ambiguous'
    else p_result->>'errorCode' end;
  retryable_failure := failure_code in ('ambiguous','provider_rate_limited','provider_unavailable')
    or (failure_code='provider_timeout' and p_result->'dispatched'='false'::jsonb);

  update app.enrichment_attempts set status='failed',outcome='error',error_code=failure_code,
    completed_at=now_value,provider_credits_used=credit_value,
    provider_request_id=metadata->>'requestId',
    provider_dispatched=(p_result->>'dispatched')::boolean,
    provider_cost_minor=price_value,currency=currency_value
  where id=attempt.id;
  if effect_ok then
    if failure_code='ambiguous' then
      perform private.mark_provider_effect_ambiguous(
        'provider_effect:crust',attempt.idempotency_key,'ambiguous');
    else
      perform private.fail_provider_effect(
        'provider_effect:crust',attempt.idempotency_key,failure_code);
    end if;
  end if;

  -- Account-level call failures become shared connection truth immediately.
  if failure_code in ('provider_not_configured','provider_authentication_failed',
      'provider_credits_exhausted','provider_not_entitled') and connection.id is not null
    and connection.status<>'revoked' then
    update app.provider_connections set
      config_json=config_json-'contactEnrichmentAdmissionV1',
      status=case when failure_code in ('provider_not_configured','provider_authentication_failed')
        then 'disconnected'::app.connection_status else 'degraded'::app.connection_status end,
      last_health_check_at=now_value,last_error_code=failure_code,updated_at=now_value
    where id=connection.id;
  end if;

  if failure_code in ('provider_not_configured','provider_authentication_failed',
      'provider_credits_exhausted','provider_not_entitled') then
    hold_code := failure_code;
  elsif batch.enrichment_halt_code is not null then
    hold_code := batch.enrichment_halt_code;
  elsif not exists(
    select 1 from app.campaigns as campaign
    join app.roles as role on role.id=campaign.role_id
    join app.companies as company on company.id=role.company_id
    where campaign.id=batch.campaign_id and campaign.status<>'archived'
      and role.status<>'archived' and company.status='active'
  ) then hold_code := 'role_inactive';
  end if;
  if hold_code is not null then
    update app.campaign_publication_batches set enrichment_halt_code=hold_code,
      enrichment_halted_at=coalesce(enrichment_halted_at,now_value),
      enrichment_dispatch_state='held' where id=batch.id;
    update app.enrichment_work_items set state='held',reason_code=hold_code,
      next_eligible_at=null,updated_at=now_value
    where publication_batch_id=batch.id and generation=batch.enrichment_generation
      and state in ('queued','waiting');
  end if;
  select pg_catalog.count(*)::integer,min(call_admitted_at)
    into admitted_count,first_admission
  from app.enrichment_attempts
  where campaign_membership_id=member.id
    and call_admitted_at>now_value-pg_catalog.make_interval(hours=>policy.retry_budget_hours);

  if hold_code is not null then
    update app.enrichment_work_items set state='held',reason_code=hold_code,
      claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value
    where id=work.id;
  elsif member.status='blocked' then
    update app.enrichment_work_items set state='blocked',reason_code='suppressed',
      claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value
    where id=work.id;
  elsif failure_code='ambiguous' and work.ambiguity_replacements_used=1 then
    update app.enrichment_work_items set state='failed',reason_code='ambiguous',
      claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value
    where id=work.id;
  elsif retryable_failure and admitted_count>=policy.retry_budget_attempts then
    update app.enrichment_work_items set state='failed',reason_code='retries_exhausted',
      claim_token=null,lease_expires_at=null,
      next_eligible_at=first_admission+pg_catalog.make_interval(hours=>policy.retry_budget_hours),
      updated_at=now_value where id=work.id;
  elsif retryable_failure then
    retry_at := greatest(
      now_value+private.enrichment_retry_delay(attempt.id,attempt.attempt_number,
        policy.person_call_spacing_seconds,policy.retry_budget_hours::bigint*3600),
      now_value+coalesce(retry_ms,0)*interval '1 millisecond'
    );
    update app.enrichment_work_items set state='waiting',
      reason_code=case when failure_code='ambiguous' then 'provider_unavailable' else failure_code end,
      ambiguity_replacements_used=case when failure_code='ambiguous' then 1
        else ambiguity_replacements_used end,
      claim_token=null,lease_expires_at=null,next_eligible_at=retry_at,updated_at=now_value
    where id=work.id;
  else
    update app.enrichment_work_items set state='failed',reason_code=failure_code,
      claim_token=null,lease_expires_at=null,next_eligible_at=null,updated_at=now_value
    where id=work.id;
  end if;
  perform private.release_enrichment_permit(work.id,p_claim_token,retry_ms);
  update app.enrichment_work_items set
    recovery_at=case when state='waiting' then next_eligible_at else null end
  where id=work.id;
  select * into work from app.enrichment_work_items as current_work
    where current_work.id=work.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,
    correlation_id,after_json,occurred_at)
  values('enrichment.attempt_failed','enrichment_attempt',attempt.id,'system',
    p_correlation_id,pg_catalog.jsonb_build_object(
      'workItemId',work.id,'membershipId',work.campaign_membership_id,
      'generation',work.generation,'attemptNumber',attempt.attempt_number,
      'outcome','error','reasonCode',failure_code,'workState',work.state,
      'unrecognizedStatusCount',null),now_value);
  return pg_catalog.jsonb_build_object(
    'outcome','settled','workState',private.enrichment_work_state(work));
end
$function$;

create function private.invalidate_contact_method_for_bounce(
  p_contact_method_id uuid,
  p_campaign_membership_id uuid,
  p_observed_at timestamptz,
  p_delivery_event_id uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare result jsonb;
begin
  result := private.invalidate_contact_method_for_bounce_before_correctness(
    p_contact_method_id,p_campaign_membership_id,p_observed_at,
    p_delivery_event_id,p_correlation_id);
  if result->>'outcome' in ('invalidated','already_terminal','selection_mismatch','status_conflict') then
    update app.contact_methods set invalid_reason='bounce'
    where id=p_contact_method_id and invalid_reason is distinct from 'bounce';
  end if;
  return result;
end
$function$;

-- Normalize already-recorded rows to the signed L2 token as well.
update app.contact_methods set invalid_reason='bounce' where invalid_reason='hard_bounce';

alter table app.enrichment_work_items drop constraint enrichment_work_state_check;
update app.enrichment_work_items set reason_code='identifier_missing'
where reason_code='missing_identifier';
alter table app.enrichment_work_items add constraint enrichment_work_state_check check((
  (state='queued' and reason_code is null and next_eligible_at is null and resolved_contact_method_id is null) or
  (state='processing' and reason_code is null and next_eligible_at is null and resolved_contact_method_id is null) or
  (state='waiting' and reason_code in ('retry_budget','person_spacing','person_in_flight','call_gate','provider_cooldown','publication_order','provider_rate_limited','provider_unavailable','provider_timeout') and next_eligible_at is not null and resolved_contact_method_id is null) or
  (state='completed' and reason_code is null and resolved_contact_method_id is not null and next_eligible_at is null) or
  (state='miss' and reason_code in ('unverified','invalid','work_only','not_found') and next_eligible_at is null and resolved_contact_method_id is null) or
  (state='blocked' and reason_code='suppressed' and next_eligible_at is null and resolved_contact_method_id is null) or
  (state='held' and reason_code in ('role_inactive','provider_not_configured','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_discovery_billed','dispatch_failed') and next_eligible_at is null and resolved_contact_method_id is null) or
  (state='failed' and reason_code in ('provider_not_configured','provider_invalid_request','provider_authentication_failed','provider_credits_exhausted','provider_not_entitled','provider_rate_limited','provider_unavailable','provider_timeout','provider_response_malformed','identifier_missing','dispatch_failed','ambiguous','retries_exhausted') and resolved_contact_method_id is null)
) is true);

revoke all privileges on function
  private.claim_enrichment_attempt_before_correctness(uuid,bigint,bigint,uuid,uuid),
  private.settle_enrichment_attempt_before_correctness(uuid,bigint,uuid,jsonb,uuid,boolean),
  private.invalidate_contact_method_for_bounce_before_correctness(uuid,uuid,timestamptz,uuid,uuid),
  private.enrichment_retry_delay(uuid,integer,integer,bigint),
  private.settle_enrichment_attempt(uuid,bigint,uuid,jsonb,uuid,boolean),
  private.claim_enrichment_attempt(uuid,bigint,bigint,uuid,uuid),
  private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.claim_enrichment_attempt(uuid,bigint,bigint,uuid,uuid),
  private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid)
to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908021000','20260908021000',null);

reset search_path;
reset role;
commit;
