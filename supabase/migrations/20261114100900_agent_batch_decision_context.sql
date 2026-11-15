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
-- fail the tighter pairing. The dispatcher is unchanged. The card's load door
-- also returns the proposal row's own turn and tool call, so the executor of a
-- confirmed batch can hold the payload's provenance to the row it belongs to.
-- No table, column or grant changes.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regprocedure('private.review_decision_context_v5_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.load_agent_proposed_action(uuid,uuid,uuid)') is null then
    raise exception 'PRO-589: the agent batch decision context needs the version 5 validator, the dispatcher and the proposal load door.';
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
-- The proposal load door also returns the row's turn and tool call
-- ---------------------------------------------------------------------------

-- Patched from the live definition, so every other line stays exactly as it is.
-- The two ids are the ones the proposal row was written under, which the
-- executor of a confirmed batch compares with the ones the payload names. The
-- door still never returns the payload or the display.
do $patch$
declare
  v_definition text;
  v_marker constant text := $m$'conversationId', proposal_record.conversation_id,$m$;
  v_replacement constant text := $r$'conversationId', proposal_record.conversation_id,
    'turnId', proposal_record.turn_id,
    'toolCallId', proposal_record.tool_call_id,$r$;
  v_count integer;
begin
  v_definition := pg_catalog.pg_get_functiondef(
    'private.load_agent_proposed_action(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  v_count := (pg_catalog.length(v_definition)
    - pg_catalog.length(pg_catalog.replace(v_definition, v_marker, '')))
    / pg_catalog.length(v_marker);
  if v_count <> 1 then
    raise exception 'PRO-589: the proposal load door has % conversationId lines, expected one.', v_count;
  end if;
  execute pg_catalog.replace(v_definition, v_marker, v_replacement);
end
$patch$;

comment on function private.load_agent_proposed_action(uuid, uuid, uuid) is
  'PRO-576, PRO-589. The card''s live state: status, expiry with the database clock, the payload hash to confirm against, item keys, excluded keys, how it ended, whether the caller can confirm, and the conversation, turn and tool call the proposal row was written under. Ends a pending proposal past its time. The owner reads it, and so does any active Member when the conversation is link, without being able to confirm; otherwise not_found. Never returns the payload or display. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';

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
  if pg_catalog.pg_get_functiondef(
      'private.load_agent_proposed_action(uuid,uuid,uuid)'::pg_catalog.regprocedure)
      not like '%''turnId'', proposal_record.turn_id%'
    or not private.review_decision_context_valid(v_base)
    or private.review_decision_context_valid(v_base || '{"view":"pack_panel"}'::jsonb)
    or private.review_decision_context_valid(v_base || '{"source":"member","proposedActionId":null}'::jsonb)
    or not private.review_decision_context_valid(v_base || '{"view":"pack_panel","source":"member","proposedActionId":null}'::jsonb) then
    raise exception 'PRO-589: the agent batch decision context is not paired with its source.';
  end if;
end
$check$;

-- Additive: the validator only narrows what version 5 admits, and the web build
-- is what writes the agent batch view, so the web minimum moves to this
-- revision. The worker minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261114100900', '20261101021046', null);

reset search_path;
reset role;

commit;
