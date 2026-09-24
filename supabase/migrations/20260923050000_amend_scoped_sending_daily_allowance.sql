begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

-- A separate receipt preserves the original grant and calendar. It admits one
-- extra email only on the selected current day, after the fourth recipient.
create table app.scoped_sending_daily_allowance_amendments (
 grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
 policy_day date not null,
 previous_allowance smallint not null check(previous_allowance=3),
 amended_allowance smallint not null check(amended_allowance=4),
 ledger_id uuid not null unique references app.mailbox_send_ledger(id) on delete restrict,
 actor_member_id uuid not null references app.members(id) on delete restrict,
 actor_auth_user_id uuid not null,
 idempotency_key uuid not null unique,
 correlation_id uuid not null,
 before_json jsonb not null check(jsonb_typeof(before_json)='object'),
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(grant_id,policy_day)
);
alter table app.scoped_sending_daily_allowance_amendments enable row level security;
revoke all on app.scoped_sending_daily_allowance_amendments from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.scoped_sending_daily_allowance_amendments to provena_backup;
create policy backup_select on app.scoped_sending_daily_allowance_amendments for select to provena_backup using(true);
create trigger immutable_scoped_allowance_amendment before update or delete on app.scoped_sending_daily_allowance_amendments
 for each row execute function private.reject_scoped_sending_authority_mutation();

create or replace function private.scoped_sending_day_allowance_ceiling(p_provider_campaign_id uuid,p_day date)
returns integer language sql stable security definer set search_path='' as $function$
 select case when g.id is null then null else coalesce((
  select amendment.amended_allowance::integer from app.scoped_sending_daily_allowance_amendments amendment
   where amendment.grant_id=g.id and amendment.policy_day=p_day
 ),(
  select original.daily_allowance_ceiling::integer from app.scoped_sending_grant_days original
   where original.grant_id=g.id and original.policy_day=p_day
    and not exists(select 1 from app.scoped_sending_calendar_amendments where grant_id=g.id)
  union all
  select (entry->>'dailyAllowanceCeiling')::integer from app.scoped_sending_calendar_amendments a
   cross join lateral jsonb_array_elements(a.days_json) entry where a.grant_id=g.id and (entry->>'policyDay')::date=p_day
 ),0) end
 from (select 1) anchor left join app.scoped_sending_grants g on g.provider_campaign_id=p_provider_campaign_id
$function$;

do $projection$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.current_scoped_sending_authority(uuid,text)'::regprocedure);
 needle:='  if d.grant_id is null or now_value<d.opens_at or now_value>=d.closes_at';
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Scoped day projection changed';
 end if;
 execute replace(definition,needle,
  '  d.daily_allowance_ceiling:=private.scoped_sending_day_allowance_ceiling(g.provider_campaign_id,d.policy_day);'||chr(10)||needle);
end $projection$;

