begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260915080000','20260908022000',null);

-- Configure-day and interactive activation have different immutable subjects.
-- Finish the exact configured-day subject only after both fenced effects are
-- confirmed. Do not repoint authorization to Resume or relax the reader's done
-- predicate: the configured window retains its own immutable identity.
create function private.complete_confirmed_sending_day_authorization(p_activate_request_id uuid)
returns boolean language plpgsql security definer set search_path='' as $fn$
declare
  activation app.provider_campaign_control_requests;
  configured app.provider_campaign_control_requests;
  provider app.provider_campaigns;
  campaign app.campaigns;
  authorized app.provider_campaign_transitions;
  trigger_row app.provider_campaign_transitions;
  ledger app.mailbox_send_ledger;
  connection app.provider_connections;
  policy app.sending_policy;
  external_id_value text;
  now_value timestamptz;
begin
  select * into activation from app.provider_campaign_control_requests where id=p_activate_request_id;
  if activation.id is null or activation.operation<>'activate'
    or activation.subject_kind<>'provider_campaign_transition' then return false; end if;
  select c.* into campaign from app.campaigns c join app.provider_campaigns p on p.campaign_id=c.id
    where p.id=activation.provider_campaign_id for update of c;
  select * into provider from app.provider_campaigns where id=activation.provider_campaign_id for no key update;
  select * into activation from app.provider_campaign_control_requests where id=p_activate_request_id for update;
  select * into authorized from app.provider_campaign_transitions where id=provider.authorized_transition_id for update;
  select * into trigger_row from app.provider_campaign_transitions where id=activation.subject_id for share;
  select * into connection from app.provider_connections where id=provider.provider_connection_id for share;
  select * into policy from app.sending_policy where id for key share;
  select * into ledger from app.mailbox_send_ledger
    where sending_inbox_id=provider.sending_inbox_id and policy_day=provider.authorized_ledger_day for share;
  select mapping.external_id into external_id_value from app.provider_object_mappings mapping
    where mapping.id=provider.provider_mapping_id and mapping.provider_connection_id=provider.provider_connection_id
      and mapping.internal_id=provider.id and mapping.internal_type='provider_campaign'
      and mapping.object_type='campaign' and mapping.deleted_at is null;
  now_value:=clock_timestamp();
  if (activation.state<>'settled' or activation.resolution<>'confirmed' or activation.projection<>'current'
    or activation.desired_generation<>provider.desired_generation
    or provider.retired_at is not null or provider.launch_state<>'live'
    or provider.desired_state<>'active' or provider.observed_state<>'active'
    or provider.observed_generation is distinct from provider.desired_generation
    or provider.authorization_state<>'confirmed' or provider.serialized_at is null
    or provider.serialized_version_id is distinct from campaign.current_version_id
    or campaign.launched_version_id is distinct from campaign.current_version_id
    or campaign.client_reviewed_version_id is distinct from campaign.current_version_id
    or campaign.status<>'launched'
    or authorized.id is null or authorized.kind<>'authorize_day'
    or authorized.state not in ('pending','running')
    or authorized.provider_campaign_id<>provider.id or authorized.campaign_id<>campaign.id
    or authorized.role_id<>provider.role_id or authorized.company_id<>provider.company_id
    or authorized.desired_generation<>provider.desired_generation
    or authorized.ledger_day is distinct from provider.authorized_ledger_day
    or trigger_row.provider_campaign_id is distinct from provider.id
    or trigger_row.desired_generation is distinct from provider.desired_generation
    or trigger_row.state is distinct from 'done'
    or trigger_row.kind not in ('launch','join','resume','resume_sends','authorize_day')
    or connection.id is null or connection.status<>'connected' or connection.revoked_at is not null
    or connection.last_error_code is not null or connection.last_health_check_at is null
    or external_id_value is null or activation.external_id is distinct from external_id_value
    or policy.id is not true or ledger.id is null or ledger.over_allowance is not false
    or ledger.policy_day is distinct from (now_value at time zone policy.send_time_zone)::date
    or ledger.total_allowance is distinct from provider.confirmed_daily_limit
    or ledger.window_start_at is distinct from provider.confirmed_window_start_at
    or ledger.window_end_at is distinct from provider.confirmed_window_end_at
    or authorized.inputs_json->>'ledgerDay' is distinct from ledger.policy_day::text
    or authorized.inputs_json->>'sendTimeZone' is distinct from ledger.send_time_zone
    or authorized.inputs_json->>'totalAllowance' is distinct from ledger.total_allowance::text
    or authorized.inputs_json->>'desiredGeneration' is distinct from provider.desired_generation::text
    or (authorized.inputs_json->>'windowStartAt')::timestamptz is distinct from ledger.window_start_at
    or (authorized.inputs_json->>'windowEndAt')::timestamptz is distinct from ledger.window_end_at
    or authorized.request_hash is distinct from encode(extensions.digest(authorized.inputs_json::text,'sha256'),'hex')
    or now_value<ledger.window_start_at or now_value>=ledger.window_end_at) is not false then return false; end if;
  select * into configured from app.provider_campaign_control_requests q
    where q.provider_campaign_id=provider.id and q.subject_kind='provider_campaign_transition'
      and q.subject_id=authorized.id and q.operation='configure_day'
      and q.desired_generation=provider.desired_generation and q.control_ordinal<activation.control_ordinal
      and q.state='settled' and q.resolution='confirmed' and q.projection='current'
      and q.external_id=external_id_value order by q.control_ordinal desc limit 1 for share;
  if configured.id is null or not exists(
    select 1 from app.provider_campaign_serializations s
    where s.transition_id=authorized.id and s.provider_campaign_id=provider.id
      and s.campaign_id=campaign.id and s.source_version_id=campaign.current_version_id
      and s.desired_generation=provider.desired_generation)
    or not exists(select 1 from app.provider_campaign_serializations s
      where s.transition_id=trigger_row.id and s.provider_campaign_id=provider.id
        and s.campaign_id=campaign.id and s.source_version_id=campaign.current_version_id
        and s.desired_generation=provider.desired_generation)
    or exists(select 1 from (values(activation),(configured)) requests(q)
      where not exists(select 1 from app.provider_campaign_control_settlement_receipts receipt
        where receipt.request_id=(requests.q).id
          and receipt.owner_token=(requests.q).settled_owner_token
          and receipt.owner_generation=(requests.q).settled_owner_generation
          and receipt.effect_token=(requests.q).settled_effect_token
          and receipt.effect_generation=(requests.q).settled_effect_generation
          and receipt.acquired_at=(requests.q).settled_acquired_at
          and receipt.expires_at=(requests.q).settled_expires_at
          and receipt.resolution='confirmed' and receipt.projection='current'
          and receipt.external_id=external_id_value)) then return false; end if;
  -- The configured request's lock may have waited across the closing boundary.
  -- Recheck wall-clock eligibility after every lock, immediately before writing.
  now_value:=clock_timestamp();
  if now_value<ledger.window_start_at or now_value>=ledger.window_end_at
    or ledger.policy_day is distinct from (now_value at time zone policy.send_time_zone)::date
    or not exists(select 1 from app.provider_object_mappings mapping
      where mapping.id=provider.provider_mapping_id and mapping.external_id=external_id_value
        and mapping.deleted_at is null) then return false; end if;
  update app.provider_campaign_transitions set state='done',settled_at=transaction_timestamp()
    where id=authorized.id and state in ('pending','running');
  return found;
