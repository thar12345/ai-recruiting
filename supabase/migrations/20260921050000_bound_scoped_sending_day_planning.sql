begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- Preserve an unused oversized plan as history; neither a provider effect nor
-- an original grant may be rewritten to repair a local planning calculation.
create table app.scoped_sending_day_planning_repairs (
 id uuid primary key default gen_random_uuid(),
 grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
 ledger_id uuid not null unique references app.mailbox_send_ledger(id) on delete restrict,
 previous_transition_id uuid unique references app.provider_campaign_transitions(id) on delete restrict,
 replacement_transition_id uuid not null unique references app.provider_campaign_transitions(id) on delete restrict,
 before_json jsonb not null check(jsonb_typeof(before_json)='object'),
 after_json jsonb not null check(jsonb_typeof(after_json)='object'),
 recorded_at timestamptz not null default clock_timestamp()
);
alter table app.scoped_sending_day_planning_repairs enable row level security;
revoke all on app.scoped_sending_day_planning_repairs from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.scoped_sending_day_planning_repairs to provena_backup;
create policy backup_select on app.scoped_sending_day_planning_repairs for select to provena_backup using(true);
create trigger immutable_scoped_history before update or delete on app.scoped_sending_day_planning_repairs for each row execute function private.reject_scoped_sending_authority_mutation();

-- This is a planning upper bound, never authority. A scoped campaign cannot
-- derive the broader account ramp as its allowance on an unapproved day.
create function private.scoped_sending_day_allowance_ceiling(p_provider_campaign_id uuid,p_day date)
returns integer language sql stable security definer set search_path='' as $function$
 select case when g.id is null then null else coalesce((
  select original.daily_allowance_ceiling::integer from app.scoped_sending_grant_days original
   where original.grant_id=g.id and original.policy_day=p_day
    and not exists(select 1 from app.scoped_sending_calendar_amendments where grant_id=g.id)
  union all
  select (entry->>'dailyAllowanceCeiling')::integer from app.scoped_sending_calendar_amendments a
   cross join lateral jsonb_array_elements(a.days_json) entry where a.grant_id=g.id and (entry->>'policyDay')::date=p_day
 ),0) end
 from (select 1) anchor left join app.scoped_sending_grants g on g.provider_campaign_id=p_provider_campaign_id
$function$;
revoke all on function private.scoped_sending_day_allowance_ceiling(uuid,date) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;

-- There can be only one current day plan. Superseded never-dispatched plans
-- retain their immutable inputs and remain unavailable to positive execution.
drop index app.provider_campaign_transitions_authorize_day_key;
create unique index provider_campaign_transitions_authorize_day_key on app.provider_campaign_transitions(provider_campaign_id,ledger_day,desired_generation)
 where kind='authorize_day' and state<>'superseded';
