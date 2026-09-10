begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- SND-17 read seam. This projects exact persisted provider progress only; it
-- neither infers provider success nor exposes provider object identifiers.
create function private.load_campaign_sending_state(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_row app.roles%rowtype;
  campaign_row app.campaigns%rowtype;
  observed_at_value timestamptz := pg_catalog.transaction_timestamp();
  providers_value jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or not exists (
      select 1 from app.members actor
      where actor.id = p_actor_member_id
        and actor.auth_user_id = p_actor_auth_user_id
        and actor.status = 'active'::app.member_status
    ) then
    return pg_catalog.jsonb_build_object('outcome', 'role_not_found');
  end if;

  select role.* into role_row from app.roles role where role.id = p_role_id;
  if role_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'role_not_found');
  end if;

  select campaign.* into campaign_row
  from app.campaigns campaign where campaign.role_id = role_row.id;

  if campaign_row.id is null then
    return pg_catalog.jsonb_build_object(
      'outcome', 'loaded', 'roleId', role_row.id, 'campaignId', null,
      'campaignStatus', null, 'currentVersionId', null, 'launchedVersionId', null,
      'observedAt', observed_at_value,
      'providerCampaigns', '[]'::jsonb
    );
  end if;

  select coalesce(pg_catalog.jsonb_agg(projected.value order by projected.mailbox_email, projected.provider_id), '[]'::jsonb)
  into providers_value
  from (
    select provider.id provider_id, inbox.email::text mailbox_email,
      pg_catalog.jsonb_build_object(
        'id', provider.id,
        'sendingInboxId', provider.sending_inbox_id,
        'mailboxEmail', inbox.email::text,
        'launchState', provider.launch_state,
        'serializedVersion', case when version.id is null then null else pg_catalog.jsonb_build_object(
          'id', version.id, 'number', version.version_number) end,
        'desiredGeneration', provider.desired_generation,
        'desiredState', provider.desired_state,
        'observedGeneration', provider.observed_generation,
        'observedState', provider.observed_state,
        'lastReconciledAt', provider.last_reconciled_at,
        'mailboxHealthHalt', case when inbox.halted_at is null then null else
          pg_catalog.jsonb_build_object(
            'haltedAt', inbox.halted_at,
            'reason', inbox.halt_reason,
            'waitingCandidateCount', (
              select pg_catalog.count(*)::integer
              from app.sequence_enrollments enrollment
              join app.enrollment_holds hold
                on hold.sequence_enrollment_id = enrollment.id
               and hold.cause = 'mailbox_health'
               and hold.cleared_at is null
              where enrollment.sending_inbox_id = inbox.id
            )
          ) end,
        'currentEvidence', pg_catalog.jsonb_build_object(
          'generation', provider.observed_generation = provider.desired_generation,
          'serializedVersion', provider.serialized_version_id is not distinct from campaign_row.launched_version_id,
          'authorizationWindow', provider.authorization_state = 'confirmed'
            and provider.authorized_ledger_day is not null
            and observed_at_value >= provider.confirmed_window_start_at
            and observed_at_value < provider.confirmed_window_end_at
            and exists (
              select 1 from app.provider_campaign_transitions authorized
              where authorized.id = provider.authorized_transition_id
                and authorized.provider_campaign_id = provider.id
                and authorized.desired_generation = provider.desired_generation
                and authorized.state = 'done'
            )
        ),
        'authorization', pg_catalog.jsonb_build_object(
          'state', provider.authorization_state,
          'ledgerDay', provider.authorized_ledger_day,
          'transitionId', provider.authorized_transition_id,
          'confirmedDailyLimit', provider.confirmed_daily_limit,
          'windowStartAt', provider.confirmed_window_start_at,
          'windowEndAt', provider.confirmed_window_end_at,
          'confirmedAt', provider.authorization_confirmed_at
        ),
        'latestTransition', transition.value
      ) value
    from app.provider_campaigns provider
    join app.sending_inboxes inbox on inbox.id = provider.sending_inbox_id
    left join app.campaign_versions version on version.id = provider.serialized_version_id
    left join lateral (
      select pg_catalog.jsonb_build_object(
        'id', item.id, 'kind', item.kind, 'step', item.step,
        'state', item.state, 'failureCode', item.failure_code,
        'desiredGeneration', item.desired_generation,
        'createdAt', item.created_at, 'settledAt', item.settled_at
      ) value
      from app.provider_campaign_transitions item
      where item.provider_campaign_id = provider.id
        and item.desired_generation = provider.desired_generation
      order by item.created_at desc, item.id desc
      limit 1
    ) transition on true
    where provider.campaign_id = campaign_row.id and provider.retired_at is null
  ) projected;

  return pg_catalog.jsonb_build_object(
    'outcome', 'loaded', 'roleId', role_row.id,
    'campaignId', campaign_row.id, 'campaignStatus', campaign_row.status,
    'currentVersionId', campaign_row.current_version_id,
    'launchedVersionId', campaign_row.launched_version_id,
    'observedAt', observed_at_value, 'providerCampaigns', providers_value
  );
end
$function$;

revoke all on function private.load_campaign_sending_state(uuid,uuid,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant execute on function private.load_campaign_sending_state(uuid,uuid,uuid)
to provena_web;

-- 071/072 are parallel residual migrations and sort before this one when
-- integrated. This read depends only on the M9 schema, so it composes whether
-- they are present or not. The global runtime floor remains M9; WEB_MIN alone
-- advances because this application read requires the new protected function.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908073000','20260908022000',null);

reset search_path;
reset role;
commit;
