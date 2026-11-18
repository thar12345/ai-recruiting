begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-527: a Member can change a decided candidate between rejected and
-- approved without asking in Slack first.
--
-- 1. A switch is a NEW app.review_actions row whose supersedes_review_action_id
--    names the decision it replaces. review_actions, feedback_events and
--    candidate_state_events stay immutable: the earlier rows are never touched.
--    The one-terminal-decision index now covers original decisions only; a
--    unique successor index makes the supersedes links a chain. A Candidacy's
--    current decision is its approve or reject row that no row supersedes.
-- 2. cpl_approved -> cpl_rejected and cpl_rejected -> cpl_approved become legal
--    pipeline edges. Nothing leaves published or later for cpl_rejected, and
--    private.transition_candidate accepts the two new edges only from a review
--    action of the Candidacy that records the target decision and supersedes an
--    earlier one.
-- 3. Two web-only doors, private.switch_reviewed_candidate_to_approved and
--    private.switch_reviewed_candidate_to_rejected, mirror the decide doors'
--    fences: reasons (approval catalogue 2, rejection standards 1), criterion
--    verdict corrections, contact-safety locks, suppression, Role and Brain
--    state, run state, lock version and the idempotency scope the decide doors
--    share. A switch to rejected is refused once the Candidacy is published or
--    later (candidate_published).
-- 4. private.load_candidate_decision_switches reports, for a run's decided
--    results, the current decision, whether it can be switched and why not.
-- 5. The review facets and the agent feedback counts read the current decision
--    only, so a switched person is shown and counted once. A switch never
--    unhides a duplicate that was decided before its run found the person.
--
-- Additive: a nullable column, two indexes, a constraint, three new doors and
-- five replaced bodies. The web build calls the new doors, so the web minimum
-- moves to this revision. The ledger floor and the worker minimum stay put.
-- ---------------------------------------------------------------------------

do $preconditions$
begin
  if pg_catalog.to_regclass('app.review_actions') is null
    or pg_catalog.to_regclass('app.review_actions_one_terminal_idx') is null
    or pg_catalog.to_regclass('app.sourcing_run_results') is null
    or pg_catalog.to_regclass('app.criterion_verdict_corrections') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure('private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.candidate_transition_is_legal(app.candidate_pipeline_state,app.candidate_pipeline_state)') is null
    or pg_catalog.to_regprocedure('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)') is null
    or pg_catalog.to_regprocedure('private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_request_part(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_approval_reason_request_part(text[],integer,text)') is null
    or pg_catalog.to_regprocedure('private.review_criterion_corrections_request_part(jsonb)') is null
    or pg_catalog.to_regprocedure('private.criterion_corrections_v1_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.sourcing_run_evaluation_completeness(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.person_contact_identifiers(uuid)') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or not exists (select 1 from pg_catalog.pg_roles as role_row where role_row.rolname = 'provena_dataset_reader')
  then
    raise exception 'PRO-527: an object this migration builds on is missing.';
  end if;
end
$preconditions$;

-- ---------------------------------------------------------------------------
-- The supersedes chain
-- ---------------------------------------------------------------------------

alter table app.review_actions
  add column supersedes_review_action_id uuid;

alter table app.review_actions
  add constraint review_actions_id_candidacy_key unique (id, candidacy_id);

alter table app.review_actions
  add constraint review_actions_supersedes_fkey
  foreign key (supersedes_review_action_id, candidacy_id)
  references app.review_actions (id, candidacy_id) on delete restrict;

alter table app.review_actions
  add constraint review_actions_supersedes_check check (
    supersedes_review_action_id is null
    or (action in ('approve', 'reject') and supersedes_review_action_id <> id)
  );

drop index app.review_actions_one_terminal_idx;
create unique index review_actions_one_terminal_idx
  on app.review_actions (sourcing_run_result_id)
  where action in ('approve', 'reject') and supersedes_review_action_id is null;

create unique index review_actions_one_successor_idx
  on app.review_actions (supersedes_review_action_id, candidacy_id)
  where supersedes_review_action_id is not null;

comment on column app.review_actions.supersedes_review_action_id is
  'PRO-527. The approve or reject action of the same Candidacy this row replaces, set only on a switch between rejected and approved. A Candidacy''s current decision is its approve or reject row that no row supersedes. Null on an original decision.';
comment on constraint review_actions_supersedes_fkey on app.review_actions is
  'PRO-527. A superseded action is an action of the same Candidacy. Restrict: no action is ever deleted.';
comment on constraint review_actions_supersedes_check on app.review_actions is
  'PRO-527. Only an approve or reject action supersedes another, and never itself.';
comment on index app.review_actions_one_terminal_idx is
  'PRO-527. One original approve or reject action per result. A switch (supersedes_review_action_id set) is not an original decision, so it may share its result with the decision it replaces.';
comment on index app.review_actions_one_successor_idx is
  'PRO-527. An action is superseded at most once, so the supersedes links form a chain per Candidacy. The key names the Candidacy beside the superseded action because the supersedes foreign key does, and the Prisma projection needs the key to match it; the foreign key already makes the Candidacy a function of the superseded action.';

grant select (supersedes_review_action_id) on app.review_actions to provena_dataset_reader;

-- ---------------------------------------------------------------------------
-- The pipeline edges
-- ---------------------------------------------------------------------------

create or replace function private.candidate_transition_is_legal(p_from app.candidate_pipeline_state, p_to app.candidate_pipeline_state)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select exists (
    select 1
    from (
      values
        ('surfaced', 'cpl_approved'),
        ('surfaced', 'cpl_rejected'),
        ('cpl_approved', 'published'),
        -- A Member changes a decision between rejected and approved while the
        -- Candidacy has not been published. Nothing leaves published or later
        -- for cpl_rejected.
        ('cpl_approved', 'cpl_rejected'),
        ('cpl_rejected', 'cpl_approved'),
        -- LinkedIn-only candidates are published and worked in HeyReach; they
        -- never enter an email sequence, so their reply arrives from published.
        ('published', 'in_sequence'),
        ('published', 'replied'),
        ('in_sequence', 'replied'),
        ('replied', 'submitted'),
        ('submitted', 'client_approved'),
        ('submitted', 'client_passed'),
        ('client_passed', 'client_approved'),
        ('client_approved', 'client_passed'),
        -- Roles with client review switched off (V1-CLI-11) record a bypassed
        -- Submission and introduce without any client decision.
        ('submitted', 'introduced'),
        ('client_approved', 'introduced'),
        ('introduced', 'scheduled'),
        ('scheduled', 'interviewing'),
        ('interviewing', 'offer'),
        -- The client's answer after the introduction. hired, offer_declined
        -- and rejected_by_client have no successor. introduced ->
        -- rejected_by_client covers a Role with client review switched off,
        -- where the introduction is the client's first look.
        ('offer', 'hired'),
        ('offer', 'offer_declined'),
        ('offer', 'rejected_by_client'),
        ('interviewing', 'rejected_by_client'),
        ('scheduled', 'rejected_by_client'),
        ('introduced', 'rejected_by_client')
    ) as legal (from_state, to_state)
    where legal.from_state::app.candidate_pipeline_state = p_from
      and legal.to_state::app.candidate_pipeline_state = p_to
  )
$function$;

