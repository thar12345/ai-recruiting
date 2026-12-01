begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-766. Every search already records what happened: the judge's verdict, the CPL's decision and reason,
-- whether the person replied and how, what the client decided and how far the person got. It is spread over
-- nine tables and two review paths, and none of it says where the person worked or how they were found.
-- app.outcome_events copies each decision or result into one shape, with the employer at the time and the
-- way the person was found attached, so a later reader can ask how people from one company do with us.
--
-- It reads the existing tables and changes none of them: no source table, door or screen is touched. An
-- event is a copy of one source row, named by (source_kind, source_id), which is unique, so projecting a row
-- twice changes nothing. A correction names the row it supersedes; the predecessor event then points at its
-- successor, whichever of the two was projected first, and a count uses the events nothing supersedes.
--
-- What an event holds: the person (null once erased), the Role and the client Company, when it happened, the
-- stage and outcome with the list a source's reason codes come from and the codes word for word, the employer
-- at that time from the career facts stints (or why it is not known), how the person was found (the
-- autonomous result with its search, target company, source group, persona and market signals, or the chat
-- run result with its run and strategy version, or unknown), and whether the client's training-use flag
-- allowed reuse on the day. No free text is read: a note, a reply body, a label, a model's reason, a
-- correction note or a state-event reason never reaches an event, and a code is kept only when it has the
-- shape of a code, which no sentence has. Nothing here holds a name.
--
-- How rows are found. A walk reads the next rows of one source table by primary key, the window taken before
-- anything else is read, so a call looks at that many rows however many are already projected and stays
-- inside a statement timeout. The cursor lives in app.outcome_projection_cursors, one row per walk, so a
-- walk that spans runs resumes where the last one stopped and a run that fails changes nothing. When a
-- window reaches the end of the table the cursor returns to the start: a lap. One lap is also the
-- reconciliation: a row that became eligible late, such as a reply linked to a candidacy afterwards, or
-- one that committed behind the cursor, is projected when the next lap reaches it, and the unique key
-- decides what is new, so a row is never projected twice. The first laps are the backfill. A new decision
-- appears when the lap reaches it, which is within one run for a table of up to a few tens of thousands of
-- rows and a run at five-minute spacing; no index is added to a source table to make that faster.
--
-- Two more walks restamp events: employer_restamp gives the employer to events projected before the
-- person's career facts existed, and training_use_restamp re-reads the training-use flag, because a data use
-- policy can be recorded with an effective date in the past. A stamp that is already right is not rewritten,
-- and a row another transaction holds is skipped and counted as skipped, never as unchanged.
--
-- After insert only these change: superseded_by_event_id and superseded_at (null to a value, once),
-- person_id (to null, with person_detached_at, when the person is erased), the employer columns (only from
-- no_career_facts) and training_use. Delete is refused by a guard trigger.
--
-- Doors, none of which raises for a business refusal:
--   private.project_outcome_events                  worker  one window of one source into events
--   private.restamp_outcome_events                  worker  one window of one restamp walk
--   private.detach_person_from_outcome_events       none    called by the erasure door of TI-15
--
-- No foreign key to a person, Role or Company. An event holds their ids as plain uuids, like the ids of
-- its source row, so inserting an event takes no lock on a row that the doors of those tables lock with
-- for update, in an order of their own, and a window cannot deadlock with them. A reader must tolerate an
-- id whose row is gone. Erasing a person is private.detach_person_from_outcome_events, which nulls the id.
--
-- Lock order. A walk takes its cursor row with skip locked (busy when another run holds it), then one
-- transaction advisory lock shared by every walk, so two windows of different sources never insert and
-- link at the same time and a correction can never miss its predecessor's event. It reads the sources
-- without a lock, inserts events, then updates superseded predecessors, each statement taking its rows in
-- id order. A restamp walk takes its cursor row with skip locked and the events it changes with skip
-- locked. The erasure door takes the nine source cursor rows for update in key order, so it waits for a
-- window that is projecting and a window that starts after it answers busy, then detaches the person's
-- events in id order. No source table, person, Role or Company row is locked or written, so no existing
-- door can wait on a door here, and a door here waits only on another door here.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if exists (
    select 1
    from (values
      ('app.autonomous_sourcing_judgements', 'id'), ('app.autonomous_sourcing_judgements', 'role_id'),
      ('app.autonomous_sourcing_judgements', 'result_id'), ('app.autonomous_sourcing_judgements', 'status'),
      ('app.autonomous_sourcing_judgements', 'verdict'), ('app.autonomous_sourcing_judgements', 'created_at'),
      ('app.autonomous_sourcing_results', 'id'), ('app.autonomous_sourcing_results', 'role_id'),
      ('app.autonomous_sourcing_results', 'person_id'), ('app.autonomous_sourcing_results', 'search_id'),
      ('app.autonomous_sourcing_results', 'target_company_id'),
      ('app.autonomous_sourcing_results', 'reject_sample'),
      ('app.autonomous_sourcing_searches', 'id'), ('app.autonomous_sourcing_searches', 'persona_version_id'),
      ('app.autonomous_sourcing_searches', 'market_signal_kinds'),
      ('app.autonomous_sourcing_target_companies', 'id'),
      ('app.autonomous_sourcing_target_companies', 'source_group'),
      ('app.autonomous_sourcing_review_decisions', 'id'),
      ('app.autonomous_sourcing_review_decisions', 'role_id'),
      ('app.autonomous_sourcing_review_decisions', 'result_id'),
      ('app.autonomous_sourcing_review_decisions', 'person_id'),
      ('app.autonomous_sourcing_review_decisions', 'decision'),
      ('app.autonomous_sourcing_review_decisions', 'quick_picks'),
      ('app.autonomous_sourcing_review_decisions', 'supersedes_decision_id'),
      ('app.autonomous_sourcing_review_decisions', 'candidacy_id'),
      ('app.autonomous_sourcing_review_decisions', 'decided_at'),
      ('app.sourcing_run_results', 'id'), ('app.sourcing_run_results', 'sourcing_run_id'),
      ('app.sourcing_run_results', 'role_id'), ('app.sourcing_run_results', 'strategy_version_id'),
      ('app.sourcing_run_results', 'person_id'), ('app.sourcing_run_results', 'candidacy_id'),
      ('app.sourcing_run_results', 'band'), ('app.sourcing_run_results', 'eligibility'),
      ('app.sourcing_run_results', 'created_at'),
      ('app.sourcing_runs', 'id'), ('app.sourcing_runs', 'source'), ('app.sourcing_runs', 'completed_at'),
      ('app.review_actions', 'id'), ('app.review_actions', 'sourcing_run_result_id'),
      ('app.review_actions', 'candidacy_id'), ('app.review_actions', 'action'),
      ('app.review_actions', 'feedback_event_id'), ('app.review_actions', 'occurred_at'),
      ('app.review_actions', 'recorded_at'), ('app.review_actions', 'supersedes_review_action_id'),
      ('app.feedback_events', 'id'), ('app.feedback_events', 'company_id'),
      ('app.feedback_events', 'role_id'), ('app.feedback_events', 'candidacy_id'),
      ('app.feedback_events', 'kind'), ('app.feedback_events', 'reason_code'),
      ('app.feedback_events', 'structured_feedback_json'), ('app.feedback_events', 'occurred_at'),
      ('app.candidate_state_events', 'id'), ('app.candidate_state_events', 'candidacy_id'),
      ('app.candidate_state_events', 'role_id'), ('app.candidate_state_events', 'company_id'),
      ('app.candidate_state_events', 'to_state'), ('app.candidate_state_events', 'occurred_at'),
      ('app.reply_label_events', 'id'), ('app.reply_label_events', 'reply_message_id'),
      ('app.reply_label_events', 'to_label'), ('app.reply_label_events', 'occurred_at'),
      ('app.messages', 'id'), ('app.messages', 'candidacy_id'),
      ('app.submissions', 'id'), ('app.submissions', 'candidacy_id'), ('app.submissions', 'role_id'),
      ('app.submissions', 'company_id'),
      ('app.submission_decisions', 'id'), ('app.submission_decisions', 'submission_id'),
      ('app.submission_decisions', 'decision'), ('app.submission_decisions', 'feedback_event_id'),
      ('app.submission_decisions', 'occurred_at'),
      ('app.submission_decision_corrections', 'id'),
      ('app.submission_decision_corrections', 'submission_id'),
      ('app.submission_decision_corrections', 'original_decision_id'),
      ('app.submission_decision_corrections', 'role_id'),
      ('app.submission_decision_corrections', 'company_id'),
      ('app.submission_decision_corrections', 'decision'),
      ('app.submission_decision_corrections', 'submission_lock_version'),
      ('app.submission_decision_corrections', 'occurred_at'),
      ('app.candidacies', 'id'), ('app.candidacies', 'role_id'), ('app.candidacies', 'person_id'),
      ('app.candidacies', 'origin'),
      ('app.roles', 'id'), ('app.roles', 'company_id'),
      ('app.company_data_use_policies', 'id'), ('app.company_data_use_policies', 'company_id'),
      ('app.company_data_use_policies', 'training_use'),
      ('app.company_data_use_policies', 'effective_from'),
      ('app.company_data_use_policies', 'recorded_at'),
      ('app.person_career_facts', 'person_id'),
      ('app.person_employment_stints', 'person_id'), ('app.person_employment_stints', 'ordinal'),
      ('app.person_employment_stints', 'provider'),
      ('app.person_employment_stints', 'provider_company_id'),
      ('app.person_employment_stints', 'market_company_id'),
      ('app.person_employment_stints', 'function_key'),
      ('app.person_employment_stints', 'seniority_min'),
      ('app.person_employment_stints', 'seniority_max'),
      ('app.person_employment_stints', 'start_month'),
      ('app.person_employment_stints', 'start_precision'),
      ('app.person_employment_stints', 'end_month'), ('app.person_employment_stints', 'is_current')
    ) as wanted(table_name, column_name)
    where not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = pg_catalog.to_regclass(wanted.table_name)
        and attribute_row.attname = wanted.column_name
        and attribute_row.attnum > 0 and not attribute_row.attisdropped)
  )
    or pg_catalog.to_regprocedure('private.company_training_use_allowed_at(uuid,timestamp with time zone)') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.person_employment_seniority_is_known(text)') is null
    or (select pg_catalog.count(*) from pg_catalog.pg_enum as label_row
        where label_row.enumtypid = 'app.candidate_pipeline_state'::pg_catalog.regtype
          and label_row.enumlabel in ('published', 'in_sequence', 'submitted', 'introduced', 'scheduled',
            'interviewing', 'offer', 'hired', 'offer_declined', 'rejected_by_client')) <> 10
    or (select pg_catalog.count(*) from pg_catalog.pg_enum as label_row
        where label_row.enumtypid = 'app.feedback_kind'::pg_catalog.regtype
          and label_row.enumlabel in ('cpl_approval', 'cpl_rejection', 'client_pass', 'triage_decline',
            'candidate_not_interested')) <> 5
    or (select pg_catalog.count(*) from pg_catalog.pg_enum as label_row
        where label_row.enumtypid = 'app.reply_label'::pg_catalog.regtype
          and label_row.enumlabel in ('interested', 'not_interested', 'other')) <> 3
    or (select pg_catalog.count(*) from pg_catalog.pg_enum as label_row
        where label_row.enumtypid = 'app.review_action'::pg_catalog.regtype
          and label_row.enumlabel in ('approve', 'reject')) <> 2
  then
    raise exception 'The outcome record prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.outcome_events') is not null
    or pg_catalog.to_regclass('app.outcome_projection_cursors') is not null
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and (proc_row.proname like 'outcome\_event\_%'
          or proc_row.proname in (
            'company_training_use_at', 'project_outcome_events', 'restamp_outcome_events',
            'detach_person_from_outcome_events', 'protect_outcome_event')))
  then
    raise exception 'An outcome record object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Pure helpers used by the table checks and the walks
