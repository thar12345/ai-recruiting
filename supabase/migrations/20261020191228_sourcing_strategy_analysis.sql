begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-467: an optional AI analysis of a sourcing strategy before approval.
--
-- An analysis is a sourcing chat turn of kind 'analysis'. It reuses the turn
-- as its job, claim, lease and estimate carrier, so the persisted-intent,
-- one-turn-per-thread, fenced-claim and identifiers-only-outbox rules are not
-- re-implemented, but it is not part of the conversation: it carries no words
-- of the Member's, is never offered to a later chat turn as history, and does
-- not make a pending question bundle stale. It assesses the thread's current
-- version and never changes it: it completes with no spec and no question
-- bundle, appends no version, and leaves current_version_id,
-- latest_approved_version_id and lock_version alone, so it can neither
-- withdraw nor grant an approval.
--
-- What it produces is a verdict (analysis_json) and up to five suggestions,
-- each a change expressed as data (app.sourcing_strategy_analysis_suggestions)
-- that the Member applies one at a time through
-- apply_sourcing_analysis_suggestion, which saves it as an ordinary
-- human_edit version through the same door a manual edit uses. Nothing is
-- applied by the analysis itself.
--
-- It may carry the estimate of its unchanged base (the 100-person sample), the
-- one case where a null-spec turn persists an estimate. That estimate counts
-- as the base version having been estimated, through the same predicate a
-- message turn's estimate uses, so a later turn does not pay for it again.
--
-- The read door the Sourcing tab uses gains a key on every turn object and the
-- claim gains columns the previous worker did not read, so the runtime floor
-- moves to this revision. The analysis prompt row is seeded by the next
-- migration.
-- ---------------------------------------------------------------------------

alter table app.sourcing_chat_turns
  add column kind text not null default 'message',
  add column analysis_json jsonb,
  add constraint sourcing_chat_turns_kind_check check (
    kind in ('message', 'analysis')
  ),
  add constraint sourcing_chat_turns_analysis_check check (
    kind = 'message'
    or (
      answers_json is null
      and questions_json is null
      and preview_json is null
      and result_version_id is null
    )
  ),
  add constraint sourcing_chat_turns_analysis_json_check check (
    analysis_json is null
    or (
      kind = 'analysis'
      and pg_catalog.jsonb_typeof(analysis_json) = 'object'
    )
  );

comment on column app.sourcing_chat_turns.kind is
  'PRO-467. message is a Member message (or an answer to a question bundle) that may append a version. analysis assesses the thread''s current version and never appends one: no answers, no questions, no preview and no result version. member_message holds a fixed server-authored sentence for an analysis, not the Member''s words, and an analysis is never shown in the chat transcript.';
comment on column app.sourcing_chat_turns.analysis_json is
  'PRO-467. The completed analysis''s verdict, summary and code-computed facts. Null for a message turn and for an analysis that has not succeeded. Its suggestions are rows of app.sourcing_strategy_analysis_suggestions.';

create table app.sourcing_strategy_analysis_suggestions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  turn_id uuid not null,
  strategy_id uuid not null,
  role_id uuid not null,
  ordinal integer not null,
  kind text not null,
  title text not null,
  why text not null,
  impact text not null,
  change_json jsonb not null,
  grounded_json jsonb not null default '[]'::jsonb,
  status text not null default 'pending',
  applied_version_id uuid,
  applied_at timestamptz,
  dismissed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_strategy_analysis_suggestions_pkey primary key (id),
  constraint sourcing_strategy_analysis_suggestions_turn_ordinal_key
    unique (turn_id, ordinal),
  constraint sourcing_strategy_analysis_suggestions_turn_fkey
    foreign key (turn_id) references app.sourcing_chat_turns (id)
    on delete restrict,
  constraint sourcing_strategy_analysis_suggestions_strategy_fkey
    foreign key (strategy_id) references app.strategies (id)
    on delete restrict,
  constraint sourcing_strategy_analysis_suggestions_role_fkey
    foreign key (role_id) references app.roles (id)
    on delete restrict,
  constraint sourcing_strategy_analysis_suggestions_applied_version_fkey
    foreign key (applied_version_id, strategy_id)
    references app.strategy_versions (id, strategy_id)
    on delete restrict,
  constraint sourcing_strategy_analysis_suggestions_ordinal_check
    check (ordinal between 1 and 5),
  constraint sourcing_strategy_analysis_suggestions_kind_check check (
    kind in (
      'add_requirement', 'remove_requirement', 'change_pool_filter',
      'add_preference', 'remove_preference'
    )
  ),
  constraint sourcing_strategy_analysis_suggestions_title_check
    check (pg_catalog.length(pg_catalog.btrim(title)) between 1 and 120),
  constraint sourcing_strategy_analysis_suggestions_why_check
    check (pg_catalog.length(pg_catalog.btrim(why)) between 1 and 500),
  constraint sourcing_strategy_analysis_suggestions_impact_check
    check (impact in ('narrows', 'widens', 'order_only')),
  constraint sourcing_strategy_analysis_suggestions_change_check check (
    pg_catalog.jsonb_typeof(change_json) = 'object'
    and pg_catalog.jsonb_typeof(grounded_json) = 'array'
  ),
  constraint sourcing_strategy_analysis_suggestions_status_check
    check (status in ('pending', 'applied', 'dismissed')),
  constraint sourcing_strategy_analysis_suggestions_applied_check check (
    (
      status = 'applied'
      and applied_version_id is not null
      and applied_at is not null
    )
    or (
      status <> 'applied'
      and applied_version_id is null
      and applied_at is null
    )
  ),
  constraint sourcing_strategy_analysis_suggestions_dismissed_check
    check ((status = 'dismissed') = (dismissed_at is not null))
);

comment on table app.sourcing_strategy_analysis_suggestions is
  'PRO-467. One suggested change from a completed strategy analysis, expressed as data (change_json) that is applied onto whichever version is current when the Member presses Apply, never as a replacement spec. Written once with its turn by complete_sourcing_chat_turn; afterwards only apply_sourcing_analysis_suggestion (pending to applied, once) and set_sourcing_analysis_suggestion_status (pending and dismissed, both ways) change status. The change holds strategy criteria only, no candidate data.';
comment on column app.sourcing_strategy_analysis_suggestions.grounded_json is
  'The provider companies the analysis turn resolved, as company id and name pairs, so an Apply can ground the company ids a change carries without another lookup.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array['sourcing_strategy_analysis_suggestions'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- The analysis payload a completion carries is re-checked here rather than
-- trusted from the worker, exactly like preview_json and the web sources.
-- ---------------------------------------------------------------------------

create function private.sourcing_analysis_payload_is_valid(p_analysis jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  suggestion_row record;
begin
  if p_analysis is null
    or pg_catalog.jsonb_typeof(p_analysis) <> 'object'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_analysis)) <> 4
    or not (p_analysis ?& array['verdict', 'summary', 'facts', 'suggestions'])
  then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_analysis -> 'verdict') <> 'string'
    or (p_analysis ->> 'verdict') not in ('too_broad', 'too_niche', 'about_right')
    or pg_catalog.jsonb_typeof(p_analysis -> 'summary') <> 'string'
    or pg_catalog.length(pg_catalog.btrim(p_analysis ->> 'summary')) not between 1 and 1200
    or pg_catalog.jsonb_typeof(p_analysis -> 'facts') <> 'object'
    or pg_catalog.octet_length(pg_catalog.convert_to((p_analysis -> 'facts')::text, 'UTF8')) > 2000
    or pg_catalog.jsonb_typeof(p_analysis -> 'suggestions') <> 'array'
    or pg_catalog.jsonb_array_length(p_analysis -> 'suggestions') > 5
  then
    return false;
  end if;

  for suggestion_row in
    select element_row.value, element_row.item_position
    from pg_catalog.jsonb_array_elements(p_analysis -> 'suggestions')
      with ordinality as element_row(value, item_position)
  loop
    if pg_catalog.jsonb_typeof(suggestion_row.value) <> 'object'
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(suggestion_row.value)) <> 7
      or not (suggestion_row.value ?& array[
        'ordinal', 'kind', 'title', 'why', 'impact', 'change', 'grounded'
      ])
      or pg_catalog.jsonb_typeof(suggestion_row.value -> 'ordinal') <> 'number'
      or (suggestion_row.value ->> 'ordinal') <> suggestion_row.item_position::text
      or pg_catalog.jsonb_typeof(suggestion_row.value -> 'kind') <> 'string'
      or (suggestion_row.value ->> 'kind') not in (
        'add_requirement', 'remove_requirement', 'change_pool_filter',
        'add_preference', 'remove_preference'
      )
      or pg_catalog.jsonb_typeof(suggestion_row.value -> 'title') <> 'string'
      or pg_catalog.length(pg_catalog.btrim(suggestion_row.value ->> 'title')) not between 1 and 120
      or pg_catalog.jsonb_typeof(suggestion_row.value -> 'why') <> 'string'
      or pg_catalog.length(pg_catalog.btrim(suggestion_row.value ->> 'why')) not between 1 and 500
      or pg_catalog.jsonb_typeof(suggestion_row.value -> 'impact') <> 'string'
      or (suggestion_row.value ->> 'impact') not in ('narrows', 'widens', 'order_only')
      or pg_catalog.jsonb_typeof(suggestion_row.value -> 'change') <> 'object'
      or pg_catalog.octet_length(pg_catalog.convert_to((suggestion_row.value -> 'change')::text, 'UTF8')) > 20000
      or pg_catalog.jsonb_typeof(suggestion_row.value -> 'grounded') <> 'array'
      or pg_catalog.jsonb_array_length(suggestion_row.value -> 'grounded') > 50
    then
      return false;
    end if;
  end loop;

  return true;
