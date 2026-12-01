begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-796. One-click review decisions with undo, for Roles of the persona mode. A Member approves a
-- card with no reason or rejects it with exactly one, in one call, and the decision records what was
-- on screen: the judgement, its verdict, the time spent, the willingness read shown and the sort of
-- the queue. A Member who decided can take a decision back while the policy's window is open. An
-- undo is a new row that supersedes the decision it takes back; nothing is edited or erased. An
-- undone approval closes its candidacy through the pipeline's own transition, only while nothing was
-- published, drafted or sent, and a second approval reopens that same candidacy.
--
-- 1. Two columns on the decisions (the willingness read shown and the queue sort), a key on the move
--    reads for the foreign key, the decision, candidacy and picks checks widened under their own
--    names to the two undo kinds, and a check that holds an undo's shape.
-- 2. A chain guard: an undo takes back the kind of row it names, and an approval after an undone
--    approval carries that approval's candidacy.
-- 3. Helpers, granted to no runtime: is-answer, the undo window, the candidacy an undone approval
--    closed, the reasons an undo is refused, and the source test for the pipeline's switch.
-- 4. private.transition_candidate gains one term in the condition of its PRO-527 switch guard, by the
--    marker patch PRO-527 used. Nothing else in it changes.
-- 5. Two web doors, decide and undo.
-- 6. Seven readers that counted the head of every chain now count answers only, replaced whole with
--    the live body and the one term. The weekly approval count and the weekly target hold already
--    read approvals that no later row replaced, so an undone approval does not count and they are
--    not replaced.
-- 7. Two reader doors beside the old ones: the learning attempt that reads answers only, for the
--    worker, and the learning replay that trains on answers only, for the release operator. The old
--    doors stay for a deployed build and are not edited.
--
-- Nothing is sent and no provider is called. Events and audit rows carry identifiers only.
--
-- Rolling compatibility. The new columns are nullable. An older web build parses a queue read that
-- can now list an undo decision and fails on it, and an older worker calls a learning door that
-- refuses an undo head, so the ledger floor and every runtime minimum move to this revision and an
-- older build fails readiness instead of a click.
--
-- Locks. A decision takes the Company for share, the Role for share, the person for no key update,
-- for an approval the contact safety subjects, then the result and, for an undo or a reopening, the
-- candidacy for update. The publish door takes the person, the subjects and the candidacy in the
-- same order, so a decision and a publish of one candidacy serialize on the person.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_name text;
  expectation record;
  transition_definition text;
begin
  foreach required_name in array array[
    'app.autonomous_sourcing_review_decisions', 'app.autonomous_sourcing_results',
    'app.autonomous_sourcing_judgements', 'app.autonomous_sourcing_move_reads',
    'app.autonomous_sourcing_settings', 'app.autonomous_sourcing_policy_versions',
    'app.candidacies', 'app.candidate_state_events', 'app.campaign_memberships',
    'app.message_drafts', 'app.messages', 'app.sequence_enrollments',
    'app.idempotency_records', 'app.contact_safety_subjects', 'app.audit_events']
  loop
    if pg_catalog.to_regclass(required_name) is null then
      raise exception 'The one-click review rely on % and it is missing.', required_name;
    end if;
  end loop;
  foreach required_name in array array[
    'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamp with time zone,uuid,jsonb)',
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)',
    'private.find_person_suppression(uuid,uuid)',
    'private.person_contact_identifiers(uuid)',
    'private.autonomous_sourcing_result_reviewable(text,boolean)',
    'private.autonomous_sourcing_target_is_excluded(uuid,uuid)',
    'private.autonomous_sourcing_result_employer_state(uuid,uuid)',
    'private.autonomous_sourcing_review_picks_valid(text,text[])',
    'private.current_autonomous_sourcing_policy()',
    'private.autonomous_sourcing_week_approvals(uuid,date,text)',
    'private.autonomous_sourcing_next_round_hold(uuid)',
    'private.autonomous_sourcing_learning_example_kind(text,text)',
    'private.company_training_use_allowed_at(uuid,timestamp with time zone)']
  loop
    if pg_catalog.to_regprocedure(required_name) is null then
      raise exception 'The one-click review rely on % and it is missing.', required_name;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
      and attribute_row.attname = 'persona_mode' and not attribute_row.attisdropped
  ) or not exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
      and attribute_row.attname = 'review_undo_hours' and not attribute_row.attisdropped
  ) then
    raise exception 'The one-click review rely on the persona mode and the undo window and they are missing.';
  end if;

  -- The bodies this migration replaces or copies are the ones it was written against, so a change
  -- another migration made in the meantime fails here instead of being overwritten.
  for expectation in
    select * from (values
    ('private.autonomous_sourcing_cycle_review_counts(uuid)', '063073bc3746b2d2d1700554521b4b56'),
    ('private.autonomous_sourcing_decisions_since_cycle(uuid)', '0ba11661b26c2172aede3f1be0c6b583'),
    ('private.autonomous_sourcing_learning_new_decision_count(uuid)', '05ea1bd0e09b0cde213de762cab0164b'),
    ('private.autonomous_sourcing_company_approval_stats(uuid)', '10671acfb8a3b511a016aaa65bdd4a0f'),
    ('private.autonomous_sourcing_review_metric_rows(uuid, timestamp with time zone, timestamp with time zone)', '8e11a750a96134e12b04670610364d81'),
    ('private.autonomous_sourcing_judge_replay_eligible(uuid, timestamp with time zone)', '0b33e8d703274e0e870422266caebbac'),
    ('private.autonomous_sourcing_waiting_results(uuid, uuid)', '75096665c43b63a4120f9e854a72af3a'),
    ('private.begin_autonomous_sourcing_learning_attempt_v2(uuid, uuid)', '62a61e6fd9fa64bf0f375e504c9efcba'),
    ('private.request_autonomous_sourcing_learning_replay(uuid, uuid, uuid, uuid, integer, integer, bigint, integer, uuid, uuid, boolean)', '230f371e52178389ad50d4e5c5d45287')
    ) as expected (signature, body_hash)
  loop
    if (select pg_catalog.md5(proc_row.prosrc) from pg_catalog.pg_proc as proc_row
        where proc_row.oid = expectation.signature::pg_catalog.regprocedure)
      is distinct from expectation.body_hash then
      raise exception 'The body of % is not the one the one-click review was written against.',
        expectation.signature;
    end if;
  end loop;

  -- The weekly approval count and the hold read approvals no later row replaced, which already
  -- leaves an undone approval out.
  for expectation in
    select * from (values
      ('private.autonomous_sourcing_week_approvals(uuid,date,text)'),
      ('private.autonomous_sourcing_next_round_hold(uuid)')
    ) as expected (signature)
  loop
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = expectation.signature::pg_catalog.regprocedure
        and pg_catalog.strpos(proc_row.prosrc, 'decision_row.decision = ''approved''') > 0
        and pg_catalog.strpos(proc_row.prosrc,
          'later_row.supersedes_decision_id = decision_row.id') > 0
    ) then
      raise exception 'The approvals of % no longer count the approvals no later decision replaced.',
        expectation.signature;
    end if;
  end loop;

  select pg_catalog.pg_get_functiondef(
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)'::pg_catalog.regprocedure)
  into strict transition_definition;
  if pg_catalog.strpos(transition_definition, 'autonomous_sourcing_candidacy_switch_source_valid') > 0 then
    raise exception 'The one-click review switch source test already exists.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
      and attribute_row.attname in ('move_read_id', 'queue_sort') and not attribute_row.attisdropped
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname in (
      'autonomous_sourcing_move_reads_id_judgement_key',
      'autonomous_sourcing_review_decisions_move_read_fkey',
      'autonomous_sourcing_review_decisions_queue_sort_check',
      'autonomous_sourcing_review_decisions_undo_shape_check')
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.pronamespace = (select namespace_row.oid from pg_catalog.pg_namespace as namespace_row
        where namespace_row.nspname = 'private')
      and proc_row.proname in (
        'decide_autonomous_sourcing_result', 'undo_autonomous_sourcing_review_decision',
        'begin_autonomous_sourcing_learning_attempt_v3',
        'request_autonomous_sourcing_learning_replay_v2',
        'autonomous_sourcing_review_decision_is_answer', 'autonomous_sourcing_review_undo_open',
        'autonomous_sourcing_undone_candidacy', 'autonomous_sourcing_review_decision_undo_refusal',
        'autonomous_sourcing_candidacy_switch_source_valid',
        'guard_autonomous_sourcing_review_decision_chain')
  ) then
    raise exception 'The one-click review objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Columns, keys and checks
-- ---------------------------------------------------------------------------

-- The decision names the willingness read the Member saw by (id, judgement), so the read can only be
-- one of the judgement the decision names. The pair is trivially unique because the read has its own
-- primary key; it exists for the foreign key.
alter table app.autonomous_sourcing_move_reads
  add constraint autonomous_sourcing_move_reads_id_judgement_key unique (id, judgement_id);

alter table app.autonomous_sourcing_review_decisions
  add column move_read_id uuid,
  add column queue_sort text,
  add constraint autonomous_sourcing_review_decisions_queue_sort_check check (
    queue_sort is null or queue_sort in ('fit', 'willingness')),
  add constraint autonomous_sourcing_review_decisions_move_read_fkey
    foreign key (move_read_id, judgement_id)
    references app.autonomous_sourcing_move_reads (id, judgement_id) on delete restrict;

create index autonomous_sourcing_review_decisions_move_read_idx
  on app.autonomous_sourcing_review_decisions (move_read_id)
  where move_read_id is not null;

-- The checks that name the two decisions of the old doors are widened under the same names. Each is
-- dropped and added not valid, then validated, so no row is judged before the whole table is read.
alter table app.autonomous_sourcing_review_decisions
  drop constraint autonomous_sourcing_review_decisions_decision_check,
  drop constraint autonomous_sourcing_review_decisions_candidacy_check,
  drop constraint autonomous_sourcing_review_decisions_picks_check,
  add constraint autonomous_sourcing_review_decisions_decision_check check (
    decision in ('approved', 'rejected', 'approval_undone', 'rejection_undone')) not valid,
  add constraint autonomous_sourcing_review_decisions_candidacy_check check (
    (decision in ('approved', 'approval_undone')) = (candidacy_id is not null)) not valid,
  add constraint autonomous_sourcing_review_decisions_picks_check check (
    case when decision in ('approval_undone', 'rejection_undone')
      then pg_catalog.cardinality(quick_picks) = 0
      else private.autonomous_sourcing_review_picks_valid(decision, quick_picks) end) not valid,
  add constraint autonomous_sourcing_review_decisions_undo_shape_check check (
    decision not in ('approval_undone', 'rejection_undone')
    or (supersedes_decision_id is not null and note is null and dwell_ms is null
      and move_read_id is null and queue_sort is null)) not valid;

alter table app.autonomous_sourcing_review_decisions
  validate constraint autonomous_sourcing_review_decisions_decision_check;
alter table app.autonomous_sourcing_review_decisions
  validate constraint autonomous_sourcing_review_decisions_candidacy_check;
alter table app.autonomous_sourcing_review_decisions
  validate constraint autonomous_sourcing_review_decisions_picks_check;
alter table app.autonomous_sourcing_review_decisions
  validate constraint autonomous_sourcing_review_decisions_undo_shape_check;

-- ---------------------------------------------------------------------------
-- 2. The chain guard
-- ---------------------------------------------------------------------------

-- An undo names the kind of row it takes back, and an approval that follows an undone approval
-- names the candidacy that approval closed. Every other pair is left to the doors: a fixture or an
-- older door may write any answer over any answer, as before. A row whose predecessor is missing
-- is left to the foreign key.
create function private.guard_autonomous_sourcing_review_decision_chain()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  prior_row app.autonomous_sourcing_review_decisions%rowtype;
begin
  if new.supersedes_decision_id is null then
    return new;
  end if;
  select decision_row.* into prior_row
  from app.autonomous_sourcing_review_decisions as decision_row
  where decision_row.id = new.supersedes_decision_id and decision_row.result_id = new.result_id;
  if prior_row.id is null then
    return new;
  end if;
  if (new.decision = 'approval_undone'
      and (prior_row.decision <> 'approved'
        or new.candidacy_id is distinct from prior_row.candidacy_id))
    or (new.decision = 'rejection_undone' and prior_row.decision <> 'rejected')
    or (new.decision = 'approved' and prior_row.decision = 'approval_undone'
      and new.candidacy_id is distinct from prior_row.candidacy_id)
  then
    raise exception using errcode = '23514',
      constraint = 'autonomous_sourcing_review_decisions_chain_guard',
      message = 'A review decision chain holds a pair of decisions that cannot follow each other.';
  end if;
  return new;
