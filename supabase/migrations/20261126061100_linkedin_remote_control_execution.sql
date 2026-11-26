begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create table app.linkedin_role_resumes (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid not null,
  from_generation bigint not null,
  to_generation bigint not null,
  actor_member_id uuid not null,
  idempotency_key text not null,
  review_fingerprint text not null,
  correlation_id uuid not null,
  resumed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_role_resumes_pkey primary key(id),
  constraint linkedin_role_resumes_generation_key unique(role_id,to_generation),
  constraint linkedin_role_resumes_role_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict,
  constraint linkedin_role_resumes_member_fkey foreign key(actor_member_id) references app.members(id) on delete restrict,
  constraint linkedin_role_resumes_generation_check check(from_generation>0 and to_generation=from_generation+1),
  constraint linkedin_role_resumes_fingerprint_check check(review_fingerprint ~ '^[a-f0-9]{64}$'),
  constraint linkedin_role_resumes_key_check check(pg_catalog.length(idempotency_key) between 1 and 100)
);
comment on table app.linkedin_role_resumes is 'Append-only explicit Member Resume receipts. A Resume re-enables local LinkedIn authority for a manual pause only; it makes no provider call, restarts no campaign and certifies no quiescence.';

create table app.linkedin_control_executions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  operation text not null,
  company_id uuid not null,
  role_id uuid not null,
  stage_id uuid,
  participation_id uuid,
  sequence_enrollment_id uuid,
  provider_campaign_id text,
  provider_member_id text,
  state text not null,
  claim_token uuid,
  claim_generation bigint not null default 0,
  lease_expires_at timestamptz,
  dispatch_generation bigint,
  next_attempt_at timestamptz not null default pg_catalog.transaction_timestamp(),
  attempts integer not null default 0,
  failure_count integer not null default 0,
  possible_dispatch_at timestamptz,
  acknowledged_at timestamptz,
  observed_at timestamptz,
  observed_campaign_status text,
  observed_lead_status text,
  unknown_reason text,
  operator_reason text,
  closed_by_resume_id uuid,
  revision bigint not null default 0,
  quiescence text not null default 'unproven',
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_control_executions_pkey primary key(id),
  constraint linkedin_control_executions_stage_fkey foreign key(stage_id) references app.linkedin_campaign_stages(id) on delete restrict,
  constraint linkedin_control_executions_participation_fkey foreign key(participation_id) references app.linkedin_stage_participations(id) on delete restrict,
  constraint linkedin_control_executions_resume_fkey foreign key(closed_by_resume_id) references app.linkedin_role_resumes(id) on delete restrict,
  constraint linkedin_control_executions_operation_check check(operation in ('pause_campaign','stop_lead')),
  constraint linkedin_control_executions_state_check check(state in ('requested','claimed','dispatching','acknowledged','observed_paused','observed_contradiction','observed_inactive','unknown','no_remote_resource','operator_required')),
  constraint linkedin_control_executions_scope_check check((
    (operation='pause_campaign' and stage_id is not null and participation_id is null and sequence_enrollment_id is null)
    or (operation='stop_lead' and sequence_enrollment_id is not null and ((participation_id is not null and stage_id is not null)
      or (participation_id is null and stage_id is null and state='operator_required' and operator_reason='participation_unresolved')))
  ) is true),
  constraint linkedin_control_executions_resource_check check((provider_campaign_id is null or provider_campaign_id ~ '^[1-9][0-9]{0,15}$')
    and (provider_campaign_id is not null or state in ('no_remote_resource','operator_required'))),
  constraint linkedin_control_executions_member_check check(provider_member_id is null or (operation='stop_lead' and private.linkedin_delivery_member_id_valid(provider_member_id))),
  constraint linkedin_control_executions_claim_check check((claim_token is null)=(lease_expires_at is null) and claim_generation>=0
    and (state not in ('claimed','dispatching') or claim_token is not null)
    and (state not in ('observed_paused','observed_contradiction','observed_inactive','no_remote_resource','operator_required','requested') or claim_token is null)
    and (dispatch_generation is null or dispatch_generation between 1 and claim_generation)),
  constraint linkedin_control_executions_counts_check check(attempts>=0 and failure_count>=0 and revision>=0),
  constraint linkedin_control_executions_dispatch_check check((state not in ('dispatching','acknowledged') or possible_dispatch_at is not null)
    and (acknowledged_at is null or possible_dispatch_at is not null) and (state<>'acknowledged' or acknowledged_at is not null)),
  constraint linkedin_control_executions_observed_check check((state not in ('observed_paused','observed_contradiction','observed_inactive') or observed_at is not null)
    and (observed_campaign_status is null or observed_campaign_status in ('DRAFT','SCHEDULED','IN_PROGRESS','PAUSED','FINISHED'))
    and (observed_lead_status is null or observed_lead_status in ('Pending','InSequence','Finished','Paused','Failed'))),
  constraint linkedin_control_executions_unknown_check check((state='unknown')=(unknown_reason is not null)
    and (unknown_reason is null or unknown_reason in ('mutation_unresolved','read_unavailable','scope_mismatch','lead_not_visible','member_unresolved'))),
  constraint linkedin_control_executions_operator_check check((state='operator_required')=(operator_reason is not null)
    and (operator_reason is null or operator_reason in ('participation_unresolved','stage_resource_unknown','provider_not_found','provider_rejected','unauthorized_exhausted','spec_unbuildable','contradiction_exhausted','unknown_exhausted'))),
  constraint linkedin_control_executions_closed_check check(closed_by_resume_id is null
    or (operation='pause_campaign' and state in ('observed_paused','observed_inactive','no_remote_resource','operator_required'))),
  constraint linkedin_control_executions_quiescence_check check(quiescence='unproven')
);
comment on table app.linkedin_control_executions is 'One remote negative-control operation per provider resource, converging every independent intent. Worker doors fence on claim token, generation and lease. No state certifies cancellation: quiescence is fixed unproven, and observed_paused or observed_inactive is a readback fact, not a recall.';
comment on column app.linkedin_control_executions.quiescence is 'Fixed unproven. The provider point of no return is unmeasured, so no execution may claim queued work was cancelled.';
comment on column app.linkedin_control_executions.dispatch_generation is 'Claim generation that durably marked possible dispatch. A readback is accepted only inside the same claim after its mutation result.';
comment on column app.linkedin_control_executions.closed_by_resume_id is 'Set once by an explicit reviewed Resume on a reviewable pause endpoint. Stop executions are never closed.';
create unique index linkedin_control_executions_stop_key on app.linkedin_control_executions(participation_id) where operation='stop_lead' and participation_id is not null;
create unique index linkedin_control_executions_unresolved_key on app.linkedin_control_executions(sequence_enrollment_id) where operation='stop_lead' and participation_id is null;
create unique index linkedin_control_executions_open_pause_key on app.linkedin_control_executions(stage_id) where operation='pause_campaign' and closed_by_resume_id is null;
create index linkedin_control_executions_due_idx on app.linkedin_control_executions(state,next_attempt_at,id) where closed_by_resume_id is null;
create index linkedin_control_executions_role_idx on app.linkedin_control_executions(company_id,role_id,id);

