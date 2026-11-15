begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

alter table app.sending_inboxes
  add column origin text not null default 'provisioned',
  alter column sending_domain_id drop not null,
  add constraint sending_inboxes_origin_check check (origin in ('provisioned','client_connected')),
  add constraint sending_inboxes_origin_domain_check check (
    (origin='provisioned' and sending_domain_id is not null)
    or (origin='client_connected' and sending_domain_id is null and not warmup_enabled)),
  drop constraint sending_inboxes_warmup_clock_check,
  add constraint sending_inboxes_warmup_clock_check check (
    origin='client_connected' or warmup_started_at is not null
    or warmup_status in ('not_started','failed','retired'));
comment on column app.sending_inboxes.origin is
  'Immutable mailbox origin. Client-connected mailboxes belong directly to a company, have no purchased sending domain and never enable automatic warmup.';

create function private.guard_sending_inbox_origin()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  if row(new.origin,new.company_id,new.sending_domain_id,new.email,new.local_part)
    is distinct from row(old.origin,old.company_id,old.sending_domain_id,old.email,old.local_part) then
    raise exception using errcode='23514',message='Mailbox ownership and origin are immutable.';
  end if;
  return new;
end
$function$;
create trigger sending_inboxes_origin_immutable before update of origin,company_id,sending_domain_id,email,local_part
  on app.sending_inboxes for each row execute function private.guard_sending_inbox_origin();
comment on function private.guard_sending_inbox_origin() is
  'Role reassignment cannot convert a mailbox to a higher-cap origin, move its company or replace its address.';

create table app.client_mailbox_assignments (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sending_inbox_id uuid not null,
  company_id uuid not null,
  role_id uuid not null,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  ended_at timestamptz,
  constraint client_mailbox_assignments_pkey primary key(id),
  constraint client_mailbox_assignments_inbox_company_fkey foreign key(sending_inbox_id,company_id)
    references app.sending_inboxes(id,company_id) on delete restrict,
  constraint client_mailbox_assignments_role_company_fkey foreign key(company_id,role_id)
    references app.roles(company_id,id) on delete restrict,
  constraint client_mailbox_assignments_member_fkey foreign key(created_by_member_id)
    references app.members(id) on delete restrict,
  constraint client_mailbox_assignments_dates_check check(ended_at is null or ended_at>=created_at)
);
create unique index client_mailbox_assignments_active_inbox_key
  on app.client_mailbox_assignments(sending_inbox_id,company_id) where ended_at is null;
create index client_mailbox_assignments_role_idx on app.client_mailbox_assignments(role_id,ended_at);
comment on table app.client_mailbox_assignments is
  'Company-scoped assignment history for client-connected mailboxes. At most one role owns new outreach; ending an assignment preserves the mailbox and its daily ledger.';
alter table app.client_mailbox_assignments enable row level security;
revoke all on app.client_mailbox_assignments from public,anon,authenticated,service_role,
  authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.client_mailbox_assignments to provena_backup;
create policy backup_select on app.client_mailbox_assignments for select to provena_backup using(true);

create function private.guard_client_mailbox_assignment()
returns trigger language plpgsql security definer set search_path='' as $function$
declare inbox_record app.sending_inboxes%rowtype;
begin
  if tg_op='DELETE' then
    raise exception using errcode='23514',message='Mailbox assignment history cannot be deleted.';
  end if;
  if tg_op='UPDATE' then
    if row(new.id,new.sending_inbox_id,new.company_id,new.role_id,new.created_by_member_id,new.created_at)
      is distinct from row(old.id,old.sending_inbox_id,old.company_id,old.role_id,old.created_by_member_id,old.created_at)
      or (old.ended_at is not null and new.ended_at is distinct from old.ended_at) then
      raise exception using errcode='23514',message='Mailbox assignment history is immutable.';
    end if;
  else
    select * into inbox_record from app.sending_inboxes where id=new.sending_inbox_id for update;
    if inbox_record.origin is distinct from 'client_connected' or inbox_record.company_id is distinct from new.company_id
      or inbox_record.retired_at is not null then
      raise exception using errcode='23514',message='A live company-owned client mailbox is required.';
    end if;
  end if;
  return new;