end
$function$;

create trigger autonomous_sourcing_review_decisions_chain_guard
  before insert on app.autonomous_sourcing_review_decisions
  for each row execute function private.guard_autonomous_sourcing_review_decision_chain();

-- ---------------------------------------------------------------------------
-- 3. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Whether a decision is an answer, an approval or a rejection, and not an undo. The head of a
-- result's chain is chosen first and filtered by this, so an undo head means no decision.
create function private.autonomous_sourcing_review_decision_is_answer(p_decision text)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(p_decision in ('approved', 'rejected'), false)
$function$;

-- Whether a decision made at p_decided_at can still be taken back at p_now. The bound is closed:
-- at exactly p_decided_at plus the hours the window is shut. A whole number of hours has no day or
-- month part, so the sum does not depend on the session's time zone. Vectors shared with the domain.
create function private.autonomous_sourcing_review_undo_open(
  p_decided_at timestamptz, p_hours integer, p_now timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_now < p_decided_at + p_hours * interval '1 hour'
$function$;

-- The candidacy a result's undone approval closed, while nothing has moved it since: the head of
-- the result's chain is an approval_undone, the candidacy is cpl_rejected, and its newest state
-- event is that undo's. A second decision of the result reopens this candidacy and the result
-- waits again despite it. Null in every other case.
create function private.autonomous_sourcing_undone_candidacy(p_result_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select head_row.candidacy_id
  from (
    select decision_row.id, decision_row.decision, decision_row.candidacy_id
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = p_result_id
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
    order by decision_row.decided_at desc, decision_row.id desc
    limit 1
  ) as head_row
  join app.candidacies as candidacy_row on candidacy_row.id = head_row.candidacy_id
  join app.candidate_state_events as event_row on event_row.id = candidacy_row.current_state_event_id
  where head_row.decision = 'approval_undone'
    and candidacy_row.current_pipeline_state = 'cpl_rejected'::app.candidate_pipeline_state
    and event_row.source_type = 'autonomous_sourcing_review_decision'
    and event_row.source_id = head_row.id
$function$;

-- Why a decision cannot be taken back now, or null when it can: the first of not_found, not_undoable
-- (an undo cannot be undone), superseded (a later row replaced it), not_decider (only the Member who
-- decided), undo_window_closed (the current policy's review_undo_hours), and for an approval
-- candidate_published (the candidacy left the Ready pool or has a membership), outreach_started (a
-- draft, a message or an enrollment names the candidacy) and state_conflict (the candidacy's newest
-- state event is not this approval's). The undo door and the review queue read it.
create function private.autonomous_sourcing_review_decision_undo_refusal(
  p_decision_id uuid, p_member_id uuid, p_now timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  decision_record app.autonomous_sourcing_review_decisions%rowtype;
  candidacy_record app.candidacies%rowtype;
  undo_hours integer;
begin
  select decision_row.* into decision_record
  from app.autonomous_sourcing_review_decisions as decision_row
  where decision_row.id = p_decision_id;
  if decision_record.id is null then
    return 'not_found';
  end if;
  if not private.autonomous_sourcing_review_decision_is_answer(decision_record.decision) then
    return 'not_undoable';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_review_decisions as later_row
    where later_row.supersedes_decision_id = decision_record.id
  ) then
    return 'superseded';
  end if;
  if decision_record.decided_by_member_id is distinct from p_member_id then
    return 'not_decider';
  end if;
  select policy_row.review_undo_hours::integer into undo_hours
  from private.current_autonomous_sourcing_policy() as policy_row;
  if undo_hours is null
    or not private.autonomous_sourcing_review_undo_open(
      decision_record.decided_at, undo_hours, p_now) then
    return 'undo_window_closed';
  end if;
  if decision_record.decision = 'approved' then
    select candidacy_row.* into candidacy_record
    from app.candidacies as candidacy_row
    where candidacy_row.id = decision_record.candidacy_id;
    if candidacy_record.id is null
      or candidacy_record.current_pipeline_state
        is distinct from 'cpl_approved'::app.candidate_pipeline_state
      or exists (
        select 1 from app.campaign_memberships as membership_row
        where membership_row.candidacy_id = candidacy_record.id)
    then
      return 'candidate_published';
    end if;
    if exists (
        select 1 from app.message_drafts as draft_row
        where draft_row.candidacy_id = candidacy_record.id)
      or exists (
        select 1 from app.messages as message_row
        where message_row.candidacy_id = candidacy_record.id)
      or exists (
        select 1 from app.sequence_enrollments as enrollment_row
        where enrollment_row.candidacy_id = candidacy_record.id)
    then
      return 'outreach_started';
    end if;
    if not exists (
      select 1 from app.candidate_state_events as event_row
      where event_row.id = candidacy_record.current_state_event_id
        and event_row.to_state = 'cpl_approved'::app.candidate_pipeline_state
        and event_row.source_type = 'autonomous_sourcing_review_decision'
        and event_row.source_id = decision_record.id
    ) then
      return 'state_conflict';
    end if;
  end if;
  return null;
end
$function$;

-- Whether a switch between cpl_approved and cpl_rejected is an autonomous review decision of the
-- candidacy that replaces an earlier one: an approval_undone for cpl_rejected, or an approval that
-- replaces an approval_undone for cpl_approved. private.transition_candidate asks it before it
-- applies the review-action rule of PRO-527, and a source it does not accept still meets that rule.
create function private.autonomous_sourcing_candidacy_switch_source_valid(
  p_candidacy_id uuid, p_to_state app.candidate_pipeline_state, p_source_type text, p_source_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    p_source_type = 'autonomous_sourcing_review_decision'
    and p_source_id is not null
    and exists (
      select 1
      from app.autonomous_sourcing_review_decisions as decision_row
      join app.autonomous_sourcing_review_decisions as prior_row
        on prior_row.id = decision_row.supersedes_decision_id
        and prior_row.result_id = decision_row.result_id
      where decision_row.id = p_source_id
        and decision_row.candidacy_id = p_candidacy_id
        and ((p_to_state = 'cpl_rejected'::app.candidate_pipeline_state
            and decision_row.decision = 'approval_undone')
          or (p_to_state = 'cpl_approved'::app.candidate_pipeline_state
            and decision_row.decision = 'approved'
            and prior_row.decision = 'approval_undone'))),
    false)
$function$;

-- ---------------------------------------------------------------------------
-- 4. The pipeline's guard on the switch between approved and rejected
-- ---------------------------------------------------------------------------

-- PRO-527 accepts cpl_approved to cpl_rejected and back only from a review action that replaces an
-- earlier one. An autonomous decision of the candidacy that replaces an earlier one is the same kind
-- of fact, so the guard asks private.autonomous_sourcing_candidacy_switch_source_valid first and a
-- source it does not accept still meets the rule of PRO-527 unchanged. The marker is the whole
-- condition and must occur once, or the migration refuses.
do $patch_transition$
declare
  signature constant text := 'private.transition_candidate(uuid, app.candidate_pipeline_state, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid, text, bigint, timestamp with time zone, uuid, uuid, jsonb)';
  marker constant text := $marker$    if normalized_source_type <> 'review_action' or p_source_id is null
      or not exists (
        select 1 from app.review_actions as switch_action
        where switch_action.id = p_source_id
          and switch_action.candidacy_id = target.id
          and switch_action.action = (case p_to_state
            when 'cpl_rejected'::app.candidate_pipeline_state then 'reject'
            else 'approve' end)::app.review_action
          and switch_action.supersedes_review_action_id is not null
      )
    then
$marker$;
  replacement constant text := $replacement$    if not private.autonomous_sourcing_candidacy_switch_source_valid(
        target.id, p_to_state, normalized_source_type, p_source_id)
      and (normalized_source_type <> 'review_action' or p_source_id is null
      or not exists (
        select 1 from app.review_actions as switch_action
        where switch_action.id = p_source_id
          and switch_action.candidacy_id = target.id
          and switch_action.action = (case p_to_state
            when 'cpl_rejected'::app.candidate_pipeline_state then 'reject'
            else 'approve' end)::app.review_action
          and switch_action.supersedes_review_action_id is not null
      ))
    then
$replacement$;
  definition text;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(signature::pg_catalog.regprocedure)
  into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'Unexpected definition of transition_candidate: found % occurrences of the switch marker.',
      occurrences;
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch_transition$;

-- ---------------------------------------------------------------------------
-- 5. Web door: decide a card in one action
-- ---------------------------------------------------------------------------

-- A Member approves a result with no reason or rejects it with exactly one. The decision records
-- what was on screen: the judgement shown, its verdict, the time spent, the willingness read shown
-- (or none) and the sort of the queue. An approval opens a normal Ready pool candidacy of origin
-- autonomous_sourcing, or reopens the one an undone approval closed, and sends nothing. It serves
-- role_personas Roles only. Input errors and the answers that name no card state write nothing; every
-- answer after the locks, a refusal included, is stored under the key so a repeat of the request
-- returns the first outcome.
create function private.decide_autonomous_sourcing_result(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_result_id uuid,
  p_decision text,
  p_judgement_id uuid,
  p_move_read_id uuid,
  p_queue_sort text,
  p_quick_picks text[],
  p_note text,
  p_dwell_ms integer,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  decision_id uuid,
  candidacy_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  result_record app.autonomous_sourcing_results%rowtype;
  judgement_record app.autonomous_sourcing_judgements%rowtype;
  head_record app.autonomous_sourcing_review_decisions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  open_record record;
  transition_record record;
  subject record;
  person_id_value uuid;
  new_subject_id uuid;
  new_subject_ids uuid[] := array[]::uuid[];
  undone_candidacy_id uuid;
  candidacy_lock_version bigint;
  request_scope text;
  request_hash text;
  note_value text;
  sorted_picks text[];
  new_decision_id uuid := pg_catalog.gen_random_uuid();
  decided_time timestamptz := pg_catalog.transaction_timestamp();
  answer_outcome text;
  answer_decision_id uuid;
  answer_candidacy_id uuid;
  violated_constraint text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, false;
    return;
  end if;

  if p_role_id is null or p_result_id is null or p_decision is null or p_judgement_id is null
    or p_quick_picks is null or p_idempotency_key is null or p_correlation_id is null
    or not private.autonomous_sourcing_review_decision_is_answer(p_decision)
    or (p_queue_sort is not null and p_queue_sort not in ('fit', 'willingness'))
    or (p_dwell_ms is not null and p_dwell_ms not between 0 and 3600000) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- Company, then Role, in the order the other Role doors lock them.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for share;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- A note of only whitespace is no note.
  note_value := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  if p_note is not null and pg_catalog.regexp_replace(
    pg_catalog.replace(pg_catalog.replace(p_note, pg_catalog.chr(133), ''), pg_catalog.chr(65279), ''),
    '[[:space:]   -     　]', '', 'g') = '' then
    note_value := null;
  end if;
  select coalesce(pg_catalog.array_agg(pick.code order by pick.code), array[]::text[])
  into sorted_picks
  from pg_catalog.unnest(p_quick_picks) as pick(code);

  -- The scope the review doors share, so one key cannot name two decisions; the hash carries the
  -- command, so a key reused for another command is an idempotency_conflict.
  request_scope := 'autonomous_sourcing.review:' || p_actor_member_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'decide_autonomous_sourcing_result',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'resultId', p_result_id,
      'decision', p_decision,
      'judgementId', p_judgement_id,
      'moveReadId', p_move_read_id,
      'queueSort', p_queue_sort,
      'quickPicks', pg_catalog.to_jsonb(sorted_picks),
      'note', note_value,
      'dwellMs', p_dwell_ms)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished request answers before any check of the state as it is now.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.response_json ->> 'outcome' is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, false;
      return;
    end if;
    return query select idempotency_record.response_json ->> 'outcome',
      (idempotency_record.response_json ->> 'decisionId')::uuid,
      (idempotency_record.response_json ->> 'candidacyId')::uuid, true;
    return;
  end if;

  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- The mode never moves back, so the row is read without a lock.
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  if settings_record.role_id is null
    or settings_record.persona_mode is distinct from 'role_personas' then
    return query select 'mode_mismatch'::text, null::uuid, null::uuid, false;
    return;
  end if;

  if pg_catalog.char_length(p_note) > 2000 then
    return query select 'note_too_long'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if not private.autonomous_sourcing_review_picks_valid(p_decision, p_quick_picks)
    or (p_decision = 'rejected' and pg_catalog.cardinality(p_quick_picks) > 1) then
    return query select 'reason_invalid'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if (p_decision = 'rejected' and pg_catalog.cardinality(p_quick_picks) = 0)
    or ('other' = any (p_quick_picks) and note_value is null) then
    return query select 'reason_required'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- The person is found without a lock, then locked before anything that depends on them: the
  -- person, then for an approval the company's contact safety subjects, then the result. A
  -- suppression locks the same subjects, so an approval and a new suppression serialize.
  select result_row.person_id into person_id_value
  from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result_id and result_row.role_id = p_role_id;
  if person_id_value is null then
    return query select 'not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;
  perform 1 from app.people as person_row where person_row.id = person_id_value
  for no key update;
  if p_decision = 'approved' then
    for subject in
      select 'person'::text as kind, person_id_value::text as key
      union
      select identifier.kind, identifier.normalized_value
      from private.person_contact_identifiers(person_id_value) as identifier
      order by kind, key
    loop
      new_subject_id := null;
      insert into app.contact_safety_subjects (company_id, subject_kind, subject_key)
      values (company_record.id, subject.kind, subject.key)
      on conflict (company_id, subject_kind, subject_key) do nothing
      returning id into new_subject_id;
      if new_subject_id is not null then
        new_subject_ids := pg_catalog.array_append(new_subject_ids, new_subject_id);
      end if;
      perform 1 from app.contact_safety_subjects as subject_row
      where subject_row.company_id = company_record.id
        and subject_row.subject_kind = subject.kind
        and subject_row.subject_key = subject.key
      for update;
    end loop;
  end if;

  select result_row.* into result_record
  from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result_id
  for update;
  if result_record.id is null
    or result_record.role_id is distinct from p_role_id
    or result_record.person_id is distinct from person_id_value then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'state_conflict'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- A concurrent request with the same key finished while this one waited.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.response_json ->> 'outcome' is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, false;
      return;
    end if;
    return query select idempotency_record.response_json ->> 'outcome',
      (idempotency_record.response_json ->> 'decisionId')::uuid,
      (idempotency_record.response_json ->> 'candidacyId')::uuid, true;
    return;
  end if;

  -- From here every answer is stored under the key. The head of the result's chain is the one row no
  -- other row supersedes; an undo head means nobody has decided it.
  <<door>>
  loop
    select decision_row.* into head_record
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = p_result_id
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
    order by decision_row.decided_at desc, decision_row.id desc
    limit 1;
    if head_record.id is not null
      and private.autonomous_sourcing_review_decision_is_answer(head_record.decision) then
      answer_outcome := 'already_decided';
      answer_decision_id := head_record.id;
      exit door;
    end if;
    if not private.autonomous_sourcing_result_reviewable(
      result_record.status, result_record.reject_sample) then
      answer_outcome := 'not_reviewable';
      exit door;
    end if;

    select judgement_row.* into judgement_record
    from app.autonomous_sourcing_judgements as judgement_row
    where judgement_row.result_id = p_result_id and judgement_row.status = 'judged'
    order by judgement_row.created_at desc, judgement_row.id desc
    limit 1;
    if judgement_record.id is null then
      answer_outcome := 'not_reviewable';
      exit door;
    end if;
    -- The card the Member saw is the result's newest judged judgement, and the willingness read on
    -- it, if any, is a settled read of that judgement.
    if judgement_record.id is distinct from p_judgement_id then
      answer_outcome := 'stale_card';
      exit door;
    end if;
    if p_move_read_id is not null and not exists (
      select 1 from app.autonomous_sourcing_move_reads as read_row
      where read_row.id = p_move_read_id
        and read_row.result_id = p_result_id
        and read_row.role_id = p_role_id
        and read_row.judgement_id = judgement_record.id
        and read_row.status <> 'reading'
    ) then
      answer_outcome := 'stale_card';
      exit door;
    end if;

    if p_decision = 'rejected' then
      insert into app.autonomous_sourcing_review_decisions (
        id, role_id, result_id, person_id, cycle_id, decision, quick_picks, note,
        judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
        decided_by_member_id, decided_at, judgement_id, dwell_ms, move_read_id, queue_sort
      ) values (
        new_decision_id, p_role_id, p_result_id, person_id_value, judgement_record.cycle_id,
        'rejected', p_quick_picks, note_value, judgement_record.verdict,
        result_record.reject_sample, head_record.id, null,
        p_actor_member_id, decided_time, judgement_record.id, p_dwell_ms, p_move_read_id,
        p_queue_sort);
      update app.autonomous_sourcing_results as result_row set
        status = 'rejected',
        lock_version = result_row.lock_version + 1,
        updated_at = decided_time
      where result_row.id = p_result_id;
      insert into app.audit_events (
        action, resource_type, resource_id, actor_kind, member_id, request_id,
        correlation_id, after_json, occurred_at
      ) values (
        'autonomous_sourcing.result_rejected', 'autonomous_sourcing_result', p_result_id,
        'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id,
        pg_catalog.jsonb_build_object(
          'roleId', p_role_id,
          'resultId', p_result_id,
          'decisionId', new_decision_id,
          'supersedesDecisionId', head_record.id,
          'quickPicks', pg_catalog.to_jsonb(p_quick_picks),
          'oneClick', true),
        decided_time);
      answer_outcome := 'rejected';
      answer_decision_id := new_decision_id;
      exit door;
    end if;

    if (result_record.target_company_id is not null
        and private.autonomous_sourcing_target_is_excluded(
          p_role_id, result_record.target_company_id))
      or private.autonomous_sourcing_result_employer_state(
        p_role_id, result_record.id) = 'above' then
      answer_outcome := 'employer_excluded';
      exit door;
    end if;
    if private.find_person_suppression(company_record.id, person_id_value) is not null then
      answer_outcome := 'suppressed';
      exit door;
    end if;
    -- The one candidacy the Role may hold for the person is the one an undone approval closed, and
    -- only while nothing has moved it since.
    undone_candidacy_id := private.autonomous_sourcing_undone_candidacy(p_result_id);
    if exists (
      select 1 from app.candidacies as candidacy_row
      where candidacy_row.role_id = p_role_id and candidacy_row.person_id = person_id_value
        and candidacy_row.id is distinct from undone_candidacy_id
    ) then
      answer_outcome := 'already_in_pipeline';
      exit door;
    end if;

    if undone_candidacy_id is not null then
      select candidacy_row.lock_version into candidacy_lock_version
      from app.candidacies as candidacy_row
      where candidacy_row.id = undone_candidacy_id
      for update;
      answer_candidacy_id := undone_candidacy_id;
      insert into app.autonomous_sourcing_review_decisions (
        id, role_id, result_id, person_id, cycle_id, decision, quick_picks, note,
        judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
        decided_by_member_id, decided_at, judgement_id, dwell_ms, move_read_id, queue_sort
      ) values (
        new_decision_id, p_role_id, p_result_id, person_id_value, judgement_record.cycle_id,
        'approved', p_quick_picks, note_value, judgement_record.verdict,
        result_record.reject_sample, head_record.id, answer_candidacy_id,
        p_actor_member_id, decided_time, judgement_record.id, p_dwell_ms, p_move_read_id,
        p_queue_sort);
      update app.candidacies as candidacy_row set
        current_profile_snapshot_id = judgement_record.profile_snapshot_id
      where candidacy_row.id = answer_candidacy_id;
      select * into transition_record from private.transition_candidate(
        answer_candidacy_id, 'cpl_approved'::app.candidate_pipeline_state,
        'member'::app.actor_kind, p_actor_member_id, null, null, null,
        'autonomous_sourcing_review_decision', new_decision_id, null,
        candidacy_lock_version, decided_time, p_correlation_id, null,
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'resultId', p_result_id,
          'decisionId', new_decision_id,
          'judgementId', judgement_record.id,
          'profileSnapshotId', judgement_record.profile_snapshot_id));
    else
      -- A candidacy another transaction is inserting right now surfaces as a unique violation of
      -- the Role and person key, which is the same refusal.
      begin
        select * into open_record from private.open_candidacy(
          p_role_id, person_id_value, 'member'::app.actor_kind, p_actor_member_id,
          null, null, null, 'autonomous_sourcing_result', p_result_id, decided_time,
          p_correlation_id,
          pg_catalog.jsonb_build_object('schemaVersion', 1, 'resultId', p_result_id));
      exception when unique_violation then
        get stacked diagnostics violated_constraint = constraint_name;
        if violated_constraint is distinct from 'candidacies_role_person_key' then
          raise;
        end if;
        answer_outcome := 'already_in_pipeline';
        exit door;
      end;
      if open_record.outcome = 'already_open' then
        answer_outcome := 'already_in_pipeline';
        exit door;
      end if;
      if open_record.outcome is distinct from 'opened' then
        raise exception using errcode = '40001', message = 'autonomous candidacy open failed';
      end if;
      answer_candidacy_id := open_record.candidacy_id;
      update app.candidacies as candidacy_row set
        origin = 'autonomous_sourcing',
        current_profile_snapshot_id = judgement_record.profile_snapshot_id
      where candidacy_row.id = answer_candidacy_id;
      insert into app.autonomous_sourcing_review_decisions (
        id, role_id, result_id, person_id, cycle_id, decision, quick_picks, note,
        judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
        decided_by_member_id, decided_at, judgement_id, dwell_ms, move_read_id, queue_sort
      ) values (
        new_decision_id, p_role_id, p_result_id, person_id_value, judgement_record.cycle_id,
        'approved', p_quick_picks, note_value, judgement_record.verdict,
        result_record.reject_sample, head_record.id, answer_candidacy_id,
        p_actor_member_id, decided_time, judgement_record.id, p_dwell_ms, p_move_read_id,
        p_queue_sort);
      select * into transition_record from private.transition_candidate(
        answer_candidacy_id, 'cpl_approved'::app.candidate_pipeline_state,
        'member'::app.actor_kind, p_actor_member_id, null, null, null,
        'autonomous_sourcing_review_decision', new_decision_id, null, 0, decided_time,
        p_correlation_id, null,
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'resultId', p_result_id,
          'decisionId', new_decision_id,
          'judgementId', judgement_record.id,
          'profileSnapshotId', judgement_record.profile_snapshot_id));
    end if;
    if transition_record.outcome is distinct from 'transitioned' then
      raise exception using errcode = '40001', message = 'autonomous approval transition failed';
    end if;

    update app.autonomous_sourcing_results as result_row set
      status = 'approved',
      lock_version = result_row.lock_version + 1,
      updated_at = decided_time
    where result_row.id = p_result_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, request_id,
      correlation_id, after_json, occurred_at
    ) values (
      'autonomous_sourcing.result_approved', 'autonomous_sourcing_result', p_result_id,
      'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'roleId', p_role_id,
        'resultId', p_result_id,
        'decisionId', new_decision_id,
        'candidacyId', answer_candidacy_id,
        'transitionEventId', transition_record.state_event_id,
        'supersedesDecisionId', head_record.id,
        'quickPicks', pg_catalog.to_jsonb(p_quick_picks),
        'oneClick', true),
      decided_time);
    answer_outcome := 'approved';
    answer_decision_id := new_decision_id;
    exit door;
  end loop;

  -- A refusal keeps nothing it inserted for the check; an approval keeps its subjects.
  if answer_outcome is distinct from 'approved' then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    answer_candidacy_id := null;
  end if;
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    case when answer_outcome in ('approved', 'rejected')
      then 'autonomous_sourcing_review_decision' end,
    case when answer_outcome in ('approved', 'rejected') then new_decision_id end,
    pg_catalog.jsonb_build_object(
      'outcome', answer_outcome,
      'decisionId', answer_decision_id,
      'candidacyId', answer_candidacy_id),
    decided_time, decided_time, decided_time + interval '24 hours');

  return query select answer_outcome, answer_decision_id, answer_candidacy_id, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Web door: take a decision back
