-- PRO-484: the search-provider sourcing chat. Prompt v24 and the doors it
-- runs through: the claim and completion record envelope v6, the request door
-- takes a free-text answer beside an option, the progress door takes the new
-- labels and twelve tool calls, the spend door adds a lookup's dollars to the
-- turn whatever its state, a turn pinned to the previous prompt is still read
-- in the previous envelope, and a persona whose text alone changed is a new
-- version.
begin;

select plan(56);

-- ---------------------------------------------------------------------------
-- The prompt and the revision
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261031000300'
      and revision.minimum_runtime_revision = '20261031000300'
      and revision.release_sha is null
  ),
  'the search-provider chat revision moves the runtime floor to itself'
);

select ok(
  exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.id = 'c7000000-0000-4000-8000-000000000024'
      and prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.activated_at is not null and prompt_row.retired_at is not null
  ),
  'the reviewed v24 prompt is retired, not deleted, by the v25 that follows it'
);

select ok(
  exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.id = 'c7000000-0000-4000-8000-000000000023'
      and prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.activated_at is not null and prompt_row.retired_at is not null
  ),
  'the reviewed v23 prompt was activated and is retired rather than deleted'
);

select is(
  (select prompt_row.model_default || ':' || prompt_row.reasoning_effort
    from app.ai_prompt_versions as prompt_row
    where prompt_row.version_number = 24 and prompt_row.capability = 'sourcing_chat_turn'),
  'gpt-6-sol:medium',
  'the model and reasoning effort are v23''s'
);

select is(
  (select prompt_row.output_schema_json -> 'properties' -> 'schemaVersion' ->> 'const'
    from app.ai_prompt_versions as prompt_row
    where prompt_row.version_number = 24 and prompt_row.capability = 'sourcing_chat_turn'),
  '6',
  'the output schema asks the model for envelope version 6'
);

select is(
  (select prompt_row.schema_hash
    from app.ai_prompt_versions as prompt_row
    where prompt_row.version_number = 24 and prompt_row.capability = 'sourcing_chat_turn'),
  (select pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions as prompt_row
    where prompt_row.version_number = 24 and prompt_row.capability = 'sourcing_chat_turn'),
  'the immutable prompt schema hash covers the stored schema'
);

select isnt(
  (select prompt_row.prompt_template from app.ai_prompt_versions as prompt_row
    where prompt_row.version_number = 24 and prompt_row.capability = 'sourcing_chat_turn'),
  (select prompt_row.prompt_template from app.ai_prompt_versions as prompt_row
    where prompt_row.version_number = 23 and prompt_row.capability = 'sourcing_chat_turn'),
  'the template differs from v23'
);

select ok(
  (select prompt_row.prompt_template like '%company_lookup%'
      and prompt_row.prompt_template like '%checklist spec v2%'
      and prompt_row.prompt_template not like '%preview_people%'
      and prompt_row.prompt_template not like '%find_companies%'
    from app.ai_prompt_versions as prompt_row
    where prompt_row.version_number = 24 and prompt_row.capability = 'sourcing_chat_turn'),
  'the template teaches the company lookup and spec v2, and none of the Crust-era tools'
);

-- ---------------------------------------------------------------------------
-- Fixture: one Role with an approved Role Brain and a blank thread
-- ---------------------------------------------------------------------------

insert into auth.users (id) values ('00000000-0000-4000-8000-000000024801');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000024811',
  '00000000-0000-4000-8000-000000024801',
  'sourcing-chat-v24-fixture@example.com',
  'Sourcing Chat V24 CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000024821',
  'Sourcing Chat V24 Fixture', 'sourcing-chat-v24-fixture', 'America/New_York',
  '00000000-0000-4000-8000-000000024811'
);

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000024831',
  '00000000-0000-4000-8000-000000024821',
  'Sales Development Representative', 'active', 'America/New_York',
  '00000000-0000-4000-8000-000000024811'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000024841',
  '00000000-0000-4000-8000-000000024831'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000024851',
  '00000000-0000-4000-8000-000000024841',
  1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-v24-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000024811'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000024851',
  latest_approved_version_id = '00000000-0000-4000-8000-000000024851'
