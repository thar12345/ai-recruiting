begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-589. A decision the Member confirms from a batch the agent proposed is a
-- version 5 decision context of its own kind: view agent_batch with source
-- agent_proposal. Version 5 only admitted view pack_panel, so this replaces its
-- validator in place and pairs the view with the source both ways. Nothing wrote
-- a version 5 agent_proposal row before this migration, so no stored row can
-- fail the tighter pairing. The dispatcher is unchanged. A new web-only door
-- reads the proposal row's own conversation, turn and tool call, so the executor
-- of a confirmed batch can hold the payload's provenance to the row it belongs
-- to. The existing card load door is not touched: an older web build checks its
-- key set exactly. No table or column changes.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regprocedure('private.review_decision_context_v5_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_valid(jsonb)') is null
    or pg_catalog.to_regclass('app.agent_proposed_actions') is null then
    raise exception 'PRO-589: the agent batch decision context needs the version 5 validator, the dispatcher and the proposed action table.';
  end if;
end
$check$;

create or replace function private.review_decision_context_v5_valid(p_value jsonb)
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
    or p_value ->> 'view' not in ('pack_panel', 'agent_batch')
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

  -- A confirmed agent batch is view agent_batch with source agent_proposal;
  -- a click in the panel is view pack_panel with source member. The two never
  -- cross.
  if (p_value ->> 'view' = 'agent_batch') <> (p_value ->> 'source' = 'agent_proposal')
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
  'PRO-587, widened by PRO-589: the closed shape of a decision context written from the pack side panel of a chat or from a confirmed agent batch: fourteen keys, schemaVersion 5, view pack_panel or agent_batch, conversationId, turnId, toolCallId, promptVersionId, cardOrdinal not above cardsShown, band match or near_miss, dwellMs and dialogOpenMs null or 0 to 86400000, firstReasonCode null or lower-case letters and underscores, and source with proposedActionId, which is a uuid exactly when source is agent_proposal. The view is agent_batch exactly when the source is agent_proposal. It never admits a table, cards, focus or chat view.';

revoke all privileges on function private.review_decision_context_v5_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;


-- ---------------------------------------------------------------------------
-- The origin door: where a proposal row was written
-- ---------------------------------------------------------------------------

-- A separate door, because the card's load door returns a key set that a web
-- build still serving during a release or after a rollback checks exactly.
create function private.load_agent_proposed_action_origin(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_proposal_id uuid
)
returns table (outcome text, origin_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  proposal_record app.agent_proposed_actions%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  if p_proposal_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  -- Owner only: the origin is read to confirm a proposal, and only the owner
  -- can. A reader of a link chat gets nothing, not even that it exists.
  select proposal_row.* into proposal_record
  from app.agent_proposed_actions as proposal_row
  join app.agent_conversations as conversation_row
    on conversation_row.id = proposal_row.conversation_id
  where proposal_row.id = p_proposal_id
    and conversation_row.owner_member_id = p_actor_member_id;
  if proposal_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'conversationId', proposal_record.conversation_id,
    'toolCallId', proposal_record.tool_call_id,
    'turnId', proposal_record.turn_id);
end
$function$;

comment on function private.load_agent_proposed_action_origin(uuid, uuid, uuid) is
  'PRO-589. The conversation, turn and tool call a proposal row was written under, so the executor of a confirmed batch can hold the payload''s provenance to the row it belongs to. A separate door from the card''s load door, whose key set an older web build checks exactly. Owner only: another Member, a link chat''s reader included, gets not_found. Never returns the payload or display. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';

revoke all privileges on function private.load_agent_proposed_action_origin(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_proposed_action_origin(uuid, uuid, uuid)
to provena_web;

do $check$
declare
  v_base jsonb := pg_catalog.jsonb_build_object(
    'schemaVersion', 5,
    'view', 'agent_batch',
    'conversationId', '00000000-0000-4000-8000-000000000001',
    'turnId', '00000000-0000-4000-8000-000000000002',
    'toolCallId', '00000000-0000-4000-8000-000000000003',
    'cardOrdinal', 1,
    'cardsShown', 1,
    'band', 'near_miss',
    'promptVersionId', '00000000-0000-4000-8000-000000000004',
    'dwellMs', null,
    'dialogOpenMs', null,
    'firstReasonCode', 'too_senior',
    'source', 'agent_proposal',
    'proposedActionId', '00000000-0000-4000-8000-000000000005');
begin
  if pg_catalog.to_regprocedure('private.load_agent_proposed_action_origin(uuid,uuid,uuid)') is null
    or not private.review_decision_context_valid(v_base)
    or private.review_decision_context_valid(v_base || '{"view":"pack_panel"}'::jsonb)
    or private.review_decision_context_valid(v_base || '{"source":"member","proposedActionId":null}'::jsonb)
    or not private.review_decision_context_valid(v_base || '{"view":"pack_panel","source":"member","proposedActionId":null}'::jsonb) then
    raise exception 'PRO-589: the agent batch decision context is not paired with its source.';
  end if;
end
$check$;

-- Compatible with the previous web build: the validator only narrows what version
-- 5 admits and nothing wrote an agent batch row before this revision; the origin
-- door is new and an older build never calls it, and the card's load door is
-- untouched. The new web build calls the origin door and writes the agent batch
-- view, so the web minimum moves to this revision. The worker minimum and the
-- ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261116100900', '20261101021046', null);

reset search_path;
reset role;

commit;