do $patch_transition$
declare
  signature constant text := 'private.transition_candidate(uuid, app.candidate_pipeline_state, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid, text, bigint, timestamp with time zone, uuid, uuid, jsonb)';
  marker constant text := $marker$  -- A retried webhook or replayed job carries the same source. Return the
$marker$;
  replacement constant text := $replacement$  -- A switch between approved and rejected is a Member's superseding review
  -- decision, never a caller's free-form move: the source must be a review
  -- action of this Candidacy that records the target decision and replaces an
  -- earlier one.
  if (target.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
      and p_to_state = 'cpl_rejected'::app.candidate_pipeline_state)
    or (target.current_pipeline_state = 'cpl_rejected'::app.candidate_pipeline_state
      and p_to_state = 'cpl_approved'::app.candidate_pipeline_state)
  then
    if normalized_source_type <> 'review_action' or p_source_id is null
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
      return query select 'source_conflict'::text, null::uuid, null::uuid,
        null::app.candidate_pipeline_state, null::app.candidate_pipeline_state,
        null::bigint, null::bigint, null::timestamptz;
      return;
    end if;
  end if;

  -- A retried webhook or replayed job carries the same source. Return the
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
    raise exception 'Unexpected definition of transition_candidate: found % occurrences of the source marker.',
      occurrences;
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch_transition$;

-- ---------------------------------------------------------------------------
-- Switch to approved
-- ---------------------------------------------------------------------------

create function private.switch_reviewed_candidate_to_approved(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_action_id uuid,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb, p_reason_codes text[], p_reason_catalog_version integer,
  p_reason_text text,
  p_criterion_corrections jsonb)
returns table (outcome text, receipt_json jsonb)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  member_record app.members%rowtype; role_record app.roles%rowtype; company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype; run_record app.sourcing_runs%rowtype;
  result_record app.sourcing_run_results%rowtype; candidacy_record app.candidacies%rowtype;
  idem app.idempotency_records%rowtype; transition_record record;
  scope_value text; hash_value text; decision_time timestamptz:=pg_catalog.transaction_timestamp();
  review_id uuid:=pg_catalog.gen_random_uuid(); audit_id uuid:=pg_catalog.gen_random_uuid();
  feedback_id uuid:=pg_catalog.gen_random_uuid(); receipt jsonb;
  company_id_value uuid; person_id_value uuid; subject record; new_subject_id uuid;
  new_subject_ids uuid[]:=array[]::uuid[];
  evaluation_id uuid; correction_count integer:=0;
  feedback_snapshot jsonb; note_value text; source_code text; source_text text;
  coverage_missing_count bigint; coverage_inconsistent boolean; result_complete boolean;
  current_count integer; current_action_id uuid; current_action text;
  refusal text;
  -- The approval catalogue (version 2), as in private.approve_reviewed_candidate.
  approval_catalog constant text[]:=pg_catalog.string_to_array($approval_codes$strong_trajectory,target_company_match,exact_skill_match,brain_must_have_met,near_miss_worth_a_look,other$approval_codes$, ',');
