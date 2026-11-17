begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

alter table app.triage_reply_sends
  add column budget_policy_day date,
  add column budget_time_zone text,
  add constraint triage_reply_sends_budget_pair_check check (
    (budget_policy_day is null) = (budget_time_zone is null));
comment on column app.triage_reply_sends.budget_policy_day is
  'Mailbox-wide capacity reserved immediately before provider dispatch. Reclaim without a provider effect reserves again against the current day.';
comment on column app.triage_reply_sends.budget_time_zone is
  'Pinned policy time zone for the reservation and its eventual confirmed send.';

create function private.triage_reply_day_usage(p_sending_inbox_id uuid,p_policy_day date,p_exclude_send_id uuid)
returns integer language sql stable security definer set search_path='' as $function$
  select pg_catalog.count(*)::integer
  from app.triage_reply_sends s cross join app.sending_policy p
  where p.id and s.sending_inbox_id=p_sending_inbox_id
    and s.id is distinct from p_exclude_send_id
    and (
      (s.status='sent' and (s.sent_at at time zone coalesce(s.budget_time_zone,p.send_time_zone))::date=p_policy_day)
      or ((s.status in ('claimed','ambiguous') or
           (s.status='failed' and s.error_code='provider_outcome_unknown'))
        and coalesce(s.budget_policy_day,(s.first_claimed_at at time zone p.send_time_zone)::date)<=p_policy_day)
    )
$function$;
comment on function private.triage_reply_day_usage(uuid,date,uuid) is
  'Counts confirmed replies on their send day and unresolved reply/intro reservations on every possible later day. Only definite refusals or proven non-delivery release capacity.';

create or replace function private.sending_day_outstanding(
  p_sending_inbox_id uuid,
  p_ledger_day date
)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select
    (select pg_catalog.count(*)::integer
     from private.sending_outstanding_obligations(p_sending_inbox_id) as obligation
     where obligation.planned_day <= p_ledger_day)
    +
    (select pg_catalog.count(*)::integer
     from app.send_release_batch_members as batch_member
     inner join app.send_release_batches as batch
       on batch.id = batch_member.release_batch_id
     where batch.sending_inbox_id = p_sending_inbox_id
       and batch.ledger_day = p_ledger_day
       and batch_member.outcome = 'not_dispatched')
    + private.triage_reply_day_usage(p_sending_inbox_id,p_ledger_day,null);
$function$;

create function private.triage_reply_capacity_refusal(p_send_id uuid)
returns text language plpgsql volatile security definer set search_path='' as $function$
declare s app.triage_reply_sends; i app.sending_inboxes; p app.sending_policy;
  l app.mailbox_send_ledger; today date; ceiling_value integer; used_value integer;
  scoped_ceiling integer;
begin
  select * into s from app.triage_reply_sends where id=p_send_id;
  select * into i from app.sending_inboxes where id=s.sending_inbox_id for update;
  select * into p from app.sending_policy where id for key share;
  if s.id is null or i.id is null or p.id is not true then return 'mailbox_unusable'; end if;
  today:=(pg_catalog.transaction_timestamp() at time zone p.send_time_zone)::date;
  ceiling_value:=least(private.sending_inbox_daily_cap(i.id),
    coalesce(i.provider_reported_daily_cap,case when i.origin='client_connected' then 0 else p.inbox_daily_send_cap end));
  select * into l from app.mailbox_send_ledger where sending_inbox_id=i.id and policy_day=today;
  if l.id is not null then
    if l.sent_count is null or l.over_allowance is not false then return 'mailbox_daily_limit'; end if;
    ceiling_value:=least(ceiling_value,l.total_allowance);
  end if;
  select min(private.scoped_sending_day_allowance_ceiling(pc.id,today)) into scoped_ceiling
  from app.provider_campaigns pc where pc.sending_inbox_id=i.id and pc.retired_at is null;
  ceiling_value:=least(ceiling_value,coalesce(scoped_ceiling,ceiling_value));
  used_value:=coalesce(l.sent_count,0)+private.sending_day_outstanding(i.id,today)
    -private.triage_reply_day_usage(i.id,today,null)
    +private.triage_reply_day_usage(i.id,today,s.id);
  if used_value>=ceiling_value then return 'mailbox_daily_limit'; end if;
  return null;