-- ---------------------------------------------------------------------------

-- The Member who decided takes the decision back while the policy's window is open. An undo is a new
-- row that supersedes the decision and carries no reason, note, time, read or sort; the card waits
-- again. An undone approval closes its candidacy through private.transition_candidate, and only
-- while the candidacy is still in the Ready pool and nothing was published, drafted or sent. The
-- person, the result and the candidacy are locked in the order the publish door locks the person and
-- the candidacy, so an undo and a publish of the same candidacy cannot both win. Every answer after
-- the locks is stored under the key.
create function private.undo_autonomous_sourcing_review_decision(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_decision_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  undo_decision_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  decision_record app.autonomous_sourcing_review_decisions%rowtype;
  result_record app.autonomous_sourcing_results%rowtype;
  candidacy_record app.candidacies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  transition_record record;
  request_scope text;
  request_hash text;
  new_undo_id uuid := pg_catalog.gen_random_uuid();
  undone_time timestamptz := pg_catalog.transaction_timestamp();
  answer_outcome text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, false;
    return;
  end if;

  if p_role_id is null or p_decision_id is null or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, false;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for share;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, false;
    return;
  end if;

  request_scope := 'autonomous_sourcing.review:' || p_actor_member_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'undo_autonomous_sourcing_review_decision',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'decisionId', p_decision_id)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.response_json ->> 'outcome' is null then
      return query select 'idempotency_conflict'::text, null::uuid, false;
      return;
    end if;
    return query select idempotency_record.response_json ->> 'outcome',
      (idempotency_record.response_json ->> 'undoDecisionId')::uuid, true;
    return;
  end if;

  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, false;
    return;
  end if;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  if settings_record.role_id is null
    or settings_record.persona_mode is distinct from 'role_personas' then
    return query select 'mode_mismatch'::text, null::uuid, false;
    return;
  end if;

  select decision_row.* into decision_record
  from app.autonomous_sourcing_review_decisions as decision_row
  where decision_row.id = p_decision_id and decision_row.role_id = p_role_id;
  if decision_record.id is null then
    return query select 'not_found'::text, null::uuid, false;
    return;
  end if;

  -- The person, the result, then the candidacy.
  perform 1 from app.people as person_row where person_row.id = decision_record.person_id
  for no key update;
  select result_row.* into result_record
  from app.autonomous_sourcing_results as result_row
  where result_row.id = decision_record.result_id
  for update;
  if decision_record.candidacy_id is not null then
    select candidacy_row.* into candidacy_record
    from app.candidacies as candidacy_row
    where candidacy_row.id = decision_record.candidacy_id
    for update;
  end if;

  -- A concurrent request with the same key finished while this one waited.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.response_json ->> 'outcome' is null then
      return query select 'idempotency_conflict'::text, null::uuid, false;
      return;
    end if;
    return query select idempotency_record.response_json ->> 'outcome',
      (idempotency_record.response_json ->> 'undoDecisionId')::uuid, true;
    return;
  end if;

  <<door>>
  loop
    answer_outcome := private.autonomous_sourcing_review_decision_undo_refusal(
      decision_record.id, p_actor_member_id, undone_time);
    if answer_outcome is not null then
      exit door;
    end if;

    insert into app.autonomous_sourcing_review_decisions (
      id, role_id, result_id, person_id, cycle_id, decision, quick_picks, note,
      judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
      decided_by_member_id, decided_at, judgement_id, dwell_ms, move_read_id, queue_sort
    ) values (
      new_undo_id, decision_record.role_id, decision_record.result_id, decision_record.person_id,
      decision_record.cycle_id,
      case decision_record.decision when 'approved' then 'approval_undone'
        else 'rejection_undone' end,
      array[]::text[], null, decision_record.judge_verdict, decision_record.reject_sample,
      decision_record.id, decision_record.candidacy_id,
      p_actor_member_id, undone_time, decision_record.judgement_id, null, null, null);

    if decision_record.decision = 'approved' then
      select * into transition_record from private.transition_candidate(
        candidacy_record.id, 'cpl_rejected'::app.candidate_pipeline_state,
        'member'::app.actor_kind, p_actor_member_id, null, null, null,
        'autonomous_sourcing_review_decision', new_undo_id,
        'autonomous_sourcing_review_undone', candidacy_record.lock_version, undone_time,
        p_correlation_id, null,
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'resultId', decision_record.result_id,
          'decisionId', new_undo_id,
          'undoneDecisionId', decision_record.id));
      if transition_record.outcome is distinct from 'transitioned' then
        raise exception using errcode = '40001', message = 'autonomous approval undo transition failed';
      end if;
    end if;

    update app.autonomous_sourcing_results as result_row set
      status = case when result_record.reject_sample then 'hidden' else 'queued' end,
      lock_version = result_row.lock_version + 1,
      updated_at = undone_time
    where result_row.id = decision_record.result_id;

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, request_id,
      correlation_id, after_json, occurred_at
    ) values (
      'autonomous_sourcing.review_decision_undone', 'autonomous_sourcing_result',
      decision_record.result_id, 'member'::app.actor_kind, p_actor_member_id,
      p_idempotency_key, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'roleId', p_role_id,
        'resultId', decision_record.result_id,
        'undoDecisionId', new_undo_id,
        'undoneDecisionId', decision_record.id,
        'undoneKind', decision_record.decision,
        'candidacyId', decision_record.candidacy_id),
      undone_time);
    answer_outcome := 'undone';
    exit door;
  end loop;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    case when answer_outcome = 'undone' then 'autonomous_sourcing_review_decision' end,
    case when answer_outcome = 'undone' then new_undo_id end,
    pg_catalog.jsonb_build_object(
      'outcome', answer_outcome,
      'undoDecisionId', case when answer_outcome = 'undone' then new_undo_id end),
    undone_time, undone_time, undone_time + interval '24 hours');

  return query select answer_outcome,
    case when answer_outcome = 'undone' then new_undo_id end, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Readers that count current decisions