end
$function$;
create trigger client_mailbox_assignment_history before insert or update or delete
  on app.client_mailbox_assignments for each row execute function private.guard_client_mailbox_assignment();
comment on function private.guard_client_mailbox_assignment() is
  'Restricts assignment to company-owned connected mailboxes and retains ended assignment history.';

create function private.sending_inbox_daily_cap(p_sending_inbox_id uuid)
returns integer language sql stable security definer set search_path='' as $function$
  select least(p.inbox_daily_send_cap,case i.origin when 'client_connected' then 75 else 150 end)::integer
  from app.sending_inboxes i cross join app.sending_policy p where i.id=p_sending_inbox_id and p.id
$function$;
comment on function private.sending_inbox_daily_cap(uuid) is
  'Product ceiling by persisted mailbox origin: connected 75, provisioned 150, tightened by the global policy.';

CREATE OR REPLACE FUNCTION private.assert_domain_inbox_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  offending uuid;
begin
  select inbox_row.sending_domain_id
  into offending
  from app.sending_inboxes as inbox_row
  where inbox_row.retired_at is null and inbox_row.sending_domain_id is not null
  group by inbox_row.sending_domain_id
  having pg_catalog.count(*) > 3
  limit 1;

  if offending is not null then
    raise exception 'sending domain % may hold at most three mailboxes', offending
      using errcode = 'check_violation';
  end if;

  return null;
end
$function$;

