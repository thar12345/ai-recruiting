begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

-- M13 introduced the Role mailbox reader with an ordering expression copied
-- from a superseded policy design. The policy table is deliberately a
-- singleton (its boolean primary key is the invariant), so repair the reader
-- in the forward migration instead of inventing an effective-at column.
create or replace function private.load_mailbox_sending_block(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_now timestamptz default pg_catalog.transaction_timestamp()
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare result_value jsonb; policy_row app.sending_policy%rowtype;
begin
  if p_role_id is null or p_now is null or not exists(select 1 from app.members actor
    where actor.id=p_actor_member_id and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  if not exists(select 1 from app.roles role where role.id=p_role_id) then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  select * into policy_row from app.sending_policy where id;
  select pg_catalog.jsonb_build_object('outcome','loaded','roleId',p_role_id,
    'generatedAt',p_now,'mailboxes',coalesce(pg_catalog.jsonb_agg(projected.value
      order by projected.email) filter(where projected.value is not null),'[]'::jsonb))
  into result_value
  from app.sending_domains domain
  left join app.sending_inboxes inbox on inbox.sending_domain_id=domain.id
    and inbox.retired_at is null
  left join lateral (
    select inbox.email::text email,pg_catalog.jsonb_build_object(
      'sendingInboxId',inbox.id,'email',inbox.email::text,
      'today',case when today.id is null or today.released_count is null
          or today.sent_count is null or today.carried_over_count is null
        then pg_catalog.jsonb_build_object('kind','unknown')
        else pg_catalog.jsonb_build_object('kind','measured','policyDay',today.policy_day,
          'allowance',today.total_allowance,'rampDay',today.ramp_day,
          'released',today.released_count,'sent',today.sent_count,
          'carriedOver',today.carried_over_count,'over',today.over_allowance) end,
      'sevenDay',case when seven.days=7 and seven.complete_days=7
        then pg_catalog.jsonb_build_object('kind','measured','sent',seven.sent,
          'bounced',seven.bounced,'bounceRate',case when seven.sent=0 then 0
            else seven.bounced::numeric/seven.sent end)
        else pg_catalog.jsonb_build_object('kind','unknown') end,
      'allTime',case when lifetime.days>0 and lifetime.days=lifetime.complete_days
        then pg_catalog.jsonb_build_object('kind','measured','sent',lifetime.sent,
          'bounced',lifetime.bounced,'bounceRate',case when lifetime.sent=0 then 0
            else lifetime.bounced::numeric/lifetime.sent end)
        else pg_catalog.jsonb_build_object('kind','unknown') end,
      'complaints',pg_catalog.jsonb_build_object('kind','unavailable',
        'reason','capability_unavailable'),
      'halt',case when inbox.halted_at is null then pg_catalog.jsonb_build_object('kind','none')
        else pg_catalog.jsonb_build_object('kind','halted','reason',inbox.halt_reason,
          'rate',inbox.halt_rate,'windowSent',inbox.halt_window_sent_count,
          'haltedAt',inbox.halted_at) end,
      'waitingCandidateCount',(select pg_catalog.count(*)::integer
        from app.enrollment_holds hold join app.sequence_enrollments enrollment
          on enrollment.id=hold.sequence_enrollment_id
        where enrollment.sending_inbox_id=inbox.id and hold.cause='mailbox_health'
          and hold.cleared_at is null),
      'bounceRateThreshold',policy_row.bounce_rate_halt,
      'minimumWindowSends',policy_row.rate_minimum_sends) value
    from lateral(select ledger.* from app.mailbox_send_ledger ledger
      where ledger.sending_inbox_id=inbox.id and ledger.policy_day=
        (p_now at time zone policy_row.send_time_zone)::date) today
    right join lateral(select pg_catalog.count(*)::integer days,
        pg_catalog.count(*) filter(where ledger.sent_count is not null
          and ledger.bounced_count is not null)::integer complete_days,
        coalesce(pg_catalog.sum(ledger.sent_count),0)::integer sent,
        coalesce(pg_catalog.sum(ledger.bounced_count),0)::integer bounced
      from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=inbox.id
        and ledger.policy_day between
          (p_now at time zone policy_row.send_time_zone)::date-6
          and (p_now at time zone policy_row.send_time_zone)::date) seven on true
    cross join lateral(select pg_catalog.count(*)::integer days,
        pg_catalog.count(*) filter(where ledger.sent_count is not null
          and ledger.bounced_count is not null)::integer complete_days,
        coalesce(pg_catalog.sum(ledger.sent_count),0)::integer sent,
        coalesce(pg_catalog.sum(ledger.bounced_count),0)::integer bounced
      from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=inbox.id) lifetime
    where inbox.id is not null
  ) projected on true
  where domain.role_id=p_role_id and domain.retired_at is null;
  return coalesce(result_value,pg_catalog.jsonb_build_object('outcome','loaded',
    'roleId',p_role_id,'generatedAt',p_now,'mailboxes','[]'::jsonb));
end
$function$;

-- SND-18 owns presentation truth, not connection identity. Keep the connection
-- summary's intentionally small contract intact and expose the estate through
-- its own active-Member-pair protected reader.
create function private.load_settings_sending_health(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_now timestamptz default pg_catalog.transaction_timestamp()
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare result_value jsonb;
begin
  if p_now is null or not exists (
    select 1 from app.members actor
    where actor.id = p_actor_member_id
      and actor.auth_user_id = p_actor_auth_user_id
      and actor.status = 'active'::app.member_status
  ) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;

  with role_blocks as (
    select domain.role_id,
      private.load_mailbox_sending_block(
        p_actor_member_id, p_actor_auth_user_id, domain.role_id, p_now
      ) as block
    from app.sending_domains domain
    where domain.retired_at is null
    group by domain.role_id
  ), policy as (
    select sending_policy.complaint_rate_halt
    from app.sending_policy sending_policy
    where sending_policy.id
  ), mailbox_rows as (
    select role_block.role_id,
      mailbox.value || pg_catalog.jsonb_build_object(
        'complaintRateThreshold', policy.complaint_rate_halt
      ) as mailbox
    from role_blocks role_block
    cross join policy
    cross join lateral pg_catalog.jsonb_array_elements(
      role_block.block -> 'mailboxes'
    ) mailbox(value)
    where role_block.block ->> 'outcome' = 'loaded'
  ), estate as (
    select
      pg_catalog.count(*)::integer as mailbox_count,
      pg_catalog.count(*) filter (
        where mailbox -> 'today' ->> 'kind' = 'measured'
      )::integer as measured_count,
      coalesce(pg_catalog.sum((mailbox -> 'today' ->> 'allowance')::integer)
        filter (where mailbox -> 'today' ->> 'kind' = 'measured'), 0)::integer as allowance,
      coalesce(pg_catalog.sum((mailbox -> 'today' ->> 'released')::integer)
        filter (where mailbox -> 'today' ->> 'kind' = 'measured'), 0)::integer as released,
      coalesce(pg_catalog.sum((mailbox -> 'today' ->> 'sent')::integer)
        filter (where mailbox -> 'today' ->> 'kind' = 'measured'), 0)::integer as sent,
      coalesce(pg_catalog.sum((mailbox -> 'today' ->> 'carriedOver')::integer)
        filter (where mailbox -> 'today' ->> 'kind' = 'measured'), 0)::integer as carried_over,
      coalesce(pg_catalog.bool_or((mailbox -> 'today' ->> 'over')::boolean)
        filter (where mailbox -> 'today' ->> 'kind' = 'measured'), false) as over_allowance,
      coalesce(pg_catalog.jsonb_agg(
        mailbox || pg_catalog.jsonb_build_object('roleId', role_id)
        order by mailbox ->> 'email', role_id
      ), '[]'::jsonb) as mailboxes
    from mailbox_rows
  ), attention as (
    select pg_catalog.count(*)::integer as count
    from app.operator_tasks task
    where task.type = 'sending_attention' and task.status = 'open'
  )
  select pg_catalog.jsonb_build_object(
    'outcome', 'loaded',
    'generatedAt', p_now,
    'mailboxes', estate.mailboxes,
    'operatorAttentionCount', attention.count,
    'today', case
      when estate.mailbox_count = estate.measured_count then
        pg_catalog.jsonb_build_object(
          'kind', 'measured',
          'mailboxCount', estate.mailbox_count,
          'allowance', estate.allowance,
          'released', estate.released,
          'sent', estate.sent,
          'carriedOver', estate.carried_over,
          'over', estate.over_allowance
        )
      else pg_catalog.jsonb_build_object('kind', 'unknown')
    end
  ) into result_value
  from estate cross join attention;

  return result_value;
end
$function$;

revoke all privileges on function
  private.load_settings_sending_health(uuid, uuid, timestamptz)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.load_settings_sending_health(uuid, uuid, timestamptz)
to provena_web;

-- SND-17 owns 073. This revision is intentionally admitted after that stack
-- composes; the global compatibility floor remains the oldest supported web
-- runtime rather than this feature's deployment revision.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260908074000', '20260908022000', null);

reset search_path;
reset role;
commit;