-- ---------------------------------------------------------------------------

-- Each reader below chose the head of a result's chain and counted it. With undo rows the head can be
-- an undo, which is no decision. Each is replaced whole, with its signature and shape, and the live
-- body gains the one term; the head is still chosen before the answer filter, so an earlier answer of
-- an undone result is never counted.

-- The results a Member can decide now. The live body, with one term changed: a person with a
-- candidacy is in the pipeline and the card is left out, unless the candidacy is the one the
-- result's own undone approval closed, which the card reopens.
create or replace function private.autonomous_sourcing_waiting_results(
  p_role_id uuid,
  p_cycle_id uuid
)
returns table (result_id uuid, cycle_id uuid, reject_sample boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select result_row.id, judgement_row.cycle_id, result_row.reject_sample
  from app.roles as role_row
  join app.autonomous_sourcing_results as result_row
    on result_row.role_id = role_row.id
  join lateral (
    select latest.cycle_id
    from app.autonomous_sourcing_judgements as latest
    where latest.result_id = result_row.id and latest.status = 'judged'
    order by latest.created_at desc, latest.id desc
    limit 1
  ) as judgement_row on true
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = result_row.profile_snapshot_id
    and snapshot_row.person_id = result_row.person_id
    and snapshot_row.profile_redacted_at is null
  where role_row.id = p_role_id
    and (p_cycle_id is null or judgement_row.cycle_id = p_cycle_id)
    and private.autonomous_sourcing_result_reviewable(
      result_row.status, result_row.reject_sample)
    and not exists (
      select 1
      from private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
      where ruled.target_company_id = result_row.target_company_id)
    and private.autonomous_sourcing_employer_state(
      p_role_id, snapshot_row.profile_json) <> 'above'
    and private.find_person_suppression(role_row.company_id, result_row.person_id) is null
    and not exists (
      select 1 from app.candidacies as candidacy_row
      where candidacy_row.role_id = p_role_id
        and candidacy_row.person_id = result_row.person_id
        and candidacy_row.id is distinct from
          private.autonomous_sourcing_undone_candidacy(result_row.id));
$function$;

-- What Members did with one cycle's results. decided_count are the current answers on the cycle's
-- results: a decision a later one supersedes is not counted, so a changed mind counts once, and the
-- head of an undone result is an undo, which is no answer. The live body, with that one term added.
create or replace function private.autonomous_sourcing_cycle_review_counts(p_cycle_id uuid)
returns table (
  queued_count integer,
  waiting_count integer,
  decided_count integer,
  decided_non_sample integer,
  approved_non_sample integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    cycle_row.queued_count,
    (select pg_catalog.count(*)::integer
      from private.autonomous_sourcing_waiting_results(cycle_row.role_id, cycle_row.id)),
    decided.total_count,
    decided.non_sample_count,
    decided.approved_count
  from app.autonomous_sourcing_cycles as cycle_row
  cross join lateral (
    select
      pg_catalog.count(*)::integer as total_count,
      (pg_catalog.count(*) filter (where not decision_row.reject_sample))::integer
        as non_sample_count,
      (pg_catalog.count(*) filter (
        where not decision_row.reject_sample and decision_row.decision = 'approved'
      ))::integer as approved_count
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.cycle_id = cycle_row.id
      and decision_row.role_id = cycle_row.role_id
      and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
  ) as decided
  where cycle_row.id = p_cycle_id;
$function$;

-- How many current answers the Members made since the Role's newest cycle was created, the reject
-- sample included. An undo head is no answer. The live body, with that one term added.
create or replace function private.autonomous_sourcing_decisions_since_cycle(p_role_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  switched_time timestamptz;
  since_time timestamptz;
begin
  select setting_row.enabled_changed_at into switched_time
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select cycle_row.created_at into since_time
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id and cycle_row.created_at >= switched_time
  order by cycle_row.cycle_number desc
  limit 1;
  if since_time is null then
    return null;
  end if;
  return (
    select pg_catalog.count(*)::integer
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.role_id = p_role_id
      and decision_row.decided_at >= since_time
      and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id));
end
$function$;

-- How many current answers of a Role are newer than the watermark of the learnings in force. An undo
-- head is no answer. The live body, with that one term added.
create or replace function private.autonomous_sourcing_learning_new_decision_count(p_role_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.count(*)::integer
  from app.autonomous_sourcing_review_decisions as decision_row
  left join app.autonomous_sourcing_learnings as pointer_row
    on pointer_row.role_id = decision_row.role_id
  left join app.autonomous_sourcing_learning_versions as version_row
    on version_row.id = pointer_row.current_version_id
    and version_row.role_id = pointer_row.role_id
  where decision_row.role_id = p_role_id
    and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
    and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id)
    and (version_row.decisions_through_at is null
      or (decision_row.decided_at, decision_row.id)
        > (version_row.decisions_through_at, version_row.decisions_through_id));
$function$;

-- The decisions of each company of a Role, counted over current answers: a decision a later one
-- supersedes is not counted, nor an undo head, nor one on the reject sample. The live body, with the
-- answer term added.
create or replace function private.autonomous_sourcing_company_approval_stats(p_role_id uuid)
returns table (target_company_id uuid, decided_count integer, approved_count integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    result_row.target_company_id,
    pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where decision_row.decision = 'approved'))::integer
  from app.autonomous_sourcing_review_decisions as decision_row
  join app.autonomous_sourcing_results as result_row
    on result_row.id = decision_row.result_id
    and result_row.role_id = decision_row.role_id
  where decision_row.role_id = p_role_id
    and not decision_row.reject_sample
    and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
    and not exists (
      select 1
      from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id)
  group by result_row.target_company_id;
$function$;

-- The shown results of a scope. current_decision is the answer the result held at p_as_of and null
-- while the head of its chain is an undo: the result is undecided and back in the queue. The live
-- body, with that one term changed.
create or replace function private.autonomous_sourcing_review_metric_rows(
  p_role_id uuid,
  p_as_of timestamptz,
  p_window_start timestamptz
)
returns table (
  role_id uuid,
  cycle_id uuid,
  cycle_number integer,
  judge_prompt_version_id uuid,
  policy_version_id uuid,
  population text,
  verdict text,
  source_group text,
  signal_kinds text[],
  current_decision text,
  has_original boolean,
  original_dwell_ms integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    cycle_row.role_id,
    cycle_row.id,
    cycle_row.cycle_number,
    cycle_row.judgement_prompt_version_id,
    cycle_row.policy_version_id,
    case when judgement_row.verdict = 'no' then 'sample' else 'queue' end,
    judgement_row.verdict,
    target_row.source_group,
    search_row.market_signal_kinds,
    case when private.autonomous_sourcing_review_decision_is_answer(current_row.decision)
      then current_row.decision end,
    original_row.id is not null,
    original_row.dwell_ms
  from app.autonomous_sourcing_results as result_row
  cross join lateral (
    select latest.*
    from app.autonomous_sourcing_judgements as latest
    where latest.result_id = result_row.id
      and latest.status = 'judged'
      and latest.created_at <= p_as_of
    order by latest.created_at desc, latest.id desc
    limit 1
  ) as judgement_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = judgement_row.cycle_id
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = result_row.target_company_id
  join app.autonomous_sourcing_searches as search_row on search_row.id = result_row.search_id
  left join lateral (
    select decision_row.decision
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = result_row.id
      and decision_row.role_id = result_row.role_id
      and decision_row.decided_at <= p_as_of
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id
          and later_row.decided_at <= p_as_of)
    order by decision_row.decided_at desc, decision_row.id desc
    limit 1
  ) as current_row on true
  left join lateral (
    select first_row.id, first_row.dwell_ms
    from app.autonomous_sourcing_review_decisions as first_row
    where first_row.result_id = result_row.id
      and first_row.role_id = result_row.role_id
      and first_row.supersedes_decision_id is null
      and first_row.decided_at <= p_as_of
    limit 1
  ) as original_row on true
  where (p_role_id is null or result_row.role_id = p_role_id)
    and cycle_row.created_at <= p_as_of
    and (p_window_start is null or cycle_row.created_at > p_window_start)
    and (judgement_row.verdict in ('strong', 'maybe')
      or (judgement_row.verdict = 'no'
        and result_row.reject_sample
        and cycle_row.reject_sample_drawn_at is not null
        and cycle_row.reject_sample_drawn_at <= p_as_of));
$function$;

-- The current answers of a scope as of a time, each with why it is left out, if it is. A result's
-- current decision is the one no decision made by the time supersedes, and only an approval or a
-- rejection is an answer: an undo head is not listed. The live body, with that one term added.
create or replace function private.autonomous_sourcing_judge_replay_eligible(
  p_role_id uuid,
  p_as_of timestamptz
)
returns table (
  result_id uuid,
  role_id uuid,
  decision_id uuid,
  judgement_id uuid,
  human_decision text,
  reject_sample boolean,
  decided_at timestamptz,
  original_verdict text,
  original_prompt_version_id uuid,
  role_brain_version_id uuid,
  learnings_version_id uuid,
  projection_version integer,
  profile_snapshot_id uuid,
  estimated_characters integer,
  exclusion text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    result_row.id,
    result_row.role_id,
    decision_row.id,
    judgement_row.id,
    decision_row.decision,
    decision_row.reject_sample,
    decision_row.decided_at,
    judgement_row.verdict,
    judgement_row.prompt_version_id,
    judgement_row.role_brain_version_id,
    judgement_row.learnings_version_id,
    judgement_row.projection_version::integer,
    judgement_row.profile_snapshot_id,
    600 + coalesce(pg_catalog.length(snapshot_row.profile_json ->> 'profileText'), 0),
    case
      when not private.company_training_use_allowed_at(role_row.company_id, decision_row.decided_at)
        or not private.company_training_use_allowed_at(role_row.company_id, p_as_of)
        then 'consent'
      when snapshot_row.profile_redacted_at is not null then 'redacted'
      when judgement_row.projection_version::integer
        <> private.autonomous_sourcing_judge_projection_version() then 'projection'
      when private.find_person_suppression(role_row.company_id, result_row.person_id)
        is not null then 'suppressed'
    end
  from app.autonomous_sourcing_review_decisions as decision_row
  join app.autonomous_sourcing_results as result_row
    on result_row.id = decision_row.result_id and result_row.role_id = decision_row.role_id
  join app.roles as role_row on role_row.id = decision_row.role_id
  join app.autonomous_sourcing_judgements as judgement_row
    on judgement_row.id = decision_row.judgement_id
    and judgement_row.result_id = decision_row.result_id
    and judgement_row.status = 'judged'
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = judgement_row.profile_snapshot_id
  where (p_role_id is null or decision_row.role_id = p_role_id)
    and decision_row.decided_at <= p_as_of
    and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
    and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id
        and later_row.decided_at <= p_as_of)
  order by decision_row.decided_at desc, decision_row.id desc;
$function$;

-- ---------------------------------------------------------------------------
-- 8. Reader doors beside the old ones
-- ---------------------------------------------------------------------------

-- The learning attempt door that reads answers only: the live body of the second door, with both
-- selections of the Role's decisions (whether there is any, and the newest the agent reads) restricted
-- to the head of each result's chain when that is an approval or a rejection. A Role whose newest
-- decisions include an undo no longer reaches the table of run decisions with a kind it refuses. The
-- earlier doors stay for a deployed worker and are not edited. Worker only.
create function private.begin_autonomous_sourcing_learning_attempt_v3(
  p_run_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  ai_run_id uuid,
  attempt_number integer,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  context_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  job_run_record app.job_runs%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  pointer_record app.autonomous_sourcing_learnings%rowtype;
  reserve bigint := private.autonomous_sourcing_learning_reserve_micro_usd();
  effective_cap bigint;
  next_attempt integer;
  created_run_id uuid := pg_catalog.gen_random_uuid();
  begun_time timestamptz := pg_catalog.transaction_timestamp();
  any_decision boolean;
  sent_count integer;
  role_brain_json jsonb;
  lines_json jsonb;
  dismissed_json jsonb;
  decisions_json jsonb;
  human_total integer;
  item_limit constant integer := 1256;
begin
  if p_run_id is null or p_claim_token is null then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id
  for update;
  if run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id
  for update;

  if run_record.status <> 'drafting'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= begun_time
  then
    return query select 'stale'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  if run_record.attempt_count >= 2 then
    return query select 'attempts_exhausted'::text, null::uuid, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  -- An attempt still open under a live claim has not settled, so none begins.
  if run_record.current_ai_run_id is not null
    and private.ai_run_is_open(run_record.current_ai_run_id) then
    return query select 'stale'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = run_record.role_id;
  if settings_record.role_id is null
    or not settings_record.enabled
    or settings_record.pause_reason is not null then
    return query select 'not_enabled'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = run_record.role_id;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = run_record.role_id;
  if brain_record.id is null
    or brain_record.current_version_id is null
    or brain_record.latest_approved_version_id
      is distinct from brain_record.current_version_id then
    return query select 'role_brain_not_approved'::text, null::uuid, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  -- The first attempt reads the active prompt and the current policy; the second
  -- keeps what the first pinned.
  if run_record.prompt_version_id is null then
    select prompt_row.* into prompt_record
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_learning'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null;
    select * into policy_record from private.current_autonomous_sourcing_policy();
  else
    select prompt_row.* into prompt_record
    from app.ai_prompt_versions as prompt_row
    where prompt_row.id = run_record.prompt_version_id
      and prompt_row.retired_at is null;
    select policy_row.* into policy_record
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.id = run_record.policy_version_id;
  end if;
  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(run_record.role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(run_record.role_id)
    + reserve > effective_cap then
    return query select 'monthly_cap_reached'::text, null::uuid, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  if run_record.base_lock_version is null then
    select exists (
      select 1
      from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.role_id = run_record.role_id
        and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
        and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id)
    ) into any_decision;
    if not any_decision then
      return query select 'no_decisions'::text, null::uuid, null::integer, null::uuid,
        null::text, null::text, null::jsonb, null::text, null::jsonb;
      return;
    end if;

    -- The pointer is read without its lock: a version and a lock version are one
    -- row, so they are a consistent pair, and completion compares both again
    -- under the lock.
    select pointer_row.* into pointer_record
    from app.autonomous_sourcing_learnings as pointer_row
    where pointer_row.role_id = run_record.role_id;

    insert into app.autonomous_sourcing_learning_run_decisions (
      run_id, role_id, ref_number, decision_id, decision, judge_verdict, kind,
      decided_at
    )
    select run_record.id, run_record.role_id,
      (pg_catalog.row_number() over (
        order by picked.decided_at desc, picked.id desc))::smallint,
      picked.id, picked.decision, picked.judge_verdict,
      private.autonomous_sourcing_learning_example_kind(
        picked.decision, picked.judge_verdict),
      picked.decided_at
    from (
      select decision_row.id, decision_row.decision, decision_row.judge_verdict,
        decision_row.decided_at
      from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.role_id = run_record.role_id
        and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
        and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id)
      order by decision_row.decided_at desc, decision_row.id desc
      limit policy_record.learning_decisions_max
    ) as picked;
    get diagnostics sent_count = row_count;

    update app.autonomous_sourcing_learning_runs as run_row set
      base_version_id = pointer_record.current_version_id,
      base_lock_version = coalesce(pointer_record.lock_version, 0),
      role_brain_version_id = brain_record.latest_approved_version_id,
      policy_version_id = policy_record.id,
      prompt_version_id = prompt_record.id,
      decisions_sent = sent_count
    where run_row.id = run_record.id;
  end if;

  next_attempt := run_record.attempt_count + 1;
  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id;

  select pg_catalog.jsonb_build_object(
    'antiPatterns', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'anti_pattern'), '[]'::jsonb),
    'locationRule', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'location_rule'), '[]'::jsonb),
    'mustHaves', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'must_have'), '[]'::jsonb),
    'niceToHaves', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'nice_to_have'), '[]'::jsonb),
    'seniority', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'seniority'), '[]'::jsonb),
    'targetBackgrounds', coalesce(pg_catalog.jsonb_agg(picked.item_text order by picked.ordinal)
      filter (where picked.section = 'target_background'), '[]'::jsonb))
  into role_brain_json
  from (
    select item_row.section, item_row.ordinal,
      private.autonomous_sourcing_whole_words(
        pg_catalog.btrim(item_row.display_text), item_limit) as item_text,
      pg_catalog.row_number() over (
        partition by item_row.section order by item_row.ordinal) as item_position
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = run_record.role_brain_version_id
      and item_row.section in (
        'anti_pattern', 'location_rule', 'must_have', 'nice_to_have', 'seniority',
        'target_background')
      and pg_catalog.btrim(item_row.display_text) <> ''
  ) as picked
  where picked.item_position <= 20;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'number', line_row.ordinal + 1,
      'origin', line_row.origin_kind,
      'text', line_row.display_text)
    order by line_row.ordinal), '[]'::jsonb),
    pg_catalog.count(*) filter (where line_row.origin_kind = 'human')
  into lines_json, human_total
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = run_record.base_version_id
    and line_row.role_id = run_record.role_id;

  select coalesce(pg_catalog.jsonb_agg(picked.display_text
    order by picked.created_at desc, picked.line_id), '[]'::jsonb)
  into dismissed_json
  from (
    select newest.display_text, newest.created_at, newest.line_id
    from (
      select distinct on (pg_catalog.lower(line_row.display_text))
        line_row.display_text, dismissal_row.created_at, dismissal_row.line_id
      from app.autonomous_sourcing_learning_dismissals as dismissal_row
      join app.autonomous_sourcing_learning_lines as line_row
        on line_row.id = dismissal_row.line_id
        and line_row.role_id = dismissal_row.role_id
      where dismissal_row.role_id = run_record.role_id
      order by pg_catalog.lower(line_row.display_text),
        dismissal_row.created_at desc, dismissal_row.line_id
    ) as newest
    order by newest.created_at desc, newest.line_id
    limit 30
  ) as picked;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'number', snapshot_row.ref_number,
      'decision', snapshot_row.decision,
      'judgeVerdict', snapshot_row.judge_verdict,
      'kind', snapshot_row.kind,
      'quickPicks', pg_catalog.to_jsonb(decision_row.quick_picks),
      'note', nullif(pg_catalog.btrim(decision_row.note), ''),
      'targetCompany', case when target_row.id is null then null
        else pg_catalog.jsonb_build_object(
          'name', target_row.name, 'group', target_row.source_group) end)
    order by snapshot_row.ref_number), '[]'::jsonb)
  into decisions_json
  from app.autonomous_sourcing_learning_run_decisions as snapshot_row
  join app.autonomous_sourcing_review_decisions as decision_row
    on decision_row.id = snapshot_row.decision_id
    and decision_row.role_id = snapshot_row.role_id
  left join app.autonomous_sourcing_results as result_row
    on result_row.id = decision_row.result_id
  left join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = result_row.target_company_id
    and target_row.role_id = snapshot_row.role_id
  where snapshot_row.run_id = run_record.id;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at
  ) values (
    created_run_id, 'autonomous_sourcing_learning', prompt_record.id,
    prompt_record.provider, prompt_record.model_default,
    'processing'::app.work_status,
    'autonomous-sourcing-learning:' || run_record.id::text || ':' || next_attempt::text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'runId', run_record.id,
      'roleId', run_record.role_id,
      'attemptNumber', next_attempt,
      'baseLearningsVersionId', run_record.base_version_id,
      'roleBrainVersionId', run_record.role_brain_version_id,
      'policyVersionId', run_record.policy_version_id,
      'promptVersionId', prompt_record.id,
      'decisionsSent', run_record.decisions_sent),
    begun_time
  );
  update app.autonomous_sourcing_learning_runs as run_row set
    attempt_count = next_attempt,
    current_ai_run_id = created_run_id,
    lock_version = run_row.lock_version + 1,
    updated_at = begun_time
  where run_row.id = run_record.id;

  return query select 'admitted'::text, created_run_id, next_attempt, prompt_record.id,
    prompt_record.model_default, prompt_record.prompt_template,
    prompt_record.output_schema_json, prompt_record.reasoning_effort,
    pg_catalog.jsonb_build_object(
      'roleBrain', role_brain_json,
      'lines', lines_json,
      'dismissedLines', dismissed_json,
      'decisions', decisions_json,
      'limits', pg_catalog.jsonb_build_object(
        'lines', policy_record.learning_lines_max,
        'examples', policy_record.learning_examples_max,
        'humanLines', human_total));