where id = '00000000-0000-4000-8000-000000024841';

insert into app.strategies (id, role_id)
values (
  '00000000-0000-4000-8000-000000024861',
  '00000000-0000-4000-8000-000000024831'
);

-- ---------------------------------------------------------------------------
-- Turn 1: a message the agent answers with questions, one allowing free text
-- ---------------------------------------------------------------------------

create temporary table first_request on commit drop as
select * from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000024811',
  '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024831',
  'source some candidates', 'sourcing-chat-v24-first',
  '00000000-0000-4000-8000-0000000248f1',
  null, null, '00000000-0000-4000-8000-000000024861', 'message'
) as created;

select is(
  (select created.outcome from first_request as created),
  'created',
  'a message on the blank thread is requested'
);

select is(
  (select run_row.input_manifest_json ->> 'schemaVersion'
    from first_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
    join app.ai_runs as run_row on run_row.id = turn_row.ai_run_id),
  '6',
  'the request records the envelope version the turn will be answered in'
);

create temporary table first_claim on commit drop as
select claimed.* from first_request as created
cross join lateral private.claim_sourcing_chat_turn_v2(created.job_id) as claimed;

select is(
  (select claimed.schema_version::text from first_claim as claimed limit 1),
  '6',
  'the claim reports schema version 6'
);

select is(
  (select claimed.locked::text || ':' || coalesce(claimed.job_description_text, '<none>')
    from first_claim as claimed limit 1),
  'false:<none>',
  'the v2 claim of a blank thread is unlocked and carries no job description'
);

-- ---------------------------------------------------------------------------
-- Progress: the search-provider labels and twelve calls
-- ---------------------------------------------------------------------------

select is(
  (select recorded.outcome from first_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_progress(
      claimed.job_id, claimed.claim_token, 'looking_up_companies', null, 12, 0
    ) as recorded limit 1),
  'recorded',
  'the progress door takes looking_up_companies and twelve tool calls'
);

select throws_ok(
  format($$select private.record_sourcing_chat_turn_progress(%L::uuid, %L::uuid, 'looking_up_companies', null, 13, 0)$$,
    (select job_id from first_claim limit 1), (select claim_token from first_claim limit 1)),
  '22023', 'Sourcing chat turn progress input is invalid.',
  'a thirteenth tool call is refused'
);

select throws_ok(
  format($$select private.record_sourcing_chat_turn_progress(%L::uuid, %L::uuid, 'thinking_hard', null, 1, 0)$$,
    (select job_id from first_claim limit 1), (select claim_token from first_claim limit 1)),
  '22023', 'Sourcing chat turn progress input is invalid.',
  'an unknown label is refused'
);

select throws_ok(
  format($$select private.record_sourcing_chat_turn_progress(%L::uuid, %L::uuid, 'searching_web', 'detail', 1, 0)$$,
    (select job_id from first_claim limit 1), (select claim_token from first_claim limit 1)),
  '22023', 'Sourcing chat turn progress input is invalid.',
  'only looking_up carries a detail'
);

select ok(
  not exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.pronamespace = 'private'::regnamespace
      and proc_row.proname = 'record_sourcing_chat_turn_progress'
      and proc_row.pronargs = 7
  ),
  'the progress door has no dollar-carrying overload'
);

-- ---------------------------------------------------------------------------
-- Spend: a lookup's dollars are added to the turn, whatever its state
-- ---------------------------------------------------------------------------

select is(
  (select spent.outcome from first_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_spend(claimed.job_id, 30000) as spent
    limit 1),
  'recorded',
  'the spend door records the dollars one lookup spent'
);

select is(
  (select spent.outcome from first_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_spend(claimed.job_id, 10000) as spent
    limit 1),
  'recorded',
  'a second lookup''s dollars are recorded too'
);

select is(
  (select turn_row.cost_micro_usd::text
    from first_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id),
  '40000',
  'the spend is added, lookup after lookup'
);

select is(
  (select spent.outcome from first_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_spend(
      claimed.job_id, 0) as spent limit 1),
  'recorded',
  'a lookup that cost nothing changes nothing'
);