begin
  if p_role_id is null or p_run_id is null or p_result_id is null or p_candidacy_id is null
    or p_profile_snapshot_id is null or p_strategy_version_id is null
    or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_expected_review_action_id is null
    or p_idempotency_key is null or p_correlation_id is null
    or (p_context is not null and (not private.review_decision_context_valid(p_context)
      or p_context ->> 'schemaVersion' is distinct from '5'
      or p_context ->> 'view' is distinct from 'pack_panel'
      or p_context ->> 'source' is distinct from 'member'))
    or (p_criterion_corrections is not null and not private.criterion_corrections_v1_valid(p_criterion_corrections)) then
    return query select 'invalid_request',null::jsonb; return;
  end if;
  select * into member_record from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id for share;
  if member_record.id is null or member_record.status<>'active'::app.member_status then
    return query select 'actor_forbidden',null::jsonb; return;
  end if;
  select r.company_id into company_id_value from app.roles r where r.id=p_role_id;
  select * into company_record from app.companies where id=company_id_value for share;
  select * into role_record from app.roles where id=p_role_id for share;
  if role_record.id is null or role_record.company_id is distinct from company_id_value then return query select 'not_found',null::jsonb; return; end if;
  if company_record.status<>'active'::app.company_status then return query select 'not_found',null::jsonb; return; end if;

  -- The decide doors' scope, so one browser key cannot name two different
  -- decisions. The request hash carries the command, so a key reused for another
  -- command is an idempotency_conflict.
  scope_value:='candidate-review-approve:'||p_actor_member_id::text;
  hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
    'action','switch_to_approve','roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewActionId',p_expected_review_action_id)
    || private.review_decision_context_request_part(p_context)
    || private.review_approval_reason_request_part(p_reason_codes,p_reason_catalog_version,p_reason_text)
    || private.review_criterion_corrections_request_part(p_criterion_corrections))::text,'sha256'),'hex');
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
  values(scope_value,p_idempotency_key::text,hash_value,'processing',decision_time,'infinity'::timestamptz)
  on conflict(scope,idempotency_key) do nothing;
  select * into idem from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text for update;
  if idem.id is not null then
    if idem.request_hash<>hash_value then return query select 'idempotency_conflict',null::jsonb; return; end if;
    if idem.status='completed' and idem.response_json is not null then
      return query select 'replayed',idem.response_json; return;
    end if;
  end if;

  <<gate>>
  loop
    if role_record.status<>'active'::app.role_status then refusal:='role_inactive'; exit gate; end if;
    select * into brain_record from app.role_brains where role_id=p_role_id for share;
    if brain_record.id is null or brain_record.current_version_id is null or brain_record.latest_approved_version_id is distinct from brain_record.current_version_id then
      refusal:='role_brain_not_approved'; exit gate;
    end if;

    -- The same order as the decide doors: size, presence, validity.
    note_value:=nullif(pg_catalog.btrim(coalesce(p_reason_text,'')), '');
    if p_reason_text is not null and pg_catalog.char_length(p_reason_text)>2000 then refusal:='reason_too_long'; exit gate; end if;
    if p_reason_text is not null and pg_catalog.regexp_replace(
      pg_catalog.replace(pg_catalog.replace(p_reason_text,pg_catalog.chr(133),''),pg_catalog.chr(65279),''),
      '[[:space:]   -     　]','','g')='' then note_value:=null; end if;
    if p_reason_codes is null or pg_catalog.cardinality(p_reason_codes)=0 then refusal:='reason_required'; exit gate; end if;
    if p_reason_catalog_version is distinct from 2
      or pg_catalog.array_ndims(p_reason_codes)<>1 or pg_catalog.array_lower(p_reason_codes,1)<>1
      or pg_catalog.cardinality(p_reason_codes)>3
      or exists (select 1 from pg_catalog.unnest(p_reason_codes) as picked(code) where picked.code is null or picked.code <> all (approval_catalog))
      or (select pg_catalog.count(distinct picked.code) from pg_catalog.unnest(p_reason_codes) as picked(code)) <> pg_catalog.cardinality(p_reason_codes) then
      refusal:='reason_invalid'; exit gate;
    end if;
    if 'other'=any(p_reason_codes) and note_value is null then refusal:='reason_required'; exit gate; end if;
    source_code:=p_reason_codes[1];
    select pg_catalog.string_agg(case picked.code when 'strong_trajectory' then 'Strong trajectory'
      when 'target_company_match' then 'Target company match' when 'exact_skill_match' then 'Exact skill match'
      when 'brain_must_have_met' then 'Role Brain must-have met' when 'near_miss_worth_a_look' then 'Near miss worth a look'
      when 'other' then 'Other' end, ', ' order by picked.ordinal)
    into source_text from pg_catalog.unnest(p_reason_codes) with ordinality as picked(code, ordinal);

    select * into run_record from app.sourcing_runs where id=p_run_id and role_id=p_role_id for share;
    if run_record.id is null then refusal:='not_found'; exit gate; end if;
    if exists (
      select 1 from app.sourcing_runs as child_run
      where child_run.parent_run_id=p_run_id and child_run.status='completed'::app.run_status
    ) then refusal:='run_superseded'; exit gate; end if;
    if not (private.is_search_run_source(run_record.source) or run_record.source='linkedin_url_import'::app.run_source)
      or run_record.status<>'completed'::app.run_status then refusal:='run_not_finished'; exit gate; end if;
    select rr.person_id into person_id_value from app.sourcing_run_results rr
    where rr.id=p_result_id and rr.role_id=p_role_id and rr.sourcing_run_id=p_run_id
      and rr.candidacy_id=p_candidacy_id and rr.profile_snapshot_id=p_profile_snapshot_id
      and rr.strategy_version_id=p_strategy_version_id;
    if person_id_value is null then refusal:='evidence_conflict'; exit gate; end if;
    -- Approving puts the candidate in the Ready pool, so the run's evaluation
    -- must be complete exactly as it must be for the first approval.
    select pg_catalog.count(*) filter (where not completeness.complete),
      coalesce(pg_catalog.bool_or(completeness.evaluation_count>1
        or (completeness.evaluation_count=1 and not completeness.complete)),false),
      pg_catalog.bool_or(completeness.result_id=p_result_id and completeness.complete)
    into coverage_missing_count,coverage_inconsistent,result_complete
    from private.sourcing_run_evaluation_completeness(p_run_id,null) completeness;
    if coverage_missing_count>0 or coverage_inconsistent or not coalesce(result_complete,false) then
      refusal:='run_not_finished'; exit gate;
    end if;

    perform 1 from app.people where id=person_id_value for no key update;
    for subject in
      select 'person'::text kind,person_id_value::text key
      union select i.kind,i.normalized_value from private.person_contact_identifiers(person_id_value) i
      order by kind,key
    loop
      new_subject_id:=null;
      insert into app.contact_safety_subjects(company_id,subject_kind,subject_key)
      values(company_id_value,subject.kind,subject.key) on conflict(company_id,subject_kind,subject_key) do nothing returning id into new_subject_id;
      if new_subject_id is not null then new_subject_ids:=pg_catalog.array_append(new_subject_ids,new_subject_id); end if;
      perform 1 from app.contact_safety_subjects s where s.company_id=company_id_value
        and s.subject_kind=subject.kind and s.subject_key=subject.key for update;
    end loop;
    select * into candidacy_record from app.candidacies where id=p_candidacy_id for update;
    select rr.* into result_record from app.sourcing_run_results rr where rr.id=p_result_id for update;
    if result_record.id is null or result_record.role_id is distinct from p_role_id or result_record.sourcing_run_id is distinct from p_run_id
      or result_record.candidacy_id is distinct from p_candidacy_id or result_record.person_id is distinct from person_id_value
      or result_record.profile_snapshot_id is distinct from p_profile_snapshot_id or result_record.strategy_version_id is distinct from p_strategy_version_id
      or run_record.strategy_version_id is distinct from p_strategy_version_id
      or candidacy_record.id is null or candidacy_record.role_id is distinct from p_role_id
      or candidacy_record.person_id is distinct from result_record.person_id then
      refusal:='state_conflict'; exit gate;
    end if;

    -- The Candidacy's current decision: its approve or reject action that no
    -- action supersedes. It must be the one the Member saw, and a rejection.
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(ra.id order by ra.occurred_at desc, ra.id))[1],
      (pg_catalog.array_agg(ra.action::text order by ra.occurred_at desc, ra.id))[1]
    into current_count,current_action_id,current_action
    from app.review_actions ra
    where ra.candidacy_id=p_candidacy_id and ra.action in ('approve','reject')
      and not exists (select 1 from app.review_actions successor where successor.supersedes_review_action_id=ra.id);
    if candidacy_record.lock_version<>p_expected_lock_version
      or current_count<>1 or current_action_id is distinct from p_expected_review_action_id
      or current_action is distinct from 'reject'
      or candidacy_record.current_pipeline_state<>'cpl_rejected'::app.candidate_pipeline_state
      or result_record.review_disposition is distinct from 'rejected' then
      refusal:='state_conflict'; exit gate;
    end if;
    if result_record.eligibility<>'eligible' then refusal:='ineligible'; exit gate; end if;
    if private.find_person_suppression(role_record.company_id,result_record.person_id) is not null then refusal:='suppressed'; exit gate; end if;

    if p_criterion_corrections is not null and p_criterion_corrections<>'[]'::pg_catalog.jsonb then
      -- Every correction must name a criterion of the evaluation this decision is
      -- fenced to: the one stored for this result and strategy version.
      select ce.id into evaluation_id from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=p_result_id and ce.strategy_version_id=p_strategy_version_id;
      if evaluation_id is null or exists (
        select 1 from pg_catalog.jsonb_array_elements(p_criterion_corrections) as c(value)
        where not exists (select 1 from app.criterion_evaluations cr
          where cr.id=(c.value->>'criterionEvaluationId')::uuid
            and cr.candidate_evaluation_id=evaluation_id
            and cr.strategy_version_id=p_strategy_version_id)) then
        refusal:='evidence_conflict'; exit gate;
      end if;
      -- A correction disagrees with the judge; agreeing is not recorded.
      if exists (
        select 1 from pg_catalog.jsonb_array_elements(p_criterion_corrections) as c(value)
        join app.criterion_evaluations cr on cr.id=(c.value->>'criterionEvaluationId')::uuid
        where c.value->>'humanVerdict'=case cr.outcome when 'matched' then 'met' when 'partial' then 'partly'
          when 'missed' then 'not' when 'unknown' then 'not_enough_evidence' end) then
        refusal:='invalid_request'; exit gate;
      end if;
    end if;
    exit gate;
  end loop gate;
  if refusal is not null then
    delete from app.contact_safety_subjects where id=any(new_subject_ids);
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select refusal,null::jsonb; return;
  end if;

  feedback_snapshot:=pg_catalog.jsonb_build_object('schemaVersion',2,'sourceKind','approval','sourceCatalogVersion',p_reason_catalog_version,
    'tags',pg_catalog.to_jsonb(p_reason_codes),'sourceText',source_text,'note',note_value);
  insert into app.feedback_events(id,company_id,role_id,candidacy_id,strategy_version_id,kind,reason_code,reason_text,
    structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values(feedback_id,company_id_value,p_role_id,p_candidacy_id,p_strategy_version_id,'cpl_approval',source_code,note_value,
    feedback_snapshot,'member',p_actor_member_id,decision_time,'review_action',review_id);
  insert into app.review_actions(id,sourcing_run_result_id,candidacy_id,action,actor_member_id,feedback_event_id,occurred_at,decision_context_json,supersedes_review_action_id)
  values(review_id,p_result_id,p_candidacy_id,'approve',p_actor_member_id,feedback_id,decision_time,p_context,current_action_id);
  if p_criterion_corrections is not null and p_criterion_corrections<>'[]'::pg_catalog.jsonb then
    insert into app.criterion_verdict_corrections(id,criterion_evaluation_id,candidate_evaluation_id,strategy_criterion_id,
      strategy_version_id,review_action_id,actor_member_id,judge_outcome,human_verdict,note,occurred_at)
    select pg_catalog.gen_random_uuid(),cr.id,cr.candidate_evaluation_id,cr.strategy_criterion_id,cr.strategy_version_id,
      review_id,p_actor_member_id,cr.outcome,c.value->>'humanVerdict',nullif(pg_catalog.btrim(c.value->>'note'),''),decision_time
    from pg_catalog.jsonb_array_elements(p_criterion_corrections) with ordinality as c(value,position)
    join app.criterion_evaluations cr on cr.id=(c.value->>'criterionEvaluationId')::uuid
    order by c.position;
    get diagnostics correction_count=row_count;
  end if;
  select * into transition_record from private.transition_candidate(p_candidacy_id,'cpl_approved','member',p_actor_member_id,null,null,null,'review_action',review_id,null,p_expected_lock_version,decision_time,p_correlation_id,null,
    pg_catalog.jsonb_build_object('sourcingRunResultId',p_result_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'supersededReviewActionId',current_action_id));
  if transition_record.outcome is distinct from 'transitioned' then raise exception using errcode='40001',message='candidate approval switch transition failed'; end if;
  -- The decided row and every row of the Candidacy that carried its rejection.
  update app.sourcing_run_results set review_disposition='approved',reviewed_at=decision_time
    where candidacy_id=p_candidacy_id and role_id=p_role_id and review_disposition='rejected';
  insert into app.audit_events(id,action,resource_type,resource_id,actor_kind,member_id,request_id,correlation_id,after_json,occurred_at)
  values(audit_id,'candidate_review.switched_to_approved','sourcing_run_result',p_result_id,'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'candidacyId',p_candidacy_id,'reviewActionId',review_id,
      'supersededReviewActionId',current_action_id,'feedbackEventId',feedback_id,'stateEventId',transition_record.state_event_id,
      'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
      'criterionCorrectionCount',correction_count),decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,
    'supersededReviewActionId',current_action_id,'feedbackEventId',feedback_id,
    'stateEventId',transition_record.state_event_id,'auditEventId',audit_id,'actorMemberId',p_actor_member_id,
    'occurredAt',decision_time,'resultingLockVersion',transition_record.lock_version::text,
    'criterionCorrectionCount',correction_count);
  update app.idempotency_records set status='completed',resource_type='review_action',resource_id=review_id,response_json=receipt,completed_at=decision_time
    where scope=scope_value and idempotency_key=p_idempotency_key::text;
  return query select 'approved',receipt;