do $planning$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.request_provider_campaign_day_authorization(uuid,date,bigint)'::regprocedure);
 needle:='    and row_value.desired_generation = p_desired_generation;';
 if strpos(definition,needle)=0 then raise exception 'Day request replay boundary changed.';end if;
 execute replace(definition,needle,'    and row_value.desired_generation = p_desired_generation and row_value.state<>''superseded'';');
 definition:=pg_get_functiondef('private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)'::regprocedure);
 needle:='      and transition.desired_generation=provider_row.desired_generation;';
 if strpos(definition,needle)=0 then raise exception 'Day source selection boundary changed.';end if;
 execute replace(definition,needle,'      and transition.desired_generation=provider_row.desired_generation and transition.state<>''superseded'';');
 definition:=pg_get_functiondef('private.ensure_mailbox_send_ledger(uuid,timestamptz)'::regprocedure);
 needle:=$old$  snapshot:=pg_catalog.jsonb_build_object('schemaVersion',1,$old$;
 if strpos(definition,needle)=0 then raise exception 'Day allowance planning boundary changed.';end if;
 execute replace(definition,needle,$new$  allowance:=least(allowance,coalesce(private.scoped_sending_day_allowance_ceiling(provider_row.id,current_day),allowance));
$new$||needle);
end
$planning$;

create function private.repair_unused_scoped_sending_day_plan(p_grant_id uuid,p_credential_sha256 text)
returns text language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;p app.provider_campaigns%rowtype;c app.campaigns%rowtype;
 policy app.sending_policy%rowtype;l app.mailbox_send_ledger%rowtype;t app.provider_campaign_transitions%rowtype;
 ceiling_value integer;current_day date;before_value jsonb;requested record;effective_policy jsonb;effective_until timestamptz;
begin
 select * into g from app.scoped_sending_grants where id=p_grant_id;
 if g.id is null or g.provider_credential_sha256 is distinct from p_credential_sha256 then return 'refused';end if;
 select * into c from app.campaigns where id=g.campaign_id for update;
 select * into p from app.provider_campaigns where id=g.provider_campaign_id for update;
 perform 1 from app.sending_inboxes where id=g.sending_inbox_id for update;
 select * into policy from app.sending_policy where id for key share;
 current_day:=(clock_timestamp() at time zone policy.send_time_zone)::date;
 ceiling_value:=private.scoped_sending_day_allowance_ceiling(p.id,current_day);
 select * into l from app.mailbox_send_ledger where sending_inbox_id=g.sending_inbox_id and policy_day=current_day for update;
 if l.id is null or ceiling_value is null or ceiling_value<1 or l.total_allowance<=ceiling_value then return 'unchanged';end if;
 perform pg_advisory_xact_lock(hashtextextended('scoped_sending_grant:'||g.id::text,0));
 select coalesce(a.effective_policy_json,g.policy_snapshot),coalesce(a.valid_until,g.valid_until)
  into effective_policy,effective_until from (select 1) anchor left join app.scoped_sending_calendar_amendments a on a.grant_id=g.id;
 select * into t from app.provider_campaign_transitions where provider_campaign_id=p.id and kind='authorize_day'
  and ledger_day=current_day and desired_generation=g.source_generation and state<>'superseded' for update;
 if c.status<>'launched' or c.current_version_id is distinct from g.source_version_id
  or c.launched_version_id is distinct from g.source_version_id or c.client_reviewed_version_id is distinct from g.source_version_id
  or p.retired_at is not null or p.desired_generation<>g.source_generation or p.desired_state<>'active'
  or coalesce(p.observed_state,'') not in ('paused','inactive') or p.authorization_state='confirmed'
  or to_jsonb(policy) is distinct from effective_policy or clock_timestamp()>=effective_until
  or l.send_time_zone<>policy.send_time_zone or l.over_allowance is not false
  or l.released_count is distinct from 0 or l.sent_count is distinct from 0 or l.projected_followup_count is distinct from 0
  or l.carried_over_count is distinct from 0 or l.bounced_count is distinct from 0 or l.complained_count is distinct from 0
  or exists(select 1 from app.scoped_sending_grant_revocations where grant_id=g.id)
  or exists(select 1 from app.scoped_sending_stop_obligations where grant_id=g.id and reason in ('revoked','failure'))
  or exists(select 1 from app.scoped_sending_effect_admissions where grant_id=g.id)
  or exists(select 1 from app.scoped_sending_day_planning_repairs where ledger_id=l.id)
  or exists(select 1 from app.provider_campaign_control_requests where provider_campaign_id=p.id and desired_generation=g.source_generation)
  or exists(select 1 from app.provider_campaign_serializations where provider_campaign_id=p.id and desired_generation=g.source_generation)
  or exists(select 1 from app.send_release_batches where provider_campaign_id=p.id)
  or exists(select 1 from app.sequence_enrollments where sending_inbox_id=g.sending_inbox_id)
  or private.scoped_sending_workspace_has_unresolved_work(p.id)
  or (t.id is not null and (t.state<>'pending' or t.inputs_json->>'totalAllowance' is distinct from l.total_allowance::text
    or t.inputs_json->>'ledgerDay' is distinct from l.policy_day::text
    or t.inputs_json->>'sendTimeZone' is distinct from l.send_time_zone
    or (t.inputs_json->>'windowStartAt')::timestamptz is distinct from l.window_start_at
    or (t.inputs_json->>'windowEndAt')::timestamptz is distinct from l.window_end_at
    or t.request_hash is distinct from encode(extensions.digest(t.inputs_json::text,'sha256'),'hex'))) then return 'refused';end if;
 -- The replacement narrows the same exact day; no count, ramp, window, policy
 -- snapshot or previous immutable transition input is replaced or reset.
 before_value:=to_jsonb(l);
 if t.id is not null then update app.provider_campaign_transitions set state='superseded',settled_at=clock_timestamp() where id=t.id;end if;
 update app.mailbox_send_ledger set total_allowance=ceiling_value,updated_at=clock_timestamp() where id=l.id returning * into l;
 select * into requested from private.request_provider_campaign_day_authorization(p.id,l.policy_day,p.desired_generation);
 if requested.outcome<>'requested' then raise exception using errcode='23514',message='Scoped day replacement refused.';end if;
 insert into app.scoped_sending_day_planning_repairs(grant_id,ledger_id,previous_transition_id,replacement_transition_id,before_json,after_json)
 values(g.id,l.id,t.id,requested.transition_id,before_value,to_jsonb(l));
 return 'repaired';
end
$function$;
revoke all on function private.repair_unused_scoped_sending_day_plan(uuid,text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;

-- Match canonical renewal ordering and use the database clock. A pending
-- edited Resume owns its copy update; renewal must not overtake that work.
grant execute on function private.list_scoped_sending_day_renewals(uuid,text,integer) to provena_migrator;
do $renewal$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.list_scoped_sending_day_renewals(uuid,text,integer)'::regprocedure);
 needle:='  opened:=private.ensure_mailbox_send_ledger(p.id,null);';
 if strpos(definition,needle)=0 then raise exception 'Scoped renewal clock boundary changed.';end if;
 definition:=replace(definition,needle,$replacement$  if exists(select 1 from app.provider_campaign_transitions interactive
    where interactive.provider_campaign_id=p.id and private.sending_interactive_command_pending(interactive.id)) then return;end if;
  opened:=private.ensure_mailbox_send_ledger(p.id,clock_timestamp());$replacement$);
 execute definition;
end
$renewal$;
revoke execute on function private.list_scoped_sending_day_renewals(uuid,text,integer) from provena_migrator;

-- Explicit operator repair; ordinary discovery remains read-only. No caller
-- supplies an allowance, changes membership, or erases provider liability.
grant execute on function private.repair_unused_scoped_sending_day_plan(uuid,text) to provena_release_operator;
revoke execute on function private.repair_unused_scoped_sending_day_plan(uuid,text) from provena_migrator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921050000','20260920150000',null);
reset role;
commit;