CREATE OR REPLACE FUNCTION private.ensure_mailbox_send_ledger(p_provider_campaign_id uuid, p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare provider_row app.provider_campaigns%rowtype; inbox_row app.sending_inboxes%rowtype;
  policy_row app.sending_policy%rowtype; ledger_row app.mailbox_send_ledger%rowtype;
  previous_row app.mailbox_send_ledger%rowtype; window_row record;
  current_day date; first_day date; lookback_start date;
  ramp_day_value integer:=1; expected_history_days integer:=0;
  complete_history_days integer:=0; zero_history_days integer:=0;
  sent_history_days integer:=0;
  started boolean:=false; restarted boolean:=false;
  allowance integer; snapshot jsonb; obligations integer;
begin
  if p_provider_campaign_id is null or p_now is null then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  select * into provider_row from app.provider_campaigns where id=p_provider_campaign_id for update;
  if provider_row.id is null or provider_row.retired_at is not null then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  -- The inbox, not a provider campaign, owns the unique day ledger. This lock
  -- serializes two campaigns sharing one inbox before either computes its row.
  select * into inbox_row from app.sending_inboxes where id=provider_row.sending_inbox_id for update;
  select * into policy_row from app.sending_policy where id for key share;
  if inbox_row.id is null or policy_row.id is not true then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  if inbox_row.origin='client_connected' then
    policy_row.inbox_daily_send_cap:=private.sending_inbox_daily_cap(inbox_row.id)::smallint;
    policy_row.ramp_start:=policy_row.inbox_daily_send_cap;
  end if;
  current_day:=(p_now at time zone policy_row.send_time_zone)::date;
  select * into ledger_row from app.mailbox_send_ledger
  where sending_inbox_id=inbox_row.id and policy_day=current_day for update;
  if ledger_row.id is not null then
    return pg_catalog.jsonb_build_object('outcome','ready','ledgerId',ledger_row.id,
      'policyDay',current_day,'created',false);
  end if;
  select min(policy_day) into first_day from app.mailbox_send_ledger
  where sending_inbox_id=inbox_row.id and policy_day<current_day;
  if first_day is not null then
    select * into previous_row from app.mailbox_send_ledger
    where sending_inbox_id=inbox_row.id and policy_day=current_day-1 for update;
    if previous_row.id is null then
      return pg_catalog.jsonb_build_object('outcome','blocked','reason','history_incomplete',
        'policyDay',current_day);
    end if;

    -- Only the restart horizon can change the carried ramp state. The policy
    -- constrains it to 365 days, so this validation remains bounded even for a
    -- long-lived inbox; the immediately prior row carries the older ramp day.
    lookback_start:=greatest(
      first_day,current_day-policy_row.ramp_restart_days::integer);
    expected_history_days:=current_day-lookback_start;
    select pg_catalog.count(*)::integer,
      pg_catalog.count(*) filter (where history.sent_count=0)::integer,
      pg_catalog.count(*) filter (where history.sent_count>0)::integer
    into complete_history_days,zero_history_days,sent_history_days
    from app.mailbox_send_ledger history
    where history.sending_inbox_id=inbox_row.id
      and history.policy_day>=lookback_start and history.policy_day<current_day
      and history.sent_count is not null and history.released_count is not null
      and history.projected_followup_count is not null
      and history.bounced_count is not null and history.complained_count is not null;
    if complete_history_days<>expected_history_days then
      return pg_catalog.jsonb_build_object('outcome','blocked','reason','history_incomplete',
        'policyDay',current_day);
    end if;
    -- Only provider-confirmed sends prove that a mailbox's ramp started.
    -- The prior durable ramp day carries older state; released obligations that
    -- never sent cannot mature the allowance.
    started:=sent_history_days>0;
    restarted:=previous_row.ramp_day>1
      and expected_history_days=policy_row.ramp_restart_days
      and zero_history_days=expected_history_days;
    ramp_day_value:=case
      when not started or restarted then 1
      when previous_row.total_allowance>0 then previous_row.ramp_day+1
      else previous_row.ramp_day
    end;
  end if;
  select * into window_row from private.sending_day_window(current_day,
    policy_row.send_time_zone,policy_row.window_start_minute,
    policy_row.window_end_minute,policy_row.send_weekdays);
  allowance:=case when window_row.window_start_at is null then 0 else least(
    private.sending_ramp_ceiling(policy_row.inbox_daily_send_cap,policy_row.ramp_start,
      policy_row.ramp_increment,ramp_day_value),
    coalesce(inbox_row.provider_reported_daily_cap,case when inbox_row.origin='client_connected' then 0 else policy_row.inbox_daily_send_cap end)) end;
  allowance:=least(allowance,coalesce(private.scoped_sending_day_allowance_ceiling(provider_row.id,current_day),allowance));
  snapshot:=pg_catalog.jsonb_build_object('schemaVersion',1,
    'readiness',pg_catalog.jsonb_build_object('minimumWarmupHours',policy_row.minimum_warmup_hours,
      'minimumHealthScore',policy_row.minimum_health_score,
      'inboxDailySendCap',policy_row.inbox_daily_send_cap),
    'dayPolicy',pg_catalog.jsonb_build_object('timeZone',policy_row.send_time_zone,
      'weekdays',pg_catalog.to_jsonb(policy_row.send_weekdays),
      'windowStartMinute',policy_row.window_start_minute,
      'windowEndMinute',policy_row.window_end_minute,'dailyCap',policy_row.inbox_daily_send_cap,
      'rampStart',policy_row.ramp_start,'rampIncrement',policy_row.ramp_increment,
      'rampRestartDays',policy_row.ramp_restart_days),
    'releaseIntervalMinutes',policy_row.release_interval_minutes,
    'bounceRateHalt',policy_row.bounce_rate_halt,
    'complaintRateHalt',policy_row.complaint_rate_halt,
    'rateMinimumSends',policy_row.rate_minimum_sends);
  select pg_catalog.count(*)::integer into obligations from app.sequence_enrollments
  where sending_inbox_id=inbox_row.id and status in ('pending','active','stopping','paused');
  insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
    policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
    ramp_day,projected_followup_count,released_count,sent_count,carried_over_count,
    bounced_count,complained_count)
  values(inbox_row.company_id,inbox_row.id,current_day,snapshot,policy_row.send_time_zone,
    window_row.window_start_at,window_row.window_end_at,allowance,ramp_day_value,
    obligations,0,0,0,0,0)
  on conflict(sending_inbox_id,policy_day) do nothing returning * into ledger_row;
  if ledger_row.id is null then
    select * into ledger_row from app.mailbox_send_ledger
    where sending_inbox_id=inbox_row.id and policy_day=current_day;
  end if;
  return pg_catalog.jsonb_build_object('outcome','ready','ledgerId',ledger_row.id,
    'policyDay',current_day,'created',true,'rampDay',ledger_row.ramp_day,'restarted',restarted);
