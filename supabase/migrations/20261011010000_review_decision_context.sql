begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-344: record what the Member was looking at when they approved or
-- rejected a candidate.
--
-- Results and match_rank are immutable per run, so the list a reviewer saw can
-- be rebuilt from the run, the filters, the page, the page size and the review
-- filter. The doors now store that tuple, the row's 1-based place on the page
-- and a bounded dwell time in app.review_actions.decision_context_json, so a
-- later estimate of position bias has the exposure it needs.
--
-- The shape is schema-tagged. private.review_decision_context_valid dispatches
-- on schemaVersion, so a new version is a new validator plus one case branch,
-- and rows written under an older version stay valid. The web mirror is
-- packages/contracts/src/candidate-decision-context.ts.
--
-- approve_reviewed_candidate and reject_reviewed_candidate gain a trailing
-- p_context jsonb. The old signatures stay as wrappers that pass null, because
-- a web build from before this change still calls them. The context joins the
-- idempotency request hash except dwellMs: a retry after an uncertain response
-- measures a different dwell, and it must replay rather than conflict. A null
-- context hashes exactly as before, so an in-flight old-signature key replays.
-- ---------------------------------------------------------------------------

alter table app.review_actions
  add column decision_context_json jsonb;

create function private.review_decision_context_v1_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  company_value text;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object'
    or not (p_value ?& array['schemaVersion', 'band', 'review', 'tier', 'score',
      'company', 'view', 'page', 'pageSize', 'ordinalOnPage', 'dwellMs'])
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value)) <> 11
  then return false; end if;

  if pg_catalog.jsonb_typeof(p_value -> 'schemaVersion') <> 'number'
    or p_value ->> 'schemaVersion' <> '1'
    or pg_catalog.jsonb_typeof(p_value -> 'band') <> 'string'
    or p_value ->> 'band' not in ('all', 'match', 'near_miss')
    or pg_catalog.jsonb_typeof(p_value -> 'review') <> 'string'
    or p_value ->> 'review' not in ('all', 'undecided', 'approved', 'rejected')
    or pg_catalog.jsonb_typeof(p_value -> 'tier') <> 'string'
    or p_value ->> 'tier' not in ('all', '1', '2', '3', 'not_fully_scored')
    or pg_catalog.jsonb_typeof(p_value -> 'score') <> 'string'
    or p_value ->> 'score' not in ('all', '80_plus', '50_to_80', 'below_50')
    or pg_catalog.jsonb_typeof(p_value -> 'view') <> 'string'
    or p_value ->> 'view' not in ('table', 'cards')
  then return false; end if;

  -- The company filter token, as private.load_sourcing_run_results_filtered_page
  -- accepts it: unknown, or name: and a trimmed name without control characters.
  if pg_catalog.jsonb_typeof(p_value -> 'company') = 'string' then
    company_value := p_value ->> 'company';
    if company_value <> 'unknown' and (
      pg_catalog.left(company_value, 5) <> 'name:'
      or pg_catalog.length(company_value) not between 6 and 305
      or pg_catalog.btrim(pg_catalog.substr(company_value, 6)) = ''
      or pg_catalog.btrim(pg_catalog.substr(company_value, 6)) <> pg_catalog.substr(company_value, 6)
      or company_value ~ '[[:cntrl:]]')
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'company') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'page') <> 'number'
    or p_value ->> 'page' !~ '^[1-9][0-9]{0,5}$'
    or (p_value ->> 'page')::integer > 100000
    or pg_catalog.jsonb_typeof(p_value -> 'pageSize') <> 'number'
    or p_value ->> 'pageSize' not in ('25', '50', '100')
    or pg_catalog.jsonb_typeof(p_value -> 'ordinalOnPage') <> 'number'
    or p_value ->> 'ordinalOnPage' !~ '^[1-9][0-9]{0,2}$'
    or (p_value ->> 'ordinalOnPage')::integer > (p_value ->> 'pageSize')::integer
  then return false; end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dwellMs') = 'number' then
    if p_value ->> 'dwellMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dwellMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dwellMs') <> 'null' then
    return false;
  end if;

  return true;
exception when data_exception then return false;
end
$function$;

