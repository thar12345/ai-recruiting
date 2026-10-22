begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- Configuration can finish overnight. Only a new activation waits here: an
-- existing control still needs its normal fenced reconciliation/settlement.
do $window$
declare
  definition text;
  old_fragment text := '  next_ordinal := coalesce(control_row.control_ordinal, provider_row.next_control_ordinal);';
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)'::regprocedure);
  if pg_catalog.strpos(definition, old_fragment) = 0 then
    raise exception 'Sending day candidate ordinal boundary is missing.';
  end if;
  execute pg_catalog.replace(definition, old_fragment, $replacement$
  if operation_value = 'activate' and control_row.id is null
    and (now_at < ledger_row.window_start_at or now_at >= ledger_row.window_end_at) then
    return pg_catalog.jsonb_build_object('outcome','waiting_window');
  end if;
  next_ordinal := coalesce(control_row.control_ordinal, provider_row.next_control_ordinal);$replacement$);
end
$window$;

create function private.load_member_sending_facets_with_summary(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_campaign_id uuid, p_page_membership_ids uuid[]
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  document jsonb;
  summaries jsonb;
begin
  -- Retain the active-Member, campaign and exact-page guards and all paginated
  -- details. Only identifiers and status refinements span the whole campaign.
  document := private.load_member_sending_facets_with_client_delivery(
    p_actor_member_id, p_actor_auth_user_id, p_campaign_id, p_page_membership_ids);
  if document ->> 'outcome' <> 'loaded' then return document; end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'membershipId', membership.id, 'baseStatus', membership.status::text,
    'summary', case
      when membership.status = 'email_eligible' then
        pg_catalog.jsonb_build_object('baseStatus','email_eligible','bucket','queued')
      when membership.status = 'completed' and reply.match_status in ('matched','manually_matched') then
        pg_catalog.jsonb_build_object('baseStatus','completed','bucket','replied')
      when membership.status = 'enrolled' and enrollment.status in ('pending','active','stopping','paused') then
        pg_catalog.jsonb_build_object('baseStatus','enrolled','bucket','in_sequence')
      when membership.status = 'completed' and enrollment.status in ('replied','completed_no_response','suppressed','stopped') then
        pg_catalog.jsonb_build_object('baseStatus','completed','bucket',case enrollment.status
          when 'replied' then 'replied' when 'completed_no_response' then 'no_response' else 'stopped' end)
      else null end
    ) order by membership.id), '[]'::jsonb) into summaries
  from app.campaign_memberships membership
  left join lateral (
    select candidate.id, candidate.status from app.sequence_enrollments candidate
    where candidate.campaign_membership_id = membership.id
    order by case when candidate.status in ('pending','active','stopping','paused') then 0 else 1 end,
      candidate.created_at desc, candidate.id desc limit 1
  ) enrollment on true
  left join lateral (
    select latest.match_status
    from app.enrollment_conversations binding
    join app.messages message on message.conversation_id = binding.conversation_id
    join app.replies latest on latest.message_id = message.id
    where binding.sequence_enrollment_id = enrollment.id
    order by latest.received_at desc, latest.message_id desc limit 1
  ) reply on true
  where membership.campaign_id = p_campaign_id;

  return document || pg_catalog.jsonb_build_object('summaryMembers', summaries);
end
$function$;

comment on function private.load_member_sending_facets_with_summary(uuid,uuid,uuid,uuid[]) is
  'Active-Member sending facet with complete campaign status refinements and exact-page personal details. Composed in the caller repeatable-read snapshot; older facet doors retain their response shape.';
revoke all on function private.load_member_sending_facets_with_summary(uuid,uuid,uuid,uuid[])
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_member_sending_facets_with_summary(uuid,uuid,uuid,uuid[]) to provena_web;

do $check$
begin
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.load_sending_day_control_candidate_pre_m13(uuid,uuid,text,uuid,uuid,timestamptz)'::regprocedure),
    'operation_value = ''activate'' and control_row.id is null') = 0
    or pg_catalog.to_regprocedure('private.load_member_sending_facets_with_summary(uuid,uuid,uuid,uuid[])') is null then
    raise exception 'Sending window and summary correction is incomplete.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261022191504', '20261021042258', null);

reset search_path;
reset role;
commit;
