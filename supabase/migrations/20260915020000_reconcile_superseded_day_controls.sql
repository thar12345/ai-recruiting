begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- A Pause has no copy serialization. Preserve its original owner/mailbox input
-- at enqueue, rather than reconstructing it after identity or generation changes.
alter table app.provider_campaign_control_requests
  add column pinned_source_json jsonb,
  add constraint provider_campaign_control_requests_source_check check (
    pinned_source_json is null or pg_catalog.jsonb_typeof(pinned_source_json)='object');

create function private.sending_control_effect_key(p_operation text,p_subject_id uuid)
returns text language sql immutable security definer set search_path='' as $function$
  select 'v1|' || case p_operation
    when 'create' then 'instantly_campaign_create'
    when 'update' then 'instantly_campaign_update'
    when 'configure_day' then 'instantly_campaign_update'
    when 'activate' then 'instantly_campaign_activate'
    when 'pause' then 'instantly_campaign_pause'
    when 'leads_add' then 'instantly_leads_add'
    when 'lead_stop' then 'instantly_lead_stop'
    when 'lead_resume' then 'instantly_lead_resume'
  end || '|' || p_subject_id::text
$function$;

-- A daily authorization can expire without advancing desired_generation.
-- Its immutable ledger window, not a worker's clock or edited campaign copy,
-- identifies that historical liability. This helper grants no send authority.
create function private.sending_day_control_is_historical(p_request_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
  select coalesce(q.desired_generation<>p.desired_generation or (
    q.subject_kind='provider_campaign_transition'
    and q.operation in ('pause','update','configure_day','activate')
    and (l.window_end_at<=pg_catalog.clock_timestamp()
      or (t.kind='authorize_day' and t.ledger_day<
        (pg_catalog.clock_timestamp() at time zone policy.send_time_zone)::date))
  ),false)
  from app.provider_campaign_control_requests q
  join app.provider_campaigns p on p.id=q.provider_campaign_id
  left join app.provider_campaign_transitions t on t.id=q.subject_id
    and q.subject_kind='provider_campaign_transition'
  left join app.provider_campaign_serializations s on s.transition_id=t.id
  left join app.mailbox_send_ledger l on l.sending_inbox_id=p.sending_inbox_id
    and l.company_id=p.company_id and l.policy_day::text=coalesce(t.ledger_day::text,
      coalesce(q.pinned_source_json,s.pinned_source_json)->>'policyDay')
  left join app.sending_policy policy on policy.id
  where q.id=p_request_id
$function$;

do $migration$
declare definition text; needle text; replacement text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.guard_provider_campaign_control_request()'::regprocedure);
  needle:='  if old.state = ''settled'' and new.state is distinct from old.state then';
  replacement:=$patch$
  if new.pinned_source_json is distinct from old.pinned_source_json and (
    old.pinned_source_json is not null or old.state<>'queued' or new.state<>'queued'
    or old.claim_token is not null or old.dispatch_started_at is not null or exists (
      select 1 from app.idempotency_records effect where effect.scope='provider_effect:instantly'
        and effect.idempotency_key=private.sending_control_effect_key(old.operation,old.subject_id)
    ) or exists (
      select 1 from app.provider_campaign_control_settlement_receipts receipt
      where receipt.request_id=old.id
    )) then
    raise exception using errcode='23514',message='Control recovery source is immutable after enqueue.';
  end if;
  if old.state = 'settled' and new.state is distinct from old.state then$patch$;
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Control source guard patch mismatch'; end if;
  execute pg_catalog.replace(definition,needle,replacement);

  definition:=pg_catalog.pg_get_functiondef('private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb)'::regprocedure);
  needle:='  return pg_catalog.jsonb_build_object(''outcome'',result_row.outcome,';
  replacement:=$patch$
  if result_row.outcome in ('enqueued','replayed') then
    if exists(select 1 from app.provider_campaign_control_requests q where q.id=p_request_id
      and q.pinned_source_json is not null and q.pinned_source_json is distinct from p_pinned_source) then
      return pg_catalog.jsonb_build_object('outcome','stale');
    end if;
    update app.provider_campaign_control_requests q set pinned_source_json=p_pinned_source
    where q.id=p_request_id and q.pinned_source_json is null and q.state='queued'
      and not exists(select 1 from app.provider_campaign_control_settlement_receipts receipt
        where receipt.request_id=q.id)
      and not exists(select 1 from app.idempotency_records effect
        where effect.scope='provider_effect:instantly'
          and effect.idempotency_key=private.sending_control_effect_key(q.operation,q.subject_id));
  end if;
  return pg_catalog.jsonb_build_object('outcome',result_row.outcome,$patch$;
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Control enqueue source patch mismatch'; end if;
  execute pg_catalog.replace(definition,needle,replacement);

  definition:=pg_catalog.pg_get_functiondef('private.claim_provider_campaign_control(uuid,uuid,uuid,integer)'::regprocedure);
  needle:='  effect record;';
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Control claim declaration patch mismatch'; end if;
  definition:=pg_catalog.replace(definition,needle,'  effect record; prior_effect app.idempotency_records%rowtype;');
  needle:=$patch$  select control_row.* into request_row
  from app.provider_campaign_control_requests as control_row
  where control_row.id = p_request_id
  for update;$patch$;
  replacement:=$patch$  select control_row.* into request_row
  from app.provider_campaign_control_requests as control_row where control_row.id=p_request_id;
  -- Match day settlement: campaign -> provider -> request. Other subjects keep
  -- their existing enclosing enrollment/release command lock hierarchy.
  if request_row.subject_kind='provider_campaign_transition' then
    perform 1 from app.campaigns c join app.provider_campaigns p on p.campaign_id=c.id
      where p.id=request_row.provider_campaign_id for update of c;
    select p.* into owner_row from app.provider_campaigns p
      where p.id=request_row.provider_campaign_id for no key update;
  end if;
  select q.* into request_row from app.provider_campaign_control_requests q
    where q.id=p_request_id for update;$patch$;
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Control claim lock patch mismatch'; end if;
  definition:=pg_catalog.replace(definition,needle,replacement);
  needle:=$patch$  if request_row.desired_generation <> owner_row.desired_generation then$patch$;
  replacement:=$patch$  select e.* into prior_effect from app.idempotency_records e
  where e.scope='provider_effect:instantly'
    and e.idempotency_key=private.sending_control_effect_key(request_row.operation,request_row.subject_id)
  for update;
  if private.sending_day_control_is_historical(request_row.id)
    and prior_effect.id is null and (request_row.state<>'queued' or request_row.dispatch_started_at is not null or exists (
      select 1 from app.provider_campaign_control_settlement_receipts receipt
      where receipt.request_id=request_row.id and receipt.resolution='ambiguous'
    )) then
    return query select 'predecessor_unresolved'::text,null::uuid,null::bigint,null::uuid,
      null::bigint,null::timestamptz,null::timestamptz,null::text,null::text,null::text,null::text,null::text;
    return;
  end if;
  -- Only untouched/released queued work with no provider effect can retire.
  -- Any possibly transported effect retains its original identity and lane.
  if private.sending_day_control_is_historical(request_row.id) and prior_effect.id is null then$patch$;
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Control stale claim patch mismatch'; end if;
  definition:=pg_catalog.replace(definition,needle,replacement);
  needle:=$patch$      when effect.outcome = 'claimed' then 'perform'$patch$;
  replacement:=$patch$      when effect.outcome = 'claimed'
        and not private.sending_day_control_is_historical(request_row.id) then 'perform'$patch$;
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Control reconcile mode patch mismatch'; end if;
  execute pg_catalog.replace(definition,needle,replacement);

  definition:=pg_catalog.pg_get_functiondef('private.settle_provider_campaign_control(uuid,uuid,bigint,uuid,bigint,text,text,text)'::regprocedure);
  needle:='and request_row.desired_generation = owner_row.desired_generation';
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Historical control projection patch mismatch'; end if;
  execute pg_catalog.replace(definition,needle,needle ||
    ' and not private.sending_day_control_is_historical(request_row.id)');
end
$migration$;

-- This branch only closes an original stale-generation liability. It installs
-- no current authorization and leaves the successor's desired/observed state.
do $migration$
declare definition text; needle text; replacement text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'::regprocedure);
  needle:=$patch$  if policy_row.id is true then$patch$;
  replacement:=$patch$  if private.sending_day_control_is_historical(q.id) and p_resolution='confirmed'
    and q.operation in ('pause','update','configure_day','activate')
    and (case when q.operation='pause' then q.pinned_source_json
      else coalesce(q.pinned_source_json,s.pinned_source_json) end) is not null then
    if p_external_id is null or p_external_id is distinct from
      (case when q.operation='pause' then q.pinned_source_json
        else coalesce(q.pinned_source_json,s.pinned_source_json) end)->>'externalId' then
      return pg_catalog.jsonb_build_object('outcome','stale');
    end if;
    select * into settled from private.settle_provider_campaign_control(
      p_request_id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
      p_resolution,p_reason,p_external_id);
    if settled.outcome<>'settled' or settled.projection<>'evidence_only' then
      return pg_catalog.jsonb_build_object('outcome','stale');
    end if;
    insert into app.provider_campaign_control_settlement_receipts(request_id,owner_token,
      owner_generation,effect_token,effect_generation,acquired_at,expires_at,resolution,
      projection,external_id,reason)
    values(q.id,p_owner_token,p_owner_generation,p_effect_token,p_effect_generation,
      q.updated_at,q.lease_expires_at,p_resolution,'evidence_only',p_external_id,p_reason)
    on conflict do nothing;
    update app.provider_campaign_control_requests set settled_owner_token=p_owner_token,
      settled_owner_generation=p_owner_generation,settled_effect_token=p_effect_token,
      settled_effect_generation=p_effect_generation,settled_acquired_at=q.updated_at,
      settled_expires_at=q.lease_expires_at where id=q.id;
    return pg_catalog.jsonb_build_object('outcome','settled','projection','evidence_only');
  end if;
  if policy_row.id is true then$patch$;
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Historical day settlement patch mismatch'; end if;
  execute pg_catalog.replace(definition,needle,replacement);
end
$migration$;

create function private.list_sending_day_control_recovery(p_provider_campaign_id uuid,p_limit integer)
returns table(request_id uuid) language plpgsql stable security definer set search_path='' as $function$
begin
  if p_limit is null or p_limit<1 or p_limit>100 then
    raise exception using errcode='22023',message='Day control recovery limit is invalid.';
  end if;
  return query select q.id from app.provider_campaign_control_requests q
  join app.provider_campaigns p on p.id=q.provider_campaign_id
  where (p_provider_campaign_id is null or p.id=p_provider_campaign_id)
    and q.subject_kind='provider_campaign_transition'
    and q.operation in ('pause','update','configure_day','activate')
    and private.sending_day_control_is_historical(q.id)
    and (q.state='queued' or (q.state='claimed' and q.lease_expires_at<=pg_catalog.clock_timestamp()))
    and not exists(select 1 from app.provider_campaign_control_requests prior
      where prior.provider_campaign_id=q.provider_campaign_id and prior.control_ordinal<q.control_ordinal
        and prior.state in ('queued','claimed'))
  order by q.updated_at,q.id limit p_limit;
end
$function$;

create function private.load_sending_day_control_recovery(p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare q app.provider_campaign_control_requests%rowtype; p app.provider_campaigns%rowtype;
  t app.provider_campaign_transitions%rowtype; s app.provider_campaign_serializations%rowtype;
  source_value jsonb; effect_row app.idempotency_records%rowtype; retired record;
begin
  select * into q from app.provider_campaign_control_requests where id=p_request_id;
  perform 1 from app.campaigns c join app.provider_campaigns pc on pc.campaign_id=c.id
    where pc.id=q.provider_campaign_id for update of c;
  select * into p from app.provider_campaigns where id=q.provider_campaign_id for update;
  select * into t from app.provider_campaign_transitions where id=q.subject_id for update;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;
  if q.id is null or q.subject_kind<>'provider_campaign_transition'
    or q.operation not in ('pause','update','configure_day','activate')
    or not private.sending_day_control_is_historical(q.id) or t.provider_campaign_id<>p.id
    or q.state not in ('queued','claimed')
    or (q.state='claimed' and q.lease_expires_at>pg_catalog.clock_timestamp())
    or exists(select 1 from app.provider_campaign_control_requests prior
      where prior.provider_campaign_id=p.id and prior.control_ordinal<q.control_ordinal
        and prior.state in ('queued','claimed')) then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  select * into effect_row from app.idempotency_records
    where scope='provider_effect:instantly'
      and idempotency_key=private.sending_control_effect_key(q.operation,q.subject_id) for update;
  if effect_row.id is null and q.state='queued' and q.dispatch_started_at is null and not exists (
    select 1 from app.provider_campaign_control_settlement_receipts receipt
    where receipt.request_id=q.id and receipt.resolution='ambiguous') then
    select * into retired from private.claim_provider_campaign_control(q.id,
      pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),120);
    return pg_catalog.jsonb_build_object('outcome',case when retired.outcome='stale' then 'retired' else 'unavailable' end);
  end if;
  select * into s from app.provider_campaign_serializations where transition_id=t.id;
  source_value:=case when q.operation='pause' then q.pinned_source_json
    else coalesce(q.pinned_source_json,s.pinned_source_json) end;
  if source_value is null or effect_row.id is null or effect_row.status<>'processing'
    or (q.operation<>'pause' and (s.id is null
      or (source_value->'copy'->>'versionId')::uuid is distinct from s.source_version_id)) then
    perform private.raise_operator_task('provider_failure','sending_day_recovery:'||q.id::text,
      'provider_campaign',p.id,'recovery_source_unavailable');
    update app.provider_campaign_control_requests set updated_at=pg_catalog.clock_timestamp() where id=q.id;
    return pg_catalog.jsonb_build_object('outcome','operator_required','reasonCode','recovery_source_unavailable');
  end if;
  -- Rotate attempted heads even if application validation/provider configuration
  -- is unavailable, so an invalid legacy payload cannot starve later campaigns.
  update app.provider_campaign_control_requests set updated_at=pg_catalog.clock_timestamp() where id=q.id;
  return pg_catalog.jsonb_build_object('outcome','ready',
    'intent',pg_catalog.jsonb_build_object('requestId',q.id,'providerCampaignId',p.id,
      'campaignId',p.campaign_id,'roleId',p.role_id,'companyId',p.company_id,
      'sendingInboxId',p.sending_inbox_id,'providerConnectionId',p.provider_connection_id,
      'controlOrdinal',q.control_ordinal,'desiredGeneration',q.desired_generation,
      'subject',pg_catalog.jsonb_build_object('kind',q.subject_kind,'id',q.subject_id,'transitionKind',t.kind),
      'operation',q.operation,'requestHash',q.request_hash),
    'source',source_value,'payloadSha256',case when q.operation='pause' then null else s.payload_hash end);
end
$function$;

revoke all on function private.sending_control_effect_key(text,uuid),
  private.sending_day_control_is_historical(uuid),
  private.list_sending_day_control_recovery(uuid,integer),private.load_sending_day_control_recovery(uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.list_sending_day_control_recovery(uuid,integer),
  private.load_sending_day_control_recovery(uuid) to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision)
values('20260915020000','20260908022000');
reset search_path;
reset role;
commit;