create function private.review_decision_context_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object' then false
    when p_value -> 'schemaVersion' = '1'::pg_catalog.jsonb
      then private.review_decision_context_v1_valid(p_value)
    else false
  end;
$function$;

-- What of the context an idempotency key is bound to. Keys that only measure
-- the Member's session (the dwell) are left out so an uncertain retry replays;
-- a null context adds nothing, which keeps the pre-PRO-344 request hash.
create function private.review_decision_context_request_part(p_context jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_context is null then '{}'::pg_catalog.jsonb
    else pg_catalog.jsonb_build_object('decisionContext', p_context - 'dwellMs')
  end;
$function$;

alter table app.review_actions
  add constraint review_actions_decision_context_check check (
    decision_context_json is null
    or private.review_decision_context_valid(decision_context_json)
  );

revoke all privileges on function private.review_decision_context_v1_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.review_decision_context_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.review_decision_context_request_part(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- Dependents last: the checked guard calls the unchecked body, and the
-- 12-argument wrapper calls the checked guard.
create function private.approve_reviewed_candidate_unchecked(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb)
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
begin
  if p_idempotency_key is null or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or (p_expected_review_disposition is null or p_expected_review_disposition not in ('pending','skipped'))
    or (p_context is not null and not private.review_decision_context_valid(p_context)) then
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
    || private.review_decision_context_request_part(p_context))::text,'sha256'),'hex');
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

  insert into app.review_actions(id,sourcing_run_result_id,candidacy_id,action,actor_member_id,occurred_at,decision_context_json)
  values(review_id,p_result_id,p_candidacy_id,'approve',p_actor_member_id,decision_time,p_context);
  select * into transition_record from private.transition_candidate(p_candidacy_id,'cpl_approved','member',p_actor_member_id,null,null,null,'review_action',review_id,null,p_expected_lock_version,decision_time,p_correlation_id,null,
    pg_catalog.jsonb_build_object('sourcingRunResultId',p_result_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id));
  if transition_record.outcome is distinct from 'transitioned' then raise exception using errcode='40001',message='candidate approval transition failed'; end if;
  update app.sourcing_run_results set review_disposition='approved',reviewed_at=decision_time where id=p_result_id;
  insert into app.audit_events(id,action,resource_type,resource_id,actor_kind,member_id,request_id,correlation_id,after_json,occurred_at)
  values(audit_id,'candidate_review.approved','sourcing_run_result',p_result_id,'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'candidacyId',p_candidacy_id,'reviewActionId',review_id,'stateEventId',transition_record.state_event_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id),decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,
    'stateEventId',transition_record.state_event_id,'auditEventId',audit_id,'actorMemberId',p_actor_member_id,
    'occurredAt',decision_time,'resultingLockVersion',transition_record.lock_version::text);
  update app.idempotency_records set status='completed',resource_type='review_action',resource_id=review_id,response_json=receipt,completed_at=decision_time
    where scope=scope_value and idempotency_key=p_idempotency_key::text;
  return query select 'approved',receipt;
end
$function$;

create function private.approve_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb)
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
    or (p_context is not null and not private.review_decision_context_valid(p_context)) then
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
      || private.review_decision_context_request_part(p_context))::text,'sha256'),'hex');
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
    p_idempotency_key,p_correlation_id,p_context);
end
$function$;

create or replace function private.approve_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid)
returns table (outcome text, receipt_json jsonb)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.approve_reviewed_candidate(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_result_id,
    p_candidacy_id, p_profile_snapshot_id, p_strategy_version_id,
    p_expected_lock_version, p_expected_review_disposition,
    p_idempotency_key, p_correlation_id,
    null::pg_catalog.jsonb);
$function$;

drop function private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid);