end
$function$;

comment on function private.sourcing_analysis_payload_is_valid(jsonb) is
  'PRO-467. Internal, no runtime grant. Whether a completion''s analysis payload has exactly the stored shape: a verdict, a summary, a facts object and at most five suggestions numbered 1..n, each with exactly its seven keys and bounded text. The application validates the content; this keeps a row the table checks would refuse from becoming a raw constraint violation.';

revoke all privileges on function private.sourcing_analysis_payload_is_valid(jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- request_sourcing_chat_turn: the 10-argument door takes the turn kind and
-- pins the analysis prompt for an analysis; the 9-argument signature stays as
-- a wrapper that requests a message.
-- ---------------------------------------------------------------------------

create function private.request_sourcing_chat_turn(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_message text, p_idempotency_key text, p_correlation_id uuid, p_question_turn_id uuid, p_answers jsonb, p_strategy_id uuid, p_kind text)
 RETURNS TABLE(outcome text, turn_id uuid, job_id uuid, ai_run_id uuid, outbox_event_id uuid, strategy_id uuid, role_id uuid, company_id uuid, was_replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  role_brain_version_id uuid;
  role_brain_checksum text;
  company_brain_version_id uuid;
  company_brain_checksum text;
  request_hash text;
  new_turn_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_ai_run_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  -- S4 (PRO-304): resolving an answer to a previous question bundle.
  question_turn_record app.sourcing_chat_turns%rowtype;
  newest_turn_id uuid;
  question_count integer;
  resolved_answers jsonb;
  composed_message text;
  -- PRO-467: an analysis turn carries no words of the Member's. The stored
  -- message is this server-authored constant, never rendered back to the
  -- Member and never taken from the browser.
  stored_message text;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  if p_role_id is null
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or (p_question_turn_id is null) <> (p_answers is null)
    or p_kind is null
    or p_kind not in ('message', 'analysis')
    or (p_message is not null and pg_catalog.length(p_message) > 4000)
    or (
      p_kind = 'message'
      and p_question_turn_id is null
      and (p_message is null or pg_catalog.btrim(p_message) = '')
    )
    or (
      p_kind = 'analysis'
      and (
        p_question_turn_id is not null
        or (p_message is not null and pg_catalog.btrim(p_message) <> '')
      )
    )
    or (
      p_answers is not null
      and (
        pg_catalog.jsonb_typeof(p_answers) <> 'array'
        or pg_catalog.jsonb_array_length(p_answers) < 1
        or pg_catalog.jsonb_array_length(p_answers) > 3
        or exists (
          select 1
          from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
          where pg_catalog.jsonb_typeof(answer_row.value) <> 'object'
            or (
              select pg_catalog.count(*)
              from pg_catalog.jsonb_object_keys(answer_row.value)
            ) <> 2
            or not (answer_row.value ?& array['questionId', 'optionId'])
        )
      )
    )
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, role_record.company_id,
      false;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  -- PRO-326: a turn belongs to one thread. A caller that cannot name exactly
  -- one (the rolling-compatibility wrappers on a Role with none or several
  -- open threads) is refused rather than guessed for.
  if p_strategy_id is null then
    return query select 'thread_required'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = role_record.id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, strategy_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  -- Re-checked here rather than trusted from the chat's own lock, following
  -- `save_sourcing_strategy_edit`: approval fails closed at the door. The
  -- content checksum travels with the version id so the completed turn's
  -- `ai_run_sources` row records exactly what the agent was asked against.
  select brain_row.current_version_id, version_row.content_checksum
  into role_brain_version_id, role_brain_checksum
  from app.role_brains as brain_row
  join app.role_brain_versions as version_row
    on version_row.id = brain_row.current_version_id
  where brain_row.role_id = role_record.id
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share of brain_row, version_row;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  -- PRO-467: an analysis assesses a saved strategy, so a thread with no
  -- version has nothing to analyze. Versions are only appended, so a current
  -- version seen here cannot disappear before the thread lock below.
  if p_kind = 'analysis' and strategy_record.current_version_id is null then
    return query select 'strategy_empty'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, strategy_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  -- Only a checklist strategy can take a suggestion. A strategy from before
  -- checklists would have every suggestion dropped after a paid model call, so
  -- the request is refused up front.
  if p_kind = 'analysis' and not exists (
    select 1
    from app.strategy_versions as current_version_row
    where current_version_row.id = strategy_record.current_version_id
      and current_version_row.filters_json ->> 'kind' = 'checklist'
  ) then
    return query select 'strategy_not_checklist'::text, null::uuid,
      null::uuid, null::uuid, null::uuid, strategy_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  -- Carried when present; a Company still being researched is not a refusal
  -- here the way it is for campaign copy, because neither this door nor the
  -- agent it feeds requires it before answering.
  select brain_row.current_version_id, version_row.content_checksum
  into company_brain_version_id, company_brain_checksum
  from app.company_brains as brain_row
  join app.company_brain_versions as version_row
    on version_row.id = brain_row.current_version_id
  where brain_row.company_id = company_record.id;

  -- S4 (PRO-304): an answer to a question bundle must name the thread's exact
  -- newest turn, that turn must have actually asked something and succeeded,
  -- and every one of its questions must be answered exactly once with one of
  -- its own options -- checked before the prompt/idempotency doors below,
  -- since a stale or malformed answer is refused the same way regardless of
  -- prompt availability.
  if p_question_turn_id is not null then
    select turn_row.* into question_turn_record
    from app.sourcing_chat_turns as turn_row
    where turn_row.id = p_question_turn_id
      and turn_row.strategy_id = strategy_record.id
    for share;

    -- PRO-467: an analysis is not part of the conversation, so it never makes
    -- a pending question bundle stale.
    select newest_row.id into newest_turn_id
    from app.sourcing_chat_turns as newest_row
    where newest_row.strategy_id = strategy_record.id
      and newest_row.kind = 'message'
    order by newest_row.created_at desc, newest_row.id desc
    limit 1;

    if question_turn_record.id is null
      or question_turn_record.status <> 'succeeded'
      or question_turn_record.questions_json is null
      or newest_turn_id is distinct from question_turn_record.id
    then
      return query select 'question_turn_stale'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
        false;
      return;
    end if;

    question_count := pg_catalog.jsonb_array_length(
      question_turn_record.questions_json
    );

    -- Every answer names a real question; every question is named exactly
    -- once; every named option belongs to its own question.
    if pg_catalog.jsonb_array_length(p_answers) <> question_count
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
        where not exists (
          select 1
          from pg_catalog.jsonb_array_elements(
            question_turn_record.questions_json
          ) as question_row(value)
          where question_row.value ->> 'id' = answer_row.value ->> 'questionId'
        )
      )
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(
          question_turn_record.questions_json
        ) as question_row(value)
        where (
          select pg_catalog.count(*)
          from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
          where answer_row.value ->> 'questionId' = question_row.value ->> 'id'
        ) <> 1
      )
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
        where not exists (
          select 1
          from pg_catalog.jsonb_array_elements(
            question_turn_record.questions_json
          ) as question_row(value),
          pg_catalog.jsonb_array_elements(
            question_row.value -> 'options'
          ) as option_row(value)
          where question_row.value ->> 'id' = answer_row.value ->> 'questionId'
            and option_row.value ->> 'id' = answer_row.value ->> 'optionId'
        )
      )
    then
      return query select 'answers_invalid'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
        false;
      return;
    end if;

    select
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'questionId', question_row.value ->> 'id',
          'prompt', question_row.value ->> 'prompt',
          'optionId', answer_row.value ->> 'optionId',
          'label', option_row.value ->> 'label'
        )
        order by question_row.ordinality
      ),
      pg_catalog.string_agg(
        pg_catalog.format(
          '%s: %s', question_row.value ->> 'prompt', option_row.value ->> 'label'
        ),
        E'\n'
        order by question_row.ordinality
      )
    into resolved_answers, composed_message
    from pg_catalog.jsonb_array_elements(question_turn_record.questions_json)
      with ordinality as question_row(value, ordinality)
    join pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
      on answer_row.value ->> 'questionId' = question_row.value ->> 'id'
    join pg_catalog.jsonb_array_elements(
      question_row.value -> 'options'
    ) as option_row(value)
      on option_row.value ->> 'id' = answer_row.value ->> 'optionId';

    if p_message is null or pg_catalog.btrim(p_message) = '' then
      p_message := composed_message;
    end if;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = case
      when p_kind = 'analysis' then 'sourcing_strategy_analysis'
      else 'sourcing_chat_turn'
    end
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for share;

  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        (
          pg_catalog.jsonb_build_object(
            'roleId', role_record.id,
            'strategyId', strategy_record.id,
            'message', case when p_kind = 'analysis' then null else p_message end,
            'roleBrainVersionId', role_brain_version_id,
            'companyBrainVersionId', company_brain_version_id,
            'promptVersionId', prompt_record.id
          )
          -- A message turn keeps the hash it had before analyses existed, so
          -- a retry that straddles the deploy still replays; only an analysis
          -- adds its kind.
          || case
            when p_kind = 'analysis'
              then pg_catalog.jsonb_build_object('kind', p_kind)
            else '{}'::pg_catalog.jsonb
          end
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing_chat_turn:' || role_record.id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_chat_turn:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query
    select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'aiRunId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      (idempotency_record.response_json ->> 'strategyId')::uuid,
      role_record.id,
      company_record.id,
      true;
    return;
  end if;

  -- The thread's row lock is the one a run request, an edit and an approval
  -- take, so a turn is requested against a settled thread. The archived check
  -- repeats under the lock: an archive that committed while this request
  -- waited has to win.
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
  for update;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, strategy_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  -- One turn per thread at a time. A live claim, or a queued job younger than
  -- one lease horizon, is in flight; an older one is dead-lettered by the
  -- helper so it cannot hold the thread's slot forever.
  if private.recover_sourcing_chat_turn_slot(strategy_record.id) then
    return query select 'turn_in_flight'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, strategy_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json
  ) values (
    new_ai_run_id,
    prompt_record.capability,
    prompt_record.id,
    prompt_record.provider,
    prompt_record.model_default,
    'pending'::app.work_status,
    p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'strategyId', strategy_record.id,
      'roleBrainVersionId', role_brain_version_id,
      'companyBrainVersionId', company_brain_version_id,
      'promptVersionId', prompt_record.id,
      'schemaVersion', case when p_kind = 'analysis' then 1 else 5 end,
      'turnKind', p_kind
    )
  );

  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
  )
  values (
    new_ai_run_id, 0, 'role_brain_version', role_brain_version_id,
    role_brain_checksum, 'role_brain_version'
  );

  if company_brain_version_id is not null then
    insert into app.ai_run_sources (
      ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
    ) values (
      new_ai_run_id, 1, 'company_brain_version', company_brain_version_id,
      company_brain_checksum, 'company_brain_version'
    );
  end if;

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id,
    'respond-sourcing-chat-v1',
    'interactive',
    'sourcing_chat_turn',
    new_turn_id,
    'pending'::app.work_status,
    1,
    p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'turnId', new_turn_id,
      'aiRunId', new_ai_run_id,
      'roleId', role_record.id,
      'companyId', company_record.id
    ),
    p_correlation_id
  );

  stored_message := case
    when p_kind = 'analysis' then 'Analyze the current sourcing strategy.'
    else p_message
  end;

  insert into app.sourcing_chat_turns (
    id, role_id, company_id, strategy_id, member_message, status,
    progress_label, base_version_id, ai_run_id, job_run_id,
    role_brain_version_id, company_brain_version_id, correlation_id,
    created_by_member_id, answers_json, kind
  ) values (
    new_turn_id,
    role_record.id,
    company_record.id,
    strategy_record.id,
    stored_message,
    'pending',
    'queued',
    strategy_record.current_version_id,
    new_ai_run_id,
    new_job_id,
    role_brain_version_id,
    company_brain_version_id,
    p_correlation_id,
    p_actor_member_id,
    resolved_answers,
    p_kind
  );

  -- The first message names a blank thread, once. A renamed thread is never
  -- null again, so a later message cannot overwrite the name. Deliberately no
  -- lock_version bump: no strategy content changed. An analysis never names a
  -- thread, and the analyzed thread has a version, so it is named already.
  if p_kind = 'message' then
    update app.strategies as strategy_row
    set title = private.derive_sourcing_chat_thread_title(p_message),
      updated_at = pg_catalog.transaction_timestamp()
    where strategy_row.id = strategy_record.id
      and strategy_row.title is null;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id,
    'sourcing_chat_turn',
    new_turn_id,
    'provena/sourcing-chat.turn.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    'sourcing-chat.turn.requested.v1:' || new_job_id::text,
    p_correlation_id
  );

  -- The message is a client-confidential search request; the audit records
  -- that a turn exists and never the words the Member typed or answered.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_turn_requested',
    'sourcing_chat_turn',
    new_turn_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'strategyId', strategy_record.id,
      'jobId', new_job_id,
      'aiRunId', new_ai_run_id,
      'outboxEventId', new_outbox_id,
      'kind', p_kind
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set
    status = 'completed',
    resource_type = 'sourcing_chat_turn',
    resource_id = new_turn_id,
    response_json = pg_catalog.jsonb_build_object(
      'jobId', new_job_id,
      'aiRunId', new_ai_run_id,
      'outboxEventId', new_outbox_id,
      'strategyId', strategy_record.id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_turn_id, new_job_id, new_ai_run_id,
    new_outbox_id, strategy_record.id, role_record.id, company_record.id,
    false;
end
$function$;

create or replace function private.request_sourcing_chat_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_message text,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_question_turn_id uuid,
  p_answers jsonb,
  p_strategy_id uuid
)
returns table (
  outcome text,
  turn_id uuid,
  job_id uuid,
  ai_run_id uuid,
  outbox_event_id uuid,
  strategy_id uuid,
  role_id uuid,
  company_id uuid,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.request_sourcing_chat_turn(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_message,
    p_idempotency_key, p_correlation_id, p_question_turn_id, p_answers,
    p_strategy_id, 'message'
  );
$function$;

-- ---------------------------------------------------------------------------
-- claim_sourcing_chat_turn: gains turn_kind and base_estimate_json, hands an
-- analysis its own envelope version, and never offers an analysis to a later
-- turn as history.
-- ---------------------------------------------------------------------------

drop function private.claim_sourcing_chat_turn(uuid);

create function private.claim_sourcing_chat_turn(p_job_id uuid)
 RETURNS TABLE(outcome text, job_id uuid, turn_id uuid, ai_run_id uuid, claim_token uuid, lease_expires_at timestamp with time zone, role_id uuid, company_id uuid, strategy_id uuid, member_message text, base_version_id uuid, base_spec jsonb, role_title text, company_name text, prompt_version_id uuid, provider text, model text, prompt_template text, output_schema_json jsonb, reasoning_effort text, schema_version integer, recent_turns_json jsonb, answers_json jsonb, base_version_estimated boolean, source_kind text, source_ordinal integer, source_section text, source_text text, turn_kind text, base_estimate_json jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  ai_record app.ai_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '180 seconds';
  is_base_estimated boolean;
  stored_base_estimate jsonb;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'respond-sourcing-chat-v1'
    and job_row.subject_type = 'sourcing_chat_turn'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    return query select 'already_completed'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::timestamptz, null::uuid, null::uuid,
      null::uuid, null::text, null::uuid, null::jsonb, null::text, null::text,
      null::uuid, null::text, null::text, null::text, null::jsonb, null::text,
      null::integer, null::jsonb, null::jsonb, null::boolean, null::text,
      null::integer, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, job_record.lease_expires_at, null::uuid, null::uuid,
      null::uuid, null::text, null::uuid, null::jsonb, null::text, null::text,
      null::uuid, null::text, null::text, null::text, null::jsonb, null::text,
      null::integer, null::jsonb, null::jsonb, null::boolean, null::text,
      null::integer, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status then
    -- The lease is null or expired: reclaim from a crashed or duplicate
    -- attempt, following `claim_campaign_copy_draft`.
    update app.job_runs as job_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where job_row.id = job_record.id;
    job_record.status := 'pending'::app.work_status;
  end if;

  if job_record.status <> 'pending'::app.work_status then
    return query select 'stale'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = job_record.id
    and turn_row.status in ('pending', 'processing')
  for update;

  select ai_row.* into ai_record
  from app.ai_runs as ai_row
  where ai_row.id = turn_record.ai_run_id
    and ai_row.status = 'pending'::app.work_status
  for update;

  if turn_record.id is null or ai_record.id is null then
    return query select 'stale'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  update app.job_runs as job_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_row.execution_attempt_count + 1
  where job_row.id = job_record.id;

  update app.ai_runs as ai_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(ai_row.started_at, pg_catalog.transaction_timestamp()),
    error_code = null,
    error_detail = null
  where ai_row.id = ai_record.id;

  update app.sourcing_chat_turns as turn_row
  set status = 'processing',
    progress_label = 'drafting_filters',
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  -- PRO-326: the prior turns and the estimate check read this turn's own thread.
  -- S4 (PRO-304): whether the exact base version this turn now stands on has
  -- already been estimated by an earlier turn -- the estimate tool refuses a
  -- redundant spend on a narrowed spec that deep-equals this same base.
  select estimated_row.estimate_json into stored_base_estimate
  from app.sourcing_chat_turns as estimated_row
  where estimated_row.strategy_id = turn_record.strategy_id
    and estimated_row.estimate_json is not null
    and (
      estimated_row.result_version_id = turn_record.base_version_id
      or (
        estimated_row.result_version_id is null
        and estimated_row.base_version_id = turn_record.base_version_id
      )
    )
  order by estimated_row.created_at desc, estimated_row.id desc
  limit 1;

  -- PRO-467: the same predicate also hands an analysis turn the stored
  -- estimate itself, so it reads the pool size and pass rates instead of
  -- paying for the same 100-person sample again.
  is_base_estimated := stored_base_estimate is not null;

  return query
  select
    'claimed'::text,
    job_record.id,
    turn_record.id,
    ai_record.id,
    new_claim_token,
    new_lease_expires_at,
    turn_record.role_id,
    turn_record.company_id,
    turn_record.strategy_id,
    turn_record.member_message,
    turn_record.base_version_id,
    version_row.filters_json,
    role_row.title,
    company_row.name,
    prompt_row.id,
    prompt_row.provider,
    ai_record.model,
    prompt_row.prompt_template,
    prompt_row.output_schema_json,
    prompt_row.reasoning_effort,
    case when turn_record.kind = 'analysis' then 1 else 5 end,
    recent_turns_row.recent_turns_json,
    turn_record.answers_json,
    is_base_estimated,
    source_row.source_kind,
    source_row.source_ordinal,
    source_row.source_section,
    source_row.source_text,
    turn_record.kind,
    stored_base_estimate
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  join app.ai_prompt_versions as prompt_row
    on prompt_row.id = ai_record.prompt_version_id
  left join app.strategy_versions as version_row
    on version_row.id = turn_record.base_version_id
  cross join lateral (
    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'memberMessage', recent_row.member_message,
          'agentReply', recent_row.agent_reply,
          'questions', recent_row.questions_json,
          'answers', recent_row.answers_json
        )
        order by recent_row.created_at, recent_row.id
      ),
      '[]'::jsonb
    ) as recent_turns_json
    from (
      select older_turn.member_message, older_turn.agent_reply,
        older_turn.questions_json, older_turn.answers_json,
        older_turn.created_at, older_turn.id
      from app.sourcing_chat_turns as older_turn
      where older_turn.strategy_id = turn_record.strategy_id
        and older_turn.status = 'succeeded'
        and older_turn.kind = 'message'
        and (older_turn.created_at, older_turn.id)
          < (turn_record.created_at, turn_record.id)
      order by older_turn.created_at desc, older_turn.id desc
      limit 10
    ) as recent_row
  ) as recent_turns_row
  left join lateral (
    select
      'role_brain'::text as source_kind,
      item_row.ordinal as source_ordinal,
      item_row.section as source_section,
      item_row.display_text as source_text
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = turn_record.role_brain_version_id
    union all
    select
      'company_brain'::text,
      item_row.ordinal,
      item_row.section,
      item_row.display_text
    from app.company_brain_items as item_row
    where turn_record.company_brain_version_id is not null
      and item_row.company_brain_version_id = turn_record.company_brain_version_id
  ) as source_row on true
  where role_row.id = turn_record.role_id
    and company_row.id = turn_record.company_id;