end
$function$;

CREATE OR REPLACE FUNCTION private.project_sending_day_allowance(p_sending_inbox_id uuid, p_policy_snapshot jsonb, p_start_day date, p_start_ramp_day integer, p_start_allowance integer, p_start_sent integer, p_target_day date)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  daily_cap integer;
  ramp_start integer;
  ramp_increment integer;
  ramp_restart_days integer;
  projected_ramp_day integer;
  target_ramp_day integer;
  provider_ceiling integer;
  candidate_day date;
  observed_sent integer;
  observed_allowance integer;
  zero_streak integer := 0;
  local_today date;
  time_zone_value text;
begin
  if p_sending_inbox_id is null
    or not private.is_sending_policy_snapshot(p_policy_snapshot)
    or p_start_day is null or p_target_day is null
    or p_target_day < p_start_day or p_target_day > p_start_day + 21
    or p_start_ramp_day is null or p_start_ramp_day < 1
    or p_start_allowance is null or p_start_allowance < 0
    or p_start_sent is null or p_start_sent < 0 then
    raise exception using errcode = '22023', message = 'Projected allowance input is invalid.';
  end if;

  daily_cap := (p_policy_snapshot -> 'dayPolicy' ->> 'dailyCap')::integer;
  ramp_start := (p_policy_snapshot -> 'dayPolicy' ->> 'rampStart')::integer;
  ramp_increment := (p_policy_snapshot -> 'dayPolicy' ->> 'rampIncrement')::integer;
  ramp_restart_days := (p_policy_snapshot -> 'dayPolicy' ->> 'rampRestartDays')::integer;
  time_zone_value := p_policy_snapshot -> 'dayPolicy' ->> 'timeZone';
  local_today := (now() at time zone time_zone_value)::date;
  select case when inbox.origin='client_connected' then least(75,coalesce(inbox.provider_reported_daily_cap,0)) else coalesce(inbox.provider_reported_daily_cap,daily_cap) end
  into provider_ceiling
  from app.sending_inboxes as inbox
  where inbox.id = p_sending_inbox_id;
  if provider_ceiling is null then
    raise exception using errcode = '22023', message = 'Projected allowance mailbox is invalid.';
  end if;

  if p_target_day = p_start_day then
    return least(p_start_allowance, provider_ceiling);
  end if;

  projected_ramp_day := p_start_ramp_day;
  -- The active start day is already measured. Its zero-send fact is therefore
  -- the first calendar day of a possible restart run, while a positive send
  -- conclusively breaks that run.
  zero_streak := case when p_start_sent = 0 then 1 else 0 end;
  candidate_day := p_start_day + 1;

  while candidate_day < p_target_day loop
    -- A prior calendar day is complete only when its persisted count is known.
    -- A completed positive-allowance day advances C6's N even when it sent
    -- zero. Missing, current and future rows are unknown: they earn no ramp
    -- progress and are treated as possibly zero for the conservative bound.
    select ledger.sent_count, ledger.total_allowance
    into observed_sent, observed_allowance
    from app.mailbox_send_ledger as ledger
    where ledger.sending_inbox_id = p_sending_inbox_id
      and ledger.policy_day = candidate_day;

    if found and candidate_day < local_today and observed_sent is not null then
      if zero_streak >= ramp_restart_days then
        projected_ramp_day := 0;
      end if;
      if observed_allowance > 0 then
        projected_ramp_day := projected_ramp_day + 1;
      end if;
      if observed_sent = 0 then
        zero_streak := zero_streak + 1;
      else
        zero_streak := 0;
      end if;
    else
      zero_streak := zero_streak + 1;
    end if;

    candidate_day := candidate_day + 1;
  end loop;

  target_ramp_day := case when zero_streak >= ramp_restart_days
    then 1
    -- The current day is the one evidenced positive-allowance day that can
    -- advance an otherwise unknown projection. Intervening days advanced only
    -- through completed positive-allowance ledgers above.
    else projected_ramp_day + case when p_start_allowance > 0 then 1 else 0 end
  end;
  return least(daily_cap, provider_ceiling, private.sending_ramp_ceiling(
    daily_cap, ramp_start, ramp_increment, target_ramp_day));