create table app.linkedin_control_execution_intents (
  execution_id uuid not null,
  intent_id uuid not null,
  linked_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_control_execution_intents_pkey primary key(execution_id,intent_id),
  constraint linkedin_control_execution_intents_intent_key unique(intent_id),
  constraint linkedin_control_execution_intents_execution_fkey foreign key(execution_id) references app.linkedin_control_executions(id) on delete restrict,
  constraint linkedin_control_execution_intents_intent_fkey foreign key(intent_id) references app.linkedin_control_intents(id) on delete restrict
);
comment on table app.linkedin_control_execution_intents is 'Append-only convergence of each durable negative intent onto exactly one remote execution. Independent causes stay distinct intents.';

create table app.linkedin_control_observations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  execution_id uuid not null,
  claim_generation bigint not null,
  kind text not null,
  campaign_status text,
  lead_status text,
  reason_code text,
  observed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_control_observations_pkey primary key(id),
  constraint linkedin_control_observations_execution_fkey foreign key(execution_id) references app.linkedin_control_executions(id) on delete restrict,
  constraint linkedin_control_observations_kind_check check(kind in ('acknowledged','readback','unknown','rejected')),
  constraint linkedin_control_observations_status_check check((campaign_status is null or campaign_status in ('DRAFT','SCHEDULED','IN_PROGRESS','PAUSED','FINISHED'))
    and (lead_status is null or lead_status in ('Pending','InSequence','Finished','Paused','Failed'))
    and (kind='readback')=(campaign_status is not null or lead_status is not null)),
  constraint linkedin_control_observations_reason_check check((reason_code is null or reason_code ~ '^[a-z_]{1,40}$')
    and ((kind in ('unknown','rejected'))=(reason_code is not null))),
  constraint linkedin_control_observations_generation_check check(claim_generation>=0)
);
comment on table app.linkedin_control_observations is 'Append-only provider evidence codes per execution. Acknowledgement is never cancellation proof. Holds no profile URL, member identity, body or credential.';
create index linkedin_control_observations_execution_idx on app.linkedin_control_observations(execution_id,observed_at,id);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['linkedin_role_resumes','linkedin_control_executions','linkedin_control_execution_intents','linkedin_control_observations'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using(true)',table_name);
  end loop;
end
$tables$;

create function private.guard_linkedin_remote_control_history() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  raise exception using errcode='55000',message='LinkedIn remote-control history is append-only';
end
$function$;
comment on function private.guard_linkedin_remote_control_history() is 'Convergence links, provider evidence and Resume receipts cannot be erased or rewritten.';
create trigger linkedin_control_execution_intents_immutable before update or delete on app.linkedin_control_execution_intents for each row execute function private.guard_linkedin_remote_control_history();
create trigger linkedin_control_observations_immutable before update or delete on app.linkedin_control_observations for each row execute function private.guard_linkedin_remote_control_history();
create trigger linkedin_role_resumes_immutable before update or delete on app.linkedin_role_resumes for each row execute function private.guard_linkedin_remote_control_history();

create function private.guard_linkedin_control_execution() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then raise exception using errcode='55000',message='LinkedIn control execution is retained'; end if;
  if (new.id,new.operation,new.company_id,new.role_id,new.stage_id,new.participation_id,new.sequence_enrollment_id,new.provider_campaign_id,new.created_at,new.quiescence)
      is distinct from (old.id,old.operation,old.company_id,old.role_id,old.stage_id,old.participation_id,old.sequence_enrollment_id,old.provider_campaign_id,old.created_at,old.quiescence)
    or (old.provider_member_id is not null and new.provider_member_id is distinct from old.provider_member_id)
    or (old.possible_dispatch_at is not null and new.possible_dispatch_at is distinct from old.possible_dispatch_at)
    or (old.acknowledged_at is not null and new.acknowledged_at is distinct from old.acknowledged_at)
    or (old.closed_by_resume_id is not null and new.closed_by_resume_id is distinct from old.closed_by_resume_id)
    or (old.closed_by_resume_id is not null and new.state is distinct from old.state)
    or new.claim_generation<old.claim_generation or new.attempts<old.attempts or new.failure_count<old.failure_count
    or new.revision<>old.revision+1
  then raise exception using errcode='55000',message='LinkedIn control execution identity is immutable'; end if;
  return new;
end
$function$;
comment on function private.guard_linkedin_control_execution() is 'Execution target, resource, possible-dispatch and acknowledgement evidence are write-once; every change advances the review revision; a closed execution cannot reopen.';
create trigger linkedin_control_executions_guard before update or delete on app.linkedin_control_executions for each row execute function private.guard_linkedin_control_execution();

alter table app.linkedin_delivery_effect_subjects
  add column activation_generation bigint,
  add constraint linkedin_delivery_effect_subjects_activation_generation_check check(activation_generation is null or activation_generation>0);
comment on column app.linkedin_delivery_effect_subjects.activation_generation is 'Role activation generation current at registration. A later pause/Resume generation makes the subject stale for any positive dispatch; null is never current.';

do $subject_generation$
declare definition_value text; anchor_columns text:='insert into app.linkedin_delivery_effect_subjects(stage_id,operation,scope_fingerprint,request_fingerprint,provider_list_id,provider_campaign_id)';
  anchor_values text:='values(p_stage_id,p_operation,scope_fingerprint_value,request_fingerprint_value,stage_row.provider_list_id,stage_row.provider_campaign_id)';
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.ensure_linkedin_delivery_effect_subject(text,uuid,uuid[],uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_columns,'')))/pg_catalog.length(anchor_columns)<>1
    or (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_values,'')))/pg_catalog.length(anchor_values)<>1
  then raise exception 'LinkedIn delivery subject generation anchor changed'; end if;
  definition_value:=pg_catalog.replace(definition_value,anchor_columns,'insert into app.linkedin_delivery_effect_subjects(stage_id,operation,scope_fingerprint,request_fingerprint,provider_list_id,provider_campaign_id,activation_generation)');
  definition_value:=pg_catalog.replace(definition_value,anchor_values,'values(p_stage_id,p_operation,scope_fingerprint_value,request_fingerprint_value,stage_row.provider_list_id,stage_row.provider_campaign_id,(select activation.generation from app.linkedin_role_activations activation where activation.role_id=stage_row.role_id))');
  execute definition_value;