end
$function$;

-- ---------------------------------------------------------------------------
-- Switch to rejected
-- ---------------------------------------------------------------------------

create function private.switch_reviewed_candidate_to_rejected(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_action_id uuid,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_reason_kind text, p_reason_code text, p_reason_catalog_version integer,
  p_reason_item_id uuid, p_reason_version_id uuid, p_reason_text text,
  p_context jsonb, p_criterion_corrections jsonb)
returns table (outcome text, receipt_json jsonb)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  member_record app.members%rowtype; role_record app.roles%rowtype; company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype; run_record app.sourcing_runs%rowtype;
  result_record app.sourcing_run_results%rowtype; candidacy_record app.candidacies%rowtype;
  brain_item_record app.role_brain_items%rowtype; idem app.idempotency_records%rowtype; transition_record record;
  scope_value text; hash_value text; decision_time timestamptz:=pg_catalog.transaction_timestamp();
  review_id uuid:=pg_catalog.gen_random_uuid(); feedback_id uuid:=pg_catalog.gen_random_uuid();
  audit_id uuid:=pg_catalog.gen_random_uuid(); receipt jsonb; feedback_snapshot jsonb;
  company_id_value uuid; person_id_value uuid; source_text text; source_code text;
  source_stable_key text; note_value text; transition_reason text; subject record; new_subject_id uuid;
  new_subject_ids uuid[]:=array[]::uuid[];
  evaluation_id uuid; correction_count integer:=0;
  current_count integer; current_action_id uuid; current_action text;
  refusal text;