select throws_ok(
  format($$select private.record_sourcing_chat_turn_spend(%L::uuid, -1)$$,
    (select job_id from first_claim limit 1)),
  '22023', 'Sourcing chat turn spend input is invalid.',
  'a negative amount is refused'
);

select throws_ok(
  format($$select private.record_sourcing_chat_turn_spend(%L::uuid, 10000001)$$,
    (select job_id from first_claim limit 1)),
  '22023', 'Sourcing chat turn spend input is invalid.',
  'an amount past the bound is refused'
);

select is(
  (select spent.outcome
    from private.record_sourcing_chat_turn_spend('00000000-0000-4000-8000-0000000248ee', 1) as spent),
  'not_found',
  'a job with no message turn is not found'
);

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.record_sourcing_chat_turn_spend(uuid,bigint)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.record_sourcing_chat_turn_spend(uuid,bigint)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_backup',
    'private.record_sourcing_chat_turn_spend(uuid,bigint)', 'EXECUTE'),
  'only the worker runs the spend door'
);

-- ---------------------------------------------------------------------------
-- Completion: a clarifying turn with v6 questions
-- ---------------------------------------------------------------------------

create temporary table first_completion on commit drop as
select completed.* from first_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  null::jsonb, 'Two things would change who I find.', null::text, null::text,
  '[]'::jsonb, '{"kind":"clarify"}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
  '[{"id":"location-scope","prompt":"Which locations count?","options":[{"id":"metro","label":"The metro area"},{"id":"city","label":"The city only"}],"defaultOptionId":null,"allowFreeText":true},{"id":"scope-extra","prompt":"Anything to exclude?","options":[{"id":"none","label":"Nothing to exclude"},{"id":"agencies","label":"Exclude agencies"}],"defaultOptionId":"none","allowFreeText":false}]'::jsonb,
  null::jsonb, null::jsonb,
  'clarify', 6, '[{"kind":"question_options"}]'::jsonb, null::text, null::jsonb, 30000
) as completed limit 1;

select is(
  (select completed.outcome from first_completion as completed),
  'unchanged',
  'a clarifying turn changes nothing on the thread'
);

select is(
  (select run_row.output_schema_version::text
    from first_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
    join app.ai_runs as run_row on run_row.id = turn_row.ai_run_id),
  '6',
  'the run records the envelope version it was answered in'
);

select is(
  (select turn_row.cost_micro_usd::text
    from first_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id),
  '40000',
  'completion with the attempt''s smaller total does not lower what the lookups added'
);

select is(
  (select spent.outcome from first_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_spend(claimed.job_id, 5000) as spent
    limit 1),
  'recorded',
  'a stopped or finished turn can still be charged for a lookup that was already paid'
);

select is(
  (select turn_row.cost_micro_usd::text
    from first_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id),
  '45000',
  'the late spend is added to the finished turn'
);

update app.sourcing_chat_turns as turn_row
set created_at = pg_catalog.transaction_timestamp() - interval '40 seconds'
from first_request as created
where turn_row.id = created.turn_id;

-- ---------------------------------------------------------------------------
-- The answer door: an option or the Member's own words
-- ---------------------------------------------------------------------------

create or replace function pg_temp.answer(p_answers jsonb, p_key text)
returns text
language sql
as $$
  select outcome from private.request_sourcing_chat_turn(
    '00000000-0000-4000-8000-000000024811'::uuid,
    '00000000-0000-4000-8000-000000024801'::uuid,
    '00000000-0000-4000-8000-000000024831'::uuid,
    null::text, p_key, pg_catalog.gen_random_uuid(),
    (select created.turn_id from first_request as created limit 1),
    p_answers, '00000000-0000-4000-8000-000000024861'::uuid, 'message'
  )
$$;

select is(
  pg_temp.answer('[{"questionId":"location-scope","optionId":"metro"},{"questionId":"scope-extra","text":"No agencies"}]'::jsonb, 'v24-text-without-permission'),
  'answers_invalid',
  'typed words for a question that does not allow free text are refused'
);