end $fn$;
revoke all on function private.complete_confirmed_sending_day_authorization(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;

-- Run after the exact settlement receipt and settled fences exist. Historical,
-- ambiguous, rejected, stale, or failed lifecycle projections never enter it.
do $patch$
declare definition text; old_fragment text; new_fragment text;
begin
  definition:=pg_get_functiondef('private.settle_sending_day_control_pre_m13(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'::regprocedure);
  old_fragment:=$old$    settled_expires_at=q.lease_expires_at where id=q.id;
  return pg_catalog.jsonb_build_object('outcome','settled','projection',projection_value);$old$;
  new_fragment:=$new$    settled_expires_at=q.lease_expires_at where id=q.id;
  if q.operation='activate' and p_resolution='confirmed' and projection_value='current' then
    perform private.complete_confirmed_sending_day_authorization(q.id);
  end if;
  return pg_catalog.jsonb_build_object('outcome','settled','projection',projection_value);$new$;
  if (length(definition)-length(replace(definition,old_fragment,'')))/length(old_fragment)<>1 then
    raise exception 'Confirmed day completion requires one exact fenced settlement boundary'; end if;
  execute replace(definition,old_fragment,new_fragment);
end $patch$;

-- Repair already-requested work with durable, matching receipts. This records
-- no provider intent, changes no effect, and refuses expired or superseded days.
do $repair$
declare candidate record;
begin
  for candidate in select q.id from app.provider_campaign_control_requests q
    join app.provider_campaigns p on p.id=q.provider_campaign_id
    join app.provider_campaign_transitions t on t.id=p.authorized_transition_id
    where q.operation='activate' and q.state='settled' and q.resolution='confirmed'
      and q.projection='current' and q.desired_generation=p.desired_generation
      and t.kind='authorize_day' and t.state in ('pending','running')
      and p.authorization_state='confirmed' and p.observed_state='active' and p.desired_state='active'
    order by p.id,q.control_ordinal desc
  loop
    perform private.complete_confirmed_sending_day_authorization(candidate.id);
  end loop;
end $repair$;

reset search_path;
reset role;
commit;
