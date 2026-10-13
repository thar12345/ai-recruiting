begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-355: every approval states why. The 13- and 12-argument
-- private.approve_reviewed_candidate signatures were rolling-compatibility
-- wrappers for web builds from before PRO-346 (20261012150400) and PRO-344
-- (20261012150100). The 13-argument one forwarded with p_reason_optional true,
-- recorded no cpl_approval feedback event and left
-- app.review_actions.feedback_event_id null. The web build deployed past
-- PRO-347 calls only the 17-argument door, so:
--
-- 1. Both wrappers are dropped.
-- 2. The approval body and its guard lose p_reason_optional: a reason is always
--    validated, and a cpl_approval event is always written and linked. A call
--    whose reason arguments are null is refused with reason_required.
-- 3. The 17-argument door and the 16-argument wrapper keep their signatures,
--    grants and behaviour; the 16-argument wrapper forwards into the
--    17-argument door and so already required a reason.
--
-- Stored history is untouched: approve rows the wrapper wrote keep a null
-- feedback_event_id.
-- ---------------------------------------------------------------------------

do $approval_preconditions$
begin
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean,jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_approval_reason_request_part(text[],integer,text)') is null
    or pg_catalog.to_regprocedure('private.review_criterion_corrections_request_part(jsonb)') is null
    or pg_catalog.to_regprocedure('private.criterion_corrections_v1_valid(jsonb)') is null
  then
    raise exception using errcode = '55000',
      message = 'PRO-355: a review door this migration builds on is missing.';
  end if;
end
$approval_preconditions$;

-- Dependents first: the 12-argument wrapper forwards to the 13-argument one.
drop function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid);
drop function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb);

