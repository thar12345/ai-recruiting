begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-587. Reviewing a pack in the chat's side panel. Two additions and no
-- table: decision context version 5, the closed shape a decision made in the
-- panel records, and one web-only read of which of a pack's candidates are
-- suppressed, which the review facets door cannot say for a decided candidate.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regprocedure('private.review_decision_context_v4_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.agent_suppressed_person_ids(uuid,uuid[])') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regclass('app.sourcing_run_results') is null
    or pg_catalog.to_regclass('app.company_suppressions') is null then
    raise exception 'PRO-587: the pack panel needs the decision context validators, the suppression helper and the sourcing run tables.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Decision context version 5: a decision made in the pack side panel. It is
-- version 4 with view pack_panel and the two ids version 4 cannot hold, the
-- conversation and the tool call whose card opened the panel (a
-- sourcing_get_pack or sourcing_list_packs call, or the proposal whose job
-- watch is the run). The turn is the agent turn that made that call. This
-- validator checks shape only; the web action confirms the call, the turn and
-- the pack against the chat's own record before it writes.
-- ---------------------------------------------------------------------------

create function private.review_decision_context_v5_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object'
    or not (p_value ?& array[
      'schemaVersion', 'view', 'conversationId', 'turnId', 'toolCallId',
      'cardOrdinal', 'cardsShown', 'band', 'promptVersionId', 'dwellMs',
      'dialogOpenMs', 'firstReasonCode', 'source', 'proposedActionId'])
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value)) <> 14
    or pg_catalog.jsonb_typeof(p_value -> 'schemaVersion') <> 'number'
    or p_value ->> 'schemaVersion' <> '5'
    or pg_catalog.jsonb_typeof(p_value -> 'view') <> 'string'
    or p_value ->> 'view' <> 'pack_panel'
    or pg_catalog.jsonb_typeof(p_value -> 'conversationId') <> 'string'
    or p_value ->> 'conversationId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.jsonb_typeof(p_value -> 'turnId') <> 'string'
    or p_value ->> 'turnId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.jsonb_typeof(p_value -> 'toolCallId') <> 'string'
    or p_value ->> 'toolCallId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.jsonb_typeof(p_value -> 'promptVersionId') <> 'string'
    or p_value ->> 'promptVersionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.jsonb_typeof(p_value -> 'cardOrdinal') <> 'number'
    or p_value ->> 'cardOrdinal' !~ '^[1-9][0-9]{0,8}$'
    or pg_catalog.jsonb_typeof(p_value -> 'cardsShown') <> 'number'
    or p_value ->> 'cardsShown' !~ '^[1-9][0-9]{0,8}$'
    or (p_value ->> 'cardsShown')::integer < (p_value ->> 'cardOrdinal')::integer
    or pg_catalog.jsonb_typeof(p_value -> 'band') <> 'string'
    or p_value ->> 'band' not in ('match', 'near_miss')
    or pg_catalog.jsonb_typeof(p_value -> 'source') <> 'string'
    or p_value ->> 'source' not in ('member', 'agent_proposal')
  then return false; end if;

  -- The proposal is named exactly when the Member confirmed one.
  if p_value ->> 'source' = 'agent_proposal' then
    if pg_catalog.jsonb_typeof(p_value -> 'proposedActionId') <> 'string'
      or p_value ->> 'proposedActionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'proposedActionId') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dwellMs') = 'number' then
    if p_value ->> 'dwellMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dwellMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dwellMs') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dialogOpenMs') = 'number' then
    if p_value ->> 'dialogOpenMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dialogOpenMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dialogOpenMs') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'firstReasonCode') = 'string' then
    if p_value ->> 'firstReasonCode' !~ '^[a-z_]{1,64}$' then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'firstReasonCode') <> 'null' then
    return false;
  end if;

  return true;
exception when data_exception then return false;
end
$function$;

comment on function private.review_decision_context_v5_valid(jsonb) is
  'PRO-587: the closed shape of a decision context written from the pack side panel of a chat: fourteen keys, schemaVersion 5, view pack_panel, conversationId, turnId (the agent turn that made the tool call whose card opened the panel), toolCallId (that tool call), promptVersionId, cardOrdinal not above cardsShown, band match or near_miss, dwellMs and dialogOpenMs null or 0 to 86400000, firstReasonCode null or lower-case letters and underscores, and source with proposedActionId, which is a uuid exactly when source is agent_proposal. It never admits a table, cards, focus or chat view.';

revoke all privileges on function private.review_decision_context_v5_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create or replace function private.review_decision_context_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object' then false
    when p_value -> 'schemaVersion' = '1'::pg_catalog.jsonb
      then private.review_decision_context_v1_valid(p_value)
    when p_value -> 'schemaVersion' = '2'::pg_catalog.jsonb
      then private.review_decision_context_v2_valid(p_value)
    when p_value -> 'schemaVersion' = '3'::pg_catalog.jsonb
      then private.review_decision_context_v3_valid(p_value)
    when p_value -> 'schemaVersion' = '4'::pg_catalog.jsonb
      then private.review_decision_context_v4_valid(p_value)
    when p_value -> 'schemaVersion' = '5'::pg_catalog.jsonb
      then private.review_decision_context_v5_valid(p_value)
    else false
  end;