begin
  if p_role_id is null or p_run_id is null or p_result_id is null or p_candidacy_id is null
    or p_profile_snapshot_id is null or p_strategy_version_id is null
    or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_expected_review_action_id is null
    or p_idempotency_key is null or p_correlation_id is null
    or p_reason_kind is null or p_reason_kind not in ('standard','brain','custom')
    or (p_context is not null and (not private.review_decision_context_valid(p_context)
      or p_context ->> 'schemaVersion' is distinct from '5'
      or p_context ->> 'view' is distinct from 'pack_panel'
      or p_context ->> 'source' is distinct from 'member'))
    or (p_criterion_corrections is not null and not private.criterion_corrections_v1_valid(p_criterion_corrections)) then
    return query select 'invalid_request',null::jsonb; return;
  end if;
  select * into member_record from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id for share;
  if member_record.id is null or member_record.status<>'active'::app.member_status then
    return query select 'actor_forbidden',null::jsonb; return;
  end if;
  select r.company_id into company_id_value from app.roles r where r.id=p_role_id;
  select * into company_record from app.companies where id=company_id_value for share;
  select * into role_record from app.roles where id=p_role_id for share;
  if role_record.id is null or role_record.company_id is distinct from company_id_value then return query select 'not_found',null::jsonb; return; end if;
  if company_record.status<>'active'::app.company_status then return query select 'not_found',null::jsonb; return; end if;

  -- The decide doors' scope, so one browser key cannot name two different
  -- decisions. The request hash carries the command, so a key reused for another
  -- command is an idempotency_conflict.
  scope_value:='candidate-review-approve:'||p_actor_member_id::text;
  hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
    'action','switch_to_reject','roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewActionId',p_expected_review_action_id,
    'reasonKind',p_reason_kind,'reasonCode',p_reason_code,'reasonCatalogVersion',p_reason_catalog_version,
    'reasonItemId',p_reason_item_id,'reasonVersionId',p_reason_version_id,'reasonText',p_reason_text)
    || private.review_decision_context_request_part(p_context)
    || private.review_criterion_corrections_request_part(p_criterion_corrections))::text,'sha256'),'hex');
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
  values(scope_value,p_idempotency_key::text,hash_value,'processing',decision_time,'infinity'::timestamptz)
  on conflict(scope,idempotency_key) do nothing;
  select * into idem from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text for update;
  if idem.id is not null then
    if idem.request_hash<>hash_value then return query select 'idempotency_conflict',null::jsonb; return; end if;
    if idem.status='completed' and idem.response_json is not null then
      return query select 'replayed',idem.response_json; return;
    end if;
  end if;

  <<gate>>
  loop
    if role_record.status<>'active'::app.role_status then refusal:='role_inactive'; exit gate; end if;
    select * into brain_record from app.role_brains where role_id=p_role_id for share;
    if brain_record.id is null or brain_record.current_version_id is null or brain_record.latest_approved_version_id is distinct from brain_record.current_version_id then
      refusal:='role_brain_not_approved'; exit gate;
    end if;

    note_value:=nullif(pg_catalog.btrim(coalesce(p_reason_text,'')), '');
    if p_reason_text is not null and pg_catalog.char_length(p_reason_text)>2000 then refusal:='reason_too_long'; exit gate; end if;
    if p_reason_text is not null and pg_catalog.regexp_replace(
      pg_catalog.replace(pg_catalog.replace(p_reason_text,pg_catalog.chr(133),''),pg_catalog.chr(65279),''),
      '[[:space:]   -     　]','','g')='' then note_value:=null; end if;
    if p_reason_kind='standard' then
      if p_reason_catalog_version is distinct from 1 or p_reason_item_id is not null or p_reason_version_id is not null
        or p_reason_code is null
        or p_reason_code not in ('too_senior','too_junior','wrong_industry','tenure_too_long','already_done_exact_role') then
        refusal:='reason_invalid'; exit gate;
      end if;
      source_code:=p_reason_code;
      source_text:=case p_reason_code when 'too_senior' then 'Too senior' when 'too_junior' then 'Too junior'
        when 'wrong_industry' then 'Wrong industry' when 'tenure_too_long' then 'Tenure too long'
        when 'already_done_exact_role' then 'Already done this exact role' end;
    elsif p_reason_kind='brain' then
      if p_reason_code is not null or p_reason_catalog_version is not null or p_reason_item_id is null or p_reason_version_id is null then
        refusal:='reason_invalid'; exit gate;
      end if;
      select * into brain_item_record from app.role_brain_items bi where bi.id=p_reason_item_id
        and bi.role_brain_version_id=p_reason_version_id and bi.section='anti_pattern';
      if brain_item_record.id is null or p_reason_version_id is distinct from brain_record.current_version_id then
        refusal:='reason_stale'; exit gate;
      end if;
      source_code:='role_brain_anti_pattern'; source_text:=brain_item_record.display_text;
      source_stable_key:=brain_item_record.stable_key;
    else
      if p_reason_code is not null or p_reason_catalog_version is not null or p_reason_item_id is not null or p_reason_version_id is not null then
        refusal:='reason_invalid'; exit gate;
      end if;
      source_text:=note_value; note_value:=null; source_code:='custom';
      if source_text is null then refusal:='reason_required'; exit gate; end if;
    end if;

    select * into run_record from app.sourcing_runs where id=p_run_id and role_id=p_role_id for share;
    if run_record.id is null then refusal:='not_found'; exit gate; end if;
    if exists (
      select 1 from app.sourcing_runs as child_run
      where child_run.parent_run_id=p_run_id and child_run.status='completed'::app.run_status
    ) then refusal:='run_superseded'; exit gate; end if;
    if not (private.is_search_run_source(run_record.source) or run_record.source='linkedin_url_import'::app.run_source)
      or run_record.status<>'completed'::app.run_status then refusal:='run_not_finished'; exit gate; end if;
    select rr.person_id into person_id_value from app.sourcing_run_results rr
    where rr.id=p_result_id and rr.role_id=p_role_id and rr.sourcing_run_id=p_run_id
      and rr.candidacy_id=p_candidacy_id and rr.profile_snapshot_id=p_profile_snapshot_id and rr.strategy_version_id=p_strategy_version_id;
    if person_id_value is null then refusal:='evidence_conflict'; exit gate; end if;

    perform 1 from app.people where id=person_id_value for no key update;
    for subject in
      select 'person'::text kind,person_id_value::text key
      union select i.kind,i.normalized_value from private.person_contact_identifiers(person_id_value) i
      order by kind,key
    loop
      new_subject_id:=null;
      insert into app.contact_safety_subjects(company_id,subject_kind,subject_key) values(company_id_value,subject.kind,subject.key)
        on conflict(company_id,subject_kind,subject_key) do nothing returning id into new_subject_id;
      if new_subject_id is not null then new_subject_ids:=pg_catalog.array_append(new_subject_ids,new_subject_id); end if;
      perform 1 from app.contact_safety_subjects s where s.company_id=company_id_value and s.subject_kind=subject.kind and s.subject_key=subject.key for update;
    end loop;
    select * into candidacy_record from app.candidacies where id=p_candidacy_id for update;
    select rr.* into result_record from app.sourcing_run_results rr where rr.id=p_result_id for update;
    if result_record.id is null or result_record.role_id is distinct from p_role_id or result_record.sourcing_run_id is distinct from p_run_id
      or result_record.candidacy_id is distinct from p_candidacy_id or result_record.person_id is distinct from person_id_value
      or result_record.profile_snapshot_id is distinct from p_profile_snapshot_id or result_record.strategy_version_id is distinct from p_strategy_version_id
      or run_record.strategy_version_id is distinct from p_strategy_version_id
      or candidacy_record.id is null or candidacy_record.role_id is distinct from p_role_id
      or candidacy_record.person_id is distinct from result_record.person_id then
      refusal:='state_conflict'; exit gate;
    end if;

    -- Publishing hands the Candidacy to a campaign, so a published Candidacy is
    -- never rejected. This answers before any state comparison, because a
    -- Member who raced a publish should read why, not a generic conflict.
    if candidacy_record.current_pipeline_state not in (
      'surfaced'::app.candidate_pipeline_state,
      'cpl_approved'::app.candidate_pipeline_state,
      'cpl_rejected'::app.candidate_pipeline_state) then
      refusal:='candidate_published'; exit gate;
    end if;

    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(ra.id order by ra.occurred_at desc, ra.id))[1],
      (pg_catalog.array_agg(ra.action::text order by ra.occurred_at desc, ra.id))[1]
    into current_count,current_action_id,current_action
    from app.review_actions ra
    where ra.candidacy_id=p_candidacy_id and ra.action in ('approve','reject')
      and not exists (select 1 from app.review_actions successor where successor.supersedes_review_action_id=ra.id);
    if candidacy_record.lock_version<>p_expected_lock_version
      or current_count<>1 or current_action_id is distinct from p_expected_review_action_id
      or current_action is distinct from 'approve'
      or candidacy_record.current_pipeline_state<>'cpl_approved'::app.candidate_pipeline_state
      or result_record.review_disposition is distinct from 'approved' then
      refusal:='state_conflict'; exit gate;
    end if;
    if result_record.eligibility<>'eligible' then refusal:='ineligible'; exit gate; end if;
    if private.find_person_suppression(role_record.company_id,result_record.person_id) is not null then refusal:='suppressed'; exit gate; end if;

    if p_criterion_corrections is not null and p_criterion_corrections<>'[]'::pg_catalog.jsonb then
      -- Every correction must name a criterion of the evaluation this decision is
      -- fenced to: the one stored for this result and strategy version.
      select ce.id into evaluation_id from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=p_result_id and ce.strategy_version_id=p_strategy_version_id;
      if evaluation_id is null or exists (
        select 1 from pg_catalog.jsonb_array_elements(p_criterion_corrections) as c(value)
        where not exists (select 1 from app.criterion_evaluations cr
          where cr.id=(c.value->>'criterionEvaluationId')::uuid
            and cr.candidate_evaluation_id=evaluation_id
            and cr.strategy_version_id=p_strategy_version_id)) then
        refusal:='evidence_conflict'; exit gate;
      end if;
      -- A correction disagrees with the judge; agreeing is not recorded.
      if exists (
        select 1 from pg_catalog.jsonb_array_elements(p_criterion_corrections) as c(value)
        join app.criterion_evaluations cr on cr.id=(c.value->>'criterionEvaluationId')::uuid
        where c.value->>'humanVerdict'=case cr.outcome when 'matched' then 'met' when 'partial' then 'partly'
          when 'missed' then 'not' when 'unknown' then 'not_enough_evidence' end) then
        refusal:='invalid_request'; exit gate;
      end if;
    end if;
    exit gate;
  end loop gate;
  if refusal is not null then
    delete from app.contact_safety_subjects where id=any(new_subject_ids);
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select refusal,null::jsonb; return;
  end if;

  feedback_snapshot:=pg_catalog.jsonb_build_object('schemaVersion',1,'sourceKind',p_reason_kind,
    'sourceCode',case when p_reason_kind='standard' then p_reason_code else source_code end,
    'sourceCatalogVersion',case when p_reason_kind='standard' then p_reason_catalog_version else null end,
    'sourceItemId',case when p_reason_kind='brain' then p_reason_item_id else null end,
    'sourceVersionId',case when p_reason_kind='brain' then p_reason_version_id else null end,
    'sourceStableKey',source_stable_key,'sourceText',source_text,'note',note_value);
  insert into app.feedback_events(id,company_id,role_id,candidacy_id,strategy_version_id,kind,reason_code,reason_text,
    structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values(feedback_id,company_id_value,p_role_id,p_candidacy_id,p_strategy_version_id,'cpl_rejection',source_code,
    case when p_reason_kind='custom' then source_text else note_value end,feedback_snapshot,'member',p_actor_member_id,decision_time,'review_action',review_id);
  insert into app.review_actions(id,sourcing_run_result_id,candidacy_id,action,actor_member_id,feedback_event_id,occurred_at,decision_context_json,supersedes_review_action_id)
  values(review_id,p_result_id,p_candidacy_id,'reject',p_actor_member_id,feedback_id,decision_time,p_context,current_action_id);
  if p_criterion_corrections is not null and p_criterion_corrections<>'[]'::pg_catalog.jsonb then
    insert into app.criterion_verdict_corrections(id,criterion_evaluation_id,candidate_evaluation_id,strategy_criterion_id,
      strategy_version_id,review_action_id,actor_member_id,judge_outcome,human_verdict,note,occurred_at)
    select pg_catalog.gen_random_uuid(),cr.id,cr.candidate_evaluation_id,cr.strategy_criterion_id,cr.strategy_version_id,
      review_id,p_actor_member_id,cr.outcome,c.value->>'humanVerdict',nullif(pg_catalog.btrim(c.value->>'note'),''),decision_time
    from pg_catalog.jsonb_array_elements(p_criterion_corrections) with ordinality as c(value,position)
    join app.criterion_evaluations cr on cr.id=(c.value->>'criterionEvaluationId')::uuid
    order by c.position;
    get diagnostics correction_count=row_count;
  end if;
  transition_reason:=source_text||case when note_value is null then '' else E'\n\n'||note_value end;
  select * into transition_record from private.transition_candidate(p_candidacy_id,'cpl_rejected','member',p_actor_member_id,null,null,null,
    'review_action',review_id,transition_reason,p_expected_lock_version,decision_time,p_correlation_id,null,
    pg_catalog.jsonb_build_object('sourcingRunResultId',p_result_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'feedbackEventId',feedback_id,'supersededReviewActionId',current_action_id));
  if transition_record.outcome is distinct from 'transitioned' then raise exception using errcode='40001',message='candidate rejection switch transition failed'; end if;
  -- The decided row and every row of the Candidacy that carried its approval.
  update app.sourcing_run_results set review_disposition='rejected',reviewed_at=decision_time
    where candidacy_id=p_candidacy_id and role_id=p_role_id and review_disposition='approved';
  insert into app.audit_events(id,action,resource_type,resource_id,actor_kind,member_id,request_id,correlation_id,after_json,occurred_at)
  values(audit_id,'candidate_review.switched_to_rejected','sourcing_run_result',p_result_id,'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'candidacyId',p_candidacy_id,'reviewActionId',review_id,
      'supersededReviewActionId',current_action_id,'feedbackEventId',feedback_id,'stateEventId',transition_record.state_event_id,
      'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
      'criterionCorrectionCount',correction_count),decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,
    'supersededReviewActionId',current_action_id,'feedbackEventId',feedback_id,
    'stateEventId',transition_record.state_event_id,'auditEventId',audit_id,'actorMemberId',p_actor_member_id,
    'occurredAt',decision_time,'resultingLockVersion',transition_record.lock_version::text,
    'criterionCorrectionCount',correction_count);
  update app.idempotency_records set status='completed',resource_type='review_action',resource_id=review_id,response_json=receipt,completed_at=decision_time
    where scope=scope_value and idempotency_key=p_idempotency_key::text;
  return query select 'rejected',receipt;
