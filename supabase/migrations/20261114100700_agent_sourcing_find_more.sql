begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-588. Find more and revising a search from the Member's decisions, in an
-- agent chat. Two web-only reads and one widened name check, and no table:
-- which thread of the chat holds the Role's search and which brief row its
-- current version was compiled from, and the reasons the Member gave for the
-- rejections of a search and the searches it continued, as counts only.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.agent_conversations') is null
    or pg_catalog.to_regclass('app.agent_sourcing_briefs') is null
    or pg_catalog.to_regclass('app.strategies') is null
    or pg_catalog.to_regclass('app.strategy_versions') is null
    or pg_catalog.to_regclass('app.sourcing_runs') is null
    or pg_catalog.to_regclass('app.sourcing_run_results') is null
    or pg_catalog.to_regclass('app.review_actions') is null
    or pg_catalog.to_regclass('app.feedback_events') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as column_row
      where column_row.attrelid = 'app.strategies'::pg_catalog.regclass
        and column_row.attname = 'agent_conversation_id'
        and not column_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as column_row
      where column_row.attrelid = 'app.strategy_versions'::pg_catalog.regclass
        and column_row.attname = 'agent_sourcing_brief_id'
        and not column_row.attisdropped)
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regprocedure('private.settle_agent_proposed_action(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)') is null
  then
    raise exception 'PRO-588: Find more needs the agent search threads, the brief link on a version, the run and review tables and the settle door.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- The thread of this chat that holds the Role's search, and the brief row its
-- current version was compiled from. Find more is only for the search the brief
-- still describes, so the caller compares that brief id with the newest one.
-- ---------------------------------------------------------------------------