select is(
  pg_temp.answer('[{"questionId":"location-scope","optionId":"metro","text":"Both"},{"questionId":"scope-extra","optionId":"none"}]'::jsonb, 'v24-both'),
  'invalid_request',
  'an answer that is both an option and text is malformed'
);

select is(
  pg_temp.answer('[{"questionId":"location-scope"},{"questionId":"scope-extra","optionId":"none"}]'::jsonb, 'v24-neither'),
  'invalid_request',
  'an answer that is neither an option nor text is malformed'
);

select is(
  pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('questionId', 'location-scope', 'text', pg_catalog.repeat('x', 501)),
    pg_catalog.jsonb_build_object('questionId', 'scope-extra', 'optionId', 'none')), 'v24-long'),
  'invalid_request',
  'typed words are bounded at 500 characters'
);

select is(
  pg_temp.answer('[{"questionId":"location-scope","text":"two\nlines"},{"questionId":"scope-extra","optionId":"none"}]'::jsonb, 'v24-control'),
  'invalid_request',
  'typed words may not carry a control character'
);

select is(
  pg_temp.answer('[{"questionId":"location-scope","text":"   "},{"questionId":"scope-extra","optionId":"none"}]'::jsonb, 'v24-blank'),
  'invalid_request',
  'typed words may not be blank'
);

select is(
  pg_temp.answer('[{"questionId":"location-scope","optionId":"metro","extra":1},{"questionId":"scope-extra","optionId":"none"}]'::jsonb, 'v24-extra-key'),
  'invalid_request',
  'an answer with a key of its own is malformed'
);

select is(
  pg_temp.answer('[{"questionId":"location-scope","optionId":"nowhere"},{"questionId":"scope-extra","optionId":"none"}]'::jsonb, 'v24-bad-option'),
  'answers_invalid',
  'an option the question never offered is still refused'
);

create temporary table second_request on commit drop as
select * from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000024811',
  '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024831',
  null, 'sourcing-chat-v24-second',
  '00000000-0000-4000-8000-0000000248f2',
  (select created.turn_id from first_request as created limit 1),
  '[{"questionId":"location-scope","optionId":null,"text":"Only the Brightmoor metro area"},{"questionId":"scope-extra","optionId":"none","text":null}]'::jsonb,
  '00000000-0000-4000-8000-000000024861', 'message'
) as created;

select is(
  (select created.outcome from second_request as created),
  'created',
  'a typed answer beside a chosen option is accepted, in the three-key shape the app sends'
);

select is(
  (select turn_row.member_message
    from second_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id),
  E'Which locations count?: Only the Brightmoor metro area\nAnything to exclude?: Nothing to exclude',
  'the message is composed from the typed words and the chosen label'
);

select is(
  (select turn_row.answers_json
    from second_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id),
  '[{"questionId":"location-scope","prompt":"Which locations count?","optionId":null,"label":null,"text":"Only the Brightmoor metro area"},{"questionId":"scope-extra","prompt":"Anything to exclude?","optionId":"none","label":"Nothing to exclude","text":null}]'::jsonb,
  'the stored answers carry the text for one and the option and label for the other'
);

select is(
  pg_temp.answer('[{"questionId":"location-scope","optionId":"metro"},{"questionId":"scope-extra","optionId":"none"}]'::jsonb, 'v24-stale'),
  'question_turn_stale',
  'a bundle that is no longer the thread''s newest turn cannot be answered again'
);

-- ---------------------------------------------------------------------------
-- Completion: a proposal saves a v2 version with its text and plan
-- ---------------------------------------------------------------------------

create temporary table second_claim on commit drop as
select claimed.* from second_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select claimed.answers_json -> 0 ->> 'text' from second_claim as claimed limit 1),
  'Only the Brightmoor metro area',
  'the claim hands the worker the typed words'
);

select is(
  (select spent.outcome from second_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_spend(claimed.job_id, 20000) as spent
    limit 1),
  'recorded',
  'a lookup of the proposal turn is charged as it spends'
);