end
$function$;

-- The learning replay door that trains on answers only: the live body of the door, with both
-- selections of the training set (the count the estimate reports and the rows the request stores)
-- restricted to the head of each result's chain as of the cut-off when that is an approval or a
-- rejection. The scored set already reads private.autonomous_sourcing_judge_replay_eligible, replaced
-- above. The first door stays and is not edited. Release operator only.
create function private.request_autonomous_sourcing_learning_replay_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_learning_prompt_version_id uuid,
  p_role_id uuid,
  p_test_cycle_number integer,
  p_max_decisions integer,
  p_cost_cap_micro_usd bigint,
  p_accepted_max_model_calls integer,
  p_idempotency_key uuid,
  p_correlation_id uuid,
  p_dry_run boolean
)
returns table (
  outcome text,
  replay_id uuid,
  outbox_event_id uuid,
  test_cycle_number integer,
  training_cycle_number integer,
  cutoff_at timestamptz,
  training_decision_count integer,
  training_excluded_consent_count integer,
  scope_count integer,
  selected_count integer,
  excluded_consent_count integer,
  skipped_redacted_count integer,
  skipped_projection_count integer,
  skipped_suppressed_count integer,
  skipped_before_cutoff_count integer,
  estimated_batch_count integer,
  estimated_model_calls integer,
  max_model_calls integer,
  estimated_max_cost_micro_usd bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  learning_reserve constant bigint := private.autonomous_sourcing_learning_reserve_micro_usd();
  judge_reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  as_of timestamptz := pg_catalog.transaction_timestamp();
  actor_record app.members%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  judge_prompt_record app.ai_prompt_versions%rowtype;
  role_record app.roles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  test_cycle_record app.autonomous_sourcing_cycles%rowtype;
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  inserted_idempotency_id uuid;
  request_hash text;
  violated_constraint text;
  refusal text;
  result_outcome text;
  created_replay_id uuid := pg_catalog.gen_random_uuid();
  created_job_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  out_replay_id uuid;
  out_outbox_id uuid;
  test_id uuid;
  test_number integer;
  test_decided boolean;
  training_id uuid;
  training_number integer;
  cut_at timestamptz;
  base_id uuid;
  n_training integer;
  n_training_excluded integer;
  n_scope integer;
  n_consent integer;
  n_redacted integer;
  n_projection integer;
  n_suppressed integer;
  n_before integer;
  n_selected integer;
  n_batches integer;
  n_calls integer;
  n_max_calls integer;
  n_cost bigint;
  selected_rows jsonb;
  planned_items jsonb;
  scored_result_ids uuid[];
  replayed boolean := false;
begin
  <<door>>
  begin
    select member_row.* into actor_record
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status;
    if actor_record.id is null then
      result_outcome := 'actor_forbidden';
      exit door;
    end if;
    if p_learning_prompt_version_id is null or p_role_id is null or p_dry_run is null
      or (p_test_cycle_number is not null and p_test_cycle_number < 1)
      or p_max_decisions is null or p_max_decisions not between 1 and 1000
      or p_cost_cap_micro_usd is null or p_cost_cap_micro_usd < 1
      or p_cost_cap_micro_usd > 50000000
      or (not p_dry_run and (
        p_accepted_max_model_calls is null or p_accepted_max_model_calls < 1
        or p_idempotency_key is null or p_correlation_id is null)) then
      result_outcome := 'invalid_request';
      exit door;
    end if;
    if p_cost_cap_micro_usd < learning_reserve + judge_reserve then
      result_outcome := 'cost_cap_too_low';
      exit door;
    end if;

    if p_dry_run then
      select prompt_row.* into prompt_record
      from app.ai_prompt_versions as prompt_row
      where prompt_row.id = p_learning_prompt_version_id;
    else
      perform 1 from app.members as member_row
      where member_row.id = actor_record.id
        and member_row.auth_user_id = p_actor_auth_user_id
        and member_row.status = 'active'::app.member_status
      for share;
      if not found then
        result_outcome := 'actor_forbidden';
        exit door;
      end if;
      -- The row is held for share while the request is written, and never updated.
      select prompt_row.* into prompt_record
      from app.ai_prompt_versions as prompt_row
      where prompt_row.id = p_learning_prompt_version_id
      for share;
    end if;
    if prompt_record.id is null
      or prompt_record.capability <> 'autonomous_sourcing_learning' then
      result_outcome := 'learning_prompt_not_found';
      exit door;
    end if;
    if prompt_record.retired_at is not null then
      result_outcome := 'learning_prompt_retired';
      exit door;
    end if;
    if prompt_record.schema_hash is distinct from (
      select version_one.schema_hash from app.ai_prompt_versions as version_one
      where version_one.id = 'a9000000-0000-4000-8000-000000000001') then
      result_outcome := 'learning_prompt_schema_unsupported';
      exit door;
    end if;
    select role_row.* into role_record
    from app.roles as role_row
    where role_row.id = p_role_id;
    if role_record.id is null then
      result_outcome := 'role_not_found';
      exit door;
    end if;

    if not p_dry_run then
      perform private.sweep_autonomous_sourcing_judge_replays(as_of);

      request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'command', 'learning',
          'actorMemberId', p_actor_member_id,
          'actorAuthUserId', p_actor_auth_user_id,
          'learningPromptVersionId', p_learning_prompt_version_id,
          'roleId', p_role_id,
          'testCycleNumber', p_test_cycle_number,
          'maxDecisions', p_max_decisions,
          'costCapMicroUsd', p_cost_cap_micro_usd,
          'acceptedMaxModelCalls', p_accepted_max_model_calls)::text, 'UTF8'), 'sha256'), 'hex');
      insert into app.idempotency_records (
        scope, idempotency_key, request_hash, status, started_at, expires_at
      ) values (
        'autonomous_sourcing.judge_replay', p_idempotency_key::text, request_hash,
        'processing', as_of, as_of + interval '7 days'
      ) on conflict (scope, idempotency_key) do nothing
      returning id into inserted_idempotency_id;
      select record_row.* into idempotency_record
      from app.idempotency_records as record_row
      where record_row.scope = 'autonomous_sourcing.judge_replay'
        and record_row.idempotency_key = p_idempotency_key::text
      for update;
      if idempotency_record.request_hash is distinct from request_hash then
        result_outcome := 'idempotency_conflict';
        exit door;
      end if;
      if idempotency_record.status = 'completed' then
        select replay_row.* into replay_record
        from app.autonomous_sourcing_judge_replays as replay_row
        where replay_row.id = (idempotency_record.response_json ->> 'replayId')::uuid;
        result_outcome := 'replayed';
        replayed := true;
        out_replay_id := replay_record.id;
        out_outbox_id := (idempotency_record.response_json ->> 'outboxEventId')::uuid;
        select cycle_row.cycle_number into test_number
        from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.id = replay_record.test_cycle_id;
        select cycle_row.cycle_number into training_number
        from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.id = replay_record.training_cycle_id;
        cut_at := replay_record.learning_cutoff_at;
        n_training := replay_record.training_decision_count;
        n_training_excluded := replay_record.training_excluded_consent_count;
        n_scope := replay_record.scope_count;
        n_selected := replay_record.selected_count;
        n_consent := replay_record.excluded_consent_count;
        n_redacted := replay_record.skipped_redacted_count;
        n_projection := replay_record.skipped_projection_count;
        n_suppressed := replay_record.skipped_suppressed_count;
        n_before := replay_record.skipped_before_cutoff_count;
        exit door;
      elsif idempotency_record.status = 'failed' then
        result_outcome := idempotency_record.response_json ->> 'outcome';
        exit door;
      end if;
      if inserted_idempotency_id is null then
        result_outcome := 'idempotency_conflict';
        exit door;
      end if;
    end if;

    if exists (
      select 1 from app.autonomous_sourcing_judge_replays as replay_row
      where replay_row.status in ('queued', 'judging')) then
      refusal := 'replay_active';
    end if;

    -- The split. A named test cycle must exist and be decided; without one the newest decided cycle is
    -- the test cycle. The training cycle is the newest decided cycle before it.
    if refusal is null then
      if p_test_cycle_number is not null then
        select cycle_row.cycle_id, cycle_row.cycle_number, cycle_row.decided
        into test_id, test_number, test_decided
        from private.autonomous_sourcing_replay_decided_cycles(p_role_id) as cycle_row
        where cycle_row.cycle_number = p_test_cycle_number;
        if test_id is null then
          refusal := 'test_cycle_not_found';
        elsif not test_decided then
          refusal := 'test_cycle_not_decided';
        end if;
      else
        select cycle_row.cycle_id, cycle_row.cycle_number
        into test_id, test_number
        from private.autonomous_sourcing_replay_decided_cycles(p_role_id) as cycle_row
        where cycle_row.decided
        order by cycle_row.cycle_number desc
        limit 1;
        if test_id is null then
          refusal := 'too_few_decided_cycles';
        end if;
      end if;
    end if;
    if refusal is null then
      select cycle_row.cycle_id, cycle_row.cycle_number
      into training_id, training_number
      from private.autonomous_sourcing_replay_decided_cycles(p_role_id) as cycle_row
      where cycle_row.decided and cycle_row.cycle_number < test_number
      order by cycle_row.cycle_number desc
      limit 1;
      if training_id is null then
        refusal := 'too_few_decided_cycles';
      end if;
    end if;
    if refusal is null then
      select cycle_row.* into test_cycle_record
      from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.id = test_id;
      select prompt_row.* into judge_prompt_record
      from app.ai_prompt_versions as prompt_row
      where prompt_row.id = test_cycle_record.judgement_prompt_version_id;
      select policy_row.* into policy_record
      from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.id = test_cycle_record.policy_version_id;
      cut_at := test_cycle_record.created_at;
      if judge_prompt_record.retired_at is not null then
        refusal := 'judge_prompt_retired';
      end if;
    end if;

    -- The base learnings: the test cycle's pinned version, else the Role's newest version created before
    -- the cut-off, else none.
    if refusal is null then
      base_id := test_cycle_record.learnings_version_id;
      if base_id is null then
        select version_row.id into base_id
        from app.autonomous_sourcing_learning_versions as version_row
        where version_row.role_id = p_role_id and version_row.created_at < cut_at
        order by version_row.version_number desc
        limit 1;
      end if;
    end if;

    -- The scored set, in one statement: the counts, the receipt, the audit row and the stored results are
    -- one evaluation of the decisions. Only decisions of the test cycle's results made after the cut-off
    -- are scored; one made at or before it is counted and never scored.
    if refusal is null then
      with eligible as (
        select eligible_row.*, decision_row.cycle_id as decision_cycle_id
        from private.autonomous_sourcing_judge_replay_eligible(p_role_id, as_of) as eligible_row
        join app.autonomous_sourcing_review_decisions as decision_row
          on decision_row.id = eligible_row.decision_id
        where decision_row.cycle_id = test_id
      ), scored as (
        select eligible_row.* from eligible as eligible_row
        where eligible_row.decided_at > cut_at
      ), picked as (
        select scored_row.*,
          pg_catalog.row_number() over (
            order by scored_row.decided_at desc, scored_row.decision_id desc) as position
        from scored as scored_row
        where scored_row.exclusion is null
        order by scored_row.decided_at desc, scored_row.decision_id desc
        limit p_max_decisions
      )
      select
        (select pg_catalog.count(*) from scored)::integer,
        (select (pg_catalog.count(*) filter (where scored_row.exclusion = 'consent'))
          from scored as scored_row)::integer,
        (select (pg_catalog.count(*) filter (where scored_row.exclusion = 'redacted'))
          from scored as scored_row)::integer,
        (select (pg_catalog.count(*) filter (where scored_row.exclusion = 'projection'))
          from scored as scored_row)::integer,
        (select (pg_catalog.count(*) filter (where scored_row.exclusion = 'suppressed'))
          from scored as scored_row)::integer,
        (select pg_catalog.count(*) from eligible as eligible_row
          where eligible_row.decided_at <= cut_at)::integer,
        (select pg_catalog.count(*) from picked)::integer,
        (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'roleId', picked_row.role_id,
            'resultId', picked_row.result_id,
            'decisionId', picked_row.decision_id,
            'judgementId', picked_row.judgement_id,
            'humanDecision', picked_row.human_decision,
            'rejectSample', picked_row.reject_sample,
            'decidedAt', picked_row.decided_at,
            'originalVerdict', picked_row.original_verdict,
            'originalPromptVersionId', picked_row.original_prompt_version_id,
            'roleBrainVersionId', picked_row.role_brain_version_id,
            'projectionVersion', picked_row.projection_version,
            'profileSnapshotId', picked_row.profile_snapshot_id) order by picked_row.position),
          '[]'::jsonb) from picked as picked_row),
        (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'resultId', picked_row.result_id,
            'roleId', picked_row.role_id,
            'brainId', picked_row.role_brain_version_id,
            'learningsId', null,
            'characters', picked_row.estimated_characters,
            'position', picked_row.position) order by picked_row.position), '[]'::jsonb)
          from picked as picked_row),
        (select coalesce(pg_catalog.array_agg(picked_row.result_id), array[]::uuid[])
          from picked as picked_row)
      into n_scope, n_consent, n_redacted, n_projection, n_suppressed, n_before, n_selected,
        selected_rows, planned_items, scored_result_ids;
      if n_selected = 0 then
        refusal := 'nothing_to_replay';
      end if;
    end if;

    -- The training set: the Role's decisions made before the cut-off that were current at it, of a Company
    -- that allowed training use at the decision's time and at the request's, newest first up to the
    -- limit of the test cycle's policy version. A result that is scored is never in it.
    if refusal is null then
      select
        (pg_catalog.count(*) filter (where candidate.allowed))::integer,
        (pg_catalog.count(*) filter (where not candidate.allowed))::integer
      into n_training, n_training_excluded
      from (
        select
          private.company_training_use_allowed_at(role_record.company_id, decision_row.decided_at)
          and private.company_training_use_allowed_at(role_record.company_id, as_of) as allowed
        from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.role_id = p_role_id
          and decision_row.decided_at < cut_at
          and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
          and not exists (
            select 1 from app.autonomous_sourcing_review_decisions as later_row
            where later_row.supersedes_decision_id = decision_row.id
              and later_row.decided_at < cut_at)
          and decision_row.result_id <> all (scored_result_ids)
      ) as candidate;
      n_training := least(n_training, policy_record.learning_decisions_max);
      if n_training = 0 then
        refusal := 'no_training_decisions';
      end if;
    end if;

    if refusal is null then
      select (pg_catalog.count(distinct planned.batch_index))::integer into n_batches
      from private.autonomous_sourcing_judge_replay_plan(planned_items, 32000, 8) as planned;
      n_calls := 1 + n_batches;
      n_max_calls := 2 + 2 * n_batches;
      n_cost := 2 * learning_reserve + 2 * n_batches::bigint * judge_reserve;
      if not p_dry_run and p_accepted_max_model_calls < n_max_calls then
        refusal := 'estimate_exceeded';
      end if;
    end if;

    if refusal is not null then
      if not p_dry_run then
        update app.idempotency_records as record_row set
          status = 'failed',
          response_json = pg_catalog.jsonb_build_object('outcome', refusal),
          completed_at = as_of
        where record_row.id = idempotency_record.id;
      end if;
      result_outcome := refusal;
      exit door;
    end if;

    if p_dry_run then
      result_outcome := 'estimated';
      exit door;
    end if;

    begin
      -- The job run's outbox foreign key is not deferrable, so the event is written first. Everything
      -- the request writes is in this block, so a lost race for the one active replay writes nothing.
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id, causation_id
      ) values (
        created_outbox_id, 'autonomous_sourcing_judge_replay', created_replay_id,
        'provena/autonomous-sourcing-judge-replay.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'correlationId', p_correlation_id,
          'causationId', null,
          'outboxEventId', created_outbox_id,
          'companyId', null,
          'roleId', null,
          'candidacyId', null,
          'recordId', created_replay_id),
        1,
        'autonomous-sourcing-judge-replay.requested.v1:' || created_replay_id::text,
        p_correlation_id,
        null
      );
      insert into app.job_runs (
        id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id,
        workflow_outbox_event_id
      ) values (
        created_job_run_id, 'replay-autonomous-sourcing-judgement-v1', 'bulk',
        'autonomous_sourcing_judge_replay', created_replay_id,
        'pending'::app.work_status, 1, created_replay_id::text,
        pg_catalog.jsonb_build_object(
          'replayId', created_replay_id,
          'kind', 'learning',
          'promptVersionId', judge_prompt_record.id,
          'learningPromptVersionId', prompt_record.id,
          'roleId', p_role_id),
        p_correlation_id,
        created_outbox_id
      );
      insert into app.autonomous_sourcing_judge_replays (
        id, kind, role_id, prompt_version_id, learnings_version_id, max_decisions,
        cost_cap_micro_usd, scope_count, selected_count, excluded_consent_count,
        skipped_redacted_count, skipped_projection_count, skipped_suppressed_count,
        job_run_id, requested_by_member_id, correlation_id, created_at, updated_at,
        learning_prompt_version_id, test_cycle_id, training_cycle_id, learning_cutoff_at,
        learning_status, training_decision_count, training_excluded_consent_count,
        skipped_before_cutoff_count
      ) values (
        created_replay_id, 'learning', p_role_id, judge_prompt_record.id, base_id,
        p_max_decisions, p_cost_cap_micro_usd, n_scope, n_selected, n_consent, n_redacted,
        n_projection, n_suppressed, created_job_run_id, actor_record.id, p_correlation_id,
        as_of, as_of, prompt_record.id, test_id, training_id, cut_at, 'pending', n_training,
        n_training_excluded, n_before
      );
    exception when unique_violation then
      get stacked diagnostics violated_constraint = constraint_name;
      if violated_constraint
        is distinct from 'autonomous_sourcing_judge_replays_one_active_key' then
        raise;
      end if;
      update app.idempotency_records as record_row set
        status = 'failed',
        response_json = pg_catalog.jsonb_build_object('outcome', 'replay_active'),
        completed_at = as_of
      where record_row.id = idempotency_record.id;
      result_outcome := 'replay_active';
      exit door;
    end;

    insert into app.autonomous_sourcing_replay_training_decisions (
      replay_id, role_id, ref_number, decision_id, result_id, decision, judge_verdict, kind,
      decided_at, cutoff_at
    )
    select created_replay_id, p_role_id,
      (pg_catalog.row_number() over (
        order by picked.decided_at desc, picked.id desc))::smallint,
      picked.id, picked.result_id, picked.decision, picked.judge_verdict,
      private.autonomous_sourcing_learning_example_kind(picked.decision, picked.judge_verdict),
      picked.decided_at, cut_at
    from (
      select decision_row.id, decision_row.result_id, decision_row.decision,
        decision_row.judge_verdict, decision_row.decided_at
      from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.role_id = p_role_id
        and decision_row.decided_at < cut_at
        and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
        and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id
            and later_row.decided_at < cut_at)
        and decision_row.result_id <> all (scored_result_ids)
        and private.company_training_use_allowed_at(role_record.company_id, decision_row.decided_at)
        and private.company_training_use_allowed_at(role_record.company_id, as_of)
      order by decision_row.decided_at desc, decision_row.id desc
      limit policy_record.learning_decisions_max
    ) as picked;

    insert into app.autonomous_sourcing_judge_replay_results (
      replay_id, role_id, result_id, decision_id, judgement_id, human_decision, reject_sample,
      decided_at, original_verdict, original_prompt_version_id, role_brain_version_id,
      learnings_version_id, projection_version, profile_snapshot_id, created_at
    )
    select created_replay_id, picked_row."roleId", picked_row."resultId", picked_row."decisionId",
      picked_row."judgementId", picked_row."humanDecision", picked_row."rejectSample",
      picked_row."decidedAt", picked_row."originalVerdict", picked_row."originalPromptVersionId",
      picked_row."roleBrainVersionId", null, picked_row."projectionVersion",
      picked_row."profileSnapshotId", as_of
    from pg_catalog.jsonb_to_recordset(selected_rows) as picked_row(
      "roleId" uuid, "resultId" uuid, "decisionId" uuid, "judgementId" uuid,
      "humanDecision" text, "rejectSample" boolean, "decidedAt" timestamptz,
      "originalVerdict" text, "originalPromptVersionId" uuid, "roleBrainVersionId" uuid,
      "projectionVersion" integer, "profileSnapshotId" uuid);

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
      occurred_at
    ) values (
      'autonomous_sourcing.judge_replay_requested',
      'autonomous_sourcing_judge_replay', created_replay_id,
      'member'::app.actor_kind, actor_record.id, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'replayId', created_replay_id,
        'kind', 'learning',
        'jobRunId', created_job_run_id,
        'outboxEventId', created_outbox_id,
        'promptVersionId', judge_prompt_record.id,
        'learningPromptVersionId', prompt_record.id,
        'roleId', p_role_id,
        'testCycleNumber', test_number,
        'trainingCycleNumber', training_number,
        'cutoffAt', cut_at,
        'maxDecisions', p_max_decisions,
        'costCapMicroUsd', p_cost_cap_micro_usd,
        'acceptedMaxModelCalls', p_accepted_max_model_calls,
        'trainingDecisionCount', n_training,
        'trainingExcludedConsentCount', n_training_excluded,
        'scopeCount', n_scope,
        'selectedCount', n_selected,
        'excludedConsentCount', n_consent,
        'skippedRedactedCount', n_redacted,
        'skippedProjectionCount', n_projection,
        'skippedSuppressedCount', n_suppressed,
        'skippedBeforeCutoffCount', n_before,
        'estimatedBatchCount', n_batches,
        'estimatedModelCalls', n_calls,
        'maxModelCalls', n_max_calls),
      as_of);
    update app.idempotency_records as record_row set
      status = 'completed',
      resource_type = 'autonomous_sourcing_judge_replay',
      resource_id = created_replay_id,
      response_json = pg_catalog.jsonb_build_object(
        'outcome', 'requested',
        'replayId', created_replay_id,
        'outboxEventId', created_outbox_id),
      completed_at = as_of
    where record_row.id = idempotency_record.id;
    result_outcome := 'requested';
    out_replay_id := created_replay_id;
    out_outbox_id := created_outbox_id;
  end;

  return query select result_outcome, out_replay_id, out_outbox_id, test_number, training_number,
    cut_at, n_training, n_training_excluded, n_scope, n_selected, n_consent, n_redacted,
    n_projection, n_suppressed, n_before, n_batches, n_calls, n_max_calls, n_cost, replayed;
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments
-- ---------------------------------------------------------------------------