end
$function$;

revoke all privileges on function private.claim_sourcing_chat_turn(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function private.claim_sourcing_chat_turn(uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- complete_sourcing_chat_turn: the 17-argument signature adds the analysis
-- payload, and the 16-argument signature stays as a wrapper for a message.
-- ---------------------------------------------------------------------------

create function private.complete_sourcing_chat_turn(p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_spec jsonb, p_agent_reply text, p_filters_display_text text, p_criteria_display_text text, p_assumptions jsonb, p_output_json jsonb, p_input_token_count integer, p_output_token_count integer, p_cost_minor integer, p_preview jsonb, p_web_sources jsonb, p_questions jsonb, p_estimate jsonb, p_analysis jsonb)
 RETURNS TABLE(outcome text, turn_id uuid, strategy_id uuid, result_version_id uuid, version_number integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  strategy_record app.strategies%rowtype;
  base_spec jsonb;
  is_unchanged boolean;
  target_strategy_id uuid;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
  turn_kind text;
begin
  -- PRO-467: the turn's kind is read before the input checks so an analysis
  -- is refused a spec or a question bundle the same way a malformed argument
  -- is, must carry its assessment, and may carry an estimate with no spec.
  select kind_row.kind into turn_kind
  from app.sourcing_chat_turns as kind_row
  where kind_row.job_run_id = p_job_id;

  if p_job_id is null or p_ai_run_id is null
    or (p_spec is not null and pg_catalog.jsonb_typeof(p_spec) <> 'object')
    or p_agent_reply is null or pg_catalog.btrim(p_agent_reply) = ''
    or pg_catalog.length(p_agent_reply) > 4000
    or (p_spec is not null and (
      p_filters_display_text is null
      or pg_catalog.btrim(p_filters_display_text) = ''
      or pg_catalog.length(p_filters_display_text) > 20000
    ))
    or (p_spec is null and p_filters_display_text is not null)
    or (p_spec is not null and (
      p_criteria_display_text is null
      or pg_catalog.btrim(p_criteria_display_text) = ''
      or pg_catalog.length(p_criteria_display_text) > 20000
    ))
    or (p_spec is null and p_criteria_display_text is not null)
    or p_assumptions is null
    or pg_catalog.jsonb_typeof(p_assumptions) <> 'array'
    or pg_catalog.jsonb_array_length(p_assumptions) > 8
    or pg_catalog.jsonb_typeof(p_output_json) <> 'object'
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or p_cost_minor is null or p_cost_minor < 0
    -- F9 (PRO-259): a preview is never persisted for a question-only turn,
    -- and its own shape is the same bound the column check holds.
    or (p_spec is null and p_preview is not null)
    or (p_preview is not null and (
      pg_catalog.jsonb_typeof(p_preview) <> 'object'
      or not (p_preview ? 'samples')
      or pg_catalog.jsonb_typeof(p_preview -> 'samples') <> 'array'
      or pg_catalog.jsonb_array_length(p_preview -> 'samples') > 5
    ))
    -- F12 (PRO-262): every consulted web source is a code-normalized,
    -- already-safe {url, title} pair -- re-checked here rather than trusted
    -- from the worker, exactly like preview_json above.
    or p_web_sources is null
    or pg_catalog.jsonb_typeof(p_web_sources) <> 'array'
    or pg_catalog.jsonb_array_length(p_web_sources) > 10
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_web_sources) as source_row(value)
      where pg_catalog.jsonb_typeof(source_row.value) <> 'object'
        or (select pg_catalog.count(*)
          from pg_catalog.jsonb_object_keys(source_row.value)) <> 2
        or not (source_row.value ?& array['url', 'title'])
        or pg_catalog.jsonb_typeof(source_row.value -> 'url') <> 'string'
        or not private.company_brain_source_url_is_safe(
          source_row.value ->> 'url'
        )
        or (
          pg_catalog.jsonb_typeof(source_row.value -> 'title') <> 'null'
          and (
            pg_catalog.jsonb_typeof(source_row.value -> 'title') <> 'string'
            or pg_catalog.btrim(source_row.value ->> 'title') = ''
            or pg_catalog.length(source_row.value ->> 'title') > 300
          )
        )
    )
    -- S4 (PRO-304): a question bundle is only ever offered on a null-spec
    -- turn, and an estimate is only ever persisted for one that saved a spec.
    -- PRO-467: the one exception is an analysis, which never saves a spec or
    -- asks a question and may carry the estimate of its unchanged base.
    or (p_spec is not null and p_questions is not null)
    or (turn_kind = 'analysis' and (p_spec is not null or p_questions is not null))
    or (turn_kind = 'analysis' and p_analysis is null)
    or (p_analysis is not null and turn_kind is distinct from 'analysis')
    or (p_analysis is not null
      and not private.sourcing_analysis_payload_is_valid(p_analysis))
    or (p_questions is not null and (
      pg_catalog.jsonb_typeof(p_questions) <> 'array'
      or pg_catalog.jsonb_array_length(p_questions) < 1
      or pg_catalog.jsonb_array_length(p_questions) > 3
    ))
    or (p_spec is null and p_estimate is not null and turn_kind is distinct from 'analysis')
    or (p_estimate is not null and (
      pg_catalog.jsonb_typeof(p_estimate) <> 'object'
      or pg_catalog.octet_length(
        pg_catalog.convert_to(p_estimate::text, 'UTF8')
      ) > 8000
    ))
  then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn completion input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::integer;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = p_job_id
  for update;

  -- S4 (PRO-304): a turn already carrying its own answers to an earlier
  -- bundle may not also present a fresh one -- the table's own mutual-
  -- exclusivity check would refuse the write; refused here first as an
  -- ordinary invalid-input failure rather than a raw constraint violation.
  if p_questions is not null and turn_record.answers_json is not null then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn completion input is invalid.';
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    return query select 'replayed'::text, turn_record.id,
      turn_record.strategy_id, turn_record.result_version_id,
      (select version_row.version_number
        from app.strategy_versions as version_row
        where version_row.id = turn_record.result_version_id);
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'recoverable'::text, turn_record.id, null::uuid,
      null::uuid, null::integer;
    return;
  end if;

  if turn_record.id is null
    or job_record.status <> 'processing'::app.work_status
    or turn_record.status <> 'processing'
  then
    return query select 'not_found'::text, turn_record.id, null::uuid,
      null::uuid, null::integer;
    return;
  end if;

  -- PRO-326: the thread the turn was requested on. Every turn names one at
  -- request time, so nothing here creates a strategy root any more.
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = turn_record.strategy_id
  for update;

  if strategy_record.current_version_id
      is distinct from turn_record.base_version_id
  then
    update app.job_runs as job_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'sourcing_chat_base_stale', claim_token = null,
      lease_expires_at = null
    where job_row.id = job_record.id;
    update app.ai_runs as ai_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'sourcing_chat_base_stale', error_detail = null
    where ai_row.id = p_ai_run_id;
    update app.sourcing_chat_turns as turn_row set status = 'failed',
      error_code = 'sourcing_chat_base_stale',
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = turn_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where turn_row.id = turn_record.id;
    return query select 'stale'::text, turn_record.id, strategy_record.id,
      null::uuid, null::integer;
    return;
  end if;

  select version_row.filters_json into base_spec
  from app.strategy_versions as version_row
  where version_row.id = turn_record.base_version_id;

  -- A clarifying question (`p_spec is null`) is a valid answer that changes
  -- nothing, and is valid even with no base version on a blank thread.
  is_unchanged := p_spec is null
    or (turn_record.base_version_id is not null and base_spec = p_spec);

  if is_unchanged then
    update app.ai_runs as ai_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      output_json = p_output_json,
      output_schema_version = case when turn_kind = 'analysis' then 1 else 5 end,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      cost_minor = p_cost_minor
    where ai_row.id = p_ai_run_id;

    update app.job_runs as job_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null, claim_token = null, lease_expires_at = null
    where job_row.id = job_record.id;

    update app.sourcing_chat_turns as turn_row
    set status = 'succeeded',
      agent_reply = p_agent_reply,
      assumptions_json = p_assumptions,
      preview_json = p_preview,
      web_sources_json = p_web_sources,
      questions_json = p_questions,
      estimate_json = p_estimate,
      analysis_json = case
        when p_analysis is null then null
        else pg_catalog.jsonb_build_object(
          'verdict', p_analysis -> 'verdict',
          'summary', p_analysis -> 'summary',
          'facts', p_analysis -> 'facts'
        )
      end,
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = turn_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where turn_row.id = turn_record.id;

    -- Rows are written with the turn that produced them, never by a later
    -- call, so a Member never sees a verdict whose suggestions are missing.
    if p_analysis is not null then
      insert into app.sourcing_strategy_analysis_suggestions (
        turn_id, strategy_id, role_id, ordinal, kind, title, why, impact,
        change_json, grounded_json
      )
      select
        turn_record.id,
        turn_record.strategy_id,
        turn_record.role_id,
        (suggestion_row.value ->> 'ordinal')::integer,
        suggestion_row.value ->> 'kind',
        suggestion_row.value ->> 'title',
        suggestion_row.value ->> 'why',
        suggestion_row.value ->> 'impact',
        suggestion_row.value -> 'change',
        suggestion_row.value -> 'grounded'
      from pg_catalog.jsonb_array_elements(p_analysis -> 'suggestions')
        as suggestion_row(value);
    end if;

    return query select 'unchanged'::text, turn_record.id,
      strategy_record.id, null::uuid,
      (select version_row.version_number
        from app.strategy_versions as version_row
        where version_row.id = strategy_record.current_version_id);
    return;
  end if;

  target_strategy_id := strategy_record.id;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.strategy_versions as version_row
  where version_row.strategy_id = target_strategy_id;

  insert into app.strategy_versions (
    id, strategy_id, version_number, parent_version_id, source,
    role_brain_version_id, company_brain_version_id, filters_json,
    filters_display_text, criteria_display_text, generation_prompt,
    ai_run_id, created_by_member_id
  ) values (
    new_version_id,
    target_strategy_id,
    new_version_number,
    turn_record.base_version_id,
    'prompt_generated'::app.strategy_version_source,
    turn_record.role_brain_version_id,
    turn_record.company_brain_version_id,
    p_spec,
    p_filters_display_text,
    p_criteria_display_text,
    turn_record.member_message,
    p_ai_run_id,
    turn_record.created_by_member_id
  );

  update app.strategies as strategy_row
  set
    current_version_id = new_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = target_strategy_id;

  update app.ai_runs as ai_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    output_json = p_output_json,
    output_schema_version = 5,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    cost_minor = p_cost_minor
  where ai_row.id = p_ai_run_id;

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null, claim_token = null, lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'strategyId', target_strategy_id,
      'versionId', new_version_id,
      'versionNumber', new_version_number
    )
  where job_row.id = job_record.id;

  update app.sourcing_chat_turns as turn_row
  set status = 'succeeded',
    agent_reply = p_agent_reply,
    assumptions_json = p_assumptions,
    preview_json = p_preview,
    web_sources_json = p_web_sources,
    questions_json = p_questions,
    estimate_json = p_estimate,
    result_version_id = new_version_id,
    completed_at = pg_catalog.transaction_timestamp(),
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  -- The spec is client-confidential; the audit records that a version exists
  -- and never what it filters for.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_turn_completed',
    'strategy_version',
    new_version_id,
    'system'::app.actor_kind,
    null,
    turn_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'currentVersionId', turn_record.base_version_id
    ),
    pg_catalog.jsonb_build_object(
      'turnId', turn_record.id,
      'strategyId', target_strategy_id,
      'versionNumber', new_version_number
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'completed'::text, turn_record.id, target_strategy_id,
    new_version_id, new_version_number;
end
$function$;

create or replace function private.complete_sourcing_chat_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_spec jsonb,
  p_agent_reply text,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_assumptions jsonb,
  p_output_json jsonb,
  p_input_token_count integer,
  p_output_token_count integer,
  p_cost_minor integer,
  p_preview jsonb,
  p_web_sources jsonb,
  p_questions jsonb,
  p_estimate jsonb
)
returns table (
  outcome text,
  turn_id uuid,
  strategy_id uuid,
  result_version_id uuid,
  version_number integer
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.complete_sourcing_chat_turn(
    p_job_id, p_ai_run_id, p_claim_token, p_spec, p_agent_reply,
    p_filters_display_text, p_criteria_display_text, p_assumptions,
    p_output_json, p_input_token_count, p_output_token_count, p_cost_minor,
    p_preview, p_web_sources, p_questions, p_estimate, null
  );
$function$;

-- ---------------------------------------------------------------------------
-- apply_sourcing_analysis_suggestion: one suggestion becomes one ordinary
-- human_edit version, through save_sourcing_strategy_edit in the same
-- transaction. The application re-derives the spec from the suggestion's
-- change onto the version that is current when the Member presses Apply and
-- validates it; this door fences who may apply, that the suggestion belongs
-- to this thread and Role and is still pending, and that the version it was
-- derived from is still current. Its idempotency key is the suggestion's own
-- id: a suggestion is applied at most once, so a second press is answered
-- with the version the first one saved.
-- ---------------------------------------------------------------------------

create function private.apply_sourcing_analysis_suggestion(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_suggestion_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_spec jsonb,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_change_reason text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  version_id uuid,
  version_number integer,
  lock_version bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  suggestion_record app.sourcing_strategy_analysis_suggestions%rowtype;
  saved_row record;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if p_role_id is null
    or p_strategy_id is null
    or p_suggestion_id is null
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, strategy_record.id,
      null::uuid, null::integer, null::bigint;
    return;
  end if;

  -- The suggestion must belong to exactly this thread and Role: an id from
  -- another thread or Role is not found, never applied here.
  select suggestion_row.* into suggestion_record
  from app.sourcing_strategy_analysis_suggestions as suggestion_row
  where suggestion_row.id = p_suggestion_id
    and suggestion_row.strategy_id = p_strategy_id
    and suggestion_row.role_id = p_role_id
  for update;

  if suggestion_record.id is null then
    return query select 'suggestion_not_found'::text, strategy_record.id,
      null::uuid, null::integer, null::bigint;
    return;
  end if;

  if suggestion_record.status = 'applied' then
    return query
    select 'already_applied'::text, strategy_record.id,
      suggestion_record.applied_version_id,
      (select version_row.version_number
        from app.strategy_versions as version_row
        where version_row.id = suggestion_record.applied_version_id),
      strategy_record.lock_version;
    return;
  end if;

  if suggestion_record.status = 'dismissed' then
    return query select 'suggestion_dismissed'::text, strategy_record.id,
      null::uuid, null::integer, null::bigint;
    return;
  end if;

  select saved.* into saved_row
  from private.save_sourcing_strategy_edit(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    p_expected_lock_version, p_expected_current_version_id, p_spec,
    p_filters_display_text, p_criteria_display_text, p_change_reason,
    'sourcing.analysis_suggestion:' || suggestion_record.id::text,
    p_correlation_id, p_strategy_id
  ) as saved;

  if saved_row.outcome is distinct from 'saved' then
    return query select saved_row.outcome::text, saved_row.strategy_id,
      saved_row.version_id, saved_row.version_number, saved_row.lock_version;
    return;
  end if;

  update app.sourcing_strategy_analysis_suggestions as suggestion_row
  set status = 'applied',
    applied_version_id = saved_row.version_id,
    applied_at = pg_catalog.transaction_timestamp(),
    updated_at = pg_catalog.transaction_timestamp()
  where suggestion_row.id = suggestion_record.id;

  -- What the strategy filters for is client-confidential; the audit records
  -- that a suggestion of a kind produced a version and never its content.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.analysis_suggestion_applied',
    'sourcing_strategy_analysis_suggestion',
    suggestion_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'currentVersionId', p_expected_current_version_id
    ),
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'kind', suggestion_record.kind,
      'ordinal', suggestion_record.ordinal,
      'versionId', saved_row.version_id,
      'versionNumber', saved_row.version_number
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'saved'::text, saved_row.strategy_id,
    saved_row.version_id, saved_row.version_number, saved_row.lock_version;
end
$function$;

-- ---------------------------------------------------------------------------
-- set_sourcing_analysis_suggestion_status: dismiss a pending suggestion, or
-- undo a dismissal. An applied suggestion is a saved version and is refused.
-- ---------------------------------------------------------------------------

create function private.set_sourcing_analysis_suggestion_status(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_suggestion_id uuid,
  p_status text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  suggestion_id uuid,
  status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  suggestion_record app.sourcing_strategy_analysis_suggestions%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text;
    return;
  end if;

  if p_role_id is null
    or p_strategy_id is null
    or p_suggestion_id is null
    or p_correlation_id is null
    or p_status is null
    or p_status not in ('pending', 'dismissed')
  then
    return query select 'invalid_request'::text, null::uuid, null::text;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::text;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::text;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::text;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::text;
    return;
  end if;

  select suggestion_row.* into suggestion_record
  from app.sourcing_strategy_analysis_suggestions as suggestion_row
  where suggestion_row.id = p_suggestion_id
    and suggestion_row.strategy_id = p_strategy_id
    and suggestion_row.role_id = p_role_id
  for update;

  if suggestion_record.id is null then
    return query select 'suggestion_not_found'::text, null::uuid, null::text;
    return;
  end if;

  -- Fails closed like the apply door: a Role whose Brain is not approved has
  -- no analysis to review, so a card cannot be changed either. After the scope checks, as in the apply door, so a suggestion of another Role is still not found.
  if not exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  ) then
    return query select 'role_brain_not_approved'::text, null::uuid, null::text;
    return;
  end if;

  if suggestion_record.status = 'applied' then
    return query select 'suggestion_applied'::text, suggestion_record.id,
      suggestion_record.status;
    return;
  end if;

  if suggestion_record.status = p_status then
    return query select 'unchanged'::text, suggestion_record.id,
      suggestion_record.status;
    return;
  end if;

  update app.sourcing_strategy_analysis_suggestions as suggestion_row
  set status = p_status,
    dismissed_at = case
      when p_status = 'dismissed' then pg_catalog.transaction_timestamp()
      else null
    end,
    updated_at = pg_catalog.transaction_timestamp()
  where suggestion_row.id = suggestion_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    case
      when p_status = 'dismissed'
        then 'sourcing.analysis_suggestion_dismissed'
      else 'sourcing.analysis_suggestion_restored'
    end,
    'sourcing_strategy_analysis_suggestion',
    suggestion_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    pg_catalog.jsonb_build_object('status', suggestion_record.status),
    pg_catalog.jsonb_build_object('status', p_status),
    pg_catalog.transaction_timestamp()
  );

  return query select 'updated'::text, suggestion_record.id, p_status;