create temporary table proposal_done on commit drop as
select completed.* from second_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"sales development representatives in Brightmoor","numResults":100}]},"ranking":[],"requirements":[{"id":"based-in-brightmoor","label":"Based in Brightmoor","rule":{"kind":"judgement","text":"Is the person based in Brightmoor?"},"allowance":{"min":null,"max":null},"origin":"chosen"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'I will look for Brightmoor SDRs.',
  '1 search variant, up to 100 results each',
  'Requirements: Based in Brightmoor: AI-judged: Is the person based in Brightmoor?; Preferences: No ranking criteria yet.',
  '[]'::jsonb, '{"kind":"proposal"}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
  null::jsonb, null::jsonb, null::jsonb,
  'proposal', 6, '[{"kind":"proposal"}]'::jsonb,
  'Sales development representatives in Brightmoor.',
  '{"schemaVersion":1,"variants":[{"query":"sales development representatives in Brightmoor","numResults":100}]}'::jsonb,
  12345
) as completed limit 1;

select is(
  (select completed.outcome from proposal_done as completed),
  'completed',
  'a proposal turn completes and saves a version'
);

select is(
  (select version_row.filters_json ->> 'schemaVersion' || ':' || version_row.prompt_text
      || ':' || (version_row.query_plan_json -> 'variants' -> 0 ->> 'numResults')
    from proposal_done as completed
    join app.strategy_versions as version_row on version_row.id = completed.result_version_id),
  '2:Sales development representatives in Brightmoor.:100',
  'the version is a spec v2 carrying the persona text and the plan'
);

select is(
  (select pg_catalog.count(*)::integer
    from proposal_done as completed
    cross join lateral private.sourcing_version_judgement_criteria(completed.result_version_id)),
  1,
  'the judgement requirement of a v2 spec still projects into criteria'
);

select is(
  (select run_row.output_schema_version::text || ':' || turn_row.cost_micro_usd::text
    from second_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
    join app.ai_runs as run_row on run_row.id = turn_row.ai_run_id),
  '6:20000',
  'the run records envelope 6 and the turn keeps the larger spend its lookups added'
);

-- ---------------------------------------------------------------------------
-- A persona whose text alone changed is a new version
-- ---------------------------------------------------------------------------

create or replace function pg_temp.next_turn(
  p_key text, p_message text, p_prompt uuid default null
)
returns table(
  job_id uuid, ai_run_id uuid, claim_token uuid, turn_id uuid, schema_version integer
)
language plpgsql
as $function$
declare
  requested record;
begin
  update app.sourcing_chat_turns as turn_row
  set created_at = pg_catalog.transaction_timestamp() - interval '40 seconds'
  where turn_row.strategy_id = '00000000-0000-4000-8000-000000024861';

  select created.* into requested
  from private.request_sourcing_chat_turn(
    '00000000-0000-4000-8000-000000024811'::uuid,
    '00000000-0000-4000-8000-000000024801'::uuid,
    '00000000-0000-4000-8000-000000024831'::uuid,
    p_message, p_key, pg_catalog.gen_random_uuid(),
    null, null, '00000000-0000-4000-8000-000000024861'::uuid, 'message'
  ) as created;

  if p_prompt is not null then
    update app.ai_runs as run_row
    set prompt_version_id = p_prompt
    where run_row.id = requested.ai_run_id;
  end if;

  return query
  select claimed.job_id, claimed.ai_run_id, claimed.claim_token, claimed.turn_id,
    claimed.schema_version
  from private.claim_sourcing_chat_turn_v2(requested.job_id) as claimed
  where claimed.outcome = 'claimed'
  limit 1;
end
$function$;

create temporary table text_turn on commit drop as
select * from pg_temp.next_turn('sourcing-chat-v24-text', 'tighten the wording');

create temporary table text_done on commit drop as
select completed.* from text_turn as turn
cross join lateral private.complete_sourcing_chat_turn(
  turn.job_id, turn.ai_run_id, turn.claim_token,
  '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"sales development representatives in Brightmoor","numResults":100}]},"ranking":[],"requirements":[{"id":"based-in-brightmoor","label":"Based in Brightmoor","rule":{"kind":"judgement","text":"Is the person based in Brightmoor?"},"allowance":{"min":null,"max":null},"origin":"chosen"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Same people, clearer wording.',
  '1 search variant, up to 100 results each',
  'Requirements: Based in Brightmoor: AI-judged: Is the person based in Brightmoor?; Preferences: No ranking criteria yet.',
  '[]'::jsonb, '{"kind":"proposal"}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
  null::jsonb, null::jsonb, null::jsonb,
  'proposal', 6, '[{"kind":"proposal"}]'::jsonb,
  'SDRs based in Brightmoor, any company.',
  '{"schemaVersion":1,"variants":[{"query":"sales development representatives in Brightmoor","numResults":100}]}'::jsonb,
  0
) as completed limit 1;

select is(
  (select completed.outcome || ':' || completed.version_number::text from text_done as completed),
  'completed:2',
  'an unchanged spec with new persona text writes a new version'
);

select is(
  (select version_row.prompt_text
    from text_done as completed
    join app.strategy_versions as version_row on version_row.id = completed.result_version_id),
  'SDRs based in Brightmoor, any company.',
  'the new version carries the new text'
);

create temporary table same_turn on commit drop as
select * from pg_temp.next_turn('sourcing-chat-v24-same', 'keep it as it is');

create temporary table same_done on commit drop as
select completed.* from same_turn as turn
cross join lateral private.complete_sourcing_chat_turn(
  turn.job_id, turn.ai_run_id, turn.claim_token,
  '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"sales development representatives in Brightmoor","numResults":100}]},"ranking":[],"requirements":[{"id":"based-in-brightmoor","label":"Based in Brightmoor","rule":{"kind":"judgement","text":"Is the person based in Brightmoor?"},"allowance":{"min":null,"max":null},"origin":"chosen"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Nothing to change.',
  '1 search variant, up to 100 results each',
  'Requirements: Based in Brightmoor: AI-judged: Is the person based in Brightmoor?; Preferences: No ranking criteria yet.',
  '[]'::jsonb, '{"kind":"proposal"}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
  null::jsonb, null::jsonb, null::jsonb,
  'proposal', 6, '[{"kind":"proposal"}]'::jsonb,
  'SDRs based in Brightmoor, any company.',
  '{"schemaVersion":1,"variants":[{"query":"sales development representatives in Brightmoor","numResults":100}]}'::jsonb,
  0
) as completed limit 1;

select is(
  (select completed.outcome from same_done as completed),
  'unchanged',
  'the same spec with the same text appends nothing'
);

select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions as version_row
    where version_row.strategy_id = '00000000-0000-4000-8000-000000024861'),
  2,
  'the thread holds two versions'
);

