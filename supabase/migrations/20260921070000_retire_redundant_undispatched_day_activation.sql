begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- A current observed target can make a separately queued daily Activate
-- redundant. Retire only intent that has never acquired ANY provider effect;
-- a completed effect is evidence too, and is never erased by this repair.
create function private.retire_redundant_undispatched_day_activation(p_provider_campaign_id uuid)
returns integer language plpgsql volatile security definer set search_path='' as $function$
declare p app.provider_campaigns%rowtype;c app.campaigns%rowtype;l app.mailbox_send_ledger%rowtype;
 t app.provider_campaign_transitions%rowtype;q app.provider_campaign_control_requests%rowtype;
 prior_id uuid;mapping_external_id text;retired_count integer:=0;
begin
 select c0.* into c from app.campaigns c0 join app.provider_campaigns p0 on p0.campaign_id=c0.id
  where p0.id=p_provider_campaign_id for update of c0;
 select * into p from app.provider_campaigns where id=p_provider_campaign_id for update;
 select * into t from app.provider_campaign_transitions where id=p.authorized_transition_id for update;
 select * into l from app.mailbox_send_ledger where sending_inbox_id=p.sending_inbox_id
  and company_id=p.company_id and policy_day=p.authorized_ledger_day for update;
 select external_id into mapping_external_id from app.provider_object_mappings where id=p.provider_mapping_id
  and internal_type='provider_campaign' and internal_id=p.id and provider_connection_id=p.provider_connection_id;
 if (c.status='launched' and p.retired_at is null and p.launch_state='live'
  and p.desired_state='active' and p.observed_state='active' and p.observed_generation=p.desired_generation
  and p.authorization_state='confirmed' and t.kind='authorize_day' and t.state='done'
  and t.provider_campaign_id=p.id and t.desired_generation=p.desired_generation and t.ledger_day=l.policy_day
  and p.confirmed_daily_limit=l.total_allowance and p.confirmed_window_start_at=l.window_start_at
  and p.confirmed_window_end_at=l.window_end_at
  and l.policy_day=(clock_timestamp() at time zone l.send_time_zone)::date
  and clock_timestamp()>=l.window_start_at and clock_timestamp()<l.window_end_at
  and mapping_external_id is not null) is not true then return 0;end if;
 for q in select request.* from app.provider_campaign_control_requests request
  where request.provider_campaign_id=p.id and request.subject_kind='provider_campaign_transition'
   and request.subject_id=t.id and request.operation='activate' and request.desired_generation=p.desired_generation
   and request.state='queued' and request.claim_token is null and request.claim_generation is null
   and request.lease_expires_at is null and request.dispatch_started_at is null
  order by request.control_ordinal for update skip locked
 loop
  if exists(select 1 from app.idempotency_records effect where effect.scope='provider_effect:instantly'
   and effect.idempotency_key=private.sending_control_effect_key(q.operation,q.subject_id))
   or exists(select 1 from app.provider_campaign_control_settlement_receipts receipt where receipt.request_id=q.id)
   or exists(select 1 from app.provider_campaign_control_requests earlier where earlier.provider_campaign_id=p.id
    and earlier.control_ordinal<q.control_ordinal and earlier.state in ('queued','claimed')) then continue;end if;
  select prior.id into prior_id from app.provider_campaign_control_requests prior
   join app.provider_campaign_control_settlement_receipts receipt on receipt.request_id=prior.id
   where prior.provider_campaign_id=p.id and prior.operation='activate' and prior.subject_kind='provider_campaign_transition'
    and prior.control_ordinal<q.control_ordinal and prior.desired_generation=p.desired_generation
    and prior.state='settled' and prior.resolution='confirmed' and prior.projection='current'
    and prior.external_id=mapping_external_id
    and receipt.resolution='confirmed' and receipt.projection='current' and receipt.external_id=mapping_external_id
    and receipt.settled_at>=l.window_start_at and receipt.settled_at<l.window_end_at
    and prior.pinned_source_json->>'policyDay'=l.policy_day::text
    and prior.pinned_source_json->>'externalId'=mapping_external_id
    and prior.pinned_source_json->>'totalAllowance'=l.total_allowance::text
    and prior.pinned_source_json->>'policyRevision'=encode(extensions.digest(l.policy_snapshot_json::text,'sha256'),'hex')
    and prior.pinned_source_json->'copy'->>'versionId'=c.current_version_id::text
    and q.pinned_source_json->>'policyDay'=prior.pinned_source_json->>'policyDay'
    and q.pinned_source_json->>'externalId'=prior.pinned_source_json->>'externalId'
    and q.pinned_source_json->>'totalAllowance'=prior.pinned_source_json->>'totalAllowance'
    and q.pinned_source_json->>'policyRevision'=prior.pinned_source_json->>'policyRevision'
    and q.pinned_source_json->'copy'=prior.pinned_source_json->'copy'
    and q.pinned_source_json->>'mailboxEmail'=prior.pinned_source_json->>'mailboxEmail'
    and exists(select 1 from app.sending_inboxes inbox where inbox.id=p.sending_inbox_id
      and inbox.email::text=prior.pinned_source_json->>'mailboxEmail')
    and q.pinned_source_json->'policy'=prior.pinned_source_json->'policy'
    and prior.pinned_source_json->'policy'=l.policy_snapshot_json->'dayPolicy'
   order by prior.control_ordinal desc,receipt.settled_at desc limit 1;
  if prior_id is null then continue;end if;
  update app.provider_campaign_control_requests set state='abandoned',updated_at=clock_timestamp() where id=q.id;
  -- Abandoned requests have no settlement fields: do not invent an owner/effect
  -- receipt for work that was never claimed. Record the reason separately.
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,after_json,occurred_at)
   values('sending.redundant_no_dispatch','provider_campaign_control_request',q.id,'system',
    jsonb_build_object('reason','redundant_no_dispatch','providerCampaignId',p.id,
     'confirmedActivationRequestId',prior_id,'desiredGeneration',p.desired_generation,
     'authorizationTransitionId',t.id),clock_timestamp());
  retired_count:=retired_count+1;
 end loop;
 return retired_count;
end
$function$;
revoke all on function private.retire_redundant_undispatched_day_activation(uuid)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

-- Ordinary renewal reaches this branch under the canonical root locks. It must
-- discharge redundant untouched intent before reporting the day complete.
do $candidate$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)'::regprocedure);
 needle:=$old$    else
      return pg_catalog.jsonb_build_object('outcome','complete');
    end if;
  end if;

  select request.* into control_row$old$;
 if strpos(definition,needle)=0 then raise exception 'Current day completion boundary changed.';end if;
 execute replace(definition,needle,$new$    else
      perform private.retire_redundant_undispatched_day_activation(provider_row.id);
      return pg_catalog.jsonb_build_object('outcome','complete');
    end if;
  end if;

  select request.* into control_row$new$);
end
$candidate$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921070000','20260920150000',null);
reset role;
commit;
