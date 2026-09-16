begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260915010000','20260908022000',null);

-- Resume owns its own pause effect: an earlier Member Pause may never have
-- reached the provider before the newer generation superseded its intent.
-- Amend the shared implementation beneath M13's mailbox-halt wrappers.
do $patch$
declare definition text; old_fragment text; new_fragment text; patch record;
begin
  for patch in select * from (values
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      '  operation_value text;',
      E'  operation_value text;\n  resume_pause_needed boolean := false;'),
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      '  select policy.* into policy_row from app.sending_policy as policy where policy.id;',
      $new$  resume_pause_needed := trigger_row.kind in ('resume','authorize_day')
    and trigger_row.state not in ('done','failed','superseded')
    and campaign_row.status='launched' and provider_row.desired_state='active'
    and provider_row.observed_state is distinct from 'paused'
    and provider_row.observed_state is distinct from 'inactive'
    and not exists (
      select 1 from app.provider_campaign_control_requests request
      where request.provider_campaign_id=provider_row.id
        and request.subject_kind='provider_campaign_transition'
        and request.subject_id=trigger_row.id and request.operation='activate'
        and request.desired_generation=provider_row.desired_generation
        and request.state='settled' and request.resolution='confirmed'
        and request.projection='current');
  if resume_pause_needed and exists (
    select 1 from app.provider_campaign_control_requests request
    where request.provider_campaign_id=provider_row.id
      and request.subject_kind='provider_campaign_transition'
      and request.subject_id=trigger_row.id and request.operation='pause'
      and request.desired_generation=provider_row.desired_generation
      and request.state='settled' and request.resolution='confirmed'
      and request.projection='current') then
    -- A later active observation cannot be overwritten by replaying old pause
    -- evidence. Reconciliation must explain this drift before copy can change.
    return pg_catalog.jsonb_build_object('outcome','blocked');
  end if;
  select policy.* into policy_row from app.sending_policy as policy where policy.id;$new$),
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      '  previous_authorized_day:=provider_row.authorized_ledger_day;',
      $new$  if trigger_row.kind='authorize_day' and trigger_row.ledger_day is distinct from current_day then
    -- A delayed command for yesterday must not pause today's active campaign.
    -- Any already-started old effect is resolved by historical control recovery.
    return pg_catalog.jsonb_build_object('outcome','blocked');
  end if;
  previous_authorized_day:=provider_row.authorized_ledger_day;$new$),
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      '  if p_caller<>''pause'' and provider_row.observed_state=''active''',
      '  if p_caller<>''pause'' and not resume_pause_needed and provider_row.observed_state=''active'''),
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      '  if p_caller<>''pause'' then',
      '  if p_caller<>''pause'' and not resume_pause_needed then'),
    ('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)',
      '  if p_caller = ''pause'' then',
      '  if p_caller = ''pause'' or resume_pause_needed then'),
    ('private.recheck_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint)',
      '    or (q.operation=''pause'' and (c.status<>''paused'' or p.desired_state<>''paused''))',
      $new$    or (q.operation='pause' and not (
      (c.status='paused' and p.desired_state='paused')
      or (t.kind in ('resume','authorize_day') and t.desired_generation=p.desired_generation
        and t.state not in ('done','failed','superseded')
        and c.status='launched' and p.desired_state='active')))$new$),
    ('private.recheck_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint)',
      '  ready_until:=least(q.lease_expires_at,coalesce(l.window_end_at,q.lease_expires_at));',
      $new$  ready_until:=case when q.operation='pause' then q.lease_expires_at
    else least(q.lease_expires_at,coalesce(l.window_end_at,q.lease_expires_at)) end;$new$),
    ('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)',
      '    and ((q.operation=''pause'' and c.status=''paused'' and p.desired_state=''paused'')',
      $new$    and ((q.operation='pause' and (
        (c.status='paused' and p.desired_state='paused')
        or (t.kind in ('resume','authorize_day') and t.state not in ('done','failed','superseded')
          and c.status='launched' and p.desired_state='active')))$new$),
    ('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)',
      '    if q.operation in (''pause'',''activate'') then',
      '    if q.operation=''activate'' or (q.operation=''pause'' and t.kind not in (''resume'',''authorize_day'')) then'),
    ('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)',
      '        authorized_ledger_day=l.policy_day,authorized_transition_id=t.id,',
      $new$        authorized_ledger_day=l.policy_day,
        authorized_transition_id=case when q.operation='configure_day' then t.id
          else p.authorized_transition_id end,$new$)
  ) as patches(signature,old_fragment,new_fragment)
  loop
    definition := pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure);
    old_fragment := patch.old_fragment; new_fragment := patch.new_fragment;
    if (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))
      / pg_catalog.length(old_fragment) <> 1 then
      raise exception 'Resume safety pause requires one exact boundary in %.',patch.signature;
    end if;
    execute pg_catalog.replace(definition,old_fragment,new_fragment);
  end loop;
end $patch$;

reset search_path;
reset role;
commit;