end
$function$;

-- ---------------------------------------------------------------------------
-- The switches a run's decided results offer
-- ---------------------------------------------------------------------------

create function private.load_candidate_decision_switches(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[]
)
returns table (outcome text, row_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  coverage_missing_count integer;
  coverage_inconsistent boolean;
  complete_result_ids uuid[];
  superseded boolean;
  run_completed boolean;
  run_finished boolean;
  role_active boolean;
  brain_approved boolean;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_run_id is null or p_result_ids is null
    or pg_catalog.cardinality(p_result_ids) > 100
    or pg_catalog.array_position(p_result_ids, null::uuid) is not null
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select run_row.* into run_record from app.sourcing_runs as run_row
  where run_row.id = p_run_id and run_row.role_id = p_role_id
    and (private.is_search_run_source(run_row.source) or run_row.source = 'linkedin_url_import'::app.run_source);
  if run_record.id is null then
    return query select 'run_not_found'::text, null::jsonb;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row where role_row.id = p_role_id;
  select brain_row.* into brain_record from app.role_brains as brain_row where brain_row.role_id = p_role_id;

  superseded := exists (
    select 1 from app.sourcing_runs as child_run
    where child_run.parent_run_id = run_record.id
      and child_run.status = 'completed'::app.run_status
  );
  select pg_catalog.count(*) filter (where not completeness.complete),
    coalesce(pg_catalog.bool_or(completeness.evaluation_count > 1
      or (completeness.evaluation_count = 1 and not completeness.complete)), false),
    coalesce(pg_catalog.array_agg(completeness.result_id)
      filter (where completeness.complete), '{}'::pg_catalog.uuid[])
  into coverage_missing_count, coverage_inconsistent, complete_result_ids
  from private.sourcing_run_evaluation_completeness(run_record.id, null) as completeness;
  run_completed := run_record.status = 'completed'::app.run_status;
  run_finished := run_completed and coverage_missing_count = 0 and not coverage_inconsistent;
  role_active := role_record.status = 'active'::app.role_status;
  brain_approved := brain_record.id is not null
    and brain_record.current_version_id is not null
    and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id;

  return query select 'loaded'::text, null::jsonb;

  -- The reason follows the doors' own refusals for the direction the switch
  -- would take: a switch to rejected needs a completed run, a switch to
  -- approved a fully evaluated one. Suppression is read live per row.
  return query
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'resultId', result_row.id,
      'reviewActionId', current_decision.action_id,
      'action', current_decision.action,
      'candidacyLockVersion', candidacy_row.lock_version::text,
      'switchable', reason.value is null,
      'unavailableReason', reason.value)
  from app.sourcing_run_results as result_row
  join app.candidacies as candidacy_row on candidacy_row.id = result_row.candidacy_id
    and candidacy_row.role_id = result_row.role_id
    and candidacy_row.person_id = result_row.person_id
  cross join lateral (
    select pg_catalog.count(*)::integer as total,
      (pg_catalog.array_agg(action_row.id order by action_row.occurred_at desc, action_row.id))[1] as action_id,
      (pg_catalog.array_agg(action_row.action::text order by action_row.occurred_at desc, action_row.id))[1] as action
    from app.review_actions as action_row
    where action_row.candidacy_id = result_row.candidacy_id
      and action_row.action in ('approve', 'reject')
      and not exists (
        select 1 from app.review_actions as successor
        where successor.supersedes_review_action_id = action_row.id)
  ) as current_decision
  cross join lateral (select case
    when current_decision.action = 'approve'
      and candidacy_row.current_pipeline_state not in (
        'surfaced'::app.candidate_pipeline_state,
        'cpl_approved'::app.candidate_pipeline_state,
        'cpl_rejected'::app.candidate_pipeline_state) then 'candidate_published'
    when superseded then 'run_superseded'
    when not role_active then 'role_inactive'
    when not brain_approved then 'role_brain_not_approved'
    when result_row.eligibility <> 'eligible' then 'ineligible'
    when candidacy_row.current_pipeline_state is distinct from (case current_decision.action
        when 'approve' then 'cpl_approved' else 'cpl_rejected' end)::app.candidate_pipeline_state
      or result_row.review_disposition is distinct from (case current_decision.action
        when 'approve' then 'approved' else 'rejected' end)
      or not run_completed
      or (current_decision.action = 'reject'
        and not (run_finished and result_row.id = any (complete_result_ids)))
      then 'candidate_changed'
    when private.find_person_suppression(role_record.company_id, result_row.person_id) is not null
      then 'suppressed'
    else null end as value) as reason
  where result_row.sourcing_run_id = run_record.id and result_row.role_id = p_role_id
    and result_row.id = any (p_result_ids)
    and result_row.candidacy_id is not null
    and current_decision.total = 1
  order by result_row.match_rank, result_row.id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Grants and comments