create function private.reject_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_reason_kind text, p_reason_code text, p_reason_catalog_version integer,
  p_reason_item_id uuid, p_reason_version_id uuid, p_reason_text text,
  p_context jsonb)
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
begin
  if p_idempotency_key is null or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or (p_expected_review_disposition is null or p_expected_review_disposition not in ('pending','skipped'))
    or p_reason_kind is null or p_reason_kind not in ('standard','brain','custom')
    or (p_context is not null and not private.review_decision_context_valid(p_context)) then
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

  -- Share the legacy approval namespace so one browser key cannot name two
  -- different terminal decisions. The approval request hash itself is unchanged.
  scope_value:='candidate-review-approve:'||p_actor_member_id::text;
  hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
    'action','reject','roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewDisposition',p_expected_review_disposition,
    'reasonKind',p_reason_kind,'reasonCode',p_reason_code,'reasonCatalogVersion',p_reason_catalog_version,
    'reasonItemId',p_reason_item_id,'reasonVersionId',p_reason_version_id,'reasonText',p_reason_text)
    || private.review_decision_context_request_part(p_context))::text,'sha256'),'hex');
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
  values(scope_value,p_idempotency_key::text,hash_value,'processing',decision_time,'infinity'::timestamptz)
  on conflict(scope,idempotency_key) do nothing;
  select * into idem from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text for update;
  if idem.id is not null then
    if idem.request_hash<>hash_value then return query select 'idempotency_conflict',null::jsonb; return; end if;
    if idem.status='completed' and idem.response_json is not null then return query select 'replayed',idem.response_json; return; end if;
    delete from app.idempotency_records where id=idem.id;
    insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
    values(scope_value,p_idempotency_key::text,hash_value,'processing',decision_time,'infinity'::timestamptz);
  end if;

  if role_record.status<>'active'::app.role_status then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'role_inactive',null::jsonb; return; end if;
  select * into brain_record from app.role_brains where role_id=p_role_id for share;
  if brain_record.id is null or brain_record.current_version_id is null or brain_record.latest_approved_version_id is distinct from brain_record.current_version_id then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'role_brain_not_approved',null::jsonb; return;
  end if;

  note_value:=nullif(pg_catalog.btrim(coalesce(p_reason_text,'')), '');
  if p_reason_text is not null and pg_catalog.char_length(p_reason_text)>2000 then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_too_long',null::jsonb; return;
  end if;
  if p_reason_text is not null and pg_catalog.regexp_replace(
    pg_catalog.replace(pg_catalog.replace(p_reason_text,pg_catalog.chr(133),''),pg_catalog.chr(65279),''),
    '[[:space:]   -     　]','','g')='' then note_value:=null; end if;
  if p_reason_kind='standard' then
    if p_reason_catalog_version is distinct from 1 or p_reason_item_id is not null or p_reason_version_id is not null
      or p_reason_code is null
      or p_reason_code not in ('too_senior','too_junior','wrong_industry','tenure_too_long','already_done_exact_role') then
      delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_invalid',null::jsonb; return;
    end if;
    source_code:=p_reason_code;
    source_text:=case p_reason_code when 'too_senior' then 'Too senior' when 'too_junior' then 'Too junior'
      when 'wrong_industry' then 'Wrong industry' when 'tenure_too_long' then 'Tenure too long'
      when 'already_done_exact_role' then 'Already done this exact role' end;
  elsif p_reason_kind='brain' then
    if p_reason_code is not null or p_reason_catalog_version is not null or p_reason_item_id is null or p_reason_version_id is null then
      delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_invalid',null::jsonb; return;
    end if;
    select * into brain_item_record from app.role_brain_items bi where bi.id=p_reason_item_id
      and bi.role_brain_version_id=p_reason_version_id and bi.section='anti_pattern';
    if brain_item_record.id is null or p_reason_version_id is distinct from brain_record.current_version_id then
      delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_stale',null::jsonb; return;
    end if;
    source_code:='role_brain_anti_pattern'; source_text:=brain_item_record.display_text;
    source_stable_key:=brain_item_record.stable_key;
  else
    if p_reason_code is not null or p_reason_catalog_version is not null or p_reason_item_id is not null or p_reason_version_id is not null then
      delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_invalid',null::jsonb; return;
    end if;
    source_text:=note_value; note_value:=null; source_code:='custom';
    if source_text is null then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_required',null::jsonb; return; end if;
  end if;

  select * into run_record from app.sourcing_runs where id=p_run_id and role_id=p_role_id for share;
  if run_record.id is null then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'not_found',null::jsonb; return; end if;
  if exists (
    select 1 from app.sourcing_runs as child_run
    where child_run.parent_run_id=p_run_id and child_run.status='completed'::app.run_status
  ) then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select 'run_superseded',null::jsonb; return;
  end if;
  if run_record.source<>'crust_search'::app.run_source or run_record.status<>'completed'::app.run_status then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'run_not_finished',null::jsonb; return; end if;
  select rr.person_id into person_id_value from app.sourcing_run_results rr
  where rr.id=p_result_id and rr.role_id=p_role_id and rr.sourcing_run_id=p_run_id
    and rr.candidacy_id=p_candidacy_id and rr.profile_snapshot_id=p_profile_snapshot_id and rr.strategy_version_id=p_strategy_version_id;
  if person_id_value is null then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'evidence_conflict',null::jsonb; return; end if;
  perform 1 from app.people where id=person_id_value for no key update;
  for subject in select 'person'::text kind,person_id_value::text key union select i.kind,i.normalized_value from private.person_contact_identifiers(person_id_value) i order by kind,key
  loop
    new_subject_id:=null;
    insert into app.contact_safety_subjects(company_id,subject_kind,subject_key) values(company_id_value,subject.kind,subject.key)
      on conflict(company_id,subject_kind,subject_key) do nothing returning id into new_subject_id;
    if new_subject_id is not null then new_subject_ids:=pg_catalog.array_append(new_subject_ids,new_subject_id); end if;
    perform 1 from app.contact_safety_subjects s where s.company_id=company_id_value and s.subject_kind=subject.kind and s.subject_key=subject.key for update;
  end loop;
  select * into candidacy_record from app.candidacies where id=p_candidacy_id for update;
  select rr.* into result_record from app.sourcing_run_results rr where rr.id=p_result_id for update;
  if result_record.id is null or result_record.role_id is distinct from p_role_id or result_record.sourcing_run_id is distinct from p_run_id or result_record.candidacy_id is distinct from p_candidacy_id
    or result_record.person_id is distinct from person_id_value or result_record.profile_snapshot_id is distinct from p_profile_snapshot_id or result_record.strategy_version_id is distinct from p_strategy_version_id
    or run_record.strategy_version_id is distinct from p_strategy_version_id or candidacy_record.id is null or candidacy_record.role_id is distinct from p_role_id
    or candidacy_record.person_id is distinct from result_record.person_id or candidacy_record.current_pipeline_state<>'surfaced'::app.candidate_pipeline_state
    or candidacy_record.lock_version<>p_expected_lock_version or result_record.review_disposition is distinct from p_expected_review_disposition then
    delete from app.contact_safety_subjects where id=any(new_subject_ids); delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select 'state_conflict',null::jsonb; return;
  end if;
  if result_record.eligibility<>'eligible' or private.find_person_suppression(role_record.company_id,result_record.person_id) is not null then
    delete from app.contact_safety_subjects where id=any(new_subject_ids); delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select case when result_record.eligibility<>'eligible' then 'ineligible' else 'suppressed' end,null::jsonb; return;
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
  insert into app.review_actions(id,sourcing_run_result_id,candidacy_id,action,actor_member_id,feedback_event_id,occurred_at,decision_context_json)
  values(review_id,p_result_id,p_candidacy_id,'reject',p_actor_member_id,feedback_id,decision_time,p_context);
  transition_reason:=source_text||case when note_value is null then '' else E'\n\n'||note_value end;
  select * into transition_record from private.transition_candidate(p_candidacy_id,'cpl_rejected','member',p_actor_member_id,null,null,null,
    'review_action',review_id,transition_reason,p_expected_lock_version,decision_time,p_correlation_id,null,
    pg_catalog.jsonb_build_object('sourcingRunResultId',p_result_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'feedbackEventId',feedback_id));
  if transition_record.outcome is distinct from 'transitioned' then raise exception using errcode='40001',message='candidate rejection transition failed'; end if;
  update app.sourcing_run_results set review_disposition='rejected',reviewed_at=decision_time where id=p_result_id;
  insert into app.audit_events(id,action,resource_type,resource_id,actor_kind,member_id,request_id,correlation_id,after_json,occurred_at)
  values(audit_id,'candidate_review.rejected','sourcing_run_result',p_result_id,'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'candidacyId',p_candidacy_id,'reviewActionId',review_id,
      'feedbackEventId',feedback_id,'stateEventId',transition_record.state_event_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id),decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,'feedbackEventId',feedback_id,
    'stateEventId',transition_record.state_event_id,'auditEventId',audit_id,'actorMemberId',p_actor_member_id,
    'occurredAt',decision_time,'resultingLockVersion',transition_record.lock_version::text);
  update app.idempotency_records set status='completed',resource_type='review_action',resource_id=review_id,response_json=receipt,completed_at=decision_time
    where scope=scope_value and idempotency_key=p_idempotency_key::text;
  return query select 'rejected',receipt;