create function private.load_agent_sourcing_thread(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  current_version_id uuid,
  current_version_brief_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  conversation_record app.agent_conversations%rowtype;
  thread_id uuid;
  thread_version_id uuid;
  thread_brief_id uuid;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_conversation_id is null or p_role_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id;
  if conversation_record.id is null
    or conversation_record.role_id is distinct from p_role_id
  then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and role_row.company_id = conversation_record.company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'role_not_found'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  select thread_row.id, thread_row.current_version_id,
    version_row.agent_sourcing_brief_id
  into thread_id, thread_version_id, thread_brief_id
  from app.strategies as thread_row
  left join app.strategy_versions as version_row
    on version_row.id = thread_row.current_version_id
    and version_row.strategy_id = thread_row.id
  where thread_row.agent_conversation_id = p_conversation_id
    and thread_row.role_id = p_role_id
    and thread_row.archived_at is null;
  if thread_id is null then
    return query select 'no_thread'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  return query select 'loaded'::text, thread_id, thread_version_id, thread_brief_id;
end
$function$;

comment on function private.load_agent_sourcing_thread(uuid, uuid, uuid, uuid) is
  'PRO-588. The one open thread of this agent chat for the Role in its focus (strategies.agent_conversation_id): strategy_id, current_version_id and current_version_brief_id, the brief row that version was compiled from (null for a version written any other way). Outcomes: loaded, no_thread, actor_forbidden (active-Member-pair checked), not_found (not the owner, or a Role other than the one in focus), role_not_found (also an inactive or archived Company), invalid_request. Web only.';

revoke all privileges on function private.load_agent_sourcing_thread(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_sourcing_thread(uuid, uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- What the Member decided in a search's pack and the packs it continued, and
-- why. A Find more run starts a lineage's next pack and carries the earlier
-- rows without a review action of their own, so every decision is counted once
-- by joining the review action to the lineage's result rows. A decision the
-- agent proposed for several candidates and the Member confirmed carries
-- decision context view 'agent_batch'; it counts in full but apart, so one
-- confirmation does not read as many separate judgements. Custom wording and
-- notes are Member-written text about a candidate and are never returned: only
-- the standard codes, the Role Brain item a reason cites (its own text, cut to
-- 200 characters) and a count for everything else.
-- ---------------------------------------------------------------------------

create function private.load_agent_sourcing_feedback(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_role_id uuid,
  p_run_id uuid
)
returns table (
  outcome text,
  feedback_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  conversation_record app.agent_conversations%rowtype;
  thread_id uuid;
  pack_id uuid;
  lineage_root_id uuid;
  lineage_run_count integer;
  decided_json jsonb;
  standard_json jsonb;
  brain_json jsonb;
  custom_json jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_conversation_id is null or p_role_id is null
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id;
  if conversation_record.id is null
    or conversation_record.role_id is distinct from p_role_id
  then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and role_row.company_id = conversation_record.company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select thread_row.id into thread_id
  from app.strategies as thread_row
  where thread_row.agent_conversation_id = p_conversation_id
    and thread_row.role_id = p_role_id
    and thread_row.archived_at is null;
  if thread_id is null then
    return query select 'no_search'::text, null::jsonb;
    return;
  end if;

  -- The pack: the one asked for, or the thread's newest search run.
  select run_row.id, coalesce(run_row.lineage_root_run_id, run_row.id)
  into pack_id, lineage_root_id
  from app.sourcing_runs as run_row
  where run_row.strategy_id = thread_id
    and run_row.role_id = p_role_id
    and private.is_search_run_source(run_row.source)
    and run_row.status <> 'cancelled'::app.run_status
    and (p_run_id is null or run_row.id = p_run_id)
  order by run_row.run_number desc
  limit 1;
  if pack_id is null then
    return query select case when p_run_id is null then 'no_search' else 'run_not_found' end::text,
      null::jsonb;
    return;
  end if;

  select pg_catalog.count(*)::integer into lineage_run_count
  from app.sourcing_runs as run_row
  where run_row.strategy_id = thread_id
    and run_row.role_id = p_role_id
    and private.is_search_run_source(run_row.source)
    and run_row.status <> 'cancelled'::app.run_status
    and coalesce(run_row.lineage_root_run_id, run_row.id) = lineage_root_id;

  with decisions as (
    select action_row.action::text as action,
      (action_row.decision_context_json ->> 'view') is not distinct from 'agent_batch' as agent_batch,
      feedback_row.structured_feedback_json ->> 'sourceKind' as source_kind,
      feedback_row.reason_code,
      case when feedback_row.structured_feedback_json ->> 'sourceItemId'
          ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (feedback_row.structured_feedback_json ->> 'sourceItemId')::uuid end as item_id,
      pg_catalog.left(feedback_row.structured_feedback_json ->> 'sourceText', 200) as item_text
    from app.review_actions as action_row
    join app.sourcing_run_results as result_row
      on result_row.id = action_row.sourcing_run_result_id
    join app.sourcing_runs as run_row on run_row.id = result_row.sourcing_run_id
    left join app.feedback_events as feedback_row
      on feedback_row.id = action_row.feedback_event_id
      and feedback_row.kind = 'cpl_rejection'::app.feedback_kind
    where action_row.action in ('approve'::app.review_action, 'reject'::app.review_action)
      and run_row.strategy_id = thread_id
      and run_row.role_id = p_role_id
      and result_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status <> 'cancelled'::app.run_status
      and coalesce(run_row.lineage_root_run_id, run_row.id) = lineage_root_id
  )
  select
    (select pg_catalog.jsonb_build_object(
      'approved', pg_catalog.jsonb_build_object(
        'agentBatch', pg_catalog.count(*) filter (where decision.action = 'approve' and decision.agent_batch),
        'oneByOne', pg_catalog.count(*) filter (where decision.action = 'approve' and not decision.agent_batch)),
      'rejected', pg_catalog.jsonb_build_object(
        'agentBatch', pg_catalog.count(*) filter (where decision.action = 'reject' and decision.agent_batch),
        'oneByOne', pg_catalog.count(*) filter (where decision.action = 'reject' and not decision.agent_batch)))
     from decisions as decision),
    (select pg_catalog.jsonb_build_object(
      'agentBatch', pg_catalog.count(*) filter (
        where decision.action = 'reject' and decision.source_kind = 'custom' and decision.agent_batch),
      'oneByOne', pg_catalog.count(*) filter (
        where decision.action = 'reject' and decision.source_kind = 'custom' and not decision.agent_batch))
     from decisions as decision),
    (select coalesce(pg_catalog.jsonb_agg(reason_row.reason_json
        order by reason_row.total desc, reason_row.code), '[]'::jsonb)
     from (
       select decision.reason_code as code,
         pg_catalog.count(*) as total,
         pg_catalog.jsonb_build_object(
           'code', decision.reason_code,
           'counts', pg_catalog.jsonb_build_object(
             'agentBatch', pg_catalog.count(*) filter (where decision.agent_batch),
             'oneByOne', pg_catalog.count(*) filter (where not decision.agent_batch))) as reason_json
       from decisions as decision
       where decision.action = 'reject'
         and decision.source_kind = 'standard'
         and decision.reason_code in ('too_senior', 'too_junior', 'wrong_industry',
           'tenure_too_long', 'already_done_exact_role')
       group by decision.reason_code
       order by pg_catalog.count(*) desc, decision.reason_code
       limit 5
     ) as reason_row),
    (select coalesce(pg_catalog.jsonb_agg(reason_row.reason_json
        order by reason_row.total desc, reason_row.item_id), '[]'::jsonb)
     from (
       select decision.item_id,
         pg_catalog.count(*) as total,
         pg_catalog.jsonb_build_object(
           'itemId', decision.item_id,
           'text', pg_catalog.max(decision.item_text),
           'counts', pg_catalog.jsonb_build_object(
             'agentBatch', pg_catalog.count(*) filter (where decision.agent_batch),
             'oneByOne', pg_catalog.count(*) filter (where not decision.agent_batch))) as reason_json
       from decisions as decision
       where decision.action = 'reject'
         and decision.source_kind = 'brain'
         and decision.item_id is not null
         and pg_catalog.btrim(coalesce(decision.item_text, '')) <> ''
       group by decision.item_id
       order by pg_catalog.count(*) desc, decision.item_id
       limit 10
     ) as reason_row)
  into decided_json, custom_json, standard_json, brain_json;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'brainReasons', brain_json,
    'customCounts', custom_json,
    'decided', decided_json,
    'packId', pack_id,
    'runCount', lineage_run_count,
    'standardReasons', standard_json);
end
$function$;

comment on function private.load_agent_sourcing_feedback(uuid, uuid, uuid, uuid, uuid) is
  'PRO-588. The decisions the Member made on the search of this agent chat for the Role in its focus and the searches it continued (the lineage of the given run, or of the thread''s newest non-cancelled search run), as counts: packId, runCount, decided {approved, rejected}, standardReasons (at most 5 of the standard codes), brainReasons (at most 10 Role Brain items a rejection cited, with the item''s own text cut to 200 characters) and customCounts. Every count is split into oneByOne and agentBatch (a decision confirmed from an agent proposal, decision context view agent_batch); both count in full. Each decision counts once: a continuation carries earlier rows without a review action of their own. Custom wording and notes, person ids and candidacy ids are never returned. Outcomes: loaded, no_search (no thread or no search run yet), run_not_found (a run of another thread, a cancelled run or an import), actor_forbidden (active-Member-pair checked), not_found (not the owner, or a Role other than the one in focus), role_not_found (also an inactive or archived Company), invalid_request. Web only.';

revoke all privileges on function private.load_agent_sourcing_feedback(uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_sourcing_feedback(uuid, uuid, uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- The live status card follows Find more too. The settle door opens a watch on
-- the run of an executed search by the tool's name; a continuation is a new run,
-- so it gets its own watch.
-- ---------------------------------------------------------------------------

do $patch_settle$
declare
  definition text;
  marker constant text := $marker$    and proposal_record.tool_name in ('sourcing_run_search', 'sourcing_propose_search')$marker$;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'Unexpected definition of settle_agent_proposed_action: found % occurrences of the watch marker.',
      occurrences;
  end if;
  execute pg_catalog.replace(
    definition,
    marker,
    $replacement$    and proposal_record.tool_name in ('sourcing_run_search', 'sourcing_propose_search', 'sourcing_find_more')$replacement$
  );
end
$patch_settle$;

comment on function private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid) is
  'PRO-576, PRO-579, PRO-580, PRO-586, PRO-588. Records how a confirmed proposal ended (executed, partially_executed, failed or stale), fenced on the confirming status and the click''s key so a click that lost the proposal to a takeover cannot overwrite it. Audits ids and tokens only, stamped with the proposal, and adds a token-only system note to the conversation. An executed sourcing_propose_search or sourcing_find_more (or a sourcing_run_search stored before them) whose result names a search run of the proposal''s Role also opens a watch on that run, in its current state, under a share lock on the run; any other result opens none and still settles. Outcomes: settled, stale (the fence was lost), invalid_request, not_found, actor_forbidden. Web only; no tool or route reaches it.';

revoke all privileges on function
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.load_agent_sourcing_thread(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.pg_get_functiondef(
      'private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)'::pg_catalog.regprocedure
    ) not like '%''sourcing_find_more''%'
  then
    raise exception 'PRO-588: the Find more objects are incomplete.';
  end if;
end
$check$;

-- Additive: two read doors nothing called and a widened name check. The web
-- build calls the doors, so the web minimum moves to this revision. The worker
-- minimum and the ledger floor stay put: a worker never calls either door.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261114100700', '20261101021046', null);

reset search_path;
reset role;

commit;