end
$function$;
comment on function private.triage_reply_capacity_refusal(uuid) is
  'Reserves one shared mailbox/day unit under the inbox lock at claim. Counts sequence work and all reply/intro paths, honors tighter policy/provider/scoped capacity, and never resets on role reassignment.';

do $patch$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.claim_triage_reply_send(uuid)'::pg_catalog.regprocedure);
  before_text:='  if send_record.is_intro then';
  after_text:='  perform 1 from app.provider_connections where id=send_record.provider_connection_id for update;
  perform 1 from app.companies where id=send_record.company_id for no key update;
  perform 1 from app.roles where id=send_record.role_id for share;
  perform 1 from app.sending_inboxes where id=send_record.sending_inbox_id for update;

' || before_text;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))/pg_catalog.length(before_text)<>1 then
    raise exception 'Reply claim lock anchor must match exactly once.';
  end if;
  definition:=pg_catalog.replace(definition,before_text,after_text);
  before_text:='  if refusal is not null then';
  after_text:='  refusal:=coalesce(refusal,private.triage_reply_capacity_refusal(send_record.id));

' || before_text;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))/pg_catalog.length(before_text)<>1 then
    raise exception 'Reply claim capacity anchor must match exactly once.';
  end if;
  definition:=pg_catalog.replace(definition,before_text,after_text);
  before_text:='    claim_token = new_claim_token,';
  after_text:='    budget_policy_day = (pg_catalog.transaction_timestamp() at time zone (select send_time_zone from app.sending_policy where id))::date,
    budget_time_zone = (select send_time_zone from app.sending_policy where id),
' || before_text;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))/pg_catalog.length(before_text)<>1 then
    raise exception 'Reply claim reservation anchor must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);

  definition:=pg_catalog.pg_get_functiondef('private.settle_triage_reply_send(uuid,uuid,text,text)'::pg_catalog.regprocedure);
  before_text:='''mailbox_unusable'', ''person_suppressed''';
  after_text:='''mailbox_unusable'', ''mailbox_daily_limit'', ''person_suppressed''';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))/pg_catalog.length(before_text)<>1 then
    raise exception 'Reply settlement refusal anchor must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);

  definition:=pg_catalog.pg_get_functiondef('private.sending_horizon_admission_capacity(uuid,uuid,jsonb,date,integer,integer,integer)'::pg_catalog.regprocedure);
  before_text:='      if prospective_due > 0 then';
  after_text:='      existing_due:=existing_due+private.triage_reply_day_usage(p_sending_inbox_id,candidate_day,null);
' || before_text;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))/pg_catalog.length(before_text)<>1 then
    raise exception 'Sending horizon capacity anchor must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$patch$;

alter table app.triage_reply_sends drop constraint triage_reply_sends_error_code_check,
  add constraint triage_reply_sends_error_code_check check (
    (status='refused' and error_code in ('mailbox_unusable','mailbox_daily_limit',
      'person_suppressed','provider_disconnected','recipient_unverified','send_expired','thread_closed'))
    or (status='failed' and error_code in ('provider_conflict','provider_rate_limited',
      'provider_request_invalid','provider_unauthorized','provider_lost_no_evidence','provider_outcome_unknown'))
    or (status not in ('refused','failed') and error_code is null));

revoke all on function private.triage_reply_day_usage(uuid,date,uuid),
  private.triage_reply_capacity_refusal(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;

do $check$
begin
  if pg_catalog.to_regprocedure('private.sending_day_outstanding(uuid,date)') is null then
    raise exception 'Shared mailbox capacity requires sequence reservations.';
  end if;
end
$check$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261117024959','20261117024959',null);
reset search_path;
reset role;
commit;