-- ---------------------------------------------------------------------------
-- A turn pinned to the previous prompt is still read in the previous envelope
-- ---------------------------------------------------------------------------

create temporary table pinned_turn on commit drop as
select * from pg_temp.next_turn(
  'sourcing-chat-v24-pinned', 'one more thing',
  'c7000000-0000-4000-8000-000000000023'
);

select is(
  (select turn.schema_version::text from pinned_turn as turn),
  '5',
  'the claim of a turn pinned to v23 reports envelope 5, not 6'
);

create temporary table pinned_done on commit drop as
select completed.* from pinned_turn as turn
cross join lateral private.complete_sourcing_chat_turn(
  turn.job_id, turn.ai_run_id, turn.claim_token,
  null::jsonb, 'Which locations count?', null::text, null::text,
  '[]'::jsonb, '{"reply":"Which locations count?"}'::jsonb, 10, 5, 0, null::jsonb,
  '[]'::jsonb, null::jsonb, null::jsonb, null::jsonb
) as completed limit 1;

select is(
  (select completed.outcome from pinned_done as completed),
  'unchanged',
  'a turn pinned to v23 completes through the 17-argument door'
);

select is(
  (select run_row.output_schema_version::text
    from pinned_turn as turn
    join app.ai_runs as run_row on run_row.id = turn.ai_run_id),
  '5',
  'the run of a v23-pinned turn records envelope 5'
);

select is(
  (select claimed.outcome from pinned_turn as turn
    cross join lateral private.claim_sourcing_chat_turn(turn.job_id) as claimed limit 1),
  'already_completed',
  'a finished turn is not claimed again'
);

select * from finish();
rollback;