-- ---------------------------------------------------------------------------

-- Whether a (source, stage, outcome, list) is one a source can produce. The domain's outcomeEventShapes is
-- the same list; scripts/database/talent-intelligence-outcome-events-catalogue.test.ts holds them equal.
create function private.outcome_event_shape_is_known(
  p_source_kind text,
  p_stage text,
  p_outcome text,
  p_reason_list text
)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from (values
      ('autonomous_judgement', 'judged', 'strong', null),
      ('autonomous_judgement', 'judged', 'maybe', null),
      ('autonomous_judgement', 'judged', 'no', null),
      ('chat_run_result', 'judged', 'match', null),
      ('chat_run_result', 'judged', 'near_miss', null),
      ('chat_run_result', 'judged', 'hidden', null),
      ('autonomous_review_decision', 'cpl_reviewed', 'approved', 'autonomous_review_quick_picks'),
      ('autonomous_review_decision', 'cpl_reviewed', 'rejected', 'autonomous_review_quick_picks'),
      ('chat_review_action', 'cpl_reviewed', 'approved', null),
      ('chat_review_action', 'cpl_reviewed', 'approved', 'candidate_review_approval'),
      ('chat_review_action', 'cpl_reviewed', 'rejected', null),
      ('chat_review_action', 'cpl_reviewed', 'rejected', 'candidate_review_rejection'),
      ('candidate_state_event', 'contacted', 'published', null),
      ('candidate_state_event', 'contacted', 'in_sequence', null),
      ('candidate_state_event', 'submitted', 'submitted', null),
      ('candidate_state_event', 'introduced', 'introduced', null),
      ('candidate_state_event', 'scheduled', 'scheduled', null),
      ('candidate_state_event', 'interviewing', 'interviewing', null),
      ('candidate_state_event', 'offer', 'offer', null),
      ('candidate_state_event', 'hired', 'hired', null),
      ('candidate_state_event', 'offer_declined', 'offer_declined', null),
      ('candidate_state_event', 'rejected_by_client', 'rejected_by_client', null),
      ('reply_label_event', 'replied', 'interested', null),
      ('reply_label_event', 'replied', 'not_interested', null),
      ('reply_label_event', 'replied', 'other', null),
      ('triage_close_feedback', 'triage_closed', 'declined', 'triage_decline_chips'),
      ('triage_close_feedback', 'triage_closed', 'not_interested', 'triage_not_interested_chips'),
      ('submission_decision', 'client_decided', 'approved', null),
      ('submission_decision', 'client_decided', 'passed', null),
      ('submission_decision', 'client_decided', 'passed', 'slack_client_pass_reasons'),
      ('submission_decision_correction', 'client_decided', 'approved', null),
      ('submission_decision_correction', 'client_decided', 'passed', null)
    ) as shape(source_kind, stage, outcome, reason_list)
    where shape.source_kind = p_source_kind
      and shape.stage = p_stage
      and shape.outcome = p_outcome
      and shape.reason_list is not distinct from p_reason_list)
$function$;

-- A reason code is letters, digits and _:.- from one to a hundred characters, so no sentence passes as one.
-- The domain's outcomeReasonCodePattern is the same expression.
create function private.outcome_event_reason_codes_are_valid(p_codes text[])
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select p_codes is not null
    and pg_catalog.cardinality(p_codes) <= 50
    and not exists (
      select 1 from pg_catalog.unnest(p_codes) as code_row(value)
      where code_row.value is null or code_row.value !~ '^[A-Za-z0-9_:.-]{1,100}$')
$function$;

-- The codes of a source's JSON array, in order: a string stays one and any other element becomes null, so
-- the count of dropped codes sees it. Anything that is not an array has no codes. At most 200 are read.
create function private.outcome_event_json_codes(p_value jsonb)
returns text[]
language sql
immutable
security definer
set search_path = ''
as $function$
  select case when pg_catalog.jsonb_typeof(p_value) = 'array' then
    coalesce((
      select pg_catalog.array_agg(
        case when pg_catalog.jsonb_typeof(element_row.value) = 'string'
          then element_row.value #>> '{}' end
        order by element_row.position)
      from pg_catalog.jsonb_array_elements(p_value) with ordinality as element_row(value, position)
      where element_row.position <= 200), '{}'::pg_catalog.text[])
  end
$function$;

-- The codes of a chat rejection's feedback snapshot. Version 2 lists its picks: a standard pick is its code
-- and a pick of a Role Brain anti-pattern is role_brain_anti_pattern, the code the door itself stores for
-- it. A custom reason, in either version, is the one code custom. Otherwise version 1 holds one code, the
-- feedback's reason_code, or none.
create function private.outcome_event_rejection_codes(p_snapshot jsonb, p_reason_code text)
returns text[]
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_snapshot ->> 'sourceKind' = 'custom' or p_reason_code = 'custom' then array['custom']::pg_catalog.text[]
    when p_snapshot -> 'schemaVersion' = '2'::pg_catalog.jsonb then
      case when pg_catalog.jsonb_typeof(p_snapshot -> 'reasons') = 'array' then
        coalesce((
          select pg_catalog.array_agg(
            case
              when pg_catalog.jsonb_typeof(pick_row.value) <> 'object' then null
              when pick_row.value ->> 'kind' = 'brain' then 'role_brain_anti_pattern'
              when pick_row.value ->> 'kind' = 'standard'
                and pg_catalog.jsonb_typeof(pick_row.value -> 'code') = 'string'
                then pick_row.value ->> 'code'
              else null end
            order by pick_row.position)
          from pg_catalog.jsonb_array_elements(p_snapshot -> 'reasons') with ordinality
            as pick_row(value, position)
          where pick_row.position <= 200), '{}'::pg_catalog.text[])
      else '{}'::pg_catalog.text[] end
    when p_reason_code is null then '{}'::pg_catalog.text[]
    else array[p_reason_code]
  end
$function$;

-- The codes a source row keeps from the ones it holds, in order and at most fifty, the rest counted as
-- dropped by the door. The domain's selectOutcomeReasonCodes is the same rule.
create function private.outcome_event_valid_codes(p_raw text[])
returns text[]
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce((
    select pg_catalog.array_agg(picked.code order by picked.position)
    from (
      select raw_row.code, raw_row.position
      from pg_catalog.unnest(p_raw) with ordinality as raw_row(code, position)
      where raw_row.code ~ '^[A-Za-z0-9_:.-]{1,100}$'
      order by raw_row.position
      limit 50) as picked), '{}'::pg_catalog.text[])