comment on table app.autonomous_sourcing_review_decisions is
  'PRO-631, PRO-636, PRO-796. A Member''s decision on one result, append-only. An approval or a rejection carries quick-pick reasons from the list for its side and an optional note; an approval_undone or a rejection_undone takes the decision it supersedes back and carries no pick, note, time, read or sort. A changed mind or an undo is a new row that supersedes the old one, a decision is superseded at most once, and a result has one original decision, so the chain of a result has one head. The head counts only when it is an approval or a rejection: an undo head means nobody has decided the result. An approval and its undo carry the candidacy the approval opened. Immutable. The note is Member-typed free text and can name people.';
comment on column app.autonomous_sourcing_review_decisions.move_read_id is
  'PRO-796. The willingness read the Member saw on the card when deciding, a settled read of the same judgement. Null when the card showed none. Never changes what the decision means.';
comment on column app.autonomous_sourcing_review_decisions.queue_sort is
  'PRO-796. The sort the queue was in when the card was decided: fit or willingness. Null when the client did not say.';
comment on constraint autonomous_sourcing_move_reads_id_judgement_key on app.autonomous_sourcing_move_reads is
  'PRO-796. The pair a review decision''s foreign key names, so a decision can only name a read of its own judgement. Trivially unique because the read has its own primary key.';