end
$subject_generation$;

create function private.linkedin_positive_effect_is_current(p_subject_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select coalesce((
    select subject.activation_generation is not null and activation.enabled and activation.generation=subject.activation_generation
      and not exists(select 1 from app.linkedin_control_executions execution where execution.operation='pause_campaign' and execution.stage_id=subject.stage_id and execution.closed_by_resume_id is null)
      and not exists(select 1 from app.linkedin_delivery_effect_members member join app.linkedin_stage_participations participant on participant.id=member.participation_id
        where member.subject_id=subject.id and (
          exists(select 1 from app.linkedin_control_executions execution where execution.operation='stop_lead' and (execution.participation_id=participant.id or execution.sequence_enrollment_id=participant.enrollment_id))
          or exists(select 1 from app.linkedin_control_intents intent where intent.kind in ('stop','local_stop') and (intent.participation_id=participant.id or intent.sequence_enrollment_id=participant.enrollment_id))))
    from app.linkedin_delivery_effect_subjects subject
    join app.linkedin_campaign_stages stage on stage.id=subject.stage_id
    join app.linkedin_role_activations activation on activation.role_id=stage.role_id
    where subject.id=p_subject_id),false);
$function$;
comment on function private.linkedin_positive_effect_is_current(uuid) is 'Stale-positive fence for any future positive dispatch: the subject must carry the current enabled activation generation, with no open stage pause execution and no stop execution or intent on any frozen recipient. Missing facts are never current. No runtime grant.';

create function private.linkedin_control_initial_state(p_stage_id uuid,p_campaign_id text) returns text
language sql stable security definer set search_path='' as $function$
  select case when p_campaign_id is not null then 'requested'
    when exists(select 1 from app.linkedin_campaign_stages stage where stage.id=p_stage_id and stage.status='requested' and stage.claim_generation=0) then 'no_remote_resource'
    else 'operator_required' end;
$function$;
comment on function private.linkedin_control_initial_state(uuid,text) is 'Only a stage never claimed for preparation proves no provider campaign could exist. Any other missing campaign identity is operator-reviewable uncertainty, never absence.';

create function private.materialize_linkedin_control_executions(p_role_id uuid) returns integer
language plpgsql volatile security definer set search_path='' as $function$
declare
  intent_row app.linkedin_control_intents%rowtype;
  stage_row app.linkedin_campaign_stages%rowtype;
  participation_row app.linkedin_stage_participations%rowtype;
  execution_id_value uuid;
  campaign_id_value text;
  state_value text;
  created_count integer:=0;
begin
  -- Caller holds the campaign-role advisory lock for p_role_id, which
  -- serializes this with pause, archive, Resume and positive registration.
  for intent_row in select intent.* from app.linkedin_control_intents intent
    where intent.role_id=p_role_id and intent.kind in ('pause','stop')
      and not exists(select 1 from app.linkedin_control_execution_intents link where link.intent_id=intent.id)
    order by intent.requested_at,intent.id limit 1000
  loop
    execution_id_value:=null;
    if intent_row.kind='pause' then
      select * into stage_row from app.linkedin_campaign_stages where id=(intent_row.target_json->>'stageId')::uuid;
      if not found then raise exception using errcode='23514',message='LinkedIn control stage missing'; end if;
      select id into execution_id_value from app.linkedin_control_executions
      where operation='pause_campaign' and stage_id=stage_row.id and closed_by_resume_id is null for update;
      if execution_id_value is null then
        state_value:=private.linkedin_control_initial_state(stage_row.id,stage_row.provider_campaign_id);
        insert into app.linkedin_control_executions(operation,company_id,role_id,stage_id,provider_campaign_id,state,operator_reason)
        values('pause_campaign',stage_row.company_id,stage_row.role_id,stage_row.id,stage_row.provider_campaign_id,state_value,
          case when state_value='operator_required' then 'stage_resource_unknown' end)
        returning id into execution_id_value;
        created_count:=created_count+1;
      end if;
    elsif intent_row.participation_id is not null then
      select * into participation_row from app.linkedin_stage_participations where id=intent_row.participation_id;
      select * into stage_row from app.linkedin_campaign_stages where id=participation_row.stage_id;
      select id into execution_id_value from app.linkedin_control_executions
      where operation='stop_lead' and participation_id=participation_row.id for update;
      if execution_id_value is null then
        campaign_id_value:=coalesce(participation_row.provider_campaign_id,stage_row.provider_campaign_id);
        state_value:=private.linkedin_control_initial_state(stage_row.id,campaign_id_value);
        insert into app.linkedin_control_executions(operation,company_id,role_id,stage_id,participation_id,sequence_enrollment_id,provider_campaign_id,provider_member_id,state,operator_reason)
        values('stop_lead',participation_row.company_id,participation_row.role_id,stage_row.id,participation_row.id,participation_row.enrollment_id,campaign_id_value,participation_row.member_id,state_value,
          case when state_value='operator_required' then 'stage_resource_unknown' end)
        returning id into execution_id_value;
        created_count:=created_count+1;
      end if;
    else
      select id into execution_id_value from app.linkedin_control_executions
      where operation='stop_lead' and participation_id is null and sequence_enrollment_id=intent_row.sequence_enrollment_id for update;
      if execution_id_value is null then
        insert into app.linkedin_control_executions(operation,company_id,role_id,sequence_enrollment_id,state,operator_reason)
        values('stop_lead',intent_row.company_id,intent_row.role_id,intent_row.sequence_enrollment_id,'operator_required','participation_unresolved')
        returning id into execution_id_value;
        created_count:=created_count+1;
      end if;
    end if;
    insert into app.linkedin_control_execution_intents(execution_id,intent_id) values(execution_id_value,intent_row.id);
  end loop;
  return created_count;
end
$function$;
comment on function private.materialize_linkedin_control_executions(uuid) is 'Converge up to 1000 unlinked pause/stop intents of one Role onto one execution per provider resource. Local stops need no remote work; an unresolved enrollment or unknown stage resource becomes operator-reviewable, never absent.';

create function private.linkedin_control_backoff(p_attempts integer) returns timestamptz
language sql stable security definer set search_path='' as $function$
  select pg_catalog.transaction_timestamp()+least(interval '1 hour',interval '1 minute'*(1<<least(greatest(coalesce(p_attempts,1)-1,0),6)));
$function$;
comment on function private.linkedin_control_backoff(integer) is 'Bounded exponential retry delay for negative-control work: one minute doubling to a one hour cap.';

create function private.linkedin_control_execution_listed(p_operation text,p_state text) returns boolean
language sql immutable security definer set search_path='' as $function$
  select not (p_operation='stop_lead' and p_state in ('observed_paused','observed_inactive','no_remote_resource'));
$function$;
comment on function private.linkedin_control_execution_listed(text,text) is 'Stop executions at an endpoint needing no per-row review are summarized by count instead of listed, so large Roles stay reviewable. Every pause and every other stop is listed.';

create function private.linkedin_control_review_summary(p_company_id uuid,p_role_id uuid) returns jsonb
language sql stable security definer set search_path='' as $function$
  select pg_catalog.jsonb_build_object(
    'pendingPauseIntentCount',(select pg_catalog.count(*) from app.linkedin_control_intents intent
      where intent.company_id=p_company_id and intent.role_id=p_role_id and intent.kind='pause'
        and not exists(select 1 from app.linkedin_control_execution_intents link where link.intent_id=intent.id)),
    'summarizedStops',pg_catalog.jsonb_build_object(
      'observedPaused',(select pg_catalog.count(*) from app.linkedin_control_executions execution where execution.company_id=p_company_id and execution.role_id=p_role_id and execution.closed_by_resume_id is null and execution.operation='stop_lead' and execution.state='observed_paused'),
      'observedInactive',(select pg_catalog.count(*) from app.linkedin_control_executions execution where execution.company_id=p_company_id and execution.role_id=p_role_id and execution.closed_by_resume_id is null and execution.operation='stop_lead' and execution.state='observed_inactive'),
      'noRemoteResource',(select pg_catalog.count(*) from app.linkedin_control_executions execution where execution.company_id=p_company_id and execution.role_id=p_role_id and execution.closed_by_resume_id is null and execution.operation='stop_lead' and execution.state='no_remote_resource')));
$function$;
comment on function private.linkedin_control_review_summary(uuid,uuid) is 'Unmaterialized pause intent count and summarized stop endpoint counts for one Role. Counts are not cancellation proof.';

create function private.linkedin_control_review_fingerprint(p_company_id uuid,p_role_id uuid) returns text
language sql stable security definer set search_path='' as $function$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'rows',coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(execution.id,execution.revision) order by execution.id)
      from app.linkedin_control_executions execution
      where execution.company_id=p_company_id and execution.role_id=p_role_id and execution.closed_by_resume_id is null
        and private.linkedin_control_execution_listed(execution.operation,execution.state)),'[]'::jsonb),
    'summary',private.linkedin_control_review_summary(p_company_id,p_role_id))::text,'UTF8')),'hex');