$function$;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table app.outcome_events (
  id uuid not null default pg_catalog.gen_random_uuid(),
  source_kind text not null,
  source_id uuid not null,
  projection_version smallint not null,
  person_id uuid,
  person_detached_at timestamptz,
  role_id uuid not null,
  company_id uuid not null,
  candidacy_id uuid,
  occurred_at timestamptz not null,
  stage text not null,
  outcome text not null,
  reason_list text,
  reason_codes text[] not null default '{}'::pg_catalog.text[],
  employer_status text not null,
  employer_market_company_id uuid,
  employer_provider text,
  employer_provider_company_id text,
  employer_function text,
  employer_seniority_min text,
  employer_seniority_max text,
  found_path text not null,
  found_autonomous_result_id uuid,
  found_search_id uuid,
  found_target_company_id uuid,
  found_source_group text,
  found_persona_version_id uuid,
  found_market_signal_kinds text[],
  found_sourcing_run_result_id uuid,
  found_sourcing_run_id uuid,
  found_strategy_version_id uuid,
  shown_as_reject_sample boolean,
  training_use text not null,
  supersedes_source_kind text,
  supersedes_source_id uuid,
  superseded_by_event_id uuid,
  superseded_at timestamptz,
  projected_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint outcome_events_pkey primary key (id),
  constraint outcome_events_source_key unique (source_kind, source_id),
  constraint outcome_events_superseded_by_fkey
    foreign key (superseded_by_event_id) references app.outcome_events (id) on delete restrict,
  constraint outcome_events_source_kind_check check (source_kind in (
    'autonomous_judgement', 'chat_run_result', 'autonomous_review_decision', 'chat_review_action',
    'candidate_state_event', 'reply_label_event', 'triage_close_feedback', 'submission_decision',
    'submission_decision_correction')),
  constraint outcome_events_projection_version_check check (projection_version = 1),
  constraint outcome_events_person_detached_check check (
    (person_id is null) = (person_detached_at is not null)),
  constraint outcome_events_shape_check check (
    private.outcome_event_shape_is_known(source_kind, stage, outcome, reason_list)),
  constraint outcome_events_reason_list_check check (reason_list is null or reason_list in (
    'autonomous_review_quick_picks', 'candidate_review_approval', 'candidate_review_rejection',
    'triage_decline_chips', 'triage_not_interested_chips', 'slack_client_pass_reasons')),
  constraint outcome_events_reason_codes_check check (
    private.outcome_event_reason_codes_are_valid(reason_codes)
    and (reason_list is not null or pg_catalog.cardinality(reason_codes) = 0)),
  constraint outcome_events_employer_status_check check (
    employer_status in ('known', 'no_covering_stint', 'no_career_facts')),
  constraint outcome_events_employer_shape_check check (
    (employer_status = 'known'
      and employer_provider is not null and employer_function is not null
      and employer_seniority_min is not null and employer_seniority_max is not null)
    or (employer_status <> 'known'
      and employer_market_company_id is null and employer_provider is null
      and employer_provider_company_id is null and employer_function is null
      and employer_seniority_min is null and employer_seniority_max is null)),
  constraint outcome_events_employer_provider_check check (
    employer_provider is null or employer_provider in ('crust', 'exa')),
  constraint outcome_events_employer_provider_company_check check (
    employer_provider_company_id is null
    or pg_catalog.char_length(employer_provider_company_id) between 1 and 200),
  constraint outcome_events_employer_function_check check (
    employer_function is null or private.talent_role_function_is_known(employer_function)),
  constraint outcome_events_employer_seniority_check check (
    (employer_seniority_min is null) = (employer_seniority_max is null)
    and (employer_seniority_min is null
      or (private.person_employment_seniority_is_known(employer_seniority_min)
        and private.person_employment_seniority_is_known(employer_seniority_max)))),
  constraint outcome_events_found_path_check check (
    found_path in ('autonomous_search', 'chat_search', 'chat_import', 'unknown')),
  constraint outcome_events_found_shape_check check (
    (found_path = 'autonomous_search'
      and found_autonomous_result_id is not null and found_search_id is not null
      and found_sourcing_run_result_id is null and found_sourcing_run_id is null
      and found_strategy_version_id is null)
    or (found_path in ('chat_search', 'chat_import')
      and found_sourcing_run_result_id is not null and found_sourcing_run_id is not null
      and found_strategy_version_id is not null
      and found_autonomous_result_id is null and found_search_id is null
      and found_target_company_id is null and found_source_group is null
      and found_persona_version_id is null and found_market_signal_kinds is null)
    or (found_path = 'unknown'
      and found_autonomous_result_id is null and found_search_id is null
      and found_target_company_id is null and found_source_group is null
      and found_persona_version_id is null and found_market_signal_kinds is null
      and found_sourcing_run_result_id is null and found_sourcing_run_id is null
      and found_strategy_version_id is null)),
  constraint outcome_events_found_source_group_check check (
    found_source_group is null
    or found_source_group in ('mentioned', 'member', 'recommended', 'market')),
  constraint outcome_events_found_market_kinds_check check (
    found_market_signal_kinds is null or pg_catalog.cardinality(found_market_signal_kinds) <= 50),
  constraint outcome_events_reject_sample_check check (
    shown_as_reject_sample is null
    or source_kind in ('autonomous_judgement', 'autonomous_review_decision')),
  constraint outcome_events_training_use_check check (
    training_use in ('allowed', 'denied', 'unknown')),
  constraint outcome_events_supersedes_pair_check check (
    (supersedes_source_kind is null) = (supersedes_source_id is null)),
  constraint outcome_events_supersedes_kind_check check (
    supersedes_source_kind is null or supersedes_source_kind in (
      'autonomous_judgement', 'chat_run_result', 'autonomous_review_decision', 'chat_review_action',
      'candidate_state_event', 'reply_label_event', 'triage_close_feedback', 'submission_decision',
      'submission_decision_correction')),
  constraint outcome_events_supersedes_self_check check (
    supersedes_source_kind is distinct from source_kind
    or supersedes_source_id is distinct from source_id),
  constraint outcome_events_superseded_pair_check check (
    (superseded_by_event_id is null) = (superseded_at is null)),
  constraint outcome_events_superseded_self_check check (superseded_by_event_id <> id)
);

comment on table app.outcome_events is
  'PRO-766. One event for each decision or result of a search, copied from the source row named by source_kind and source_id (unique): the person, Role and client Company, when, the stage and outcome with the reason codes and the list they came from, the employer at the time, how the person was found, and the client''s training-use flag then. Personal data: the most complete record of a person''s dealings with Provena, without names or text. Cross-Role by design: no runtime role reads it, and only later talent intelligence doors that apply the client data-use rule do. The ids of the person, Role, Company, candidacy and source row are plain uuids, so a reader must tolerate an id whose row is gone. Written only by private.project_outcome_events and the restamp and erasure doors; after insert only the columns private.protect_outcome_event allows change. A count uses the events whose superseded_by_event_id is null.';
comment on column app.outcome_events.source_kind is
  'The source table the event was copied from: autonomous_judgement (autonomous_sourcing_judgements), chat_run_result (sourcing_run_results), autonomous_review_decision, chat_review_action (review_actions), candidate_state_event, reply_label_event, triage_close_feedback (feedback_events) or submission_decision / submission_decision_correction.';
comment on column app.outcome_events.source_id is
  'The id of the source row. Not a foreign key, so the projection never blocks or orders against a source write or a restore.';
comment on column app.outcome_events.projection_version is
  'The version of the rule that mapped the source row to this event. Version 1 is the only one.';
comment on column app.outcome_events.person_id is
  'The person, null once they were erased from talent intelligence, with person_detached_at set. The counts of an event stay when the link goes. Not a foreign key, like role_id and company_id, so the projection takes no lock on those rows: a reader must tolerate an id whose row is gone.';
comment on column app.outcome_events.role_id is
  'The Role the decision was about. Not a foreign key: a reader must tolerate an id whose row is gone.';
comment on column app.outcome_events.company_id is
  'The client Company of the Role. Not a foreign key: a reader must tolerate an id whose row is gone.';
comment on column app.outcome_events.candidacy_id is
  'The candidacy the source row belongs to, when it has one. Not a foreign key.';
comment on column app.outcome_events.occurred_at is
  'When the decision or result happened at its source: a judgement''s creation, a run''s completion for a chat result, a decision''s or action''s own time, a state event''s occurred_at.';
comment on column app.outcome_events.stage is
  'judged, cpl_reviewed, contacted (the published and in_sequence states), replied, triage_closed, submitted, client_decided, or a pipeline state from introduced on. A person reached only through LinkedIn has the published event and no in_sequence one: no state records a LinkedIn send.';
comment on column app.outcome_events.outcome is
  'The result in the words of the stage: the judge''s verdict or band as stored, approved, rejected or passed for a decision, a label, declined or not_interested for a triage close, and the state name for a pipeline stage.';
comment on column app.outcome_events.reason_list is
  'The name of the list the reason codes come from, so counts never mix the vocabularies of two sources. Null when the source holds no codes.';
comment on column app.outcome_events.reason_codes is
  'The codes of the source''s own list, word for word and in the source''s order, each kept only when it has the shape of a code (letters, digits and _:.-, one to a hundred characters), at most fifty. Never a label, a note or any text.';
comment on column app.outcome_events.employer_status is
  'known when a career facts stint certainly covers the month of the event, no_covering_stint when the person has facts and none does, no_career_facts when the person has none yet. An event stamped no_career_facts is stamped again once facts exist; a known stamp is never rewritten.';
comment on column app.outcome_events.employer_market_company_id is
  'The tracked company the covering stint links to, when it is linked. Not a foreign key.';
comment on column app.outcome_events.found_path is
  'autonomous_search (an autonomous result), chat_search (a result of a provider search run), chat_import (a result of an import run) or unknown when no link reaches a result. Later stages find it through the candidacy; a missing link is recorded as unknown.';
comment on column app.outcome_events.found_source_group is
  'The source group of the target company the autonomous search ran against. Null for a market find with no target company.';
comment on column app.outcome_events.found_market_signal_kinds is
  'The kinds of the company''s live market signals when the autonomous search was dispatched: empty when none were live, null when the company was not tracked, scored or fresh.';
comment on column app.outcome_events.shown_as_reject_sample is
  'Whether the autonomous result was shown as a reject sample rather than on merit. Set only for the two autonomous sources.';
comment on column app.outcome_events.training_use is
  'The client''s data-use flag in force at occurred_at: allowed, denied or unknown (no policy yet). Stamped again when a policy with an earlier effective date changes it.';
comment on column app.outcome_events.supersedes_source_kind is
  'The source kind of the row this one corrects or replaces. Set with supersedes_source_id; the event of that row then points at this one.';
comment on column app.outcome_events.superseded_by_event_id is
  'The event that replaces this one. Set once, whichever of the two events was projected first.';

create index outcome_events_supersedes_idx
  on app.outcome_events (supersedes_source_kind, supersedes_source_id)
  where supersedes_source_id is not null;
create index outcome_events_person_idx
  on app.outcome_events (person_id)
  where person_id is not null;
create index outcome_events_employer_pending_idx
  on app.outcome_events (id)
  where employer_status = 'no_career_facts';

create table app.outcome_projection_cursors (
  source_kind text not null,
  after_id uuid,
  laps_completed bigint not null default 0,
  last_lap_completed_at timestamptz,
  scanned_total bigint not null default 0,
  projected_total bigint not null default 0,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint outcome_projection_cursors_pkey primary key (source_kind),
  constraint outcome_projection_cursors_kind_check check (source_kind in (
    'autonomous_judgement', 'chat_run_result', 'autonomous_review_decision', 'chat_review_action',
    'candidate_state_event', 'reply_label_event', 'triage_close_feedback', 'submission_decision',
    'submission_decision_correction', 'employer_restamp', 'training_use_restamp')),
  constraint outcome_projection_cursors_counts_check check (
    laps_completed >= 0 and scanned_total >= 0 and projected_total >= 0),
  constraint outcome_projection_cursors_lap_check check (
    (laps_completed = 0) = (last_lap_completed_at is null))
);