-- ---------------------------------------------------------------------------
-- The approval body and its guard, without p_reason_optional. Same text as
-- 20261012150500 except that the reason is always validated, the feedback event
-- is always written, and the receipt and audit row always carry its id.
-- ---------------------------------------------------------------------------
create function private.approve_reviewed_candidate_unchecked(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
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
  review_id uuid:=pg_catalog.gen_random_uuid(); audit_id uuid:=pg_catalog.gen_random_uuid(); receipt jsonb;
  company_id_value uuid; person_id_value uuid; subject record; new_subject_id uuid;
  new_subject_ids uuid[]:=array[]::uuid[];
  evaluation_id uuid; correction_count integer:=0;
  feedback_id uuid; feedback_snapshot jsonb; note_value text; source_code text; source_text text;
  -- The approval catalogue (version 2). The English labels are in the case below.
  approval_catalog constant text[]:=pg_catalog.string_to_array($approval_codes$strong_trajectory,target_company_match,exact_skill_match,brain_must_have_met,near_miss_worth_a_look,other$approval_codes$, ',');
begin
  if p_idempotency_key is null or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or (p_expected_review_disposition is null or p_expected_review_disposition not in ('pending','skipped'))
    or (p_context is not null and not private.review_decision_context_valid(p_context))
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

  scope_value:='candidate-review-approve:'||p_actor_member_id::text;
  hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
    'roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewDisposition',p_expected_review_disposition)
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
    delete from app.idempotency_records where id=idem.id;
    insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
    values(scope_value,p_idempotency_key::text,hash_value,'processing',decision_time,'infinity'::timestamptz);
  end if;

  if role_record.status<>'active'::app.role_status then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'role_inactive',null::jsonb; return; end if;
  select * into brain_record from app.role_brains where role_id=p_role_id for share;
  if brain_record.id is null or brain_record.current_version_id is null or brain_record.latest_approved_version_id is distinct from brain_record.current_version_id then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'role_brain_not_approved',null::jsonb; return;
  end if;

  -- The same order as reject_reviewed_candidate: size, presence, validity.
  note_value:=nullif(pg_catalog.btrim(coalesce(p_reason_text,'')), '');
  if p_reason_text is not null and pg_catalog.char_length(p_reason_text)>2000 then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_too_long',null::jsonb; return;
  end if;
  if p_reason_text is not null and pg_catalog.regexp_replace(
    pg_catalog.replace(pg_catalog.replace(p_reason_text,pg_catalog.chr(133),''),pg_catalog.chr(65279),''),
    '[[:space:]   -     　]','','g')='' then note_value:=null; end if;
  if p_reason_codes is null or pg_catalog.cardinality(p_reason_codes)=0 then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_required',null::jsonb; return;
  end if;
  if p_reason_catalog_version is distinct from 2
    or pg_catalog.array_ndims(p_reason_codes)<>1 or pg_catalog.array_lower(p_reason_codes,1)<>1
    or pg_catalog.cardinality(p_reason_codes)>3
    or exists (select 1 from pg_catalog.unnest(p_reason_codes) as picked(code) where picked.code is null or picked.code <> all (approval_catalog))
    or (select pg_catalog.count(distinct picked.code) from pg_catalog.unnest(p_reason_codes) as picked(code)) <> pg_catalog.cardinality(p_reason_codes) then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_invalid',null::jsonb; return;
  end if;
  if 'other'=any(p_reason_codes) and note_value is null then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_required',null::jsonb; return;
  end if;
  source_code:=p_reason_codes[1];
  select pg_catalog.string_agg(case picked.code when 'strong_trajectory' then 'Strong trajectory'
    when 'target_company_match' then 'Target company match' when 'exact_skill_match' then 'Exact skill match'
    when 'brain_must_have_met' then 'Role Brain must-have met' when 'near_miss_worth_a_look' then 'Near miss worth a look'
    when 'other' then 'Other' end, ', ' order by picked.ordinal)
  into source_text from pg_catalog.unnest(p_reason_codes) with ordinality as picked(code, ordinal);

  select * into run_record from app.sourcing_runs where id=p_run_id and role_id=p_role_id for share;
  if run_record.id is null then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'not_found',null::jsonb; return; end if;
  if run_record.source<>'crust_search'::app.run_source or run_record.status<>'completed'::app.run_status then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'run_not_finished',null::jsonb; return; end if;
  select rr.person_id into person_id_value from app.sourcing_run_results rr
  where rr.id=p_result_id and rr.role_id=p_role_id and rr.sourcing_run_id=p_run_id
    and rr.candidacy_id=p_candidacy_id and rr.profile_snapshot_id=p_profile_snapshot_id
    and rr.strategy_version_id=p_strategy_version_id;
  if person_id_value is null then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select 'evidence_conflict',null::jsonb; return;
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
  if result_record.id is null or result_record.role_id is distinct from p_role_id or result_record.sourcing_run_id is distinct from p_run_id or result_record.candidacy_id is distinct from p_candidacy_id
    or result_record.person_id is distinct from person_id_value or result_record.profile_snapshot_id is distinct from p_profile_snapshot_id
    or result_record.strategy_version_id is distinct from p_strategy_version_id or run_record.strategy_version_id is distinct from p_strategy_version_id
    or candidacy_record.id is null or candidacy_record.role_id is distinct from p_role_id or candidacy_record.person_id is distinct from result_record.person_id
    or candidacy_record.current_pipeline_state<>'surfaced'::app.candidate_pipeline_state
    or candidacy_record.lock_version<>p_expected_lock_version
    or result_record.review_disposition is distinct from p_expected_review_disposition then delete from app.contact_safety_subjects where id=any(new_subject_ids); delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'state_conflict',null::jsonb; return; end if;
  if result_record.eligibility<>'eligible' or private.find_person_suppression(role_record.company_id,result_record.person_id) is not null then
    delete from app.contact_safety_subjects where id=any(new_subject_ids); delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select case when result_record.eligibility<>'eligible' then 'ineligible' else 'suppressed' end,null::jsonb; return;
  end if;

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
      delete from app.contact_safety_subjects where id=any(new_subject_ids); delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
      return query select 'evidence_conflict',null::jsonb; return;
    end if;
    -- A correction disagrees with the judge; agreeing is not recorded.
    if exists (
      select 1 from pg_catalog.jsonb_array_elements(p_criterion_corrections) as c(value)
      join app.criterion_evaluations cr on cr.id=(c.value->>'criterionEvaluationId')::uuid
      where c.value->>'humanVerdict'=case cr.outcome when 'matched' then 'met' when 'partial' then 'partly'
        when 'missed' then 'not' when 'unknown' then 'not_enough_evidence' end) then
      delete from app.contact_safety_subjects where id=any(new_subject_ids); delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
      return query select 'invalid_request',null::jsonb; return;
    end if;
  end if;

  feedback_id:=pg_catalog.gen_random_uuid();
  feedback_snapshot:=pg_catalog.jsonb_build_object('schemaVersion',2,'sourceKind','approval','sourceCatalogVersion',p_reason_catalog_version,
    'tags',pg_catalog.to_jsonb(p_reason_codes),'sourceText',source_text,'note',note_value);
  insert into app.feedback_events(id,company_id,role_id,candidacy_id,strategy_version_id,kind,reason_code,reason_text,
    structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values(feedback_id,company_id_value,p_role_id,p_candidacy_id,p_strategy_version_id,'cpl_approval',source_code,note_value,
    feedback_snapshot,'member',p_actor_member_id,decision_time,'review_action',review_id);
  insert into app.review_actions(id,sourcing_run_result_id,candidacy_id,action,actor_member_id,feedback_event_id,occurred_at,decision_context_json)
  values(review_id,p_result_id,p_candidacy_id,'approve',p_actor_member_id,feedback_id,decision_time,p_context);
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
    pg_catalog.jsonb_build_object('sourcingRunResultId',p_result_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id));
  if transition_record.outcome is distinct from 'transitioned' then raise exception using errcode='40001',message='candidate approval transition failed'; end if;
  update app.sourcing_run_results set review_disposition='approved',reviewed_at=decision_time where id=p_result_id;
  insert into app.audit_events(id,action,resource_type,resource_id,actor_kind,member_id,request_id,correlation_id,after_json,occurred_at)
  values(audit_id,'candidate_review.approved','sourcing_run_result',p_result_id,'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'candidacyId',p_candidacy_id,'reviewActionId',review_id,'stateEventId',transition_record.state_event_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id)
      || pg_catalog.jsonb_build_object('feedbackEventId',feedback_id)
      || pg_catalog.jsonb_build_object('criterionCorrectionCount',correction_count),decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,
    'stateEventId',transition_record.state_event_id,'auditEventId',audit_id,'actorMemberId',p_actor_member_id,
    'occurredAt',decision_time,'resultingLockVersion',transition_record.lock_version::text)
    || pg_catalog.jsonb_build_object('feedbackEventId',feedback_id)
    || pg_catalog.jsonb_build_object('criterionCorrectionCount',correction_count);
  update app.idempotency_records set status='completed',resource_type='review_action',resource_id=review_id,response_json=receipt,completed_at=decision_time
    where scope=scope_value and idempotency_key=p_idempotency_key::text;
  return query select 'approved',receipt;