end
$function$;

-- ---------------------------------------------------------------------------
-- load_sourcing_workspace: each turn object gains kind and analysis.
-- ---------------------------------------------------------------------------

create or replace function private.load_sourcing_workspace(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_strategy_id uuid)
 RETURNS TABLE(outcome text, role_brain_approved boolean, strategy_id uuid, lock_version bigint, current_version_id uuid, latest_approved_version_id uuid, current_version_json jsonb, turns_json jsonb, latest_run_json jsonb, approval_json jsonb, run_active boolean, latest_estimate_json jsonb, threads_json jsonb, active_run_json jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
  turns jsonb;
  approval jsonb;
  active_run boolean;
  latest_run jsonb;
  latest_estimate jsonb;
  threads jsonb;
  active_run_details jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb, null::jsonb,
      null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb, null::jsonb,
      null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  );

  -- PRO-326: the thread this read is scoped to. A named thread must be this
  -- Role's; none named reads the Role's open thread with the most recent
  -- activity (newest turn or run), else its highest number, else no thread.
  if p_strategy_id is not null then
    select strategy_row.* into strategy_record
    from app.strategies as strategy_row
    where strategy_row.id = p_strategy_id
      and strategy_row.role_id = p_role_id;

    if strategy_record.id is null then
      return query select 'thread_not_found'::text, null::boolean, null::uuid,
        null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
        null::jsonb, null::jsonb, null::boolean, null::jsonb, null::jsonb,
        null::jsonb;
      return;
    end if;
  else
    select strategy_row.* into strategy_record
    from app.strategies as strategy_row
    where strategy_row.role_id = p_role_id
      and strategy_row.archived_at is null
    order by greatest(
        strategy_row.created_at,
        coalesce((
          select pg_catalog.max(turn_row.created_at)
          from app.sourcing_chat_turns as turn_row
          where turn_row.strategy_id = strategy_row.id
        ), strategy_row.created_at),
        coalesce((
          select pg_catalog.max(run_row.created_at)
          from app.sourcing_runs as run_row
          where run_row.strategy_id = strategy_row.id
        ), strategy_row.created_at)
      ) desc,
      strategy_row.thread_number desc
    limit 1;
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', turn_row.id,
        'status', turn_row.status,
        'progressLabel', turn_row.progress_label,
        'progressDetail', turn_row.progress_detail,
        'kind', turn_row.kind,
        'memberMessage', turn_row.member_message,
        'agentReply', turn_row.agent_reply,
        'assumptions', turn_row.assumptions_json,
        'preview', turn_row.preview_json,
        'webSources', turn_row.web_sources_json,
        'questions', turn_row.questions_json,
        'answers', turn_row.answers_json,
        'estimate', turn_row.estimate_json,
        'errorCode', turn_row.error_code,
        'baseVersionId', turn_row.base_version_id,
        'baseVersionNumber', base_version_row.version_number,
        'resultVersionId', turn_row.result_version_id,
        'createdAt', turn_row.created_at,
        'completedAt', turn_row.completed_at,
        'analysis', case
          when turn_row.kind = 'analysis'
            and turn_row.status = 'succeeded'
            and turn_row.analysis_json is not null
          then turn_row.analysis_json || pg_catalog.jsonb_build_object(
            'suggestions', (
              select coalesce(
                pg_catalog.jsonb_agg(
                  pg_catalog.jsonb_build_object(
                    'id', suggestion_row.id,
                    'ordinal', suggestion_row.ordinal,
                    'kind', suggestion_row.kind,
                    'title', suggestion_row.title,
                    'why', suggestion_row.why,
                    'impact', suggestion_row.impact,
                    'change', suggestion_row.change_json,
                    'grounded', suggestion_row.grounded_json,
                    'status', suggestion_row.status,
                    'appliedVersionId', suggestion_row.applied_version_id,
                    'appliedVersionNumber', applied_row.version_number
                  )
                  order by suggestion_row.ordinal
                ),
                '[]'::jsonb
              )
              from app.sourcing_strategy_analysis_suggestions as suggestion_row
              left join app.strategy_versions as applied_row
                on applied_row.id = suggestion_row.applied_version_id
              where suggestion_row.turn_id = turn_row.id
            )
          )
          else null
        end
      )
      order by turn_row.created_at, turn_row.id
    ),
    '[]'::jsonb
  ) into turns
  from (
    -- The chat window counts messages only, so an analysis never pushes a
    -- message out of the visible history. The thread's newest analysis rides
    -- along whatever its age, so the footer and dialog never depend on the
    -- window.
    select recent_turn.*
    from app.sourcing_chat_turns as recent_turn
    where recent_turn.strategy_id = strategy_record.id
      and (
        recent_turn.id in (
          select message_turn.id
          from app.sourcing_chat_turns as message_turn
          where message_turn.strategy_id = strategy_record.id
            and message_turn.kind = 'message'
          order by message_turn.created_at desc, message_turn.id desc
          limit 20
        )
        or recent_turn.id = (
          select analysis_turn.id
          from app.sourcing_chat_turns as analysis_turn
          where analysis_turn.strategy_id = strategy_record.id
            and analysis_turn.kind = 'analysis'
          order by analysis_turn.created_at desc, analysis_turn.id desc
          limit 1
        )
      )
  ) as turn_row
  left join app.strategy_versions as base_version_row
    on base_version_row.id = turn_row.base_version_id;

  -- The Role's one active search, wherever it lives. The Run card of every
  -- thread is blocked by it; only the thread that owns it is busy.
  select pg_catalog.jsonb_build_object(
    'runId', run_row.id,
    'runNumber', run_row.run_number,
    'status', run_row.status::text,
    'strategyId', run_row.strategy_id,
    'threadNumber', owner_row.thread_number,
    'threadTitle', owner_row.title
  ) into active_run_details
  from app.sourcing_runs as run_row
  join app.strategies as owner_row on owner_row.id = run_row.strategy_id
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  order by run_row.run_number desc
  limit 1;

  active_run := active_run_details is not null;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', thread_row.id,
        'threadNumber', thread_row.thread_number,
        'title', thread_row.title,
        'createdAt', thread_row.created_at,
        'archivedAt', thread_row.archived_at,
        'archivedByName', archiver_row.display_name,
        'lockVersion', thread_row.lock_version,
        'approved', thread_row.latest_approved_version_id is not null
          and thread_row.latest_approved_version_id
            = thread_row.current_version_id,
        'hasActiveTurn', exists (
          select 1
          from app.sourcing_chat_turns as open_turn
          where open_turn.strategy_id = thread_row.id
            and open_turn.status in ('pending', 'processing')
        ),
        'lastActivityAt', greatest(
          thread_row.created_at,
          coalesce((
            select pg_catalog.max(turn_row.created_at)
            from app.sourcing_chat_turns as turn_row
            where turn_row.strategy_id = thread_row.id
          ), thread_row.created_at),
          coalesce((
            select pg_catalog.max(run_row.created_at)
            from app.sourcing_runs as run_row
            where run_row.strategy_id = thread_row.id
          ), thread_row.created_at)
        )
      )
      order by thread_row.thread_number
    ),
    '[]'::jsonb
  ) into threads
  from app.strategies as thread_row
  left join app.members as archiver_row
    on archiver_row.id = thread_row.archived_by_member_id
  where thread_row.role_id = p_role_id;

  select pg_catalog.jsonb_build_object(
    'id', run_row.id,
    'runNumber', run_row.run_number,
    'status', run_row.status::text,
    'batchSize', run_row.requested_batch_size,
    'returnedCount', run_row.returned_count,
    'netNewCount', run_row.net_new_count,
    'failureCode', run_row.failure_code,
    'createdAt', run_row.created_at,
    'completedAt', run_row.completed_at,
    'requestedMatchCount', run_row.requested_match_count,
    'scannedCount', run_row.scanned_count,
    'matchCount', run_row.match_count,
    'nearMissCount', run_row.near_miss_count,
    'hiddenCount', run_row.hidden_count,
    'poolTotalCount', run_row.pool_total_count,
    'creditsUsedMilli', run_row.credits_used_milli,
    'companyCreditsUsedMilli', run_row.company_credits_used_milli,
    'creditCapMilli', run_row.credit_cap_milli,
    'creditsKnown', run_row.credits_used_milli is not null,
    'stopReason', run_row.stop_reason,
    'pageCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_pages as page_row
      where page_row.sourcing_run_id = run_row.id
    ),
    'strategyVersionId', run_row.strategy_version_id,
    -- S5a (PRO-303): lineage identity and progress.
    'lineageKind', run_row.lineage_kind,
    'parentRunId', run_row.parent_run_id,
    'lineageScanPoolAsOfDate', run_row.pool_as_of_date,
    'lineageScanVersionId', run_row.strategy_version_id,
    'pendingJudgementCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.eligibility = 'awaiting_judgement'
    ),
    'resultMatchCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.band = 'match'
    ),
    'resultNearMissCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.band = 'near_miss'
    ),
    'recheckedCount', case when run_row.lineage_kind = 'rescore' then (
      select pg_catalog.sum(batch_row.row_count)::integer
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_row.id and batch_row.status = 'persisted'
    ) else null end,
    'notRecheckedCount', case when run_row.lineage_kind = 'rescore' then (
      select pg_catalog.sum(batch_row.not_rechecked_count)::integer
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_row.id and batch_row.status = 'persisted'
    ) else null end,
    'requirementPassCounts', case
      when run_row.lineage_kind = 'rescore' then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select (element.value ->> 'id') as requirement_id,
            pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
          from app.sourcing_rescore_batches as batch_row,
            pg_catalog.jsonb_array_elements(batch_row.requirement_pass_counts_json) as element
          where batch_row.sourcing_run_id = run_row.id
            and batch_row.status = 'persisted'
          group by element.value ->> 'id'
        ) as agg
      ), '[]'::jsonb)
      when run_row.lineage_kind = 'continuation' then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select combined.element ->> 'id' as requirement_id,
            pg_catalog.sum((combined.element ->> 'passedCount')::integer) as total
          from (
            select pg_catalog.jsonb_array_elements(
              coalesce(run_row.carried_requirement_pass_counts_json, '[]'::jsonb)
            ) as element
            union all
            select pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
            from app.sourcing_run_pages as page_row
            where page_row.sourcing_run_id = run_row.id
              and page_row.status = 'persisted'
          ) as combined
          group by combined.element ->> 'id'
        ) as agg
      ), '[]'::jsonb)
      else coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select (element.value ->> 'id') as requirement_id,
            pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
          from app.sourcing_run_pages as page_row,
            pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
          where page_row.sourcing_run_id = run_row.id
            and page_row.status = 'persisted'
          group by element.value ->> 'id'
        ) as agg
      ), '[]'::jsonb)
    end,
    'findMore', pg_catalog.jsonb_build_object(
      'available', (
        run_row.status = 'completed'::app.run_status
        and run_row.source = 'crust_search'::app.run_source
        and run_row.provider_cursor_json ->> 'cursor' is not null
        and run_row.provider_cursor_json ->> 'state' = 'more_available'
        and strategy_record.latest_approved_version_id is not null
        and strategy_record.latest_approved_version_id = strategy_record.current_version_id
        and run_row.strategy_version_id = strategy_record.current_version_id
      ),
      'reason', case
        when run_row.status is distinct from 'completed'::app.run_status then 'not_completed'
        when run_row.source is distinct from 'crust_search'::app.run_source then 'no_cursor'
        when run_row.provider_cursor_json ->> 'cursor' is null then 'no_cursor'
        when run_row.provider_cursor_json ->> 'state' is distinct from 'more_available' then 'pool_exhausted'
        when strategy_record.latest_approved_version_id is null
          or strategy_record.latest_approved_version_id is distinct from strategy_record.current_version_id
          then 'not_approved'
        when run_row.strategy_version_id is distinct from strategy_record.current_version_id
          then 'pool_changed_possible'
        else 'none'
      end
    )
  ) into latest_run
  from app.sourcing_runs as run_row
  where run_row.strategy_id = strategy_record.id
    and run_row.source = 'crust_search'::app.run_source
  order by run_row.run_number desc
  limit 1;

  -- S4 (PRO-304): the newest estimate whose turn produced the current
  -- version, or whose unchanged turn was based on it.
  if strategy_record.current_version_id is not null then
    select estimate_row.estimate_json into latest_estimate
    from app.sourcing_chat_turns as estimate_row
    where estimate_row.strategy_id = strategy_record.id
      and estimate_row.estimate_json is not null
      and (
        estimate_row.result_version_id = strategy_record.current_version_id
        or (
          estimate_row.result_version_id is null
          and estimate_row.base_version_id = strategy_record.current_version_id
        )
      )
    order by estimate_row.created_at desc, estimate_row.id desc
    limit 1;
  end if;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, latest_run,
      null::jsonb, active_run, latest_estimate, threads, active_run_details;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', version_row.id,
    'versionNumber', version_row.version_number,
    'source', version_row.source::text,
    'spec', version_row.filters_json,
    'filtersDisplayText', version_row.filters_display_text,
    'criteriaDisplayText', version_row.criteria_display_text,
    'changeReason', version_row.change_reason,
    'createdAt', version_row.created_at,
    'createdByName', author_row.display_name
  ) into current_version
  from app.strategy_versions as version_row
  left join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;

  if strategy_record.latest_approved_version_id is not null then
    select pg_catalog.jsonb_build_object(
      'versionId', approved_version_row.id,
      'versionNumber', approved_version_row.version_number,
      'approvedAt', approval_row.approved_at,
      'approvedByName', approver_row.display_name
    ) into approval
    from app.strategy_versions as approved_version_row
    join app.strategy_approvals as approval_row
      on approval_row.strategy_version_id = approved_version_row.id
    left join app.members as approver_row
      on approver_row.id = approval_row.approved_by_member_id
    where approved_version_row.id = strategy_record.latest_approved_version_id
      and approved_version_row.strategy_id = strategy_record.id;
  end if;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, turns,
    latest_run, approval, active_run, latest_estimate, threads,
    active_run_details;