$function$;
comment on function private.linkedin_control_review_fingerprint(uuid,uuid) is 'Digest of every listed open Role execution id and revision plus the pending pause intent and summarized stop counts. Any change after review makes Resume stale.';

create function private.linkedin_control_claim_json(p_execution_id uuid) returns jsonb
language sql stable security definer set search_path='' as $function$
  select pg_catalog.jsonb_build_object('executionId',execution.id,'claimToken',execution.claim_token,'claimGeneration',execution.claim_generation,
    'operation',execution.operation,'companyId',execution.company_id,'roleId',execution.role_id,'stageId',execution.stage_id,'participationId',execution.participation_id,
    'providerCampaignId',execution.provider_campaign_id,
    'providerAccountId',coalesce(participant.provider_account_id,account.provider_account_id),
    'workspaceId',stage.provider_workspace_id,
    'profileUrl',participant.profile_url,
    'providerMemberId',execution.provider_member_id,
    'attempts',execution.attempts)
  from app.linkedin_control_executions execution
  join app.linkedin_campaign_stages stage on stage.id=execution.stage_id
  join app.linkedin_sender_accounts account on account.id=stage.sender_account_id
  left join app.linkedin_stage_participations participant on participant.id=execution.participation_id
  where execution.id=p_execution_id;
$function$;
comment on function private.linkedin_control_claim_json(uuid) is 'Protected private-step claim built from immutable original stage/participation scope. Profile URL appears only for stop_lead.';