end
$function$;

create function private.approve_reviewed_candidate_guarded(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb, p_reason_codes text[], p_reason_catalog_version integer,
  p_reason_text text,
  p_criterion_corrections jsonb)
returns table (outcome text, receipt_json jsonb)
language plpgsql
security definer
set search_path = ''
as $function$
declare company_record app.companies%rowtype; role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype; idem app.idempotency_records%rowtype;
  hash_value text; coverage_record record;
begin
  if p_idempotency_key is null or p_correlation_id is null
    or p_expected_lock_version is null or p_expected_lock_version<0
    or p_expected_review_disposition is null
    or p_expected_review_disposition not in ('pending','skipped')
    or (p_context is not null and not private.review_decision_context_valid(p_context))
    or (p_criterion_corrections is not null and not private.criterion_corrections_v1_valid(p_criterion_corrections)) then
    return query select 'invalid_request'::text,null::jsonb; return;
  end if;
  if not exists (select 1 from app.members m
    where m.id=p_actor_member_id and m.auth_user_id=p_actor_auth_user_id
      and m.status='active'::app.member_status for share) then
    return query select 'actor_forbidden'::text,null::jsonb; return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is not null then
    select c.* into company_record from app.companies c
      where c.id=role_record.company_id for share;
    select r.* into role_record from app.roles r where r.id=p_role_id for share;
  end if;
  if role_record.id is null or company_record.id is null
    or role_record.company_id is distinct from company_record.id
    or company_record.status is distinct from 'active'::app.company_status then
    return query select 'not_found'::text,null::jsonb; return;
  end if;
  -- Preserve completed receipt replay even after a later unrelated run fails.
  if p_idempotency_key is not null then
    hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
      'roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,
      'candidacyId',p_candidacy_id,'profileSnapshotId',p_profile_snapshot_id,
      'strategyVersionId',p_strategy_version_id,
      'expectedLockVersion',p_expected_lock_version::text,
      'expectedReviewDisposition',p_expected_review_disposition)
      || private.review_decision_context_request_part(p_context)
      || private.review_approval_reason_request_part(p_reason_codes,p_reason_catalog_version,p_reason_text)
      || private.review_criterion_corrections_request_part(p_criterion_corrections))::text,'sha256'),'hex');
    select i.* into idem from app.idempotency_records i
      where i.scope='candidate-review-approve:'||p_actor_member_id::text
        and i.idempotency_key=p_idempotency_key::text for update;
    if idem.id is not null and idem.status='completed' then
      if idem.request_hash is distinct from hash_value then
        return query select 'idempotency_conflict'::text,null::jsonb;
      else
        return query select 'replayed'::text,idem.response_json;
      end if;
      return;
    end if;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=p_run_id and sr.role_id=p_role_id for share;
  if exists (
    select 1 from app.sourcing_runs as child_run
    where child_run.parent_run_id=p_run_id and child_run.status='completed'::app.run_status
  ) then
    return query select 'run_superseded'::text,null::jsonb; return;
  end if;
  if run_record.id is not null and run_record.status='completed'::app.run_status then
    -- Preserve the established typed evidence refusal for a result that does
    -- not belong to this exact run. Coverage is meaningful only after that
    -- identity has been established.
    if not exists (select 1 from app.sourcing_run_results rr
      where rr.id=p_result_id and rr.sourcing_run_id=p_run_id
        and rr.role_id=p_role_id and rr.candidacy_id=p_candidacy_id
        and rr.profile_snapshot_id=p_profile_snapshot_id
        and rr.strategy_version_id=p_strategy_version_id) then
      return query select 'evidence_conflict'::text,null::jsonb; return;
    end if;
    select * into coverage_record from private.sourcing_run_evaluation_coverage(p_run_id);
    if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence
      or not private.sourcing_run_result_evaluation_complete(p_result_id) then
      return query select 'run_not_finished'::text,null::jsonb; return;
    end if;
  end if;
  return query select * from private.approve_reviewed_candidate_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_run_id,p_result_id,
    p_candidacy_id,p_profile_snapshot_id,p_strategy_version_id,
    p_expected_lock_version,p_expected_review_disposition,
    p_idempotency_key,p_correlation_id,p_context,
    p_reason_codes,p_reason_catalog_version,p_reason_text,
    p_criterion_corrections);