comment on table app.outcome_projection_cursors is
  'PRO-766. One row per walk of the outcome record: the nine source tables and the two restamps. after_id is the last primary key a window read, null at the start of a lap; a window that reaches the end of its table completes a lap and the cursor returns to the start. Held in PostgreSQL so a walk that spans runs resumes and a failed run changes nothing. The unique key of app.outcome_events, not the cursor, decides what is new. For a restamp walk projected_total counts the events it restamped.';

insert into app.outcome_projection_cursors (source_kind) values
  ('autonomous_judgement'), ('chat_run_result'), ('autonomous_review_decision'),
  ('chat_review_action'), ('candidate_state_event'), ('reply_label_event'),
  ('triage_close_feedback'), ('submission_decision'), ('submission_decision_correction'),
  ('employer_restamp'), ('training_use_restamp');

-- ---------------------------------------------------------------------------
-- 3. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array['outcome_events', 'outcome_projection_cursors'] loop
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
-- 4. The guard: what may change after insert
-- ---------------------------------------------------------------------------

create function private.protect_outcome_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'Outcome events cannot be deleted.';
  end if;
  if (new.id, new.source_kind, new.source_id, new.projection_version, new.role_id, new.company_id,
      new.candidacy_id, new.occurred_at, new.stage, new.outcome, new.reason_list, new.reason_codes,
      new.found_path, new.found_autonomous_result_id, new.found_search_id,
      new.found_target_company_id, new.found_source_group, new.found_persona_version_id,
      new.found_market_signal_kinds, new.found_sourcing_run_result_id, new.found_sourcing_run_id,
      new.found_strategy_version_id, new.shown_as_reject_sample, new.supersedes_source_kind,
      new.supersedes_source_id, new.projected_at)
    is distinct from
     (old.id, old.source_kind, old.source_id, old.projection_version, old.role_id, old.company_id,
      old.candidacy_id, old.occurred_at, old.stage, old.outcome, old.reason_list, old.reason_codes,
      old.found_path, old.found_autonomous_result_id, old.found_search_id,
      old.found_target_company_id, old.found_source_group, old.found_persona_version_id,
      old.found_market_signal_kinds, old.found_sourcing_run_result_id, old.found_sourcing_run_id,
      old.found_strategy_version_id, old.shown_as_reject_sample, old.supersedes_source_kind,
      old.supersedes_source_id, old.projected_at)
  then
    raise exception using errcode = '55000',
      message = 'An outcome event records what happened and cannot be rewritten.';
  end if;
  if old.superseded_by_event_id is not null
    and (new.superseded_by_event_id is distinct from old.superseded_by_event_id
      or new.superseded_at is distinct from old.superseded_at)
  then
    raise exception using errcode = '55000',
      message = 'An outcome event is superseded once.';
  end if;
  if new.person_id is distinct from old.person_id
    and (old.person_id is null or new.person_id is not null)
  then
    raise exception using errcode = '55000',
      message = 'An outcome event person can only be detached.';
  end if;
  if old.person_detached_at is not null
    and new.person_detached_at is distinct from old.person_detached_at
  then
    raise exception using errcode = '55000',
      message = 'An outcome event person is detached once.';
  end if;
  if old.employer_status <> 'no_career_facts'
    and (new.employer_status, new.employer_market_company_id, new.employer_provider,
      new.employer_provider_company_id, new.employer_function, new.employer_seniority_min,
      new.employer_seniority_max)
    is distinct from
     (old.employer_status, old.employer_market_company_id, old.employer_provider,
      old.employer_provider_company_id, old.employer_function, old.employer_seniority_min,
      old.employer_seniority_max)
  then
    raise exception using errcode = '55000',
      message = 'An outcome event employer is stamped again only while it has no career facts.';
  end if;
  return new;
end
$function$;

create trigger outcome_events_protect
  before update or delete on app.outcome_events
  for each row execute function private.protect_outcome_event();

-- ---------------------------------------------------------------------------
-- 5. Stamps
-- ---------------------------------------------------------------------------

-- The client's training-use flag in force at an instant, from the row private.company_training_use_allowed_at
-- chooses (the greatest effective_from not after the instant, then recorded_at, then id), but as the flag
-- itself: allowed, denied or unknown, and unknown when there is no row or a null input.
create function private.company_training_use_at(p_company_id uuid, p_at timestamptz)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select policy_row.training_use
    from app.company_data_use_policies as policy_row
    where policy_row.company_id = p_company_id
      and policy_row.effective_from <= p_at
    order by
      policy_row.effective_from desc,
      policy_row.recorded_at desc,
      policy_row.id desc
    limit 1
  ), 'unknown')
$function$;