create function private.claim_linkedin_control_executions(p_limit integer,p_claim_token uuid,p_lease_seconds integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  role_id_value uuid;
  execution_row app.linkedin_control_executions%rowtype;
  claims_value jsonb:='[]'::jsonb;
  cycle_dispatched boolean;
begin
  if p_limit is null or p_limit not between 1 and 10 or p_claim_token is null or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    return '{"outcome":"invalid_request"}'::jsonb;
  end if;
  -- Negative controls never consult activation enabled or any sending gate.
  for role_id_value in select distinct intent.role_id from app.linkedin_control_intents intent
    where intent.kind in ('pause','stop') and not exists(select 1 from app.linkedin_control_execution_intents link where link.intent_id=intent.id)
    order by intent.role_id limit 20
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||role_id_value::text,0));
    perform private.materialize_linkedin_control_executions(role_id_value);
  end loop;
  for execution_row in select execution.* from app.linkedin_control_executions execution
    where execution.closed_by_resume_id is null
      and execution.state in ('requested','claimed','dispatching','acknowledged','unknown','observed_contradiction')
      and execution.next_attempt_at<=pg_catalog.transaction_timestamp()
      and (execution.claim_token is null or execution.lease_expires_at<=pg_catalog.transaction_timestamp())
    order by (execution.operation='stop_lead') desc,execution.created_at,execution.id
    limit p_limit
    for update skip locked
  loop
    -- An abandoned cycle that marked possible dispatch is treated as possibly
    -- sent: its evidence stays sticky and the negative operation is re-issued.
    cycle_dispatched:=execution_row.claim_token is not null and execution_row.dispatch_generation is not distinct from execution_row.claim_generation;
    if cycle_dispatched then
      insert into app.linkedin_control_observations(execution_id,claim_generation,kind,reason_code)
      values(execution_row.id,execution_row.claim_generation,'unknown','mutation_unresolved');
      if execution_row.failure_count+1>=5 then
        update app.linkedin_control_executions set state='operator_required',operator_reason='unknown_exhausted',unknown_reason=null,
          claim_token=null,lease_expires_at=null,failure_count=failure_count+1,revision=revision+1,updated_at=pg_catalog.transaction_timestamp()
        where id=execution_row.id;
        continue;
      end if;
    end if;
    update app.linkedin_control_executions set state='claimed',unknown_reason=null,claim_token=p_claim_token,claim_generation=claim_generation+1,
      lease_expires_at=pg_catalog.transaction_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),attempts=attempts+1,
      failure_count=failure_count+case when cycle_dispatched then 1 else 0 end,revision=revision+1,updated_at=pg_catalog.transaction_timestamp()
    where id=execution_row.id;
    claims_value:=claims_value||pg_catalog.jsonb_build_array(private.linkedin_control_claim_json(execution_row.id));
  end loop;
  return pg_catalog.jsonb_build_object('outcome','claimed','claims',claims_value);
exception when sqlstate 'P0617' then
  return '{"outcome":"incomplete"}'::jsonb;
end
$function$;
comment on function private.claim_linkedin_control_executions(integer,uuid,integer) is 'Worker-only. Materializes unlinked intents under each Role advisory fence, then leases due re-dispatchable executions stops-first, oldest-first with SKIP LOCKED. Re-claim always advances the generation; endpoints and Resume-closed work are never claimed. Never checks activation or sending gates.';

create function private.linkedin_control_locked_execution(p_execution_id uuid)
returns app.linkedin_control_executions language plpgsql volatile security definer set search_path='' as $function$
declare execution_row app.linkedin_control_executions%rowtype;
begin
  select * into execution_row from app.linkedin_control_executions where id=p_execution_id for update;
  return execution_row;
end
$function$;
comment on function private.linkedin_control_locked_execution(uuid) is 'Internal row lock for the fenced worker doors; callers then compare token, generation and lease.';

create function private.linkedin_control_fence_outcome(p_row app.linkedin_control_executions,p_claim_token uuid,p_claim_generation bigint) returns text
language sql stable security definer set search_path='' as $function$
  select case when p_row.id is null then 'not_found'
    when p_row.claim_token is null or p_row.claim_token<>p_claim_token or p_row.claim_generation<>p_claim_generation
      or p_row.lease_expires_at<=pg_catalog.transaction_timestamp() or p_row.closed_by_resume_id is not null then 'stale'
    else 'held' end;
$function$;
comment on function private.linkedin_control_fence_outcome(app.linkedin_control_executions,uuid,bigint) is 'A released, reclaimed, expired or closed claim is stale and may not write.';