end
$function$;

-- ---------------------------------------------------------------------------
-- Grants. The request, apply, status and load doors are web-only; the claim
-- and both completion signatures are worker-only. The 9- and 16-argument
-- signatures were replaced in place, so their grants stand.
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid, text),
  private.apply_sourcing_analysis_suggestion(uuid, uuid, uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, uuid),
  private.set_sourcing_analysis_suggestion_status(uuid, uuid, uuid, uuid, uuid, text, uuid),
  private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid, text),
  private.apply_sourcing_analysis_suggestion(uuid, uuid, uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, uuid),
  private.set_sourcing_analysis_suggestion_status(uuid, uuid, uuid, uuid, uuid, text, uuid)
to provena_web;

grant execute on function
  private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb)
to provena_worker;

comment on function private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid, text) is
  'PRO-467. The thread-scoped turn door with a kind. message behaves as the 9-argument form always has. analysis requires a blank message and no answers, refuses strategy_empty on a thread with no version and strategy_not_checklist on one whose current version is not a checklist, pins the active sourcing_strategy_analysis prompt (prompt_unavailable without one) and records the run under that capability, stores a fixed server-authored sentence as the message, pins the current version as the base, never names the thread and otherwise takes every check a message takes (active Member pair, Role and thread scope, approved Role Brain, idempotency, one open turn per thread). An analysis is not conversation: it never makes a pending question bundle stale.';
