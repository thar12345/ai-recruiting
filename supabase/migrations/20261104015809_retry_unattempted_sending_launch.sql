begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.retry_unattempted_sending_launch(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_transition_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  campaign_row app.campaigns%rowtype;
  provider_row app.provider_campaigns%rowtype;
  transition_row app.provider_campaign_transitions%rowtype;
  control_row app.provider_campaign_control_requests%rowtype;
  receipt app.idempotency_records%rowtype;
  new_transition_id uuid := pg_catalog.gen_random_uuid();
  new_generation bigint;
  input_value jsonb;
  result_value jsonb;
  recovery_hash text;
begin
  perform 1 from app.members
    where id = p_actor_member_id and auth_user_id = p_actor_auth_user_id
      and status = 'active' for share;
  if not found then
    return '{"outcome":"actor_forbidden"}'::jsonb;
  end if;
  if p_transition_id is null or p_expected_generation is null
    or p_expected_generation < 1 or p_expected_generation = 9223372036854775807
    or p_correlation_id is null then
    return '{"outcome":"invalid_request"}'::jsonb;
  end if;

  -- Match the ordered control claim: campaign, provider campaign, then intent.
  select c.* into campaign_row from app.campaigns c
    join app.provider_campaign_transitions t on t.campaign_id = c.id
    where t.id = p_transition_id for update of c;
  select p.* into provider_row from app.provider_campaigns p
    join app.provider_campaign_transitions t on t.provider_campaign_id = p.id
    where t.id = p_transition_id for update of p;
  select * into transition_row from app.provider_campaign_transitions
    where id = p_transition_id for update;
  if transition_row.id is null then
    return '{"outcome":"not_found"}'::jsonb;
  end if;

  recovery_hash := pg_catalog.encode(extensions.digest(
    p_transition_id::text || '|' || p_expected_generation::text, 'sha256'), 'hex');
  select * into receipt from app.idempotency_records
    where scope = 'sending_launch_retry' and idempotency_key = p_transition_id::text;
  if receipt.id is not null then
    if receipt.request_hash <> recovery_hash or receipt.status <> 'completed' then
      return '{"outcome":"generation_conflict"}'::jsonb;
    end if;
    return receipt.response_json || '{"outcome":"replayed"}'::jsonb;
  end if;
  if provider_row.desired_generation <> p_expected_generation
    or transition_row.desired_generation <> p_expected_generation then
    return '{"outcome":"generation_conflict"}'::jsonb;
  end if;
  if (transition_row.kind in ('launch', 'join') and transition_row.step = 'create'
    and transition_row.state = 'failed' and transition_row.failure_code = 'retries_exhausted'
    and provider_row.launch_state = 'failed' and provider_row.desired_state = 'inactive'
    and provider_row.retired_at is null and campaign_row.status = 'launched'
    and campaign_row.launched_version_id::text = transition_row.inputs_json->>'campaignVersionId'
    and campaign_row.current_version_id = campaign_row.launched_version_id
    and campaign_row.client_reviewed_version_id = campaign_row.launched_version_id
    and transition_row.inputs_json->>'sendingInboxId' = provider_row.sending_inbox_id::text
    and transition_row.inputs_json->>'desiredGeneration' = p_expected_generation::text
    and transition_row.inputs_json->>'targetState' = 'active') is not true
    or not exists (select 1 from app.roles r join app.companies c on c.id = r.company_id
      where r.id = provider_row.role_id and c.id = provider_row.company_id
        and r.status = 'active' and c.status = 'active')
    or not exists (select 1 from app.sending_inboxes i
      join app.sending_domains d on d.id = i.sending_domain_id
      where i.id = provider_row.sending_inbox_id and i.company_id = provider_row.company_id
        and d.role_id = provider_row.role_id and d.retired_at is null
        and i.retired_at is null and i.halted_at is null
        and i.provider_connection_id = provider_row.provider_connection_id
        and i.email::text = transition_row.inputs_json->>'mailboxAddress') then
    return '{"outcome":"lifecycle_unavailable"}'::jsonb;
  end if;

  select * into control_row from app.provider_campaign_control_requests
    where id = transition_row.outbox_event_id for update;
  if (control_row.provider_campaign_id = provider_row.id
    and control_row.subject_kind = 'provider_campaign_transition'
    and control_row.subject_id = transition_row.id and control_row.operation = 'create'
    and control_row.request_hash = transition_row.request_hash
    and control_row.desired_generation = p_expected_generation
    and control_row.state = 'queued' and control_row.claim_token is null
    and control_row.claim_generation is null and control_row.lease_expires_at is null
    and control_row.dispatch_started_at is null and control_row.external_id is null
    and control_row.settled_owner_token is null) is not true
    or provider_row.provider_mapping_id is not null
    or provider_row.serialized_version_id is not null
    or provider_row.observed_state is not null or provider_row.observed_generation is not null
    or provider_row.owner_claim_token is not null
    or provider_row.authorization_state <> 'unverified'
    or exists (select 1 from app.provider_object_mappings
      where internal_type = 'provider_campaign' and internal_id = provider_row.id)
    or exists (select 1 from app.provider_campaign_serializations
      where provider_campaign_id = provider_row.id)
    or exists (select 1 from app.provider_campaign_transitions
      where provider_campaign_id = provider_row.id and id <> transition_row.id
        and state not in ('failed', 'superseded'))
    or exists (select 1 from app.provider_campaign_control_requests q
      where q.provider_campaign_id = provider_row.id and q.id <> control_row.id
        and q.state <> 'abandoned')
    or exists (select 1 from app.provider_campaign_control_settlement_receipts s
      join app.provider_campaign_control_requests q on q.id = s.request_id
      where q.provider_campaign_id = provider_row.id)
    or exists (select 1 from app.idempotency_records e
      join app.provider_campaign_control_requests q
        on e.scope = 'provider_effect:instantly'
        and e.idempotency_key = private.sending_control_effect_key(q.operation, q.subject_id)
      where q.provider_campaign_id = provider_row.id) then
    return '{"outcome":"provider_evidence_present"}'::jsonb;
  end if;

  new_generation := p_expected_generation + 1;
  input_value := transition_row.inputs_json || pg_catalog.jsonb_build_object(
    'desiredGeneration', new_generation);
  update app.provider_campaign_control_requests
    set state = 'abandoned', updated_at = pg_catalog.clock_timestamp()
    where id = control_row.id;
  update app.provider_campaigns set launch_state = 'queued',
    desired_generation = new_generation, lock_version = lock_version + 1,
    updated_at = pg_catalog.clock_timestamp() where id = provider_row.id;
  insert into app.provider_campaign_transitions (
    id, provider_campaign_id, campaign_id, role_id, company_id, kind, step,
    state, desired_generation, request_hash, inputs_json, created_by_member_id
  ) values (
    new_transition_id, provider_row.id, provider_row.campaign_id, provider_row.role_id,
    provider_row.company_id, transition_row.kind, 'create', 'pending', new_generation,
    pg_catalog.encode(extensions.digest('retry|' || new_transition_id::text || '|'
      || input_value::text, 'sha256'), 'hex'), input_value, p_actor_member_id
  );
  result_value := pg_catalog.jsonb_build_object('outcome', 'queued',
    'transitionId', new_transition_id, 'desiredGeneration', new_generation);
  insert into app.idempotency_records(scope, idempotency_key, request_hash, status,
    resource_type, resource_id, response_json, started_at, completed_at, expires_at)
  values ('sending_launch_retry', p_transition_id::text, recovery_hash, 'completed',
    'provider_campaign_transition', new_transition_id, result_value,
    pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp(),
    pg_catalog.clock_timestamp() + interval '30 days');
  insert into app.audit_events(action, resource_type, resource_id, actor_kind,
    member_id, correlation_id, occurred_at, after_json)
  values ('sending.unattempted_launch_retried', 'provider_campaign_transition',
    new_transition_id, 'member', p_actor_member_id, p_correlation_id, pg_catalog.clock_timestamp(),
    pg_catalog.jsonb_build_object('failedTransitionId', transition_row.id,
      'abandonedControlId', control_row.id, 'providerCampaignId', provider_row.id,
      'desiredGeneration', new_generation));
  return result_value;
end
$function$;

comment on function private.retry_unattempted_sending_launch(uuid,uuid,uuid,bigint,uuid) is
  'Operator-only retry of an exhausted launch before serialization or any provider attempt. Preserves terminal intent, abandons untouched control, and queues one new generation through the normal outbox and admission checks.';
revoke all on function private.retry_unattempted_sending_launch(uuid,uuid,uuid,bigint,uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
    provena_web, provena_worker, provena_backup, provena_release_operator;
grant execute on function private.retry_unattempted_sending_launch(uuid,uuid,uuid,bigint,uuid)
  to provena_release_operator;

-- A cached old workflow may arrive after recovery. Fence its serialization and
-- failure projection under the same root locks so it cannot mutate the successor.
do $fence$
declare definition text; needle text; replacement text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_sending_launch_event_pre_scoped(uuid,uuid)'::regprocedure);
  needle := $sql$  select * into t
  from app.provider_campaign_transitions
  where id = p_transition_id
  for update;$sql$;
  replacement := $sql$  perform 1 from app.campaigns c0 join app.provider_campaign_transitions t0 on t0.campaign_id=c0.id
    where t0.id=p_transition_id for update of c0;
  perform 1 from app.provider_campaigns p0 join app.provider_campaign_transitions t0 on t0.provider_campaign_id=p0.id
    where t0.id=p_transition_id for update of p0;
  select * into t
  from app.provider_campaign_transitions
  where id = p_transition_id
  for update;$sql$;
  if pg_catalog.strpos(definition, needle) = 0 then
    raise exception 'Launch loader lock boundary changed.';
  end if;
  execute pg_catalog.replace(definition, needle, replacement);

  definition := pg_catalog.pg_get_functiondef(
    'private.recheck_sending_launch_control_pre_scoped(uuid,uuid,bigint,uuid,bigint)'::regprocedure);
  needle := '  select * into c from app.campaigns where id=t.campaign_id for key share;';
  if pg_catalog.strpos(definition, needle) = 0 then
    raise exception 'Launch recheck lock boundary changed.';
  end if;
  execute pg_catalog.replace(definition, needle,
    '  select * into c from app.campaigns where id=t.campaign_id for update;');

  definition := pg_catalog.pg_get_functiondef(
    'private.settle_sending_launch_control(uuid,uuid,bigint,uuid,bigint,text,text,text)'::regprocedure);
  needle := '  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;';
  replacement := $sql$  perform 1 from app.campaigns c0 join app.provider_campaigns p0 on p0.campaign_id=c0.id
    join app.provider_campaign_control_requests q0 on q0.provider_campaign_id=p0.id
    where q0.id=p_request_id for update of c0;
  perform 1 from app.provider_campaigns p0 join app.provider_campaign_control_requests q0 on q0.provider_campaign_id=p0.id
    where q0.id=p_request_id for update of p0;
  select * into q from app.provider_campaign_control_requests where id=p_request_id for update;$sql$;
  if pg_catalog.strpos(definition, needle) = 0 then
    raise exception 'Launch settlement lock boundary changed.';
  end if;
  execute pg_catalog.replace(definition, needle, replacement);

  definition := pg_catalog.pg_get_functiondef(
    'private.record_sending_launch_serialization(uuid,text,text,jsonb,jsonb)'::regprocedure);
  needle := '  select * into t from app.provider_campaign_transitions where id=p_transition_id for update;';
  replacement := $sql$  perform 1 from app.campaigns c join app.provider_campaign_transitions t0 on t0.campaign_id=c.id
    where t0.id=p_transition_id for update of c;
  perform 1 from app.provider_campaigns p join app.provider_campaign_transitions t0 on t0.provider_campaign_id=p.id
    where t0.id=p_transition_id for update of p;
  select * into t from app.provider_campaign_transitions where id=p_transition_id for update;
  if t.id is null then return pg_catalog.jsonb_build_object('outcome','blocked','reason','missing'); end if;
  if t.state in ('failed','superseded') or not exists (
    select 1 from app.provider_campaigns p where p.id=t.provider_campaign_id
      and p.desired_generation=t.desired_generation and p.retired_at is null
  ) then return pg_catalog.jsonb_build_object('outcome','blocked','reason','stale'); end if;$sql$;
  if pg_catalog.strpos(definition, needle) = 0 then
    raise exception 'Launch serialization fence boundary changed.';
  end if;
  execute pg_catalog.replace(definition, needle, replacement);

  definition := pg_catalog.pg_get_functiondef('private.fail_sending_launch(uuid,text)'::regprocedure);
  needle := E'  end if;\n  select exists(';
  replacement := $sql$  end if;
  perform 1 from app.campaigns c join app.provider_campaign_transitions t on t.campaign_id=c.id
    where t.id=p_transition_id for update of c;
  perform 1 from app.provider_campaigns p join app.provider_campaign_transitions t on t.provider_campaign_id=p.id
    where t.id=p_transition_id for update of p;
  perform 1 from app.provider_campaign_transitions where id=p_transition_id for update;
  select exists($sql$;
  if pg_catalog.strpos(definition, needle) = 0 then
    raise exception 'Launch failure lock boundary changed.';
  end if;
  definition := pg_catalog.replace(definition, needle, replacement);
  needle := 'and t.state=''failed'' and p.provider_mapping_id is null;';
  if pg_catalog.strpos(definition, needle) = 0 then
    raise exception 'Launch failure generation boundary changed.';
  end if;
  execute pg_catalog.replace(definition, needle,
    'and t.state=''failed'' and p.provider_mapping_id is null and p.desired_generation=t.desired_generation;');
end
$fence$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.retry_unattempted_sending_launch(uuid,uuid,uuid,bigint,uuid)') is null
    or not exists (select 1 from pg_catalog.pg_trigger
      where tgrelid = 'app.provider_campaign_transitions'::regclass
        and tgname = 'provider_campaign_launch_outbox' and tgenabled = 'O') then
    raise exception 'Launch recovery requires the protected command and durable launch outbox.';
  end if;
end
$check$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261104015809', '20261101021046', null);
reset search_path;
reset role;
commit;