-- ---------------------------------------------------------------------------

revoke all privileges on function private.switch_reviewed_candidate_to_approved(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, jsonb, text[], integer, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.switch_reviewed_candidate_to_approved(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, jsonb, text[], integer, text, jsonb)
to provena_web;

revoke all privileges on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)
to provena_web;

revoke all privileges on function private.load_candidate_decision_switches(uuid, uuid, uuid, uuid, uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_candidate_decision_switches(uuid, uuid, uuid, uuid, uuid[])
to provena_web;

comment on function private.switch_reviewed_candidate_to_approved(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, jsonb, text[], integer, text, jsonb) is
  'PRO-527. Changes a rejected candidate to approved. Fenced to the Candidacy lock version, the result''s identity and the current decision the Member saw (p_expected_review_action_id), which must be a rejection no later action supersedes. Takes the approval reason (catalogue 2) and optional criterion verdict corrections exactly as private.approve_reviewed_candidate does, writes a new cpl_approval feedback event and a new approve review action that supersedes the rejection, moves the Candidacy cpl_rejected -> cpl_approved, and sets the approved disposition on the decided row and every row of the Candidacy that carried the rejection. No earlier row is changed. Allowed at any time for a rejected Candidacy while the run is a completed, fully evaluated, unsuperseded lineage tip. Shares the candidate-review-approve idempotency scope with the decide doors. Outcomes: approved, replayed, invalid_request, actor_forbidden, not_found, idempotency_conflict, role_inactive, role_brain_not_approved, reason_too_long, reason_required, reason_invalid, run_superseded, run_not_finished, evidence_conflict, state_conflict, ineligible, suppressed. Active-Member-pair checked; web only.';
comment on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb) is
  'PRO-527. Changes an approved candidate to rejected, only while the Candidacy is still cpl_approved (the Ready pool): a published or later Candidacy is refused with candidate_published. Fenced to the Candidacy lock version, the result''s identity and the current decision the Member saw (p_expected_review_action_id), which must be an approval no later action supersedes. Takes the rejection reason (standards 1, Role Brain anti-pattern or custom) and optional criterion verdict corrections exactly as private.reject_reviewed_candidate does, writes a new cpl_rejection feedback event and a new reject review action that supersedes the approval, moves the Candidacy cpl_approved -> cpl_rejected, and sets the rejected disposition on the decided row and every row of the Candidacy that carried the approval. No earlier row is changed. Shares the candidate-review-approve idempotency scope with the decide doors. Outcomes: rejected, replayed, invalid_request, actor_forbidden, not_found, idempotency_conflict, role_inactive, role_brain_not_approved, reason_too_long, reason_required, reason_invalid, reason_stale, run_superseded, run_not_finished, evidence_conflict, candidate_published, state_conflict, ineligible, suppressed. Active-Member-pair checked; web only.';
comment on function private.load_candidate_decision_switches(uuid, uuid, uuid, uuid, uuid[]) is
  'PRO-527. For at most 100 results of one run, each decided result''s current decision (its approve or reject action that no action supersedes) as resultId, reviewActionId, action, candidacyLockVersion, switchable and unavailableReason (candidate_published, run_superseded, role_inactive, role_brain_not_approved, ineligible, candidate_changed or suppressed), computed with the switch doors'' own checks; suppression is read live. A result with no decision, or whose Candidacy does not have exactly one current decision, is absent. Outcomes: loaded (the first row, with a null row_json), actor_forbidden, role_not_found, run_not_found, invalid_request. Active-Member-pair, active-Company Role and run-source checked like private.load_sourcing_run_review_facets. Web only.';

-- ---------------------------------------------------------------------------
-- Readers that must see only the current decision
-- ---------------------------------------------------------------------------