create function private.approve_scoped_sending_daily_allowance(
 p_grant_id uuid,p_policy_day date,p_actor_member_id uuid,p_actor_auth_user_id uuid,
 p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;p app.provider_campaigns%rowtype;
 l app.mailbox_send_ledger%rowtype;a app.scoped_sending_daily_allowance_amendments%rowtype;
 before_value jsonb;current_day date;
begin
 if p_grant_id is null or p_policy_day is null or p_actor_member_id is null or p_actor_auth_user_id is null
  or p_idempotency_key is null or p_correlation_id is null then return '{"outcome":"invalid_request"}'::jsonb;end if;
 perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
 if not found then return '{"outcome":"actor_forbidden"}'::jsonb;end if;
 select * into g from app.scoped_sending_grants where id=p_grant_id;
 if g.id is null then return '{"outcome":"not_found"}'::jsonb;end if;
 perform 1 from app.campaigns where id=g.campaign_id for update;
 select * into p from app.provider_campaigns where id=g.provider_campaign_id for update;
 perform 1 from app.sending_inboxes where id=g.sending_inbox_id for update;
 perform pg_advisory_xact_lock(hashtextextended('scoped_sending_grant:'||g.id::text,0));
 select * into a from app.scoped_sending_daily_allowance_amendments
  where (grant_id=g.id and policy_day=p_policy_day) or idempotency_key=p_idempotency_key;
 if a.grant_id is not null then
  if a.grant_id=g.id and a.policy_day=p_policy_day and a.actor_member_id=p_actor_member_id
   and a.actor_auth_user_id=p_actor_auth_user_id and a.idempotency_key=p_idempotency_key then
   return jsonb_build_object('outcome','replayed','policyDay',a.policy_day);
  end if;
  return '{"outcome":"amendment_conflict"}'::jsonb;
 end if;
 select (clock_timestamp() at time zone send_time_zone)::date into current_day from app.sending_policy where id for key share;
 if p_policy_day<>current_day or private.current_scoped_sending_authority(g.id,g.provider_credential_sha256) is null
  or private.scoped_sending_effective_member_count(g.id)<>4
  or private.scoped_sending_day_allowance_ceiling(p.id,p_policy_day)<>3
  or p.desired_state<>'active' or p.observed_state is distinct from 'active'
  or p.observed_generation is distinct from p.desired_generation
  or p.authorization_state<>'confirmed' or p.authorized_ledger_day is distinct from p_policy_day
  or p.confirmed_daily_limit is distinct from 3
  or exists(select 1 from app.provider_campaign_control_requests q where q.provider_campaign_id=p.id
   and (q.state not in('settled','abandoned') or (q.state='settled' and q.resolution not in('confirmed','absent','not_dispatched','rejected_permanently'))))
  or exists(select 1 from app.send_release_batches b where b.provider_campaign_id=p.id and b.state in('prepared','running','ambiguous','partially_settled'))
 then return '{"outcome":"scope_unavailable"}'::jsonb;end if;
 select * into l from app.mailbox_send_ledger where sending_inbox_id=g.sending_inbox_id and policy_day=p_policy_day for update;
 if l.id is null or l.total_allowance<>3 or l.sent_count is null or l.released_count is null
  or l.over_allowance is not false or clock_timestamp() not between l.window_start_at and l.window_end_at
  or l.window_start_at is distinct from p.confirmed_window_start_at or l.window_end_at is distinct from p.confirmed_window_end_at
 then return '{"outcome":"scope_unavailable"}'::jsonb;end if;
 before_value:=to_jsonb(l);
 update app.mailbox_send_ledger set total_allowance=4,updated_at=clock_timestamp() where id=l.id;
 -- The existing confirmed limit remains historical readback. Release requires
 -- it to equal this ledger, so normal Pause/Resume must confirm the new limit.
 insert into app.scoped_sending_daily_allowance_amendments(grant_id,policy_day,previous_allowance,amended_allowance,
  ledger_id,actor_member_id,actor_auth_user_id,idempotency_key,correlation_id,before_json)
 values(g.id,p_policy_day,3,4,l.id,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id,before_value);
 if private.current_scoped_sending_authority(g.id,g.provider_credential_sha256) is null then
  raise exception 'Scoped allowance authority changed before commit';
 end if;
 insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
 values('sending.scoped_daily_allowance_amended','scoped_sending_grant',g.id,'member',p_actor_member_id,p_correlation_id,
  jsonb_build_object('policyDay',p_policy_day,'previousAllowance',3,'amendedAllowance',4),clock_timestamp());
 return jsonb_build_object('outcome','approved','policyDay',p_policy_day,'reauthorizationRequired',true);
end $function$;
revoke all on function private.approve_scoped_sending_daily_allowance(uuid,date,uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.approve_scoped_sending_daily_allowance(uuid,date,uuid,uuid,uuid,uuid) to provena_release_operator;
revoke execute on function private.approve_scoped_sending_daily_allowance(uuid,date,uuid,uuid,uuid,uuid) from provena_migrator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923050000','20260923020000',null);
reset search_path;
reset role;
commit;