-- Where the person worked in the month of an instant, from the stints career facts holds. A stint certainly
-- covers the month when it has a start and the month is not before the start's last possible month (a
-- start known only to the year is December of it) and not after the end's first possible month (an end known
-- only to the year is January of it), or the stint has no end and is the current one. The current stint
-- comes first, then the latest start. A person with no career facts has no_career_facts, one whose facts
-- have no covering stint has no_covering_stint, and unknown stays unknown.
create function private.outcome_event_employer_at(p_person_id uuid, p_at timestamptz)
returns table (
  employer_status text,
  market_company_id uuid,
  provider text,
  provider_company_id text,
  function_key text,
  seniority_min text,
  seniority_max text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  event_month date := pg_catalog.date_trunc('month', p_at at time zone 'UTC')::pg_catalog.date;
begin
  if p_person_id is null or p_at is null or not exists (
    select 1 from app.person_career_facts as facts_row where facts_row.person_id = p_person_id)
  then
    return query select 'no_career_facts'::text, null::uuid, null::text, null::text, null::text,
      null::text, null::text;
    return;
  end if;
  return query
  select 'known'::text, stint_row.market_company_id, stint_row.provider,
    stint_row.provider_company_id, stint_row.function_key, stint_row.seniority_min,
    stint_row.seniority_max
  from app.person_employment_stints as stint_row
  where stint_row.person_id = p_person_id
    and stint_row.start_month is not null
    and (case when stint_row.start_precision = 'year'
      then (stint_row.start_month + interval '11 months')::pg_catalog.date
      else stint_row.start_month end) <= event_month
    and ((stint_row.end_month is not null and stint_row.end_month >= event_month)
      or (stint_row.end_month is null and stint_row.is_current))
  order by stint_row.is_current desc, stint_row.start_month desc, stint_row.ordinal
  limit 1;
  if not found then
    return query select 'no_covering_stint'::text, null::uuid, null::text, null::text, null::text,
      null::text, null::text;
  end if;
end
$function$;

-- How a person was found, from an autonomous result, a chat run result or a candidacy. A candidacy of the
-- autonomous origin is traced to the autonomous result of its Role and person when an approved decision
-- carries the candidacy; one of the chat origin to the result of its earliest approval, else its earliest
-- result. Always one row: unknown when nothing links, with every found column null. A market find has no
-- target company and its group stays null. reject_sample is the autonomous result's own flag.
create function private.outcome_event_found_via(p_kind text, p_id uuid)
returns table (
  found_path text,
  found_autonomous_result_id uuid,
  found_search_id uuid,
  found_target_company_id uuid,
  found_source_group text,
  found_persona_version_id uuid,
  found_market_signal_kinds text[],
  found_sourcing_run_result_id uuid,
  found_sourcing_run_id uuid,
  found_strategy_version_id uuid,
  reject_sample boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  autonomous_result uuid;
  chat_result uuid;
  candidacy_row record;
begin
  if p_kind = 'autonomous_result' then
    autonomous_result := p_id;
  elsif p_kind = 'chat_result' then
    chat_result := p_id;
  elsif p_kind = 'candidacy' then
    select candidacy_row_value.origin, candidacy_row_value.role_id, candidacy_row_value.person_id
    into candidacy_row
    from app.candidacies as candidacy_row_value
    where candidacy_row_value.id = p_id;
    if found and candidacy_row.origin = 'autonomous_sourcing' then
      select result_row.id into autonomous_result
      from app.autonomous_sourcing_results as result_row
      where result_row.role_id = candidacy_row.role_id
        and result_row.person_id = candidacy_row.person_id
        and exists (
          select 1 from app.autonomous_sourcing_review_decisions as decision_row
          where decision_row.role_id = result_row.role_id
            and decision_row.result_id = result_row.id
            and decision_row.decision = 'approved'
            and decision_row.candidacy_id = p_id);
    elsif found and candidacy_row.origin = 'sourcing' then
      select action_row.sourcing_run_result_id into chat_result
      from app.review_actions as action_row
      where action_row.candidacy_id = p_id and action_row.action::pg_catalog.text = 'approve'
      order by action_row.recorded_at, action_row.id
      limit 1;
      if chat_result is null then
        select result_row.id into chat_result
        from app.sourcing_run_results as result_row
        where result_row.candidacy_id = p_id
        order by result_row.created_at, result_row.id
        limit 1;
      end if;
    end if;
  end if;

  if autonomous_result is not null then
    return query
    select 'autonomous_search'::text, result_row.id, result_row.search_id,
      result_row.target_company_id, target_row.source_group, search_row.persona_version_id,
      (search_row.market_signal_kinds)[1:50], null::uuid, null::uuid, null::uuid,
      result_row.reject_sample
    from app.autonomous_sourcing_results as result_row
    join app.autonomous_sourcing_searches as search_row on search_row.id = result_row.search_id
    left join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = result_row.target_company_id
    where result_row.id = autonomous_result;
    if found then return; end if;
  end if;
  if chat_result is not null then
    return query
    select case when private.is_search_run_source(run_row.source)
        then 'chat_search' else 'chat_import' end::text,
      null::uuid, null::uuid, null::uuid, null::text, null::uuid, null::text[],
      result_row.id, result_row.sourcing_run_id, result_row.strategy_version_id, null::boolean
    from app.sourcing_run_results as result_row
    join app.sourcing_runs as run_row on run_row.id = result_row.sourcing_run_id
    where result_row.id = chat_result;
    if found then return; end if;
  end if;
  return query select 'unknown'::text, null::uuid, null::uuid, null::uuid, null::text, null::uuid,
    null::text[], null::uuid, null::uuid, null::uuid, null::boolean;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. The windows and the nine row helpers
-- ---------------------------------------------------------------------------

-- The next p_limit primary keys of a source table after p_after, in key order. The window is the whole of
-- what a call looks at, taken by the key before any join or filter, and a null p_after reads as the smallest
-- uuid so the condition is a plain range on the key even under a cached generic plan.
create function private.outcome_event_scan_window(p_source_kind text, p_after uuid, p_limit integer)
returns table (id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
begin
  if p_source_kind = 'autonomous_judgement' then
    return query select source_row.id from app.autonomous_sourcing_judgements as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  elsif p_source_kind = 'chat_run_result' then
    return query select source_row.id from app.sourcing_run_results as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  elsif p_source_kind = 'autonomous_review_decision' then
    return query select source_row.id from app.autonomous_sourcing_review_decisions as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  elsif p_source_kind = 'chat_review_action' then
    return query select source_row.id from app.review_actions as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  elsif p_source_kind = 'candidate_state_event' then
    return query select source_row.id from app.candidate_state_events as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  elsif p_source_kind = 'reply_label_event' then
    return query select source_row.id from app.reply_label_events as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  elsif p_source_kind = 'triage_close_feedback' then
    return query select source_row.id from app.feedback_events as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  elsif p_source_kind = 'submission_decision' then
    return query select source_row.id from app.submission_decisions as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  elsif p_source_kind = 'submission_decision_correction' then
    return query select source_row.id from app.submission_decision_corrections as source_row
      where source_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by source_row.id limit p_limit;
  end if;
end
$function$;

-- The nine row helpers answer, for the source rows named by p_ids, the ones that are eligible and have no
-- event yet, in the shape of an event before its employer, found-via and training-use stamps: the source
-- row's id, its time, the person, Role, Company and candidacy, the stage, outcome and reason list, the codes
-- as the source holds them (the door keeps the ones that are codes), the row it supersedes, and what the
-- found-via helper is asked about. A predicate decides eligibility completely, so a row that is eligible
-- always yields exactly one event. Reasons are read only from the code fields named here, never from a
-- note, text, label or reason_text.

create function private.outcome_event_rows_autonomous_judgement(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select judgement_row.id, judgement_row.created_at, result_row.person_id, judgement_row.role_id,
    role_row.company_id, null::uuid, 'judged'::text, judgement_row.verdict, null::text, null::text[],
    case when previous_row.id is not null then 'autonomous_judgement' end,
    previous_row.id, 'autonomous_result'::text, judgement_row.result_id
  from app.autonomous_sourcing_judgements as judgement_row
  join app.autonomous_sourcing_results as result_row on result_row.id = judgement_row.result_id
  join app.roles as role_row on role_row.id = judgement_row.role_id
  left join lateral (
    select earlier.id from app.autonomous_sourcing_judgements as earlier
    where earlier.result_id = judgement_row.result_id
      and earlier.status = 'judged'
      and (earlier.created_at, earlier.id) < (judgement_row.created_at, judgement_row.id)
    order by earlier.created_at desc, earlier.id desc
    limit 1) as previous_row on true
  where judgement_row.id = any (p_ids)
    and judgement_row.status = 'judged'
    and judgement_row.verdict in ('strong', 'maybe', 'no')
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'autonomous_judgement' and event_row.source_id = judgement_row.id)
$function$;

create function private.outcome_event_rows_chat_run_result(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select result_row.id, run_row.completed_at, result_row.person_id, result_row.role_id,
    role_row.company_id, result_row.candidacy_id, 'judged'::text, result_row.band, null::text,
    null::text[], null::text, null::uuid, 'chat_result'::text, result_row.id
  from app.sourcing_run_results as result_row
  join app.sourcing_runs as run_row on run_row.id = result_row.sourcing_run_id
  join app.roles as role_row on role_row.id = result_row.role_id
  where result_row.id = any (p_ids)
    and run_row.completed_at is not null
    and result_row.band in ('match', 'near_miss', 'hidden')
    and result_row.eligibility <> 'awaiting_judgement'
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'chat_run_result' and event_row.source_id = result_row.id)
$function$;

create function private.outcome_event_rows_autonomous_review_decision(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select decision_row.id, decision_row.decided_at, decision_row.person_id, decision_row.role_id,
    role_row.company_id, decision_row.candidacy_id, 'cpl_reviewed'::text, decision_row.decision,
    'autonomous_review_quick_picks'::text, decision_row.quick_picks,
    case when decision_row.supersedes_decision_id is not null
      then 'autonomous_review_decision' end,
    decision_row.supersedes_decision_id, 'autonomous_result'::text, decision_row.result_id
  from app.autonomous_sourcing_review_decisions as decision_row
  join app.roles as role_row on role_row.id = decision_row.role_id
  where decision_row.id = any (p_ids)
    and decision_row.decision in ('approved', 'rejected')
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'autonomous_review_decision'
        and event_row.source_id = decision_row.id)
$function$;

create function private.outcome_event_rows_chat_review_action(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select action_row.id, action_row.occurred_at, result_row.person_id, result_row.role_id,
    role_row.company_id, action_row.candidacy_id, 'cpl_reviewed'::text,
    case action_row.action::pg_catalog.text when 'approve' then 'approved' else 'rejected' end,
    case
      when feedback_row.id is null then null
      when action_row.action::pg_catalog.text = 'approve' then 'candidate_review_approval'
      else 'candidate_review_rejection' end,
    case
      when feedback_row.id is null then null::text[]
      when action_row.action::pg_catalog.text = 'approve'
        then private.outcome_event_json_codes(feedback_row.structured_feedback_json -> 'tags')
      else private.outcome_event_rejection_codes(
        feedback_row.structured_feedback_json, feedback_row.reason_code) end,
    case when action_row.supersedes_review_action_id is not null then 'chat_review_action' end,
    action_row.supersedes_review_action_id, 'chat_result'::text, action_row.sourcing_run_result_id
  from app.review_actions as action_row
  join app.sourcing_run_results as result_row on result_row.id = action_row.sourcing_run_result_id
  join app.roles as role_row on role_row.id = result_row.role_id
  left join app.feedback_events as feedback_row
    on feedback_row.id = action_row.feedback_event_id
    and feedback_row.kind::pg_catalog.text = case action_row.action::pg_catalog.text
      when 'approve' then 'cpl_approval' else 'cpl_rejection' end
  where action_row.id = any (p_ids)
    and action_row.action::pg_catalog.text in ('approve', 'reject')
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'chat_review_action' and event_row.source_id = action_row.id)
$function$;

create function private.outcome_event_rows_candidate_state_event(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select state_row.id, state_row.occurred_at, candidacy_row.person_id, state_row.role_id,
    state_row.company_id, state_row.candidacy_id, state_map.stage, state_map.outcome, null::text,
    null::text[], null::text, null::uuid, 'candidacy'::text, state_row.candidacy_id
  from app.candidate_state_events as state_row
  join (values
      ('published', 'contacted', 'published'),
      ('in_sequence', 'contacted', 'in_sequence'),
      ('submitted', 'submitted', 'submitted'),
      ('introduced', 'introduced', 'introduced'),
      ('scheduled', 'scheduled', 'scheduled'),
      ('interviewing', 'interviewing', 'interviewing'),
      ('offer', 'offer', 'offer'),
      ('hired', 'hired', 'hired'),
      ('offer_declined', 'offer_declined', 'offer_declined'),
      ('rejected_by_client', 'rejected_by_client', 'rejected_by_client')
  ) as state_map(to_state, stage, outcome)
    on state_map.to_state = state_row.to_state::pg_catalog.text
  join app.candidacies as candidacy_row on candidacy_row.id = state_row.candidacy_id
  where state_row.id = any (p_ids)
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'candidate_state_event' and event_row.source_id = state_row.id)
$function$;

create function private.outcome_event_rows_reply_label_event(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select label_row.id, label_row.occurred_at, candidacy_row.person_id, candidacy_row.role_id,
    role_row.company_id, candidacy_row.id, 'replied'::text, label_row.to_label::pg_catalog.text,
    null::text, null::text[],
    case when previous_row.id is not null then 'reply_label_event' end,
    previous_row.id, 'candidacy'::text, candidacy_row.id
  from app.reply_label_events as label_row
  join app.messages as message_row
    on message_row.id = label_row.reply_message_id and message_row.candidacy_id is not null
  join app.candidacies as candidacy_row on candidacy_row.id = message_row.candidacy_id
  join app.roles as role_row on role_row.id = candidacy_row.role_id
  left join lateral (
    select earlier.id from app.reply_label_events as earlier
    where earlier.reply_message_id = label_row.reply_message_id
      and earlier.occurred_at <= label_row.occurred_at
      and (earlier.occurred_at, earlier.id) < (label_row.occurred_at, label_row.id)
    order by earlier.occurred_at desc, earlier.id desc
    limit 1) as previous_row on true
  where label_row.id = any (p_ids)
    and label_row.to_label::pg_catalog.text in ('interested', 'not_interested', 'other')
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'reply_label_event' and event_row.source_id = label_row.id)
$function$;

create function private.outcome_event_rows_triage_close_feedback(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select feedback_row.id, feedback_row.occurred_at, candidacy_row.person_id, feedback_row.role_id,
    feedback_row.company_id, feedback_row.candidacy_id, 'triage_closed'::text,
    case feedback_row.kind::pg_catalog.text
      when 'triage_decline' then 'declined' else 'not_interested' end,
    case feedback_row.kind::pg_catalog.text
      when 'triage_decline' then 'triage_decline_chips' else 'triage_not_interested_chips' end,
    private.outcome_event_json_codes(feedback_row.structured_feedback_json -> 'chips'),
    case when previous_row.id is not null then 'triage_close_feedback' end,
    previous_row.id, 'candidacy'::text, feedback_row.candidacy_id
  from app.feedback_events as feedback_row
  join app.candidacies as candidacy_row on candidacy_row.id = feedback_row.candidacy_id
  left join lateral (
    select earlier.id from app.feedback_events as earlier
    where earlier.role_id = feedback_row.role_id
      and earlier.occurred_at <= feedback_row.occurred_at
      and earlier.candidacy_id = feedback_row.candidacy_id
      and earlier.kind::pg_catalog.text in ('triage_decline', 'candidate_not_interested')
      and (earlier.occurred_at, earlier.id) < (feedback_row.occurred_at, feedback_row.id)
    order by earlier.occurred_at desc, earlier.id desc
    limit 1) as previous_row on true
  where feedback_row.id = any (p_ids)
    and feedback_row.kind::pg_catalog.text in ('triage_decline', 'candidate_not_interested')
    and feedback_row.candidacy_id is not null
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'triage_close_feedback' and event_row.source_id = feedback_row.id)
$function$;

create function private.outcome_event_rows_submission_decision(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select decision_row.id, decision_row.occurred_at, candidacy_row.person_id, submission_row.role_id,
    submission_row.company_id, submission_row.candidacy_id, 'client_decided'::text,
    case decision_row.decision when 'approve' then 'approved' else 'passed' end,
    case when decision_row.decision = 'pass' and feedback_row.id is not null
      then 'slack_client_pass_reasons' end,
    case when decision_row.decision = 'pass' and feedback_row.id is not null
      then private.outcome_event_json_codes(feedback_row.structured_feedback_json -> 'reasonCodes')
      else null::text[] end,
    null::text, null::uuid, 'candidacy'::text, submission_row.candidacy_id
  from app.submission_decisions as decision_row
  join app.submissions as submission_row on submission_row.id = decision_row.submission_id
  join app.candidacies as candidacy_row on candidacy_row.id = submission_row.candidacy_id
  left join app.feedback_events as feedback_row
    on feedback_row.id = decision_row.feedback_event_id
    and feedback_row.kind::pg_catalog.text = 'client_pass'
  where decision_row.id = any (p_ids)
    and decision_row.decision in ('approve', 'pass')
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'submission_decision' and event_row.source_id = decision_row.id)
$function$;

create function private.outcome_event_rows_submission_decision_correction(p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select correction_row.id, correction_row.occurred_at, candidacy_row.person_id,
    correction_row.role_id, correction_row.company_id, submission_row.candidacy_id,
    'client_decided'::text,
    case correction_row.decision when 'approve' then 'approved' else 'passed' end,
    null::text, null::text[],
    case when previous_row.id is not null then 'submission_decision_correction'
      else 'submission_decision' end,
    coalesce(previous_row.id, correction_row.original_decision_id),
    'candidacy'::text, submission_row.candidacy_id
  from app.submission_decision_corrections as correction_row
  join app.submissions as submission_row on submission_row.id = correction_row.submission_id
  join app.candidacies as candidacy_row on candidacy_row.id = submission_row.candidacy_id
  left join lateral (
    select earlier.id from app.submission_decision_corrections as earlier
    where earlier.submission_id = correction_row.submission_id
      and earlier.submission_lock_version < correction_row.submission_lock_version
    order by earlier.submission_lock_version desc
    limit 1) as previous_row on true
  where correction_row.id = any (p_ids)
    and correction_row.decision in ('approve', 'pass')
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.source_kind = 'submission_decision_correction'
        and event_row.source_id = correction_row.id)
$function$;

create function private.outcome_event_rows(p_source_kind text, p_ids uuid[])
returns table (
  source_id uuid, occurred_at timestamptz, person_id uuid, role_id uuid, company_id uuid,
  candidacy_id uuid, stage text, outcome text, reason_list text, raw_codes text[],
  supersedes_source_kind text, supersedes_source_id uuid, found_kind text, found_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_source_kind = 'autonomous_judgement' then
    return query select * from private.outcome_event_rows_autonomous_judgement(p_ids);
  elsif p_source_kind = 'chat_run_result' then
    return query select * from private.outcome_event_rows_chat_run_result(p_ids);
  elsif p_source_kind = 'autonomous_review_decision' then
    return query select * from private.outcome_event_rows_autonomous_review_decision(p_ids);
  elsif p_source_kind = 'chat_review_action' then
    return query select * from private.outcome_event_rows_chat_review_action(p_ids);
  elsif p_source_kind = 'candidate_state_event' then
    return query select * from private.outcome_event_rows_candidate_state_event(p_ids);
  elsif p_source_kind = 'reply_label_event' then
    return query select * from private.outcome_event_rows_reply_label_event(p_ids);
  elsif p_source_kind = 'triage_close_feedback' then
    return query select * from private.outcome_event_rows_triage_close_feedback(p_ids);
  elsif p_source_kind = 'submission_decision' then
    return query select * from private.outcome_event_rows_submission_decision(p_ids);
  elsif p_source_kind = 'submission_decision_correction' then
    return query select * from private.outcome_event_rows_submission_decision_correction(p_ids);
  end if;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Worker doors
-- ---------------------------------------------------------------------------

-- Projects one window of one source. The cursor row is taken first with skip locked, so a second run of the
-- same walk answers busy and does nothing. The window is the next p_scan_limit rows after the cursor by
-- primary key; the eligible ones with no event are inserted with their employer, found-via and training-use
-- stamps, and a conflict on the unique key is skipped. Then the corrections are linked in both directions
-- for the events this call inserted: a predecessor event an inserted one names is superseded by it, and an
-- inserted event an existing one names is superseded by that one, each only while it has no successor, each
-- statement taking its rows in id order. The cursor moves to the last key read, or back to the start when
-- the window was short, and the lap is counted. Nothing but the cursor and the events is written, and
-- nothing is read with a lock.
--
-- scanned_count is the rows the window read; projected_count the events inserted; superseded_count the
-- predecessor links set; dropped_code_count the values of inserted events that were not kept as codes.
-- lap_done says the window reached the end of its table. Outcomes: projected, busy, invalid_request.
create function private.project_outcome_events(
  p_source_kind text,
  p_scan_limit integer
)
returns table (
  outcome text,
  scanned_count integer,
  projected_count integer,
  superseded_count integer,
  dropped_code_count integer,
  lap_done boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  cursor_after uuid;
  window_ids uuid[];
  window_size integer;
  last_scanned uuid;
  inserted_ids uuid[];
  inserted_size integer;
  dropped_total integer;
  linked_total integer := 0;
  linked_now integer;
  finished boolean;
begin
  if p_source_kind is null or p_scan_limit is null or p_scan_limit not between 1 and 2000
    or p_source_kind <> all (array[
      'autonomous_judgement', 'chat_run_result', 'autonomous_review_decision', 'chat_review_action',
      'candidate_state_event', 'reply_label_event', 'triage_close_feedback', 'submission_decision',
      'submission_decision_correction'])
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
      null::integer, null::boolean;
    return;
  end if;

  select cursor_row.after_id into cursor_after
  from app.outcome_projection_cursors as cursor_row
  where cursor_row.source_kind = p_source_kind
  for update skip locked;
  if not found then
    return query select 'busy'::text, null::integer, null::integer, null::integer,
      null::integer, null::boolean;
    return;
  end if;

  -- One lock for every walk, taken after the cursor row: two windows of different sources would otherwise
  -- each miss the other's uncommitted event when a correction and the row it corrects are projected at once.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('outcome-events-projection', 0));

  window_ids := array(
    select window_row.id
    from private.outcome_event_scan_window(p_source_kind, cursor_after, p_scan_limit) as window_row
    order by window_row.id);
  window_size := pg_catalog.cardinality(window_ids);
  last_scanned := window_ids[window_size];
  finished := window_size < p_scan_limit;

  with candidate as materialized (
    select candidate_row.*,
      private.outcome_event_valid_codes(candidate_row.raw_codes) as kept_codes
    from private.outcome_event_rows(p_source_kind, window_ids) as candidate_row
  ),
  inserted as (
    insert into app.outcome_events (
      source_kind, source_id, projection_version, person_id, role_id, company_id, candidacy_id,
      occurred_at, stage, outcome, reason_list, reason_codes, employer_status,
      employer_market_company_id, employer_provider, employer_provider_company_id,
      employer_function, employer_seniority_min, employer_seniority_max, found_path,
      found_autonomous_result_id, found_search_id, found_target_company_id, found_source_group,
      found_persona_version_id, found_market_signal_kinds, found_sourcing_run_result_id,
      found_sourcing_run_id, found_strategy_version_id, shown_as_reject_sample, training_use,
      supersedes_source_kind, supersedes_source_id)
    select p_source_kind, candidate.source_id, 1, candidate.person_id, candidate.role_id,
      candidate.company_id, candidate.candidacy_id, candidate.occurred_at, candidate.stage,
      candidate.outcome, candidate.reason_list,
      case when candidate.reason_list is null then '{}'::pg_catalog.text[] else candidate.kept_codes end,
      employer.employer_status, employer.market_company_id, employer.provider,
      employer.provider_company_id, employer.function_key, employer.seniority_min,
      employer.seniority_max, via.found_path, via.found_autonomous_result_id,
      via.found_search_id, via.found_target_company_id, via.found_source_group,
      via.found_persona_version_id, via.found_market_signal_kinds,
      via.found_sourcing_run_result_id, via.found_sourcing_run_id,
      via.found_strategy_version_id,
      case when p_source_kind in ('autonomous_judgement', 'autonomous_review_decision')
        then via.reject_sample end,
      private.company_training_use_at(candidate.company_id, candidate.occurred_at),
      candidate.supersedes_source_kind, candidate.supersedes_source_id
    from candidate
    cross join lateral private.outcome_event_employer_at(candidate.person_id, candidate.occurred_at)
      as employer
    cross join lateral private.outcome_event_found_via(candidate.found_kind, candidate.found_id)
      as via
    on conflict (source_kind, source_id) do nothing
    returning id, source_id
  )
  select coalesce(pg_catalog.array_agg(inserted.id), '{}'::uuid[]),
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(
      case when candidate.reason_list is null then 0
        else pg_catalog.cardinality(candidate.raw_codes) - pg_catalog.cardinality(candidate.kept_codes)
      end), 0)::integer
  into inserted_ids, inserted_size, dropped_total
  from inserted
  join candidate on candidate.source_id = inserted.source_id;

  if inserted_size > 0 then
    with named as (
      select predecessor.id as predecessor_id, successor.id as successor_id
      from app.outcome_events as successor
      join app.outcome_events as predecessor
        on predecessor.source_kind = successor.supersedes_source_kind
        and predecessor.source_id = successor.supersedes_source_id
      where successor.id = any (inserted_ids)
        and predecessor.superseded_by_event_id is null
    ),
    locked as (
      select predecessor.id, named.successor_id
      from app.outcome_events as predecessor
      join named on named.predecessor_id = predecessor.id
      where predecessor.superseded_by_event_id is null
      order by predecessor.id
      for update of predecessor
    ),
    linked as (
      update app.outcome_events as target
      set superseded_by_event_id = locked.successor_id,
        superseded_at = pg_catalog.transaction_timestamp()
      from locked
      where target.id = locked.id and target.superseded_by_event_id is null
      returning target.id
    )
    select pg_catalog.count(*)::integer into linked_now from linked;
    linked_total := linked_total + linked_now;

    with named as (
      select predecessor.id as predecessor_id, successor.id as successor_id
      from app.outcome_events as predecessor
      join app.outcome_events as successor
        on successor.supersedes_source_kind = predecessor.source_kind
        and successor.supersedes_source_id = predecessor.source_id
      where predecessor.id = any (inserted_ids)
        and predecessor.superseded_by_event_id is null
    ),
    locked as (
      select predecessor.id, named.successor_id
      from app.outcome_events as predecessor
      join named on named.predecessor_id = predecessor.id
      where predecessor.superseded_by_event_id is null
      order by predecessor.id
      for update of predecessor
    ),
    linked as (
      update app.outcome_events as target
      set superseded_by_event_id = locked.successor_id,
        superseded_at = pg_catalog.transaction_timestamp()
      from locked
      where target.id = locked.id and target.superseded_by_event_id is null
      returning target.id
    )
    select pg_catalog.count(*)::integer into linked_now from linked;
    linked_total := linked_total + linked_now;
  end if;

  update app.outcome_projection_cursors as cursor_row
  set after_id = case when finished then null else last_scanned end,
    laps_completed = cursor_row.laps_completed + case when finished then 1 else 0 end,
    last_lap_completed_at = case when finished
      then pg_catalog.transaction_timestamp() else cursor_row.last_lap_completed_at end,
    scanned_total = cursor_row.scanned_total + window_size,
    projected_total = cursor_row.projected_total + inserted_size,
    updated_at = pg_catalog.transaction_timestamp()
  where cursor_row.source_kind = p_source_kind;

  return query select 'projected'::text, window_size, inserted_size, linked_total, dropped_total,
    finished;
end
$function$;

-- Stamps again, one window at a time, the events a projection stamped with less than is now known.
-- employer_restamp walks the events with no career facts by their primary key and gives each one whose person
-- now has facts the employer of its month; a stamp that stays no_career_facts is left alone, and a known
-- stamp is never reached. training_use_restamp walks every event and rewrites the flag where the policy in
-- force at the event's time now says another, because a policy can be recorded with an earlier effective
-- date. The window is taken by key first; the rows to change are taken with skip locked, so one an erasure
-- or another run holds is skipped and counted in skipped_count, never as unchanged, and the next lap
-- reaches it. Cursor and busy as in private.project_outcome_events.
--
-- scanned_count is the rows the window read, restamped_count the events changed, skipped_count the ones due
-- that were held. Outcomes: restamped, busy, invalid_request.
create function private.restamp_outcome_events(
  p_kind text,
  p_scan_limit integer
)
returns table (
  outcome text,
  scanned_count integer,
  restamped_count integer,
  skipped_count integer,
  lap_done boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  cursor_after uuid;
  window_ids uuid[];
  window_size integer;
  last_scanned uuid;
  due_ids uuid[];
  locked_ids uuid[];
  changed integer;
  finished boolean;
begin
  if p_kind is null or p_scan_limit is null or p_scan_limit not between 1 and 5000
    or p_kind <> all (array['employer_restamp', 'training_use_restamp'])
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
      null::boolean;
    return;
  end if;

  select cursor_row.after_id into cursor_after
  from app.outcome_projection_cursors as cursor_row
  where cursor_row.source_kind = p_kind
  for update skip locked;
  if not found then
    return query select 'busy'::text, null::integer, null::integer, null::integer, null::boolean;
    return;
  end if;

  if p_kind = 'employer_restamp' then
    window_ids := array(
      select event_row.id
      from app.outcome_events as event_row
      where event_row.id > coalesce(cursor_after, '00000000-0000-0000-0000-000000000000'::uuid)
        and event_row.employer_status = 'no_career_facts'
      order by event_row.id
      limit p_scan_limit);
    due_ids := array(
      select event_row.id
      from app.outcome_events as event_row
      where event_row.id = any (window_ids)
        and event_row.person_id is not null
        and exists (
          select 1 from app.person_career_facts as facts_row
          where facts_row.person_id = event_row.person_id)
      order by event_row.id);
  else
    window_ids := array(
      select event_row.id
      from app.outcome_events as event_row
      where event_row.id > coalesce(cursor_after, '00000000-0000-0000-0000-000000000000'::uuid)
      order by event_row.id
      limit p_scan_limit);
    due_ids := array(
      select event_row.id
      from app.outcome_events as event_row
      where event_row.id = any (window_ids)
        and event_row.training_use is distinct from
          private.company_training_use_at(event_row.company_id, event_row.occurred_at)
      order by event_row.id);
  end if;
  window_size := pg_catalog.cardinality(window_ids);
  last_scanned := window_ids[window_size];
  finished := window_size < p_scan_limit;

  locked_ids := array(
    select event_row.id
    from app.outcome_events as event_row
    where event_row.id = any (due_ids)
    order by event_row.id
    for update skip locked);

  if p_kind = 'employer_restamp' then
    with changed_rows as (
      update app.outcome_events as target
      set employer_status = employer.employer_status,
        employer_market_company_id = employer.market_company_id,
        employer_provider = employer.provider,
        employer_provider_company_id = employer.provider_company_id,
        employer_function = employer.function_key,
        employer_seniority_min = employer.seniority_min,
        employer_seniority_max = employer.seniority_max
      from app.outcome_events as source
      cross join lateral private.outcome_event_employer_at(source.person_id, source.occurred_at)
        as employer
      where source.id = any (locked_ids)
        and target.id = source.id
        and target.employer_status = 'no_career_facts'
        and target.person_id is not null
        and employer.employer_status <> 'no_career_facts'
      returning target.id
    )
    select pg_catalog.count(*)::integer into changed from changed_rows;
  else
    with changed_rows as (
      update app.outcome_events as target
      set training_use = private.company_training_use_at(target.company_id, target.occurred_at)
      where target.id = any (locked_ids)
        and target.training_use is distinct from
          private.company_training_use_at(target.company_id, target.occurred_at)
      returning target.id
    )
    select pg_catalog.count(*)::integer into changed from changed_rows;
  end if;

  update app.outcome_projection_cursors as cursor_row
  set after_id = case when finished then null else last_scanned end,
    laps_completed = cursor_row.laps_completed + case when finished then 1 else 0 end,
    last_lap_completed_at = case when finished
      then pg_catalog.transaction_timestamp() else cursor_row.last_lap_completed_at end,
    scanned_total = cursor_row.scanned_total + window_size,
    projected_total = cursor_row.projected_total + changed,
    updated_at = pg_catalog.transaction_timestamp()
  where cursor_row.source_kind = p_kind;

  return query select 'restamped'::text, window_size, changed,
    pg_catalog.cardinality(due_ids) - pg_catalog.cardinality(locked_ids), finished;
end
$function$;

-- Detaches a person from every event of theirs: person_id becomes null and person_detached_at is stamped,
-- and the counts stay. Called by the erasure door of talent intelligence (TI-15) in its own transaction,
-- which must also keep this projection from linking the person again to a source row it has not yet
-- projected. First takes the cursor rows of the nine sources for update, in key order, so a window that is
-- projecting the person finishes and commits before the detach reads their events, and a window that starts
-- after answers busy until this transaction ends. Then takes the person's events in id order. Answers how
-- many events were detached.
create function private.detach_person_from_outcome_events(p_person_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  detached integer;
begin
  if p_person_id is null then
    return 0;
  end if;
  perform 1
  from app.outcome_projection_cursors as cursor_row
  where cursor_row.source_kind in (
    'autonomous_judgement', 'chat_run_result', 'autonomous_review_decision', 'chat_review_action',
    'candidate_state_event', 'reply_label_event', 'triage_close_feedback', 'submission_decision',
    'submission_decision_correction')
  order by cursor_row.source_kind
  for update;
  with locked as (
    select event_row.id
    from app.outcome_events as event_row
    where event_row.person_id = p_person_id
    order by event_row.id
    for update
  ),
  changed as (
    update app.outcome_events as target
    set person_id = null, person_detached_at = pg_catalog.transaction_timestamp()
    from locked
    where target.id = locked.id
    returning target.id
  )
  select pg_catalog.count(*)::integer into detached from changed;
  return detached;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.outcome_event_shape_is_known(text, text, text, text) is
  'PRO-766. Whether a source kind, stage, outcome and reason list is one a source can produce. The domain package''s outcomeEventShapes is the same list. Helper, granted to no runtime.';
comment on function private.outcome_event_reason_codes_are_valid(text[]) is
  'PRO-766. Whether an array holds at most fifty reason codes, each letters, digits and _:.- from one to a hundred characters. Read by a table check. Helper, granted to no runtime.';
comment on function private.outcome_event_json_codes(jsonb) is
  'PRO-766. The elements of a JSON array in order, a string as itself and any other element as null so it is counted as dropped; null for a value that is not an array. At most 200 elements. Helper, granted to no runtime.';
comment on function private.outcome_event_rejection_codes(jsonb, text) is
  'PRO-766. The codes of a chat rejection''s feedback snapshot: a custom reason is custom in either version, a version 2 pick is its standard code or role_brain_anti_pattern, and a version 1 snapshot is the feedback''s reason_code. Helper, granted to no runtime.';
comment on function private.outcome_event_valid_codes(text[]) is
  'PRO-766. The values of an array that are reason codes, in order, at most fifty. The domain package''s selectOutcomeReasonCodes is the same rule. Helper, granted to no runtime.';
comment on function private.protect_outcome_event() is
  'PRO-766. Refuses a delete and any update of an outcome event except the supersede link (once), the person detach (once), the employer stamp (only from no_career_facts) and the training-use flag. Trigger function, granted to no runtime.';
comment on function private.company_training_use_at(uuid, timestamptz) is
  'PRO-766. The client''s training-use flag in force at an instant: allowed, denied or unknown, chosen as private.company_training_use_allowed_at chooses its row; unknown with no policy row or a null input. Helper, granted to no runtime.';
comment on function private.outcome_event_employer_at(uuid, timestamptz) is
  'PRO-766. The stint that certainly covers the month of an instant for a person, current first and then the latest start, or why none does: no_covering_stint, or no_career_facts when the person has no facts. Reads stints only. Helper, granted to no runtime.';
comment on function private.outcome_event_found_via(text, uuid) is
  'PRO-766. How a person was found, for an autonomous result, a chat run result or a candidacy; always one row, unknown when nothing links. Helper, granted to no runtime.';
comment on function private.outcome_event_scan_window(text, uuid, integer) is
  'PRO-766. The next primary keys of a source table after a key, in key order, the whole of what one projection call looks at. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_autonomous_judgement(uuid[]) is
  'PRO-766. Judged autonomous judgements among the given ids that have no event, as event rows; each supersedes the previous judged judgement of the same result. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_chat_run_result(uuid[]) is
  'PRO-766. Results of completed chat runs with a band and a finished judgement among the given ids that have no event, as event rows. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_autonomous_review_decision(uuid[]) is
  'PRO-766. Autonomous review decisions among the given ids that have no event, as event rows with the quick picks as codes; each supersedes the decision it switched. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_chat_review_action(uuid[]) is
  'PRO-766. Approve and reject review actions among the given ids that have no event, as event rows with the codes of their feedback event when it has one; each supersedes the action it switched. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_candidate_state_event(uuid[]) is
  'PRO-766. State events into the ten states the outcome record keeps, among the given ids that have no event, as event rows. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_reply_label_event(uuid[]) is
  'PRO-766. Label events of replies linked to a candidacy among the given ids that have no event, as event rows; each supersedes the previous label of the same reply. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_triage_close_feedback(uuid[]) is
  'PRO-766. Triage decline and not-interested feedback among the given ids that have no event, as event rows with the chips as codes; each supersedes the previous close of the same candidacy. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_submission_decision(uuid[]) is
  'PRO-766. Client approvals and passes among the given ids that have no event, as event rows with the pass reason codes of the Slack decision when there are any. Helper, granted to no runtime.';
comment on function private.outcome_event_rows_submission_decision_correction(uuid[]) is
  'PRO-766. Corrections of a client decision among the given ids that have no event, as event rows; each supersedes the previous correction of the submission, else the decision it corrects. Helper, granted to no runtime.';
comment on function private.outcome_event_rows(text, uuid[]) is
  'PRO-766. The row helper of a source kind. Helper, granted to no runtime.';
comment on function private.project_outcome_events(text, integer) is
  'PRO-766. Projects one window of one source into outcome events: reads the next rows after the walk''s cursor by primary key, inserts the eligible ones that have no event, links corrections in both directions, and moves the cursor, a short window completing a lap. busy when another run holds the cursor. Outcomes: projected, busy, invalid_request. Worker only.';
comment on function private.restamp_outcome_events(text, integer) is
  'PRO-766. Stamps events again one window at a time: employer_restamp gives events projected before the person''s career facts existed their employer, and training_use_restamp rewrites the training-use flag a backdated policy changed. Rows another transaction holds are skipped and counted as skipped. Outcomes: restamped, busy, invalid_request. Worker only.';
comment on function private.detach_person_from_outcome_events(uuid) is
  'PRO-766. Takes the nine source cursor rows for update in key order, so a window that is projecting finishes first and a later one answers busy, then nulls person_id and stamps person_detached_at on every event of a person and answers how many. Called by the erasure door of talent intelligence in its own transaction. Granted to no runtime.';

do $grants$
declare function_signature pg_catalog.regprocedure;
begin
  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like 'outcome\_event\_%'
        or proc_row.proname in (
          'company_training_use_at', 'project_outcome_events', 'restamp_outcome_events',
          'detach_person_from_outcome_events', 'protect_outcome_event'))
  loop
    execute pg_catalog.format(
      'revoke all privileges on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader',
      function_signature);
  end loop;
end
$grants$;

grant execute on function private.project_outcome_events(text, integer) to provena_worker;
grant execute on function private.restamp_outcome_events(text, integer) to provena_worker;

-- ---------------------------------------------------------------------------
-- 9. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature record;
  role_name text;
  table_name text;
  privilege_name text;
begin
  foreach table_name in array array['outcome_events', 'outcome_projection_cursors'] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.array_agg(policy_row.polname::text
          order by policy_row.polname collate pg_catalog."C")
        from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name))
        is distinct from array['backup_select']
    then
      raise exception 'An outcome record table lacks its row level security: %', table_name;
    end if;
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_dataset_reader',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      foreach privilege_name in array array[
        'select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'
      ] loop
        if pg_catalog.has_table_privilege(role_name, pg_catalog.to_regclass('app.' || table_name),
          privilege_name)
        then
          raise exception 'An outcome record table is open to a runtime: % for %',
            table_name, role_name;
        end if;
      end loop;
    end loop;
    if not pg_catalog.has_table_privilege('provena_backup',
      pg_catalog.to_regclass('app.' || table_name), 'select')
    then
      raise exception 'The backup role cannot read an outcome record table: %', table_name;
    end if;
  end loop;

  if (select pg_catalog.count(*) from app.outcome_projection_cursors) <> 11
    or (select pg_catalog.array_agg(cursor_row.source_kind order by cursor_row.source_kind
        collate pg_catalog."C") from app.outcome_projection_cursors as cursor_row)
      is distinct from array[
        'autonomous_judgement', 'autonomous_review_decision', 'candidate_state_event',
        'chat_review_action', 'chat_run_result', 'employer_restamp', 'reply_label_event',
        'submission_decision', 'submission_decision_correction', 'training_use_restamp',
        'triage_close_feedback']
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.outcome_events'::pg_catalog.regclass
        and trigger_row.tgname = 'outcome_events_protect' and not trigger_row.tgisinternal)
    or pg_catalog.to_regclass('app.outcome_events_supersedes_idx') is null
    or pg_catalog.to_regclass('app.outcome_events_person_idx') is null
    or pg_catalog.to_regclass('app.outcome_events_employer_pending_idx') is null
  then
    raise exception 'The outcome record objects are incomplete.';
  end if;

  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like 'outcome\_event\_%'
        or proc_row.proname in (
          'company_training_use_at', 'project_outcome_events', 'restamp_outcome_events',
          'detach_person_from_outcome_events', 'protect_outcome_event'))
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'provena_dataset_reader', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.signature, 'EXECUTE') <> (
        role_name = 'provena_worker' and function_signature.function_name in (
          'project_outcome_events', 'restamp_outcome_events'))
      then
        raise exception 'An outcome record function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and proc_row.prosecdef
        and proc_row.proconfig = array['search_path=""']
    ) then
      raise exception 'An outcome record function is not a security definer: %',
        function_signature.signature;
    end if;
    if exists (
      select 1
      from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_type as type_row
        on type_row.oid = proc_row.prorettype
          or type_row.oid = any (proc_row.proargtypes::pg_catalog.oid[])
          or type_row.oid = any (coalesce(proc_row.proallargtypes, '{}'::pg_catalog.oid[]))
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and type_row.typtype = 'e'
    ) then
      raise exception 'An outcome record function names an enum type: %',
        function_signature.signature;
    end if;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and (proc_row.proname like 'outcome\_event\_%'
          or proc_row.proname in (
            'company_training_use_at', 'project_outcome_events', 'restamp_outcome_events',
            'detach_person_from_outcome_events', 'protect_outcome_event'))) <> 23
  then
    raise exception 'An outcome record function is missing.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_class as class_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
    where namespace_row.nspname = 'app'
      and class_row.relname like 'outcome\_%'
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.outcome_events'::pg_catalog.regclass,
        'app.outcome_projection_cursors'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid in (
        'app.outcome_events'::pg_catalog.regclass,
        'app.outcome_projection_cursors'::pg_catalog.regclass)
      and attribute_row.attnum > 0 and not attribute_row.attisdropped
      and pg_catalog.char_length(attribute_row.attname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where (proc_row.proname like 'outcome\_event\_%'
        or proc_row.proname in (
          'company_training_use_at', 'project_outcome_events', 'restamp_outcome_events',
          'detach_person_from_outcome_events', 'protect_outcome_event'))
      and pg_catalog.char_length(proc_row.proname::text) >= 63
  ) then
    raise exception 'An outcome record identifier is too long.';
  end if;
end
$check$;

-- Additive: two tables, a guard trigger and twenty-three functions: two worker doors, the erasure door that
-- no runtime holds, the guard and the helpers. Only the worker build
-- of this release calls the doors, an older worker never calling them, so the ledger floor and the web
-- minimum stay where the previous head left them and the worker's minimum moves. No existing function,
-- table, grant or screen changes, and no runtime reads the new tables.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133903', '20261130133859', null);

reset search_path;
reset role;

commit;