create function private.load_linkedin_control_specification(p_execution_id uuid,p_claim_token uuid,p_claim_generation bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare execution_row app.linkedin_control_executions%rowtype; fence_value text; result_value jsonb;
begin
  if p_execution_id is null or p_claim_token is null or p_claim_generation is null or p_claim_generation<1 then return '{"outcome":"invalid_request"}'::jsonb; end if;
  execution_row:=private.linkedin_control_locked_execution(p_execution_id);
  fence_value:=private.linkedin_control_fence_outcome(execution_row,p_claim_token,p_claim_generation);
  if fence_value<>'held' then return pg_catalog.jsonb_build_object('outcome',fence_value); end if;
  select pg_catalog.jsonb_build_object('outcome','loaded','inputs',pg_catalog.jsonb_build_object(
    'stage',stage.stage,'campaignName','pv-li-'||stage.stage||'-'||stage.id::text,'providerListId',stage.provider_list_id,'externalReference',stage.id::text,
    'connectionNote',version.connection_note,'recruitingMessage',version.recruiting_message,
    'senderFirstName',stage.fixed_inputs_json->'{sender_first_name}','senderTitle',stage.fixed_inputs_json->'{sender_title}',
    'roleTitle',stage.fixed_inputs_json->'{role_title}','companyName',stage.fixed_inputs_json->'{company_name}'))
  into result_value
  from app.linkedin_campaign_stages stage join app.linkedin_sequence_versions version on version.id=stage.version_id
  where stage.id=execution_row.stage_id;
  return coalesce(result_value,'{"outcome":"not_found"}'::jsonb);
end
$function$;
comment on function private.load_linkedin_control_specification(uuid,uuid,bigint) is 'Worker-only, fenced by the live claim. Returns the immutable original stage version and fixed inputs exactly as stage preparation used them, never the Role current pointer.';

create function private.mark_linkedin_control_dispatching(p_execution_id uuid,p_claim_token uuid,p_claim_generation bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare execution_row app.linkedin_control_executions%rowtype; fence_value text;
begin
  if p_execution_id is null or p_claim_token is null or p_claim_generation is null or p_claim_generation<1 then return '{"outcome":"invalid_request"}'::jsonb; end if;
  execution_row:=private.linkedin_control_locked_execution(p_execution_id);
  fence_value:=private.linkedin_control_fence_outcome(execution_row,p_claim_token,p_claim_generation);
  if fence_value<>'held' then return pg_catalog.jsonb_build_object('outcome',fence_value); end if;
  if execution_row.state<>'claimed' then return '{"outcome":"invalid_request"}'::jsonb; end if;
  update app.linkedin_control_executions set state='dispatching',possible_dispatch_at=coalesce(possible_dispatch_at,pg_catalog.clock_timestamp()),
    dispatch_generation=claim_generation,revision=revision+1,updated_at=pg_catalog.transaction_timestamp()
  where id=execution_row.id;
  return '{"outcome":"recorded","state":"dispatching"}'::jsonb;
end
$function$;
comment on function private.mark_linkedin_control_dispatching(uuid,uuid,bigint) is 'Worker-only. Durably records possible dispatch for the held claim before the provider request; possible dispatch is sticky and never proof of effect or cancellation.';

create function private.record_linkedin_control_result(p_execution_id uuid,p_claim_token uuid,p_claim_generation bigint,p_result jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  execution_row app.linkedin_control_executions%rowtype;
  fence_value text;
  kind_value text;
  reason_value text;
  held_after_mutation boolean;
  observed_status text;
  -- A readback naming another member is a scope mismatch, not evidence of
  -- the resource's state: record it as unknown and keep no status from it.
  evidence_kind text;
  next_state text;
  next_unknown text;
  next_operator text;
  release boolean:=true;
  failures integer;
begin
  if p_execution_id is null or p_claim_token is null or p_claim_generation is null or p_claim_generation<1
    or pg_catalog.jsonb_typeof(p_result) is distinct from 'object' then return '{"outcome":"invalid_request"}'::jsonb; end if;
  kind_value:=p_result->>'kind';
  if kind_value is null or not private.linkedin_delivery_json_keys(p_result,case kind_value
      when 'acknowledged' then array['kind']
      when 'readback' then array['kind','campaignStatus','leadStatus','providerMemberId']
      when 'unknown' then array['kind','reason']
      when 'retryable' then array['kind','errorCode']
      when 'operator_required' then array['kind','reason']
      else array['kind','unsupported'] end)
    or (kind_value='unknown' and coalesce(p_result->>'reason','') not in ('mutation_unresolved','read_unavailable','scope_mismatch','lead_not_visible','member_unresolved'))
    or (kind_value='retryable' and (pg_catalog.jsonb_typeof(p_result->'errorCode') is distinct from 'string' or p_result->>'errorCode' !~ '^[a-z_]{1,40}$'))
    or (kind_value='operator_required' and coalesce(p_result->>'reason','') not in ('provider_not_found','provider_rejected','unauthorized_exhausted','spec_unbuildable','contradiction_exhausted','unknown_exhausted'))
    or (kind_value='readback' and (
      pg_catalog.jsonb_typeof(p_result->'campaignStatus') not in ('string','null') or pg_catalog.jsonb_typeof(p_result->'leadStatus') not in ('string','null')
      or pg_catalog.jsonb_typeof(p_result->'providerMemberId') not in ('string','null')
      or coalesce(p_result->>'campaignStatus','PAUSED') not in ('DRAFT','SCHEDULED','IN_PROGRESS','PAUSED','FINISHED')
      or coalesce(p_result->>'leadStatus','Paused') not in ('Pending','InSequence','Finished','Paused','Failed')
      or (p_result->>'providerMemberId' is not null and not private.linkedin_delivery_member_id_valid(p_result->>'providerMemberId'))))
  then return '{"outcome":"invalid_request"}'::jsonb; end if;
  execution_row:=private.linkedin_control_locked_execution(p_execution_id);
  fence_value:=private.linkedin_control_fence_outcome(execution_row,p_claim_token,p_claim_generation);
  if fence_value<>'held' then return pg_catalog.jsonb_build_object('outcome',fence_value); end if;
  held_after_mutation:=execution_row.dispatch_generation is not distinct from execution_row.claim_generation and execution_row.state in ('acknowledged','unknown');
  reason_value:=coalesce(p_result->>'reason',p_result->>'errorCode');
  next_state:=execution_row.state; next_unknown:=null; next_operator:=null; failures:=execution_row.failure_count;
  evidence_kind:=case kind_value when 'acknowledged' then 'acknowledged' when 'readback' then 'readback' when 'unknown' then 'unknown' else 'rejected' end;

  if kind_value='acknowledged' then
    if execution_row.state<>'dispatching' then return '{"outcome":"invalid_request"}'::jsonb; end if;
    next_state:='acknowledged'; release:=false;
  elsif kind_value='unknown' and reason_value='mutation_unresolved' then
    if execution_row.state<>'dispatching' then return '{"outcome":"invalid_request"}'::jsonb; end if;
    next_state:='unknown'; next_unknown:=reason_value; release:=false;
  elsif kind_value='unknown' then
    if (reason_value='member_unresolved' and not (execution_row.state='claimed' and execution_row.operation='stop_lead' and execution_row.provider_member_id is null))
      or (reason_value<>'member_unresolved' and not (execution_row.state='claimed' or held_after_mutation)) then return '{"outcome":"invalid_request"}'::jsonb; end if;
    failures:=failures+1;
    if failures>=5 then next_state:='operator_required'; next_operator:='unknown_exhausted';
    else next_state:='unknown'; next_unknown:=reason_value; end if;
  elsif kind_value='readback' then
    if not held_after_mutation then return '{"outcome":"invalid_request"}'::jsonb; end if;
    if (execution_row.operation='pause_campaign' and p_result->>'campaignStatus' is null)
      or (execution_row.operation='stop_lead' and p_result->>'leadStatus' is null) then return '{"outcome":"invalid_request"}'::jsonb; end if;
    if p_result->>'providerMemberId' is not null and (execution_row.operation<>'stop_lead'
      or (execution_row.provider_member_id is not null and execution_row.provider_member_id<>p_result->>'providerMemberId')) then
      failures:=failures+1; evidence_kind:='unknown';
      if failures>=5 then next_state:='operator_required'; next_operator:='unknown_exhausted';
      else next_state:='unknown'; next_unknown:='scope_mismatch'; end if;
    else
      observed_status:=case when execution_row.operation='pause_campaign' then p_result->>'campaignStatus' else p_result->>'leadStatus' end;
      -- Only a running resource contradicts the negative request. A paused
      -- resource is observed paused; a never-started or finished one is
      -- observed inactive. Neither proves queued work was recalled.
      if observed_status in ('PAUSED','Paused') then next_state:='observed_paused';
      elsif observed_status in ('DRAFT','FINISHED','Finished','Failed') then next_state:='observed_inactive';
      else
        failures:=failures+1;
        if failures>=5 then next_state:='operator_required'; next_operator:='contradiction_exhausted';
        else next_state:='observed_contradiction'; end if;
      end if;
    end if;
  elsif kind_value='retryable' then
    if not (execution_row.state in ('claimed','dispatching') or held_after_mutation) then return '{"outcome":"invalid_request"}'::jsonb; end if;
    if reason_value='unauthorized' then failures:=failures+1; end if;
    if reason_value='unauthorized' and failures>=5 then next_state:='operator_required'; next_operator:='unauthorized_exhausted';
    elsif execution_row.state in ('claimed','dispatching') then next_state:='requested';
    else next_unknown:=execution_row.unknown_reason; end if;
  else
    if not (execution_row.state in ('claimed','dispatching') or held_after_mutation) then return '{"outcome":"invalid_request"}'::jsonb; end if;
    next_state:='operator_required'; next_operator:=reason_value;
  end if;

  insert into app.linkedin_control_observations(execution_id,claim_generation,kind,campaign_status,lead_status,reason_code)
  values(execution_row.id,execution_row.claim_generation,evidence_kind,
    case when evidence_kind='readback' then p_result->>'campaignStatus' end,case when evidence_kind='readback' then p_result->>'leadStatus' end,
    case when evidence_kind='readback' or kind_value='acknowledged' then null when kind_value='readback' then 'scope_mismatch' else reason_value end);
  update app.linkedin_control_executions set state=next_state,unknown_reason=next_unknown,operator_reason=next_operator,
    acknowledged_at=case when kind_value='acknowledged' then coalesce(acknowledged_at,pg_catalog.clock_timestamp()) else acknowledged_at end,
    observed_at=case when evidence_kind='readback' then pg_catalog.clock_timestamp() else observed_at end,
    observed_campaign_status=case when evidence_kind='readback' then p_result->>'campaignStatus' else observed_campaign_status end,
    observed_lead_status=case when evidence_kind='readback' then p_result->>'leadStatus' else observed_lead_status end,
    provider_member_id=case when kind_value='readback' and next_state<>'unknown' and execution_row.operation='stop_lead' then coalesce(provider_member_id,p_result->>'providerMemberId') else provider_member_id end,
    failure_count=failures,
    claim_token=case when release then null else claim_token end,
    lease_expires_at=case when release then null else lease_expires_at end,
    next_attempt_at=case when release and next_state not in ('observed_paused','observed_inactive','operator_required') then private.linkedin_control_backoff(attempts) else next_attempt_at end,
    revision=revision+1,updated_at=pg_catalog.transaction_timestamp()
  where id=execution_row.id;
  return pg_catalog.jsonb_build_object('outcome','recorded','state',next_state);
end
$function$;
comment on function private.record_linkedin_control_result(uuid,uuid,bigint,jsonb) is 'Worker-only fenced transition with an evidence row. Acknowledgement and unresolved mutation keep the claim for same-cycle readback; every other outcome releases it. Exhaustion becomes operator review. No outcome claims cancellation.';

create function private.load_linkedin_control_executions(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_company_id uuid,p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare executions_value jsonb; summary_value jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_company_id is null or p_role_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  if not exists(select 1 from app.roles where id=p_role_id and company_id=p_company_id) then return '{"outcome":"not_found"}'::jsonb; end if;
  if (select pg_catalog.count(*) from app.linkedin_control_executions execution where execution.company_id=p_company_id and execution.role_id=p_role_id and execution.closed_by_resume_id is null
      and private.linkedin_control_execution_listed(execution.operation,execution.state))>1000 then return '{"outcome":"incomplete"}'::jsonb; end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('executionId',execution.id,'operation',execution.operation,'stageId',execution.stage_id,
    'enrollmentId',execution.sequence_enrollment_id,'state',execution.state,'unknownReason',execution.unknown_reason,'operatorReason',execution.operator_reason,
    'possibleDispatchAt',execution.possible_dispatch_at,'acknowledgedAt',execution.acknowledged_at,'observedAt',execution.observed_at,
    'quiescence',execution.quiescence,'revision',execution.revision) order by execution.id),'[]'::jsonb) into executions_value
  from app.linkedin_control_executions execution
  where execution.company_id=p_company_id and execution.role_id=p_role_id and execution.closed_by_resume_id is null
    and private.linkedin_control_execution_listed(execution.operation,execution.state);
  summary_value:=private.linkedin_control_review_summary(p_company_id,p_role_id);
  return pg_catalog.jsonb_build_object('outcome','loaded','executions',executions_value,
    'pendingPauseIntentCount',summary_value->'pendingPauseIntentCount','summarizedStops',summary_value->'summarizedStops',
    'reviewFingerprint',private.linkedin_control_review_fingerprint(p_company_id,p_role_id));
end
$function$;
comment on function private.load_linkedin_control_executions(uuid,uuid,uuid,uuid) is 'Web-only, Active-Member and exact Company/Role scoped confirmation read model: up to 1000 listed open executions, the pending pause intent count, summarized stop endpoint counts and the review fingerprint Resume must echo. Quiescence is always unproven.';

create function private.resume_linkedin_role(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  role_row app.roles%rowtype;
  activation_row app.linkedin_role_activations%rowtype;
  receipt app.idempotency_records%rowtype;
  scope_value text;
  request_hash_value text;
  response_value jsonb;
  resume_id_value uuid;
begin
  perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
  if not found then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if not private.linkedin_delivery_json_keys(p_command,array['companyId','roleId','expectedGeneration','reviewFingerprint','idempotencyKey','correlationId'])
    or exists(select 1 from pg_catalog.unnest(array['companyId','roleId','idempotencyKey','correlationId']) key_name
      where pg_catalog.jsonb_typeof(p_command->key_name) is distinct from 'string' or p_command->>key_name !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')
    or pg_catalog.jsonb_typeof(p_command->'expectedGeneration') is distinct from 'number' or p_command->>'expectedGeneration' !~ '^[1-9][0-9]{0,15}$'
    or pg_catalog.jsonb_typeof(p_command->'reviewFingerprint') is distinct from 'string' or p_command->>'reviewFingerprint' !~ '^[a-f0-9]{64}$'
  then return '{"outcome":"invalid_request"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||(p_command->>'roleId'),0));
  select * into role_row from app.roles where id=(p_command->>'roleId')::uuid and company_id=(p_command->>'companyId')::uuid for update;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  perform 1 from app.campaigns where role_id=role_row.id for update;
  scope_value:='linkedin.resume:'||p_actor_member_id::text||':'||role_row.id::text;
  request_hash_value:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((p_command-'correlationId')::text,'UTF8')),'hex');
  select * into receipt from app.idempotency_records where scope=scope_value and idempotency_key=p_command->>'idempotencyKey' for update;
  if found then
    if receipt.request_hash<>request_hash_value then return '{"outcome":"conflict"}'::jsonb; end if;
    return receipt.response_json;
  end if;
  select * into activation_row from app.linkedin_role_activations where role_id=role_row.id for update;
  if not found then return '{"outcome":"not_resumable"}'::jsonb; end if;
  if activation_row.generation<>(p_command->>'expectedGeneration')::bigint then return '{"outcome":"conflict"}'::jsonb; end if;
  if role_row.status='archived' or activation_row.enabled or activation_row.pause_kind is distinct from 'manual_pause' then return '{"outcome":"not_resumable"}'::jsonb; end if;
  perform private.materialize_linkedin_control_executions(role_row.id);
  perform 1 from app.linkedin_control_executions where company_id=role_row.company_id and role_id=role_row.id and closed_by_resume_id is null order by id for update;
  if exists(select 1 from app.linkedin_control_intents intent where intent.role_id=role_row.id and intent.kind='pause'
      and not exists(select 1 from app.linkedin_control_execution_intents link where link.intent_id=intent.id))
    or exists(select 1 from app.linkedin_control_executions where role_id=role_row.id and operation='pause_campaign' and closed_by_resume_id is null
      and state in ('requested','claimed','dispatching','acknowledged','unknown','observed_contradiction'))
  then return '{"outcome":"controls_in_flight"}'::jsonb; end if;
  if private.linkedin_control_review_fingerprint(role_row.company_id,role_row.id)<>p_command->>'reviewFingerprint' then return '{"outcome":"review_stale"}'::jsonb; end if;
  insert into app.linkedin_role_resumes(company_id,role_id,from_generation,to_generation,actor_member_id,idempotency_key,review_fingerprint,correlation_id)
  values(role_row.company_id,role_row.id,activation_row.generation,activation_row.generation+1,p_actor_member_id,p_command->>'idempotencyKey',p_command->>'reviewFingerprint',(p_command->>'correlationId')::uuid)
  returning id into resume_id_value;
  update app.linkedin_role_activations set enabled=true,generation=generation+1,pause_kind=null,paused_at=null where id=activation_row.id returning * into activation_row;
  update app.linkedin_control_executions set closed_by_resume_id=resume_id_value,revision=revision+1,updated_at=pg_catalog.transaction_timestamp()
  where role_id=role_row.id and operation='pause_campaign' and closed_by_resume_id is null;
  response_value:=pg_catalog.jsonb_build_object('outcome','resumed','generation',activation_row.generation);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,response_json,started_at,completed_at,expires_at)
  values(scope_value,p_command->>'idempotencyKey',request_hash_value,'completed',response_value,pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '30 days');
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values('linkedin.role_resumed','role',role_row.id,'member',p_actor_member_id,(p_command->>'correlationId')::uuid,
    pg_catalog.jsonb_build_object('resumeId',resume_id_value,'generation',activation_row.generation),pg_catalog.transaction_timestamp());
  return response_value;
exception when sqlstate 'P0617' then
  return '{"outcome":"incomplete"}'::jsonb;
end
$function$;
comment on function private.resume_linkedin_role(uuid,uuid,jsonb) is 'Web-only explicit reviewed Resume of a manual LinkedIn pause. Active Member, Role advisory then Role/campaign fence, receipt idempotency, generation CAS, refusal while pause controls are unconfirmed, review fingerprint echo. Makes no provider call and never restarts a HeyReach campaign; the pause executions it closes may not have been confirmed paused in HeyReach. Stopped enrollments gain no work. No worker or account-recovery path can execute it.';

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.guard_linkedin_remote_control_history()',
    'private.guard_linkedin_control_execution()',
    'private.linkedin_positive_effect_is_current(uuid)',
    'private.linkedin_control_initial_state(uuid,text)',
    'private.materialize_linkedin_control_executions(uuid)',
    'private.linkedin_control_backoff(integer)',
    'private.linkedin_control_execution_listed(text,text)',
    'private.linkedin_control_review_summary(uuid,uuid)',
    'private.linkedin_control_review_fingerprint(uuid,uuid)',
    'private.linkedin_control_claim_json(uuid)',
    'private.claim_linkedin_control_executions(integer,uuid,integer)',
    'private.linkedin_control_locked_execution(uuid)',
    'private.linkedin_control_fence_outcome(app.linkedin_control_executions,uuid,bigint)',
    'private.load_linkedin_control_specification(uuid,uuid,bigint)',
    'private.mark_linkedin_control_dispatching(uuid,uuid,bigint)',
    'private.record_linkedin_control_result(uuid,uuid,bigint,jsonb)',
    'private.load_linkedin_control_executions(uuid,uuid,uuid,uuid)',
    'private.resume_linkedin_role(uuid,uuid,jsonb)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.claim_linkedin_control_executions(integer,uuid,integer),private.load_linkedin_control_specification(uuid,uuid,bigint),
  private.mark_linkedin_control_dispatching(uuid,uuid,bigint),private.record_linkedin_control_result(uuid,uuid,bigint,jsonb) to provena_worker;
grant execute on function private.load_linkedin_control_executions(uuid,uuid,uuid,uuid),private.resume_linkedin_role(uuid,uuid,jsonb) to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.linkedin_control_intents') is null
    or pg_catalog.to_regprocedure('private.load_linkedin_delivery_control_targets(uuid,uuid)') is null
    or pg_catalog.has_function_privilege('provena_worker','private.resume_linkedin_role(uuid,uuid,jsonb)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.load_linkedin_control_executions(uuid,uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.claim_linkedin_control_executions(integer,uuid,integer)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.load_linkedin_control_specification(uuid,uuid,bigint)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.materialize_linkedin_control_executions(uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.linkedin_positive_effect_is_current(uuid)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_worker','private.record_linkedin_control_result(uuid,uuid,bigint,jsonb)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web','private.resume_linkedin_role(uuid,uuid,jsonb)','EXECUTE')
    or pg_catalog.has_table_privilege('provena_worker','app.linkedin_control_executions','SELECT')
    or pg_catalog.has_table_privilege('provena_web','app.linkedin_control_executions','SELECT')
  then raise exception 'LinkedIn remote control grants invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261126061100','20261117030958',null);
reset search_path;
reset role;
commit;