end
$function$;

create function private.guard_connected_mailbox_ledger_capacity()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  if exists(select 1 from app.sending_inboxes where id=new.sending_inbox_id and origin='client_connected')
    and (new.total_allowance>75
      or (new.policy_snapshot_json->'dayPolicy'->>'dailyCap')::integer>75
      or (new.policy_snapshot_json->'dayPolicy'->>'rampStart')::integer>75
      or (new.policy_snapshot_json->'readiness'->>'inboxDailySendCap')::integer>75) then
    raise exception using errcode='23514',message='Connected mailbox capacity cannot exceed 75.';
  end if;
  return new;
end
$function$;
create trigger connected_mailbox_ledger_capacity before insert or update of sending_inbox_id,total_allowance,policy_snapshot_json
  on app.mailbox_send_ledger for each row execute function private.guard_connected_mailbox_ledger_capacity();
comment on function private.guard_connected_mailbox_ledger_capacity() is
  'Prevents capacity amendments or historical global-policy snapshots from raising a connected mailbox above 75.';

CREATE OR REPLACE FUNCTION private.load_role_sending_inboxes(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
 RETURNS TABLE(inbox_id uuid, inbox_local_part text, inbox_email text, inbox_first_name text, inbox_last_name text, inbox_title text, inbox_warmup_status app.inbox_warmup_status, inbox_warmup_enabled boolean, inbox_warmup_started_at timestamp with time zone, inbox_warmup_health_score smallint, inbox_warmup_sent_count integer, inbox_warmup_inbox_count integer, inbox_slow_ramp_enabled boolean, inbox_provider_reported_daily_cap smallint, inbox_safe_to_send_at timestamp with time zone, inbox_health_status text, inbox_last_health_sync_at timestamp with time zone, inbox_has_sent boolean, inbox_retired_at timestamp with time zone, inbox_identity_status text, inbox_origin text, inbox_halted_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.title,
    inbox_row.warmup_status,
    inbox_row.warmup_enabled,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.warmup_sent_count,
    inbox_row.warmup_inbox_count,
    inbox_row.slow_ramp_enabled,
    inbox_row.provider_reported_daily_cap,
    inbox_row.safe_to_send_at,
    inbox_row.health_status,
    inbox_row.last_health_sync_at,
    exists (
      select 1
      from app.messages as message_row
      where message_row.sender_sending_inbox_id = inbox_row.id
    ),
    inbox_row.retired_at, private.sending_mailbox_identity_status(inbox_row.id), inbox_row.origin, inbox_row.halted_at
  from app.sending_inboxes as inbox_row
  join app.roles role_row on role_row.id=p_role_id and role_row.company_id=inbox_row.company_id
  where role_row.status<>'archived' and (
    exists(select 1 from app.sending_domains d where d.id=inbox_row.sending_domain_id and d.role_id=p_role_id and d.retired_at is null)
    or exists(select 1 from app.client_mailbox_assignments a where a.sending_inbox_id=inbox_row.id
      and a.role_id=p_role_id and a.company_id=role_row.company_id and a.ended_at is null))
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by inbox_row.local_part collate pg_catalog."C", inbox_row.id
$function$;

comment on function private.load_role_sending_inboxes(uuid,uuid,uuid) is 'Active-Member role-scoped mailbox read combining purchased setup inboxes and current client mailbox assignments within the same company.';

drop function private.list_sending_inboxes_for_provider_sync(integer);

CREATE OR REPLACE FUNCTION private.list_sending_inboxes_for_provider_sync(p_limit integer)
 RETURNS TABLE(sending_inbox_id uuid, sending_domain_id uuid, email text, first_name text, last_name text, title text, warmup_status text, has_sent boolean, provider_mapping_id uuid, last_health_sync_at timestamp with time zone, identity_revision bigint, origin text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Provider sync batch size must be between 1 and 100.';
  end if;

  return query
  select
    inbox_row.id,
    inbox_row.sending_domain_id,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.title,
    inbox_row.warmup_status::text,
    exists (
      select 1
      from app.messages as message_row
      where message_row.sender_sending_inbox_id = inbox_row.id
    ),
    inbox_row.provider_mapping_id,
    inbox_row.last_health_sync_at, inbox_row.identity_revision, inbox_row.origin
  from app.sending_inboxes as inbox_row
  left join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where inbox_row.retired_at is null
    and (inbox_row.origin='client_connected' or (domain_row.retired_at is null
    and domain_row.status in (
      'requested'::app.domain_status,
      'provisioning'::app.domain_status,
      'warming'::app.domain_status,
      'ready'::app.domain_status
    )))
  order by inbox_row.last_health_sync_at asc nulls first, inbox_row.id
  limit p_limit;
end
$function$;

drop function private.list_scoped_sending_sync_mailboxes(uuid,text);

CREATE OR REPLACE FUNCTION private.list_scoped_sending_sync_mailboxes(p_grant_id uuid, p_credential_sha256 text)
 RETURNS TABLE(sending_inbox_id uuid, sending_domain_id uuid, email text, first_name text, last_name text, title text, warmup_status text, has_sent boolean, provider_mapping_id uuid, last_health_sync_at timestamp with time zone, identity_revision bigint, origin text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select old.*,i.identity_revision,i.origin from private.list_scoped_sending_sync_mailboxes_pre_identity(p_grant_id,p_credential_sha256) old
 join app.sending_inboxes i on i.id=old.sending_inbox_id
$function$;

CREATE OR REPLACE FUNCTION private.record_sending_inbox_observation(p_sending_inbox_id uuid, p_warmup_status text, p_health_status text, p_warmup_started_at timestamp with time zone, p_warmup_health_score smallint, p_warmup_sent_count integer, p_warmup_inbox_count integer, p_provider_reported_daily_cap smallint, p_slow_ramp_enabled boolean, p_setup_pending boolean, p_observed_at timestamp with time zone)
 RETURNS TABLE(inbox_status text, domain_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  inbox_record app.sending_inboxes%rowtype;
  domain_record app.sending_domains%rowtype;
  policy_record record;
  requested_status app.inbox_warmup_status;
  stored_status app.inbox_warmup_status;
  target_domain_status app.domain_status;
  gate_open boolean;
begin
  if p_sending_inbox_id is null
    or p_warmup_status is null
    or p_warmup_status not in ('not_started', 'warming', 'ready', 'paused', 'failed')
    or p_health_status is null
    or p_health_status !~ '^[a-z][a-z0-9_]{0,63}$'
    or (p_warmup_health_score is not null
      and p_warmup_health_score not between 0 and 100)
    or (p_warmup_sent_count is not null and p_warmup_sent_count < 0)
    or (p_warmup_inbox_count is not null and p_warmup_inbox_count < 0)
    or (p_provider_reported_daily_cap is not null
      and p_provider_reported_daily_cap <= 0)
    or p_slow_ramp_enabled is null
    or p_setup_pending is null
    or p_observed_at is null
  then
    raise exception using errcode = '22023',
      message = 'Sending inbox observation input is invalid.';
  end if;

  requested_status := p_warmup_status::app.inbox_warmup_status;

  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row
  where inbox_row.id = p_sending_inbox_id
  for update;

  if inbox_record.id is null then
    raise exception using errcode = 'P0002',
      message = 'Sending inbox does not exist.';
  end if;

  -- The table's warm-up clock check would refuse this too; refusing first names
  -- the problem instead of surfacing a constraint violation to decode.
  if inbox_record.origin='provisioned' and p_warmup_started_at is null
    and requested_status not in (
      'not_started'::app.inbox_warmup_status,
      'failed'::app.inbox_warmup_status
    )
  then
    raise exception using errcode = '22023',
      message = 'A warming, ready, or paused observation must carry the warm-up start time.';
  end if;

  select domain_row.* into domain_record
  from app.sending_domains as domain_row
  where domain_row.id = inbox_record.sending_domain_id
  for update;

  if inbox_record.retired_at is not null
    or inbox_record.warmup_status = 'retired'::app.inbox_warmup_status
    or domain_record.retired_at is not null
    or domain_record.status in (
      'failed'::app.domain_status,
      'retired'::app.domain_status
    )
  then
    raise exception using errcode = '55000',
      message = 'A retired mailbox, or one on a failed or retired domain, is not observed.';
  end if;

  select policy_row.* into policy_record
  from private.current_sending_policy() as policy_row;

  gate_open := case when inbox_record.origin='client_connected' then
    p_health_status='healthy' and not p_setup_pending and not p_slow_ramp_enabled
      and p_provider_reported_daily_cap is not null
    else private.inbox_warmup_is_ready(
    p_warmup_started_at,
    p_warmup_health_score,
    policy_record.minimum_warmup_hours,
    policy_record.minimum_health_score,
    p_observed_at
  ) end;

  stored_status := case
    when inbox_record.origin='client_connected' and not gate_open then 'failed'::app.inbox_warmup_status
    when requested_status = 'warming'::app.inbox_warmup_status and gate_open
      then 'ready'::app.inbox_warmup_status
    when requested_status = 'ready'::app.inbox_warmup_status and not gate_open
      then 'warming'::app.inbox_warmup_status
    else requested_status
  end;

  update app.sending_inboxes as inbox_row
  set
    warmup_status = stored_status,
    health_status = p_health_status,
    warmup_started_at = p_warmup_started_at,
    warmup_health_score = p_warmup_health_score,
    warmup_sent_count = p_warmup_sent_count,
    warmup_inbox_count = p_warmup_inbox_count,
    provider_reported_daily_cap = p_provider_reported_daily_cap,
    slow_ramp_enabled = p_slow_ramp_enabled,
    safe_to_send_at = case when inbox_record.origin='client_connected' then null else private.inbox_safe_to_send_at(
      p_warmup_started_at, policy_record.minimum_warmup_hours
    ) end,
    last_health_sync_at = p_observed_at,
    updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.id = inbox_record.id;

  target_domain_status := case
    when p_setup_pending then 'provisioning'::app.domain_status
    when stored_status = 'ready'::app.inbox_warmup_status
      then 'ready'::app.domain_status
    when stored_status = 'warming'::app.inbox_warmup_status
      then 'warming'::app.domain_status
    else 'provisioning'::app.domain_status
  end;

  -- The enum is declared in lifecycle order, so a greater label is a later
  -- state and the comparison is what keeps a domain from moving backwards.
  if target_domain_status > domain_record.status then
    update app.sending_domains as domain_row
    set
      status = target_domain_status,
      provisioning_started_at = coalesce(
        domain_row.provisioning_started_at, p_observed_at
      ),
      updated_at = pg_catalog.transaction_timestamp()
    where domain_row.id = domain_record.id
    returning domain_row.status into domain_record.status;
  end if;

  return query select stored_status::text, domain_record.status::text;
end
$function$;

comment on function private.list_sending_inboxes_for_provider_sync(integer) is
  'Worker sync candidates with immutable origin; connected inboxes need no purchased domain.';
comment on function private.list_scoped_sending_sync_mailboxes(uuid,text) is
  'Scoped observe-only mailbox candidates retain credential admission and expose origin.';

do $privileges$
declare signature text;
begin
  foreach signature in array array[
    'private.guard_sending_inbox_origin()', 'private.guard_client_mailbox_assignment()',
    'private.sending_inbox_daily_cap(uuid)', 'private.guard_connected_mailbox_ledger_capacity()',
    'private.load_role_sending_inboxes(uuid,uuid,uuid)',
    'private.list_sending_inboxes_for_provider_sync(integer)',
    'private.list_scoped_sending_sync_mailboxes(uuid,text)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator',signature);
  end loop;
end
$privileges$;
grant execute on function private.load_role_sending_inboxes(uuid,uuid,uuid) to provena_web;
grant execute on function private.list_sending_inboxes_for_provider_sync(integer),
  private.list_scoped_sending_sync_mailboxes(uuid,text) to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.ensure_mailbox_send_ledger(uuid,timestamp with time zone)') is null
    or pg_catalog.to_regprocedure('private.sending_mailbox_identity_status(uuid)') is null then
    raise exception 'client_mailbox_sending_dependencies_missing';
  end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261114221513','20261114221513',null);
reset search_path;
reset role;
commit;