end
$function$;

create or replace function private.reject_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_reason_kind text, p_reason_code text, p_reason_catalog_version integer,
  p_reason_item_id uuid, p_reason_version_id uuid, p_reason_text text)
returns table (outcome text, receipt_json jsonb)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.reject_reviewed_candidate(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_result_id,
    p_candidacy_id, p_profile_snapshot_id, p_strategy_version_id,
    p_expected_lock_version, p_expected_review_disposition,
    p_idempotency_key, p_correlation_id,
    p_reason_kind, p_reason_code, p_reason_catalog_version, p_reason_item_id,
    p_reason_version_id, p_reason_text,
    null::pg_catalog.jsonb);
$function$;

revoke all privileges on function private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb)
to provena_web;

revoke all privileges on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)
to provena_web;

revoke all privileges on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb)
to provena_web;

revoke all privileges on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text)
to provena_web;

comment on column app.review_actions.decision_context_json is
  'PRO-344. Schema-tagged snapshot of the list the Member decided from: band, review filter, tier, score, company, view, page, page size, the row''s 1-based place on the page and a bounded dwell in milliseconds (null when unknown). Written by the approve and reject doors; null for a decision recorded before PRO-344 or through the 12- and 18-argument wrappers.';
comment on constraint review_actions_decision_context_check on app.review_actions is
  'PRO-344. A stored context is a known schemaVersion with its exact closed key set and vocabularies.';