comment on constraint autonomous_sourcing_review_decisions_move_read_fkey on app.autonomous_sourcing_review_decisions is
  'PRO-796. The read a decision names belongs to the decision''s judgement. Restrict: neither is ever deleted. Not enforced while the read is null.';
comment on constraint autonomous_sourcing_review_decisions_queue_sort_check on app.autonomous_sourcing_review_decisions is
  'PRO-796. The queue sorts a client may name. A literal list that the domain list must equal.';
comment on constraint autonomous_sourcing_review_decisions_decision_check on app.autonomous_sourcing_review_decisions is
  'PRO-636, PRO-796. An approval, a rejection, or the undo of either. A literal list that the domain list must equal.';
comment on constraint autonomous_sourcing_review_decisions_candidacy_check on app.autonomous_sourcing_review_decisions is
  'PRO-636, PRO-796. An approval and its undo carry a candidacy of the same Role and person, and no other decision does.';
comment on constraint autonomous_sourcing_review_decisions_picks_check on app.autonomous_sourcing_review_decisions is
  'PRO-636, PRO-796. The picks are from the list of the decision''s side, and an undo has none.';
comment on constraint autonomous_sourcing_review_decisions_undo_shape_check on app.autonomous_sourcing_review_decisions is
  'PRO-796. An undo supersedes a decision and carries no note, time, read or sort, so it is only the fact that the earlier decision was taken back.';
comment on index app.autonomous_sourcing_review_decisions_move_read_idx is
  'PRO-796. Serves the restrict foreign key to the willingness read.';