end
$function$;

-- The 17-argument door the web calls and the 16-argument wrapper keep their
-- signatures and grants. The door now forwards to the 17-argument guard.
create or replace function private.approve_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb, p_reason_codes text[], p_reason_catalog_version integer,
  p_reason_text text, p_criterion_corrections jsonb)
returns table (outcome text, receipt_json jsonb)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.approve_reviewed_candidate_guarded(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_result_id,
    p_candidacy_id, p_profile_snapshot_id, p_strategy_version_id,
    p_expected_lock_version, p_expected_review_disposition,
    p_idempotency_key, p_correlation_id, p_context,
    p_reason_codes, p_reason_catalog_version, p_reason_text,
    p_criterion_corrections);
$function$;

drop function private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean,jsonb);
drop function private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean,jsonb);

revoke all privileges on function private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.approve_reviewed_candidate_guarded(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)
to provena_web;

comment on function private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb) is
  'PRO-355. The approval body, reached only through private.approve_reviewed_candidate_guarded. Always validates the reason (reason_required, reason_invalid, reason_too_long) and writes the cpl_approval feedback event before the review action, which links it from feedback_event_id. Each correction must name a criterion of the evaluation stored for the fenced result and strategy version (evidence_conflict otherwise) and disagree with the judge (invalid_request otherwise); the rows are written after the review action, in the same transaction.';
comment on function private.approve_reviewed_candidate_guarded(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb) is
  'PRO-355. Replay, supersession and evidence guard in front of private.approve_reviewed_candidate_unchecked. Reached only through the 17-argument door and, through it, the 16-argument wrapper.';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb) is
  'PRO-347, PRO-355. Approves one surfaced candidate with a required reason (one to three catalogue version 2 tags in pick order, and a note when the tag is other) and, optionally, the Member''s per-criterion verdict corrections: an array of {criterionEvaluationId, humanVerdict, note}. Null reason arguments are refused with reason_required. A malformed array is invalid_request, a criterion outside the fenced evaluation is evidence_conflict, and a refused approval stores none. Binds the corrections as sent to the idempotency key; null and an empty array are the same request.';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text) is
  'Kept for rolling compatibility with web builds from before PRO-347. Forwards no criterion corrections to the 17-argument door, so it also requires a reason.';

do $check$
declare
  door constant text := 'uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text';
begin
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate(' || door || ',jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(' || door || ')') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_guarded(' || door || ',jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(' || door || ',jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)') is null
  then
    raise exception 'PRO-355: a review door this migration relies on is missing';
  end if;
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is not null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_guarded(' || door || ',boolean,jsonb)') is not null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(' || door || ',boolean,jsonb)') is not null
  then
    raise exception 'PRO-355: a reasonless approval signature must be gone';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.proname = 'approve_reviewed_candidate') <> 2
    or (select pg_catalog.count(*) from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.proname in ('approve_reviewed_candidate_guarded', 'approve_reviewed_candidate_unchecked')) <> 2
  then
    raise exception 'PRO-355: unexpected approval overloads remain';
  end if;
  if not pg_catalog.has_function_privilege('provena_web', ('private.approve_reviewed_candidate(' || door || ',jsonb)')::pg_catalog.regprocedure, 'execute')
    or pg_catalog.has_function_privilege('provena_worker', ('private.approve_reviewed_candidate(' || door || ',jsonb)')::pg_catalog.regprocedure, 'execute')
  then
    raise exception 'PRO-355: the 17-argument approval door grant is wrong';
  end if;
end
$check$;

-- The dropped wrappers served only web builds from before PRO-346, and every
-- such build is already below the 20261012204221 floor, so it fails readiness
-- rather than a Member's click. The web build deployed since calls only the
-- 17-argument door, whose signature and result shape are unchanged, so the
-- ledger floor and both runtime minimums stay and only the head moves.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261013071000', '20261012204221', null);

reset search_path;
reset role;

commit;