comment on function private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid) is
  'Rolling-compatibility wrapper (PRO-467): requests a message turn through the 10-argument door.';
comment on function private.claim_sourcing_chat_turn(uuid) is
  'Worker-only. Leases a chat turn''s job for 180 seconds under an exact claim token and returns the Role and Company Brain lines, the base spec and up to ten earlier succeeded message turns of the turn''s own thread (an analysis is never history). PRO-467: also returns turn_kind, base_estimate_json (the newest stored estimate of exactly this base version, found by the same predicate as base_version_estimated) and schema_version 1 for an analysis, 5 for a message.';
comment on function private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb) is
  'Worker-only. Completes a leased chat turn against the thread it was requested on (PRO-326): locks that thread''s row, fails as sourcing_chat_base_stale when its current pointer moved since the turn''s base, appends at most one prompt_generated version, and creates no strategy root. PRO-467: an analysis turn must carry p_analysis and is refused a spec or a question bundle (22023), never appends a version, stores its verdict as analysis_json with one suggestion row per suggestion in the same transaction, and may persist the estimate of its unchanged base. p_analysis on a message turn is refused (22023).';
comment on function private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb) is
  'Rolling-compatibility wrapper (PRO-467): completes through the 17-argument door with no analysis, so it completes a message turn and refuses an analysis turn (22023).';