$function$;

-- ---------------------------------------------------------------------------
-- Which of a pack's candidates are suppressed
-- ---------------------------------------------------------------------------

-- The review facets door reports suppression only for a candidate nobody has
-- decided, because an earlier refusal reason wins for a decided one. The panel
-- must label an approved candidate whose person was suppressed afterwards, and
-- must not offer outreach for them, so it reads suppression itself: for the
-- results it shows, and across the run's approved results for the count that
-- feeds the outreach suggestion.
create function private.load_agent_pack_suppression(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[]
)
returns table (
  outcome text,
  suppressed_result_ids uuid[],
  approved_count integer,
  approved_suppressed_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_company_id uuid;
  suppressed_person_ids uuid[];
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_run_id is null or p_result_ids is null
    or pg_catalog.cardinality(p_result_ids) > 100
    or pg_catalog.array_position(p_result_ids, null::uuid) is not null
  then
    return query select 'invalid_request'::text, null::uuid[], null::integer,
      null::integer;
    return;
  end if;

  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid[], null::integer,
      null::integer;
    return;
  end if;

  select role_row.company_id into role_company_id
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;
  if not found then
    return query select 'role_not_found'::text, null::uuid[], null::integer,
      null::integer;
    return;
  end if;

  if not exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.id = p_run_id
      and run_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status <> 'cancelled'::app.run_status
  ) then
    return query select 'run_not_found'::text, null::uuid[], null::integer,
      null::integer;
    return;
  end if;

  -- One suppression pass over the shown results and the approved ones.
  suppressed_person_ids := private.agent_suppressed_person_ids(
    role_company_id,
    array(
      select distinct result_row.person_id
      from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = p_run_id
        and result_row.role_id = p_role_id
        and (result_row.id = any (p_result_ids)
          or result_row.review_disposition = 'approved')));

  return query
  select 'loaded'::text,
    coalesce(
      pg_catalog.array_agg(result_row.id order by result_row.id)
        filter (where result_row.id = any (p_result_ids)
          and result_row.person_id = any (suppressed_person_ids)),
      '{}'::uuid[]),
    (pg_catalog.count(*) filter (
      where result_row.review_disposition = 'approved'))::integer,
    (pg_catalog.count(*) filter (
      where result_row.review_disposition = 'approved'
        and result_row.person_id = any (suppressed_person_ids)))::integer
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = p_run_id
    and result_row.role_id = p_role_id;
end
$function$;

revoke all privileges on function private.load_agent_pack_suppression(uuid, uuid, uuid, uuid, uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_pack_suppression(uuid, uuid, uuid, uuid, uuid[])
to provena_web;

comment on function private.load_agent_pack_suppression(uuid, uuid, uuid, uuid, uuid[]) is
  'PRO-587. For a search run of the Role and up to 100 of its results: suppressed_result_ids (the given results whose person is suppressed right now in the Role''s Company, by person or by a LinkedIn or email identifier), approved_count (the run''s approved results) and approved_suppressed_count (the approved results whose person is suppressed). A result id of another run or Role is never reported. Decided results are read too, which the review facets door does not do. Outcomes: loaded, actor_forbidden, role_not_found (also an archived Company), run_not_found (also a cancelled run or an import), invalid_request (more than 100 ids or a null id). Active-Member-pair checked. Web only.';

-- ---------------------------------------------------------------------------
-- Self-check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regprocedure('private.review_decision_context_v5_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.load_agent_pack_suppression(uuid,uuid,uuid,uuid,uuid[])') is null
    or not private.review_decision_context_valid(pg_catalog.jsonb_build_object(
      'schemaVersion', 5,
      'view', 'pack_panel',
      'conversationId', '00000000-0000-4000-8000-000000000001',
      'turnId', '00000000-0000-4000-8000-000000000002',
      'toolCallId', '00000000-0000-4000-8000-000000000003',
      'cardOrdinal', 1,
      'cardsShown', 1,
      'band', 'match',
      'promptVersionId', '00000000-0000-4000-8000-000000000004',
      'dwellMs', null,
      'dialogOpenMs', null,
      'firstReasonCode', null,
      'source', 'member',
      'proposedActionId', null)) then
    raise exception 'PRO-587: the pack panel objects are incomplete.';
  end if;
end
$check$;

-- Additive: a validator and a dispatcher branch nothing wrote before, and a
-- read door nothing called. The web build is what writes version 5 and calls
-- the door, so the web minimum moves to this revision. The worker minimum and
-- the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261116100600', '20261101021046', null);

reset search_path;
reset role;

commit;
