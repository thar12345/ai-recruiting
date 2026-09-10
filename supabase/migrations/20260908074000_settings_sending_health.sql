begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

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
    order by sending_policy.effective_at desc, sending_policy.id desc
    limit 1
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