comment on function private.apply_sourcing_analysis_suggestion(uuid, uuid, uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, uuid) is
  'PRO-467. Active-Member door. Applies one pending suggestion of this thread and Role as one human_edit version through save_sourcing_strategy_edit in the same transaction, on the thread''s compare-and-swap operands, and marks the suggestion applied with that version. Approval withdraws as it does for any edit. Refuses actor_forbidden, role_not_found, role_locked, thread_not_found, thread_archived, suggestion_not_found (another thread''s or Role''s id), suggestion_dismissed, and passes through the edit door''s role_brain_not_approved, conflict and invalid_request. A second press answers already_applied with the saved version. Idempotency is the suggestion''s own id. Audited without the content.';
comment on function private.set_sourcing_analysis_suggestion_status(uuid, uuid, uuid, uuid, uuid, text, uuid) is
  'PRO-467. Active-Member door. Dismisses a pending suggestion or restores a dismissed one (p_status dismissed or pending); an applied suggestion is refused as suggestion_applied because it is a saved version. Same scope refusals as apply_sourcing_analysis_suggestion, and role_brain_not_approved when the Role Brain is not approved. Setting the status a suggestion already has changes nothing. Audited without the content.';
comment on function private.load_sourcing_workspace(uuid, uuid, uuid, uuid) is
  'PRO-326. Active-Member read scoped to one thread: its strategy, its twenty newest turns (each with its kind and the number of its base version, and for a succeeded analysis its verdict and suggestions, PRO-467), its newest run (with findMore) and its newest estimate. A null thread reads the Role''s open thread with the most recent activity, else the highest numbered, else none; an id that is not this Role''s is thread_not_found. Also returns threads_json (every open and archived thread: id, number, title, lock version, approved, active-turn flag, last activity) and active_run_json (the Role''s one active search and the thread that owns it), and run_active is Role-wide.';

do $check$
begin
  if pg_catalog.to_regprocedure(
      'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid,uuid,jsonb,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid,uuid,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.claim_sourcing_chat_turn(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb,jsonb,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure(
      'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure(
      'private.apply_sourcing_analysis_suggestion(uuid,uuid,uuid,uuid,uuid,bigint,uuid,jsonb,text,text,text,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.set_sourcing_analysis_suggestion_status(uuid,uuid,uuid,uuid,uuid,text,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)') is null
  then
    raise exception using errcode = '55000',
      message = 'The strategy analysis doors were not all created.';
  end if;

  if pg_catalog.to_regclass('app.sourcing_strategy_analysis_suggestions') is null
    or not exists (
      select 1
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.sourcing_chat_turns'::pg_catalog.regclass
        and attribute_row.attname in ('kind', 'analysis_json')
        and not attribute_row.attisdropped
      having pg_catalog.count(*) = 2
    )
  then
    raise exception using errcode = '55000',
      message = 'The strategy analysis columns or table were not created.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261020191228', '20261020191228', null);

reset search_path;
reset role;

commit;
