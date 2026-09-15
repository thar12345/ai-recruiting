begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Shared by interactive recovery and renewal: a pending edited Resume owns
-- the copy update, so a daily configure must not overtake it.
create function private.sending_interactive_command_pending(p_transition_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
  select coalesce(p.retired_at is null and t.desired_generation=p.desired_generation
    and ((t.kind='pause' and t.state in ('pending','running')
        and c.status='paused' and p.desired_state='paused')
      or (t.kind in ('resume','resume_sends') and t.state in ('pending','running')
        and c.status='launched' and p.desired_state='active')
      or (t.kind in ('launch','join') and t.state='done' and p.launch_state='created'
        and c.status='launched' and p.desired_state='active')),false)
  from app.provider_campaign_transitions t
  join app.provider_campaigns p on p.id=t.provider_campaign_id
  join app.campaigns c on c.id=t.campaign_id
  where t.id=p_transition_id
$function$;

-- This cursor records discovery progress only. It rotates even when a returned
-- command is blocked; the ordinary runner reloads and fences every operation.
create function private.list_pending_sending_day_commands(p_limit integer)
returns table(transition_kind text,envelope jsonb)
language plpgsql volatile security definer set search_path='' as $function$
declare connection_id uuid; cursor_row app.integration_sync_cursors%rowtype;
  cursor_after uuid; candidate record; last_id uuid;
begin
  if p_limit is null or p_limit<1 or p_limit>100 then
    raise exception using errcode='22023',message='Pending day command limit is invalid.';
  end if;
  select id into connection_id from app.provider_connections
  where provider='instantly' and scope_type='global' and scope_key='global'
    and company_id is null and revoked_at is null order by id limit 1;
  if connection_id is null then return; end if;
  insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
  values(connection_id,'sending_interactive_command_recovery','{}')
  on conflict(provider_connection_id,resource_type) do nothing;
  select * into cursor_row from app.integration_sync_cursors
  where provider_connection_id=connection_id and resource_type='sending_interactive_command_recovery'
  for update skip locked;
  if cursor_row.id is null then return; end if;
  if cursor_row.cursor_json->>'afterTransitionId'
    ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    cursor_after:=(cursor_row.cursor_json->>'afterTransitionId')::uuid;
  end if;
  for candidate in select t.id,t.kind,event.payload_json
    from app.provider_campaign_transitions t
    join app.provider_campaigns p on p.id=t.provider_campaign_id
    join app.outbox_events event on event.aggregate_id=t.id
      and event.aggregate_type='provider_campaign_transition'
      and event.event_type='provena/provider-command.execute.requested.v1'
    where p.provider_connection_id=connection_id
      and private.sending_interactive_command_pending(t.id)
      and event.payload_json->>'outboxEventId'=event.id::text
      and event.payload_json->>'recordId'=t.id::text
      and event.payload_json->>'companyId'=t.company_id::text
      and event.payload_json->>'roleId'=t.role_id::text
      and event.payload_json->>'correlationId'=event.correlation_id::text
    order by case when cursor_after is null or t.id>cursor_after then 0 else 1 end,t.id
    limit p_limit
  loop
    last_id:=candidate.id;
    transition_kind:=candidate.kind; envelope:=candidate.payload_json; return next;
  end loop;
  if last_id is not null then
    update app.integration_sync_cursors set cursor_json=jsonb_build_object(
      'schemaVersion',1,'afterTransitionId',last_id),last_started_at=clock_timestamp(),
      last_succeeded_at=clock_timestamp(),last_error_code=null,updated_at=clock_timestamp()
    where id=cursor_row.id;
  end if;
end
$function$;

do $patch$
declare definition text; needle text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.list_sending_day_renewals(integer)'::regprocedure);
  needle:='      and provider.provider_connection_id=connection_id and campaign.status=''launched''';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'Interactive renewal precedence requires one exact boundary.';
  end if;
  execute replace(definition,needle,needle || $new$
      and not exists(select 1 from app.provider_campaign_transitions pending
        where pending.provider_campaign_id=provider.id
          and private.sending_interactive_command_pending(pending.id))$new$);
end $patch$;

-- Discovery is not permission: an original worker can exhaust its transition
-- after the cursor read. Repeat the terminal-state check beneath the protected
-- loader and immediately before effects. A day subject must also respect the
-- failed interactive command in its generation that requested that day.
create function private.sending_day_subject_allows_perform(p_subject_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
  select coalesce(t.state not in ('failed','ambiguous','superseded') and not (
    t.kind='authorize_day' and exists (
      select 1 from app.provider_campaign_transitions interactive
      where interactive.provider_campaign_id=t.provider_campaign_id
        and interactive.desired_generation=t.desired_generation
        and interactive.kind in ('launch','join','resume','resume_sends')
        and interactive.state in ('failed','ambiguous')
    )),false)
  from app.provider_campaign_transitions t where t.id=p_subject_id
$function$;

do $lifecycle$
declare definition text; patch record;
begin
  for patch in select * from (values
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      '  if p_caller = ''resume_sends'' and campaign_row.status = ''paused'' then',
      $new$  if not private.sending_day_subject_allows_perform(trigger_row.id) then
    return pg_catalog.jsonb_build_object('outcome','blocked');
  end if;
  if p_caller = 'resume_sends' and campaign_row.status = 'paused' then$new$),
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      $old$    select transition.* into authorization_row
    from private.request_provider_campaign_day_authorization(
      provider_row.id, current_day, provider_row.desired_generation
    ) as requested
    join app.provider_campaign_transitions as transition on transition.id = requested.transition_id;$old$,
      $new$    -- Separate commands make a newly inserted authorization visible on
    -- this first invocation, without a transport retry to advance the snapshot.
    perform private.request_provider_campaign_day_authorization(
      provider_row.id, current_day, provider_row.desired_generation);
    select transition.* into authorization_row
    from app.provider_campaign_transitions transition
    where transition.provider_campaign_id=provider_row.id
      and transition.kind='authorize_day' and transition.ledger_day=current_day
      and transition.desired_generation=provider_row.desired_generation;$new$),
    ('private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb)',
      '  if p_operation <> ''pause'' then',
      $new$  if subject_row.kind='authorize_day' then
    perform 1 from app.provider_campaign_transitions interactive
    where interactive.provider_campaign_id=provider_row.id
      and interactive.desired_generation=provider_row.desired_generation
      and interactive.kind in ('launch','join','resume','resume_sends')
    order by interactive.id for update;
  end if;
  if not private.sending_day_subject_allows_perform(subject_row.id) then
    return pg_catalog.jsonb_build_object('outcome','stale');
  end if;
  if p_operation <> 'pause' then$new$),
    ('private.recheck_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint)',
      '  if c.status not in (''launched'',''paused'') or r.status<>''active'' or co.status<>''active''',
      $new$  if t.kind='authorize_day' then
    perform 1 from app.provider_campaign_transitions interactive
    where interactive.provider_campaign_id=p.id
      and interactive.desired_generation=p.desired_generation
      and interactive.kind in ('launch','join','resume','resume_sends')
    order by interactive.id for update;
  end if;
  if not private.sending_day_subject_allows_perform(t.id) then
    return pg_catalog.jsonb_build_object('outcome','blocked','reason','stale');
  end if;
  if c.status not in ('launched','paused') or r.status<>'active' or co.status<>'active'$new$),
    ('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)',
      '  current_safe:=q.desired_generation=p.desired_generation',
      $new$  if t.kind='authorize_day' then
    perform 1 from app.provider_campaign_transitions interactive
    where interactive.provider_campaign_id=p.id
      and interactive.desired_generation=p.desired_generation
      and interactive.kind in ('launch','join','resume','resume_sends')
    order by interactive.id for update;
  end if;
  current_safe:=private.sending_day_subject_allows_perform(t.id)
    and q.desired_generation=p.desired_generation$new$),
    ('private.fail_sending_day_command(uuid,text)',
      $old$  select * into transition_row from app.provider_campaign_transitions
    where id=p_transition_id for update;$old$,
      $new$  select * into transition_row from app.provider_campaign_transitions
    where id=p_transition_id;
  if transition_row.id is null then return 'missing'; end if;
  perform 1 from app.campaigns where id=transition_row.campaign_id for update;
  perform 1 from app.provider_campaigns where id=transition_row.provider_campaign_id for update;
  select * into transition_row from app.provider_campaign_transitions
    where id=p_transition_id for update;$new$),
    ('private.fail_sending_day_command(uuid,text)',
      '      and request.subject_id=transition_row.id',
      $new$      and (request.subject_id=transition_row.id or (
        transition_row.kind in ('launch','join','resume','resume_sends')
        and request.provider_campaign_id=transition_row.provider_campaign_id
        and request.desired_generation=transition_row.desired_generation
        and exists(select 1 from app.provider_campaign_transitions day_subject
          where day_subject.id=request.subject_id and day_subject.kind='authorize_day'
            and day_subject.provider_campaign_id=transition_row.provider_campaign_id
            and day_subject.desired_generation=transition_row.desired_generation)
      ))$new$),
    ('private.fail_sending_day_command(uuid,text)',
      '      and (request.state=''claimed'' or exists(',
      $new$      and (request.state in ('queued','claimed')
        or (request.state='settled' and request.resolution='ambiguous'))
      and (request.state='claimed'
        or (request.state='settled' and request.resolution='ambiguous') or exists($new$)
  ) as patches(signature,old_fragment,new_fragment)
  loop
    definition:=pg_catalog.pg_get_functiondef(patch.signature::regprocedure);
    if (length(definition)-length(replace(definition,patch.old_fragment,'')))/length(patch.old_fragment)<>1 then
      raise exception 'Interactive lifecycle requires one exact boundary in %.',patch.signature;
    end if;
    execute replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
end $lifecycle$;

-- Transition.step is immutable intent, not the current control's execution
-- phase. An owned activate request is the phase; its protected recheck prepares
-- only nonterminal subjects. Completed inactive Launch/Join history stays done.
-- PostgreSQL's validator requires owner EXECUTE when replacing this function.
-- This grant exists only inside this transaction and is revoked immediately;
-- the committed admission ACL remains worker-only, including against its owner.
grant execute on function private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)
to provena_migrator;
do $activation$
declare definition text; patch record;
begin
  for patch in select * from (values
    ('private.recheck_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint)',
      '  select * into pc from app.provider_connections where id=p.provider_connection_id for update;',
      $new$  if q.operation='activate' then
    -- Freeze health fields without conflicting with authority issuance's
    -- connection FK while that issuer owns the account advisory lock.
    select * into pc from app.provider_connections where id=p.provider_connection_id for share;
  else
    select * into pc from app.provider_connections where id=p.provider_connection_id for update;
  end if;$new$),
    ('private.recheck_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint)',
      '  return pg_catalog.jsonb_build_object(''outcome'',''ready'',''checkedAt'',',
      $new$  if q.operation='activate' and t.state='pending' then
    update app.provider_campaign_transitions set state='running' where id=t.id;
  end if;
  return pg_catalog.jsonb_build_object('outcome','ready','checkedAt',$new$),
    ('private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      '  effect_kind_value text;',
      E'  effect_kind_value text;\n  day_readiness jsonb;'),
    ('private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      $old$  select request.* into control_row
  from app.provider_campaign_control_requests request
  where request.id = p_control_request_id
  for update;$old$,
      $new$  -- Activation follows the day lane's parent-first lock order. The
  -- subsequent request/owner/effect and authority checks remain unchanged.
  select request.* into control_row from app.provider_campaign_control_requests request
  where request.id=p_control_request_id;
  if control_row.operation='activate' and control_row.subject_kind='provider_campaign_transition' then
    day_readiness:=private.recheck_sending_day_control(p_control_request_id,
      p_expected_claim_token,p_expected_claim_generation,
      p_expected_effect_claim_token,p_expected_effect_claim_generation);
    if day_readiness->>'outcome' is distinct from 'ready' then
      return '{"schemaVersion":1,"outcome":"stale_control"}'::jsonb;
    end if;
    if day_readiness#>>'{dayControl,status}' is distinct from 'eligible' then
      return '{"schemaVersion":1,"outcome":"scope_mismatch"}'::jsonb;
    end if;
  end if;
  select request.* into control_row
  from app.provider_campaign_control_requests request
  where request.id = p_control_request_id
  for update;$new$),
    ('private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      $old$        and transition.step = 'activate' and transition.state = 'running'))$old$,
      $new$        and private.sending_day_subject_allows_perform(transition.id)
        and ((transition.state='running' and (
          (transition.kind in ('launch','join','resume','resume_sends','authorize_day')
            and transition.step='activate')
          or (transition.kind='resume' and transition.step='update')
          or (transition.kind='authorize_day' and transition.step='configure_day')))
          or (transition.kind in ('launch','join') and transition.step='create'
            and transition.state='done'))
        and exists(select 1 from app.provider_campaigns provider
          join app.campaigns campaign on campaign.id=provider.campaign_id
          join app.provider_campaign_transitions authorized
            on authorized.id=provider.authorized_transition_id
          join app.mailbox_send_ledger ledger on ledger.sending_inbox_id=provider.sending_inbox_id
            and ledger.company_id=provider.company_id and ledger.policy_day=provider.authorized_ledger_day
          where provider.id=control_row.provider_campaign_id
            and control_row.desired_generation=provider.desired_generation
            and transition.desired_generation=provider.desired_generation
            and provider.desired_state='active' and campaign.status='launched'
            and (transition.state<>'done' or provider.launch_state='created')
            and campaign.client_reviewed_version_id=campaign.current_version_id
            and provider.serialized_version_id=campaign.current_version_id
            and provider.authorization_state='confirmed'
            and provider.authorization_confirmed_at is not null
            and authorized.provider_campaign_id=provider.id and authorized.kind='authorize_day'
            and authorized.desired_generation=provider.desired_generation
            and authorized.ledger_day=ledger.policy_day
            and private.sending_day_subject_allows_perform(authorized.id)
            and provider.confirmed_window_start_at=ledger.window_start_at
            and provider.confirmed_window_end_at=ledger.window_end_at
            and provider.confirmed_daily_limit=ledger.total_allowance
            and ledger.over_allowance is false
            and now_value>=ledger.window_start_at and now_value<ledger.window_end_at)))$new$),
    ('private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      '  if authorization_row.valid_from > now_value',
      $new$  -- Authority/connection locks may have waited across window close.
  -- Their refreshed timestamp must still fit the exact locked day evidence.
  if effect_kind_value='campaign_activate' and (
    now_value<to_timestamp((day_readiness#>>'{dayControl,window,opensAt}')::bigint/1000.0)
    or now_value>=to_timestamp((day_readiness#>>'{dayControl,window,closesAt}')::bigint/1000.0)) then
    return '{"schemaVersion":1,"outcome":"scope_mismatch"}'::jsonb;
  end if;
  if authorization_row.valid_from > now_value$new$)
  ) as patches(signature,old_fragment,new_fragment)
  loop
    definition:=pg_catalog.pg_get_functiondef(patch.signature::regprocedure);
    if (length(definition)-length(replace(definition,patch.old_fragment,'')))/length(patch.old_fragment)<>1 then
      raise exception 'Activation phase requires one exact boundary in %.',patch.signature;
    end if;
    execute replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
end $activation$;
revoke execute on function private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)
from provena_migrator;

revoke all on function private.sending_interactive_command_pending(uuid),
  private.sending_day_subject_allows_perform(uuid),
  private.list_pending_sending_day_commands(integer)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.list_pending_sending_day_commands(integer) to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260915040000','20260908022000',null);
reset search_path;
reset role;
commit;