comment on function private.review_decision_context_v1_valid(jsonb) is
  'PRO-344. Exact schemaVersion 1 shape of app.review_actions.decision_context_json. Mirrors candidateDecisionContextV1Schema in packages/contracts.';
comment on function private.review_decision_context_valid(jsonb) is
  'PRO-344. Dispatches on schemaVersion to that version''s validator; an unknown version is invalid. A new version adds a validator and a branch here.';
comment on function private.review_decision_context_request_part(jsonb) is
  'PRO-344. The slice of a decision context an approve or reject idempotency key is bound to: everything except dwellMs, which an uncertain retry measures afresh. Empty for a null context.';
comment on function private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb) is
  'PRO-344. The approval body, reached only through private.approve_reviewed_candidate. p_context is the schema-tagged presentation context to store, or null; a malformed one is invalid_request.';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb) is
  'PRO-344. Approves one surfaced candidate, storing p_context on the review action and binding it to the idempotency key except dwellMs. A malformed p_context is invalid_request.';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid) is
  'Kept for rolling compatibility with web builds from before PRO-344. Passes a null context, so the decision records none.';
comment on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb) is
  'PRO-344. Rejects one surfaced candidate with a reason, storing p_context on the review action and binding it to the idempotency key except dwellMs. A malformed p_context is invalid_request.';
comment on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text) is
  'Kept for rolling compatibility with web builds from before PRO-344. Passes a null context, so the decision records none.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)') is null
  then
    raise exception 'PRO-344: a review door this migration relies on is missing';
  end if;
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is not null then
    raise exception 'PRO-344: the 12-argument unchecked approval must be gone';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as c
    where c.conrelid = 'app.review_actions'::pg_catalog.regclass
      and c.conname = 'review_actions_decision_context_check'
  ) then
    raise exception 'PRO-344: the decision context check is missing';
  end if;
  if not private.review_decision_context_valid(
       '{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321}'::pg_catalog.jsonb)
    or private.review_decision_context_valid('{"schemaVersion":1}'::pg_catalog.jsonb)
  then
    raise exception 'PRO-344: the decision context validator does not hold';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261011010000', '20261010000000', null);

reset search_path;
reset role;

commit;