comment on trigger autonomous_sourcing_review_decisions_chain_guard on app.autonomous_sourcing_review_decisions is
  'PRO-796. Before insert: an undo takes back the kind of row it names, and an approval after an undone approval carries that approval''s candidacy. Ordinary trigger, suspended while a backup is restored.';
comment on function private.guard_autonomous_sourcing_review_decision_chain() is
  'PRO-796. The chain guard of the review decisions. Trigger function, granted to no runtime role.';
comment on function private.autonomous_sourcing_review_decision_is_answer(text) is
  'PRO-796. True for an approval or a rejection and false for an undo or anything else. Readers choose the head of a result''s chain first and filter by this, so an undo head means no decision. Helper, granted to no runtime role.';
comment on function private.autonomous_sourcing_review_undo_open(timestamp with time zone, integer, timestamp with time zone) is
  'PRO-796. Whether a decision made at the first time can still be taken back at the last, given the window in whole hours. Closed at exactly the bound. The domain package executes the same vectors. Helper, granted to no runtime role.';
comment on function private.autonomous_sourcing_undone_candidacy(uuid) is
  'PRO-796. The candidacy a result''s undone approval closed while nothing has moved it since, else null. The waiting results and the decide door exempt it from the pipeline exclusion, and the review queue reads it. Helper, granted to no runtime role.';
comment on function private.autonomous_sourcing_review_decision_undo_refusal(uuid, uuid, timestamp with time zone) is
  'PRO-796. Why a decision cannot be taken back by a Member now, or null: not_found, not_undoable, superseded, not_decider, undo_window_closed, candidate_published, outreach_started or state_conflict, in that order. The undo door and the review queue read it. Helper, granted to no runtime role.';
comment on function private.autonomous_sourcing_candidacy_switch_source_valid(uuid, app.candidate_pipeline_state, text, uuid) is
  'PRO-796. True when a switch between cpl_approved and cpl_rejected names an autonomous review decision of the candidacy that replaces an earlier one: an approval_undone for cpl_rejected, or an approval that replaces an approval_undone for cpl_approved. private.transition_candidate asks it before the review-action rule of PRO-527. Helper, granted to no runtime role.';
comment on function private.decide_autonomous_sourcing_result(uuid, uuid, uuid, uuid, text, uuid, uuid, text, text[], text, integer, uuid, uuid) is
  'PRO-796. A Member approves a result with no reason or rejects it with exactly one, in one call, on a Role of the persona mode. Records the judgement shown, its verdict, the time spent, the willingness read shown and the queue sort. An approval opens a Ready pool candidacy of origin autonomous_sourcing, or reopens the one an undone approval closed, and sends nothing. Outcomes: approved, rejected, suppressed, already_in_pipeline, employer_excluded, already_decided, not_reviewable, stale_card, state_conflict, actor_forbidden, invalid_request, idempotency_conflict, not_found, role_inactive, mode_mismatch, note_too_long, reason_invalid, reason_required. Every answer after the locks is stored under the key, so a repeat returns the first outcome with was_replayed. Web only.';
comment on function private.undo_autonomous_sourcing_review_decision(uuid, uuid, uuid, uuid, uuid, uuid) is
  'PRO-796. The Member who decided takes a decision back inside the policy''s window. Writes an undo row that supersedes it; an undone approval closes its candidacy through private.transition_candidate while it is still in the Ready pool with nothing published, drafted or sent. The card waits again. Outcomes: undone, not_undoable, superseded, not_decider, undo_window_closed, candidate_published, outreach_started, state_conflict, actor_forbidden, invalid_request, idempotency_conflict, not_found, role_inactive, mode_mismatch. Every answer after the locks is stored under the key. Web only.';
comment on function private.begin_autonomous_sourcing_learning_attempt_v3(uuid, uuid) is
  'PRO-796. The learning attempt door as the new worker reads it: the second door with every selection of a Role''s decisions restricted to answers, so an undo head is never a decision the agent reads. Worker only.';
comment on function private.request_autonomous_sourcing_learning_replay_v2(uuid, uuid, uuid, uuid, integer, integer, bigint, integer, uuid, uuid, boolean) is
  'PRO-796. The learning replay door as the operator reads it: the first door with the training set restricted to the answers current at the cut-off. Release operator only.';
comment on function private.autonomous_sourcing_waiting_results(uuid, uuid) is
  'PRO-649. The results of a Role, or of one of its cycles when a cycle is given, that a Member can decide now, by the review queue''s rule: the judge queued it or it was drawn into the reject sample, the newest judged judgement names the cycle, the profile is not redacted, the person is not suppressed or already in the pipeline, and no exclusion covers the company. Its count equals the queue read''s waitingCount. Helper, granted to no runtime. PRO-796. The candidacy of the result''s own undone approval is left out of the pipeline exclusion, so an undone approval waits again.';
comment on function private.autonomous_sourcing_cycle_review_counts(uuid) is
  'PRO-649. One cycle''s queued count, the results a Member can still decide, the current decisions on its results and, without the reject sample, the decisions and the approvals among them. A decision a later one supersedes is not counted. No row for an unknown cycle. Helper, granted to no runtime. PRO-796. Decided counts the current answers, so an undone result is undecided and an answer counts once.';
comment on function private.autonomous_sourcing_decisions_since_cycle(uuid) is
  'PRO-649. The current decisions Members made since the Role''s newest cycle was created, the reject sample included; null before the first cycle since the switch was turned on. Helper, granted to no runtime. PRO-796. Counts the current answers, an undo head being no answer.';
comment on function private.autonomous_sourcing_learning_new_decision_count(uuid) is
  'PRO-647. How many of a Role''s current decisions are newer than the watermark of the learnings in force, every one when there is none. Helper, granted to no runtime. PRO-796. Counts the current answers, an undo head being no answer.';
comment on function private.autonomous_sourcing_company_approval_stats(uuid) is
  'PRO-648. For each target company of a Role with a decision, how many current non-sample decisions its results have and how many are approvals. A decision a later one supersedes is not current, and a decision on a result of the reject sample is left out. A result belongs to the company whose search found the person. Helper, granted to no runtime. PRO-796. Counts the current answers, an undo head being no answer.';
comment on function private.autonomous_sourcing_review_metric_rows(uuid, timestamp with time zone, timestamp with time zone) is
  'PRO-660. One row for each result a Member was shown, or could be shown, in a scope: its latest judged judgement made at or before the as-of time puts it in the queue (strong or maybe) or, for a result drawn into the reject sample by a cycle that drew it by then, in the sample (no). The cycle must be in scope: made at or before the as-of time and after the window start, for one Role or every Role. Each row carries the cycle, the judge prompt and settings versions the cycle pinned, the verdict, the target company''s source group, the search''s market signal kinds, the current decision as of the as-of time (a decision no decision made by then supersedes), whether an original decision exists and its dwell time. No note, quick pick, reason, name, person, snapshot, result, decision or judgement id. A helper; granted to no runtime role. PRO-796. current_decision is null while the head of the chain is an undo.';
comment on function private.autonomous_sourcing_judge_replay_eligible(uuid, timestamp with time zone) is
  'PRO-662. The current decisions of one Role or every Role as of a time, each with the one reason it is left out, if it is: consent (the Company did not allow training use at the decision''s time or the time asked), redacted, projection or suppressed. A current decision is the one no decision made by the time supersedes. Newest decision first. Helper, granted to no runtime. PRO-796. Lists the current answers, an undo head being no answer.';

-- ---------------------------------------------------------------------------
-- 10. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function private.guard_autonomous_sourcing_review_decision_chain()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_review_decision_is_answer(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_review_undo_open(timestamp with time zone, integer, timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_undone_candidacy(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_review_decision_undo_refusal(uuid, uuid, timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_candidacy_switch_source_valid(uuid, app.candidate_pipeline_state, text, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.decide_autonomous_sourcing_result(uuid, uuid, uuid, uuid, text, uuid, uuid, text, text[], text, integer, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.undo_autonomous_sourcing_review_decision(uuid, uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.begin_autonomous_sourcing_learning_attempt_v3(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.request_autonomous_sourcing_learning_replay_v2(uuid, uuid, uuid, uuid, integer, integer, bigint, integer, uuid, uuid, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.decide_autonomous_sourcing_result(uuid, uuid, uuid, uuid, text, uuid, uuid, text, text[], text, integer, uuid, uuid)
to provena_web;
grant execute on function private.undo_autonomous_sourcing_review_decision(uuid, uuid, uuid, uuid, uuid, uuid)
to provena_web;
grant execute on function private.begin_autonomous_sourcing_learning_attempt_v3(uuid, uuid)
to provena_worker;
grant execute on function private.request_autonomous_sourcing_learning_replay_v2(uuid, uuid, uuid, uuid, integer, integer, bigint, integer, uuid, uuid, boolean)
to provena_release_operator;

-- ---------------------------------------------------------------------------
-- 11. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  unvalidated text;
  switch_definition text;
begin
  select pg_catalog.string_agg(constraint_row.conname::text, ', ')
  into unvalidated
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
    and not constraint_row.convalidated;
  if unvalidated is not null then
    raise exception 'A review decision constraint is not validated: %', unvalidated;
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
        and constraint_row.conname in (
          'autonomous_sourcing_review_decisions_decision_check',
          'autonomous_sourcing_review_decisions_candidacy_check',
          'autonomous_sourcing_review_decisions_picks_check',
          'autonomous_sourcing_review_decisions_undo_shape_check',
          'autonomous_sourcing_review_decisions_queue_sort_check',
          'autonomous_sourcing_review_decisions_move_read_fkey')) <> 6 then
    raise exception 'The review decision constraints are not as the one-click review defines them.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
        and trigger_row.tgname = 'autonomous_sourcing_review_decisions_chain_guard'
        and trigger_row.tgenabled = 'O' and not trigger_row.tgisinternal) <> 1 then
    raise exception 'The review decision chain guard is missing or disabled.';
  end if;

  select pg_catalog.pg_get_functiondef(
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)'::pg_catalog.regprocedure)
  into strict switch_definition;
  if (pg_catalog.length(switch_definition) - pg_catalog.length(pg_catalog.replace(
      switch_definition, 'private.autonomous_sourcing_candidacy_switch_source_valid(', '')))
    <> pg_catalog.length('private.autonomous_sourcing_candidacy_switch_source_valid(') then
    raise exception 'The pipeline transition does not ask the autonomous switch source test exactly once.';
  end if;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      where proc_row.pronamespace = (select namespace_row.oid from pg_catalog.pg_namespace as namespace_row
        where namespace_row.nspname = 'private')
        and proc_row.proname in (
          'decide_autonomous_sourcing_result', 'undo_autonomous_sourcing_review_decision',
          'begin_autonomous_sourcing_learning_attempt_v3',
          'request_autonomous_sourcing_learning_replay_v2')
        and (not proc_row.prosecdef
          or proc_row.proconfig is distinct from array['search_path=""']::text[])) <> 0 then
    raise exception 'A one-click review door is not security definer with an empty search path.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
        ('provena_backup'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as role_row(role_name)
      where proc_row.pronamespace = (select namespace_row.oid from pg_catalog.pg_namespace as namespace_row
        where namespace_row.nspname = 'private')
        and proc_row.proname in (
          'decide_autonomous_sourcing_result', 'undo_autonomous_sourcing_review_decision',
          'begin_autonomous_sourcing_learning_attempt_v3',
          'request_autonomous_sourcing_learning_replay_v2',
          'guard_autonomous_sourcing_review_decision_chain',
          'autonomous_sourcing_review_decision_is_answer', 'autonomous_sourcing_review_undo_open',
          'autonomous_sourcing_undone_candidacy', 'autonomous_sourcing_review_decision_undo_refusal',
          'autonomous_sourcing_candidacy_switch_source_valid')
        and pg_catalog.has_function_privilege(role_row.role_name, proc_row.oid, 'EXECUTE')
          is distinct from (
            (proc_row.proname in ('decide_autonomous_sourcing_result',
              'undo_autonomous_sourcing_review_decision') and role_row.role_name = 'provena_web')
            or (proc_row.proname = 'begin_autonomous_sourcing_learning_attempt_v3'
              and role_row.role_name = 'provena_worker')
            or (proc_row.proname = 'request_autonomous_sourcing_learning_replay_v2'
              and role_row.role_name = 'provena_release_operator'))) <> 0 then
    raise exception 'The one-click review grants are not as the one-click review defines them.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 12. Schema revision
-- ---------------------------------------------------------------------------

-- The web build calls the two new doors and drops undo entries in the queue parser it reads, and the
-- worker calls the learning attempt that reads answers only. A build older than this revision would
-- read a decision list it cannot parse or a learning door that refuses an undo, so the ledger floor
-- is this revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130074140', '20261130074140', null);

reset search_path;
reset role;

commit;