do $patch_readers$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      -- The decision recorded on the result itself.
      ('private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)',
        $marker$        where ra.sourcing_run_result_id = rr.id
          and ra.action in ('approve', 'reject')
$marker$,
        $replacement$        where ra.sourcing_run_result_id = rr.id
          and ra.action in ('approve', 'reject')
          and not exists (select 1 from app.review_actions successor
            where successor.supersedes_review_action_id = ra.id)
$replacement$,
        1),
      -- The Candidacy's decision, read for a carried row that is decided.
      ('private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)',
        $marker$          and rr.review_disposition in ('approved', 'rejected')
          and ra.action in ('approve', 'reject')
$marker$,
        $replacement$          and rr.review_disposition in ('approved', 'rejected')
          and ra.action in ('approve', 'reject')
          and not exists (select 1 from app.review_actions successor
            where successor.supersedes_review_action_id = ra.id)
$replacement$,
        1),
      -- A switch is not a fresh decision: a duplicate whose person was decided
      -- before the run found them stays hidden after the decision is switched.
      ('private.sourcing_duplicate_decided_before_found(uuid, uuid, text, text, timestamptz)',
        $marker$            and later.occurred_at >= p_found_at
$marker$,
        $replacement$            and later.occurred_at >= p_found_at
            and later.supersedes_review_action_id is null
$replacement$,
        1),
      -- A switched person counts once, by the decision that stands.
      ('private.load_agent_sourcing_feedback(uuid, uuid, uuid, uuid, uuid)',
        $marker$    where action_row.action in ('approve'::app.review_action, 'reject'::app.review_action)
$marker$,
        $replacement$    where action_row.action in ('approve'::app.review_action, 'reject'::app.review_action)
      and not exists (select 1 from app.review_actions as successor
        where successor.supersedes_review_action_id = action_row.id)
$replacement$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker %.',
        patch.signature, occurrences, patch.marker;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_readers$;

comment on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean) is
  'PRO-347. private.load_sourcing_run_review_facets plus, when p_include_criteria is true, one criteria key per row: the judged criteria of the row''s stored evaluation in strategy order, each with the Member''s correction stored with the row''s decision, if any. Active-Member-pair checked; web only; reads nothing a Member cannot already open on the review route. PRO-432: the run''s completeness is read once from private.sourcing_run_evaluation_completeness and feeds the finished flag and every row''s candidate_changed test; a row''s terminal decision is found through its own result id and, for a carried row that is decided, through its Candidacy. PRO-503: the Company''s suppressed people (by person, LinkedIn identifier or email identifier, active suppressions only) are resolved once per call and feed both the counts and each row''s suppressed reason; suppression is read live and fails closed. PRO-527: a decision that a later switch supersedes is never the row''s decision, so the row reads the decision that stands.';
comment on function private.sourcing_duplicate_decided_before_found(uuid, uuid, text, text, timestamptz) is
  'PRO-501. Internal predicate. True for a duplicate result (existing_candidacy) whose person''s Candidacy on the Role had already left surfaced (approved or rejected) when the result was written at p_found_at, so the results page neither lists nor counts it. A Candidacy approved or rejected at or after p_found_at reads false. PRO-527: a switch (a review action that supersedes an earlier decision) is not such a decision, so switching a decision never makes a hidden duplicate reappear. No runtime role can execute it.';
comment on function private.load_agent_sourcing_feedback(uuid, uuid, uuid, uuid, uuid) is
  'PRO-588. The decisions the Member made on the search of this agent chat for the Role in its focus and the searches it continued (the lineage of the given run, or of the thread''s newest non-cancelled search run), as counts: packId, runCount, decided {approved, rejected}, standardReasons (at most 5 of the standard codes), brainReasons (at most 10 Role Brain items a rejection cited, with the item''s own text cut to 200 characters) and customCounts. Every count is split into oneByOne and agentBatch (a decision confirmed from an agent proposal, decision context view agent_batch); both count in full. Each decision counts once: a continuation carries earlier rows without a review action of their own, and PRO-527 a decision that a later switch supersedes is not counted, so a switched person counts once by the decision that stands. Custom wording and notes, person ids and candidacy ids are never returned. Outcomes: loaded, no_search (no thread or no search run yet), run_not_found (a run of another thread, a cancelled run or an import), actor_forbidden (active-Member-pair checked), not_found (not the owner, or a Role other than the one in focus), role_not_found (also an inactive or archived Company), invalid_request. Web only.';

-- ---------------------------------------------------------------------------
-- Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  to_approved constant text := 'private.switch_reviewed_candidate_to_approved(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb,text[],integer,text,jsonb)';
  to_rejected constant text := 'private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)';
  switches constant text := 'private.load_candidate_decision_switches(uuid,uuid,uuid,uuid,uuid[])';
  facets constant text := 'private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)';
  agent_feedback constant text := 'private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)';
  duplicate_decided constant text := 'private.sourcing_duplicate_decided_before_found(uuid,uuid,text,text,timestamptz)';
  transition constant text := 'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)';
  door text;
begin
  if pg_catalog.to_regprocedure(to_approved) is null
    or pg_catalog.to_regprocedure(to_rejected) is null
    or pg_catalog.to_regprocedure(switches) is null
  then
    raise exception 'PRO-527: a switch door is missing';
  end if;
  foreach door in array array[to_approved, to_rejected, switches] loop
    if not pg_catalog.has_function_privilege('provena_web', door, 'execute')
      or pg_catalog.has_function_privilege('provena_worker', door, 'execute')
      or pg_catalog.has_function_privilege('provena_backup', door, 'execute')
      or pg_catalog.has_function_privilege('authenticated', door, 'execute')
      or pg_catalog.has_function_privilege('anon', door, 'execute')
      or pg_catalog.has_function_privilege('service_role', door, 'execute')
    then
      raise exception 'PRO-527: % must execute for the web runtime only', door;
    end if;
  end loop;
  if pg_catalog.to_regclass('app.review_actions_one_successor_idx') is null
    or pg_catalog.to_regclass('app.review_actions_one_terminal_idx') is null
    or not exists (
      select 1 from pg_catalog.pg_index as index_row
      where index_row.indexrelid = 'app.review_actions_one_terminal_idx'::pg_catalog.regclass
        and pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%supersedes_review_action_id IS NULL%')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.review_actions'::pg_catalog.regclass
        and constraint_row.conname = 'review_actions_supersedes_fkey' and constraint_row.contype = 'f'
        and constraint_row.confdeltype = 'r')
  then
    raise exception 'PRO-527: the supersedes chain objects are incomplete';
  end if;
  if pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(facets))
      not like '%successor.supersedes_review_action_id = ra.id%'
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(agent_feedback))
      not like '%successor.supersedes_review_action_id = action_row.id%'
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(duplicate_decided))
      not like '%later.supersedes_review_action_id is null%'
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(transition))
      not like '%switch_action.supersedes_review_action_id is not null%'
  then
    raise exception 'PRO-527: a patched definition lost its supersedes filter';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.regexp_matches(
      pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(facets)),
      'successor[.]supersedes_review_action_id = ra[.]id', 'g')) <> 2
  then
    raise exception 'PRO-527: the review facets do not filter both decision lookups';
  end if;
  if not private.candidate_transition_is_legal('cpl_approved', 'cpl_rejected')
    or not private.candidate_transition_is_legal('cpl_rejected', 'cpl_approved')
    or private.candidate_transition_is_legal('published', 'cpl_rejected')
    or private.candidate_transition_is_legal('published', 'cpl_approved')
    or private.candidate_transition_is_legal('in_sequence', 'cpl_rejected')
    or private.candidate_transition_is_legal('surfaced', 'surfaced')
  then
    raise exception 'PRO-527: the pipeline edges are not as intended';
  end if;
end
$check$;

-- Additive and web-only: the web build calls the three new doors, so the web
-- minimum moves to this revision. The ledger floor and the worker minimum stay
-- at the previous head row's floor.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261118161009', '20261117030958', null);

reset search_path;
reset role;

commit;
