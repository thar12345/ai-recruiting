begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set local check_function_bodies = on;
set local search_path = '';
set role provena_migrator;

-- PRO-268: durable Skip, finite skipped passes and resumable older runs.

create function private.load_candidate_review_queue(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_id uuid,
  p_pass text,
  p_after_result_id uuid
)
returns table (outcome text, queue_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  selected_record app.sourcing_run_results%rowtype;
  after_record app.sourcing_run_results%rowtype;
  queue_value jsonb;
begin
  if p_pass is null or p_pass not in ('pending', 'skipped')
    or (p_pass = 'pending' and p_after_result_id is not null)
  then return query select 'invalid_request', null::jsonb; return; end if;

  if not exists (
    select 1 from app.members m where m.id = p_actor_member_id
      and m.auth_user_id = p_actor_auth_user_id
      and m.status = 'active'::app.member_status
  ) then return query select 'actor_forbidden', null::jsonb; return; end if;
  if not exists (
    select 1 from app.roles r join app.companies c on c.id = r.company_id
    where r.id = p_role_id and c.status = 'active'::app.company_status
  ) then return query select 'role_not_found', null::jsonb; return; end if;

  select sr.* into run_record from app.sourcing_runs sr
  where sr.id = p_run_id and sr.role_id = p_role_id
    and sr.source = 'crust_search'::app.run_source;
  if run_record.id is null then
    return query select 'run_not_found', null::jsonb; return;
  end if;
  if run_record.status <> 'completed'::app.run_status then
    return query select 'run_not_finished', pg_catalog.jsonb_build_object(
      'runId', run_record.id, 'runNumber', run_record.run_number,
      'runStatus', run_record.status, 'strategyVersionId', run_record.strategy_version_id,
      'pass', p_pass, 'afterResultId', p_after_result_id, 'recoveryAfterResultId', p_after_result_id,
      'storedCount', 0, 'pendingCount', 0, 'approvedCount', 0,
      'rejectedCount', 0, 'skippedCount', 0, 'unavailableCount', 0,
      'readyCount', 0, 'selectedResultId', null, 'selectedReviewable', false,
      'selectedPosition', null, 'previousResultId', null, 'nextResultId', null
    ); return;
  end if;

  if p_result_id is not null then
    select rr.* into selected_record from app.sourcing_run_results rr
    where rr.id = p_result_id and rr.sourcing_run_id = run_record.id
      and rr.role_id = p_role_id;
    if selected_record.id is null then
      return query select 'result_not_found', null::jsonb; return;
    end if;
  end if;
  if p_after_result_id is not null then
    select rr.* into after_record from app.sourcing_run_results rr
    where rr.id = p_after_result_id and rr.sourcing_run_id = run_record.id
      and rr.role_id = p_role_id;
    if after_record.id is null then
      return query select 'cursor_not_found', null::jsonb; return;
    end if;
  end if;

  with classified as (
    select rr.*,
      coalesce((rr.eligibility = 'eligible'
       and rr.review_disposition in ('pending', 'skipped')
       and ca.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
       and private.find_person_suppression(r.company_id, rr.person_id) is null), false) as actionable
    from app.sourcing_run_results rr
    join app.roles r on r.id = rr.role_id
    left join app.candidacies ca on ca.id = rr.candidacy_id
      and ca.role_id = rr.role_id and ca.person_id = rr.person_id
    where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
  ), targets as (
    select id, match_rank from classified
    where actionable and review_disposition = p_pass
      and (after_record.id is null
        or (match_rank, id) > (after_record.match_rank, after_record.id))
  ), selected as (
    select coalesce(p_result_id, (select id from targets order by match_rank, id limit 1)) id
  ), anchor as (
    select rr.id, rr.match_rank from classified rr join selected s on s.id = rr.id
  )
  select pg_catalog.jsonb_build_object(
    'runId', run_record.id, 'runNumber', run_record.run_number,
    'runStatus', run_record.status, 'strategyVersionId', run_record.strategy_version_id,
    'pass', p_pass, 'afterResultId', p_after_result_id,
    'recoveryAfterResultId',case when p_pass='skipped' and selected_record.id is not null
      and (after_record.id is null or (selected_record.match_rank,selected_record.id)>(after_record.match_rank,after_record.id))
      then selected_record.id else p_after_result_id end,
    'storedCount', (select count(*) from classified),
    'pendingCount', (select count(*) from classified where actionable and review_disposition = 'pending'),
    'approvedCount', (select count(*) from classified where review_disposition = 'approved'),
    'rejectedCount', (select count(*) from classified where review_disposition = 'rejected'),
    'skippedCount', (select count(*) from classified where actionable and review_disposition = 'skipped'),
    'unavailableCount', (select count(*) from classified where review_disposition not in ('approved', 'rejected') and not actionable),
    'readyCount', (select count(distinct candidacy_id) from classified where candidacy_id is not null
      and exists(select 1 from app.candidacies c where c.id=classified.candidacy_id
        and c.current_pipeline_state='cpl_approved'::app.candidate_pipeline_state)),
    'selectedResultId', (select id from selected),
    'selectedReviewable', exists(select 1 from targets t join selected s on s.id=t.id),
    'selectedPosition', case
      when exists(select 1 from targets t join selected s on s.id=t.id)
      then (select count(*) from targets t cross join anchor a where (t.match_rank, t.id) <= (a.match_rank, a.id))
      else null end,
    'previousResultId', (select t.id from targets t, anchor a
      where (t.match_rank, t.id) < (a.match_rank, a.id)
      order by t.match_rank desc, t.id desc limit 1),
    'nextResultId', case
      when exists(select 1 from targets t join selected s on s.id=t.id)
      then (select t.id from targets t, anchor a where (t.match_rank,t.id)>(a.match_rank,a.id)
        order by t.match_rank,t.id limit 1)
      when p_pass='pending' then coalesce(
        (select t.id from targets t, anchor a where (t.match_rank,t.id)>(a.match_rank,a.id)
          order by t.match_rank,t.id limit 1),
        (select t.id from targets t order by t.match_rank,t.id limit 1))
      else (select t.id from targets t, anchor a where (t.match_rank,t.id)>(a.match_rank,a.id)
        order by t.match_rank,t.id limit 1)
    end
  ) into queue_value;

  if (queue_value ->> 'storedCount')::integer = 0 then
    return query select 'empty_run', queue_value; return;
  end if;
  if p_result_id is not null and not (queue_value ->> 'selectedReviewable')::boolean then
    return query select 'selected_not_reviewable', queue_value; return;
  end if;
  if p_pass = 'pending' and (queue_value ->> 'pendingCount')::integer = 0 then
    if (queue_value ->> 'approvedCount')::integer = 0
      and (queue_value ->> 'rejectedCount')::integer = 0
      and (queue_value ->> 'skippedCount')::integer = 0
    then return query select 'no_reviewable_candidates', queue_value; return; end if;
    return query select 'no_pending_candidates', queue_value; return;
  end if;
  if p_pass = 'skipped' and (queue_value ->> 'selectedResultId') is null then
    return query select 'pass_exhausted', queue_value; return;
  end if;
  return query select 'loaded', queue_value;
end
$function$;

create or replace function private.load_candidate_review_queue(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid default null
)
returns table (outcome text, queue_json jsonb)
language sql stable security definer set search_path=''
as $function$
  select * from private.load_candidate_review_queue(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id,
    p_result_id, 'pending', null
  )
$function$;

create function private.load_unfinished_candidate_review_runs(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_before_run_number bigint default null, p_limit integer default 10
)
returns table (outcome text, row_json jsonb, has_more boolean)
language plpgsql stable security definer set search_path=''
as $function$
declare rows_json jsonb[]; fetched integer;
begin
  if p_limit is null or p_limit not between 1 and 25 or p_before_run_number is not null and p_before_run_number < 1
  then return query select 'invalid_request',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.roles r join app.companies c on c.id=r.company_id
    where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found',null::jsonb,null::boolean; return; end if;

  with classified as (
    select sr.id run_id,sr.run_number,sr.completed_at,rr.id result_id,rr.match_rank,
      rr.review_disposition,
      coalesce(rr.eligibility='eligible' and rr.review_disposition in ('pending','skipped')
        and ca.current_pipeline_state='surfaced'::app.candidate_pipeline_state
        and private.find_person_suppression(r.company_id,rr.person_id) is null,false) actionable
    from app.sourcing_runs sr
    join app.roles r on r.id=sr.role_id
    join app.sourcing_run_results rr on rr.sourcing_run_id=sr.id and rr.role_id=sr.role_id
    left join app.candidacies ca on ca.id=rr.candidacy_id and ca.role_id=rr.role_id and ca.person_id=rr.person_id
    where sr.role_id=p_role_id and sr.source='crust_search'::app.run_source
      and sr.status='completed'::app.run_status
      and (p_before_run_number is null or sr.run_number < p_before_run_number)
  ), grouped as (
    select run_id,run_number,completed_at,count(*) stored_count,
      count(*) filter(where actionable and review_disposition='pending') pending_count,
      count(*) filter(where actionable and review_disposition='skipped') skipped_count,
      count(*) filter(where review_disposition='approved') approved_count,
      count(*) filter(where review_disposition='rejected') rejected_count,
      count(*) filter(where review_disposition not in ('approved','rejected') and not actionable) unavailable_count,
      (pg_catalog.array_agg(result_id order by match_rank,result_id)
        filter(where actionable and review_disposition='pending'))[1] entry_pending,
      (pg_catalog.array_agg(result_id order by match_rank,result_id)
        filter(where actionable and review_disposition='skipped'))[1] entry_skipped
    from classified group by run_id,run_number,completed_at
  ), page as (
    select pg_catalog.jsonb_build_object(
      'runId',run_id,'runNumber',run_number,'completedAt',completed_at,
      'storedCount',stored_count,'pendingCount',pending_count,'skippedCount',skipped_count,
      'approvedCount',approved_count,'rejectedCount',rejected_count,'unavailableCount',unavailable_count,
      'entryPass',case when pending_count>0 then 'pending' else 'skipped' end,
      'entryResultId',case when pending_count>0 then entry_pending else entry_skipped end
    ) value,run_number from grouped where pending_count>0 or skipped_count>0
    order by run_number desc limit p_limit+1
  ) select pg_catalog.array_agg(value order by run_number desc),count(*) into rows_json,fetched from page;
  fetched:=coalesce(fetched,0);
  if rows_json is null then return query select 'loaded',null::jsonb,false; return; end if;
  return query select 'loaded',v,fetched>p_limit from pg_catalog.unnest(rows_json[1:p_limit]) v;
end
$function$;

-- Preserve the exact predecessor request hashes while widening only their
-- submitted-disposition admission. The definitions are asserted before replacement.
do $block$
declare signature regprocedure; definition text; widened text;
begin
  foreach signature in array array[
    'private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)'::regprocedure,
    'private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)'::regprocedure
  ] loop
    select pg_catalog.pg_get_functiondef(signature) into definition;
    widened:=pg_catalog.replace(definition,
      'p_expected_review_disposition is distinct from ''pending''',
      '(p_expected_review_disposition is null or p_expected_review_disposition not in (''pending'',''skipped''))');
    if widened=definition then
      raise exception 'candidate review function admission drifted: %',signature;
    end if;
    execute widened;
  end loop;
end
$block$;

create function private.skip_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid
)
returns table (outcome text, receipt_json jsonb)
language plpgsql security definer set search_path=''
as $function$
declare
  member_record app.members%rowtype; role_record app.roles%rowtype; company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype; run_record app.sourcing_runs%rowtype;
  result_record app.sourcing_run_results%rowtype; candidacy_record app.candidacies%rowtype;
  idem app.idempotency_records%rowtype;
  scope_value text; hash_value text; decision_time timestamptz:=pg_catalog.transaction_timestamp();
  review_id uuid:=pg_catalog.gen_random_uuid(); audit_id uuid:=pg_catalog.gen_random_uuid(); receipt jsonb;
  company_id_value uuid; person_id_value uuid; subject record; new_subject_id uuid;
  new_subject_ids uuid[]:=array[]::uuid[];
begin
  if p_idempotency_key is null or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_expected_review_disposition is null
    or p_expected_review_disposition not in ('pending','skipped') then
    return query select 'invalid_request',null::jsonb; return;
  end if;
  select * into member_record from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id for share;
  if member_record.id is null or member_record.status<>'active'::app.member_status then
    return query select 'actor_forbidden',null::jsonb; return;
  end if;
  select r.company_id into company_id_value from app.roles r where r.id=p_role_id;
  select * into company_record from app.companies where id=company_id_value for share;
  select * into role_record from app.roles where id=p_role_id for share;
  if role_record.id is null or role_record.company_id is distinct from company_id_value
    or company_record.status<>'active'::app.company_status
  then return query select 'not_found',null::jsonb; return; end if;

  scope_value:='candidate-review-approve:'||p_actor_member_id::text;
  hash_value:=pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object(
    'action','skip','roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewDisposition',p_expected_review_disposition)::text,'sha256'),'hex');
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

  if role_record.status<>'active'::app.role_status then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select 'role_inactive',null::jsonb; return;
  end if;
  select * into brain_record from app.role_brains where role_id=p_role_id for share;
  if brain_record.id is null or brain_record.current_version_id is null
    or brain_record.latest_approved_version_id is distinct from brain_record.current_version_id then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select 'role_brain_not_approved',null::jsonb; return;
  end if;
  select * into run_record from app.sourcing_runs where id=p_run_id and role_id=p_role_id for share;
  if run_record.id is null then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'not_found',null::jsonb; return; end if;
  if run_record.source<>'crust_search'::app.run_source or run_record.status<>'completed'::app.run_status then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select 'run_not_finished',null::jsonb; return;
  end if;
  select rr.person_id into person_id_value from app.sourcing_run_results rr
  where rr.id=p_result_id and rr.role_id=p_role_id and rr.sourcing_run_id=p_run_id
    and rr.candidacy_id=p_candidacy_id and rr.profile_snapshot_id=p_profile_snapshot_id
    and rr.strategy_version_id=p_strategy_version_id;
  if person_id_value is null then
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select 'evidence_conflict',null::jsonb; return;
  end if;
  perform 1 from app.people where id=person_id_value for no key update;
  for subject in select 'person'::text kind,person_id_value::text key
    union select i.kind,i.normalized_value from private.person_contact_identifiers(person_id_value) i order by kind,key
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
  if result_record.id is null or result_record.role_id is distinct from p_role_id
    or result_record.sourcing_run_id is distinct from p_run_id or result_record.candidacy_id is distinct from p_candidacy_id
    or result_record.person_id is distinct from person_id_value or result_record.profile_snapshot_id is distinct from p_profile_snapshot_id
    or result_record.strategy_version_id is distinct from p_strategy_version_id or run_record.strategy_version_id is distinct from p_strategy_version_id
    or candidacy_record.id is null or candidacy_record.role_id is distinct from p_role_id
    or candidacy_record.person_id is distinct from result_record.person_id
    or candidacy_record.current_pipeline_state<>'surfaced'::app.candidate_pipeline_state
    or candidacy_record.lock_version<>p_expected_lock_version
    or result_record.review_disposition is distinct from p_expected_review_disposition then
    delete from app.contact_safety_subjects where id=any(new_subject_ids);
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select 'state_conflict',null::jsonb; return;
  end if;
  if result_record.eligibility<>'eligible' or private.find_person_suppression(role_record.company_id,result_record.person_id) is not null then
    delete from app.contact_safety_subjects where id=any(new_subject_ids);
    delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text;
    return query select case when result_record.eligibility<>'eligible' then 'ineligible' else 'suppressed' end,null::jsonb; return;
  end if;

  insert into app.review_actions(id,sourcing_run_result_id,candidacy_id,action,actor_member_id,occurred_at)
  values(review_id,p_result_id,p_candidacy_id,'skip',p_actor_member_id,decision_time);
  update app.sourcing_run_results set review_disposition='skipped',reviewed_at=decision_time where id=p_result_id;
  insert into app.audit_events(id,action,resource_type,resource_id,actor_kind,member_id,request_id,correlation_id,after_json,occurred_at)
  values(audit_id,'candidate_review.skipped','sourcing_run_result',p_result_id,'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'candidacyId',p_candidacy_id,
      'reviewActionId',review_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id),decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,
    'auditEventId',audit_id,'actorMemberId',p_actor_member_id,'occurredAt',decision_time,
    'resultingLockVersion',candidacy_record.lock_version::text);
  update app.idempotency_records set status='completed',resource_type='review_action',resource_id=review_id,
    response_json=receipt,completed_at=decision_time where scope=scope_value and idempotency_key=p_idempotency_key::text;
  return query select 'skipped',receipt;
end
$function$;

-- Skipped rows remain actionable. Terminal decisions stay separate from the
-- most recent deferral attribution.
create or replace function private.load_candidate_review_detail(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid
)
returns table (outcome text, detail_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare detail_value jsonb; evaluation_count integer;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden', null::jsonb; return; end if;
  if not exists (select 1 from app.roles r join app.companies c on c.id=r.company_id
    where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found', null::jsonb; return; end if;
  select count(*) into evaluation_count from app.candidate_evaluations ce
  join app.sourcing_run_results rr on rr.id=ce.sourcing_run_result_id
  where rr.id=p_result_id and rr.sourcing_run_id=p_run_id and rr.role_id=p_role_id
    and ce.strategy_version_id=rr.strategy_version_id and ce.profile_snapshot_id=rr.profile_snapshot_id and ce.person_id=rr.person_id;
  if evaluation_count > 1 then return query select 'inconsistent_evidence',null::jsonb; return; end if;

  select pg_catalog.jsonb_build_object(
    'resultId',rr.id,'runId',sr.id,'runNumber',sr.run_number,
    'strategyVersionId',rr.strategy_version_id,'strategyVersionNumber',sv.version_number,
    'profileSnapshotId',rr.profile_snapshot_id,'profileSchemaVersion',ps.profile_schema_version,
    'profile',ps.profile_json,'observedAt',ps.observed_at,'matchScore',rr.match_score,
    'signalScores',rr.signal_scores_json,'candidacyId',rr.candidacy_id,
    'pipelineState',ca.current_pipeline_state,'candidacyLockVersion',ca.lock_version::text,
    'reviewDisposition',rr.review_disposition,
    'approvalAvailability',case
      when terminal.id is not null then pg_catalog.jsonb_build_object('available',false,'reason','already_decided')
      when r.status<>'active'::app.role_status then pg_catalog.jsonb_build_object('available',false,'reason','role_inactive')
      when rb.id is null or rb.current_version_id is null or rb.latest_approved_version_id is distinct from rb.current_version_id then pg_catalog.jsonb_build_object('available',false,'reason','role_brain_not_approved')
      when rr.eligibility<>'eligible' then pg_catalog.jsonb_build_object('available',false,'reason','ineligible')
      when rr.review_disposition not in ('pending','skipped') then pg_catalog.jsonb_build_object('available',false,'reason','already_decided')
      when ca.current_pipeline_state is distinct from 'surfaced'::app.candidate_pipeline_state then pg_catalog.jsonb_build_object('available',false,'reason','candidate_changed')
      when private.find_person_suppression(r.company_id,rr.person_id) is not null then pg_catalog.jsonb_build_object('available',false,'reason','suppressed')
      else pg_catalog.jsonb_build_object('available',true,'reason',null) end,
    'rejectionReasons',pg_catalog.jsonb_build_object(
      'standardCatalogVersion',1,
      'standards',pg_catalog.jsonb_build_array('too_senior','too_junior','wrong_industry','tenure_too_long','already_done_exact_role'),
      'brainVersionId',case when rb.latest_approved_version_id=rb.current_version_id then rb.current_version_id else null end,
      'brain',case when rb.latest_approved_version_id=rb.current_version_id then coalesce((select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('itemId',bi.id,'stableKey',bi.stable_key,'text',bi.display_text) order by bi.ordinal,bi.id)
        from app.role_brain_items bi where bi.role_brain_version_id=rb.current_version_id and bi.section='anti_pattern'),'[]'::jsonb) else '[]'::jsonb end),
    'decision',case when terminal.id is null then null else pg_catalog.jsonb_build_object(
      'id',terminal.id,'action',terminal.action,'actorMemberId',terminal.actor_member_id,'occurredAt',terminal.occurred_at,
      'feedback',case when fe.id is null then null else pg_catalog.jsonb_build_object(
        'id',fe.id,'sourceKind',fe.structured_feedback_json->>'sourceKind','sourceCode',fe.structured_feedback_json->>'sourceCode',
        'sourceCatalogVersion',(fe.structured_feedback_json->>'sourceCatalogVersion')::integer,
        'sourceItemId',fe.structured_feedback_json->>'sourceItemId','sourceVersionId',fe.structured_feedback_json->>'sourceVersionId',
        'sourceStableKey',fe.structured_feedback_json->>'sourceStableKey','sourceText',fe.structured_feedback_json->>'sourceText',
        'note',fe.structured_feedback_json->>'note') end) end,
    'latestSkip',case when skipped.id is null then null else pg_catalog.jsonb_build_object(
      'id',skipped.id,'actorMemberId',skipped.actor_member_id,'occurredAt',skipped.occurred_at) end,
    'evaluation',case when ce.id is null then null else pg_catalog.jsonb_build_object(
      'id',ce.id,'score',ce.score,'tier',ce.tier,'rankingReason',ce.ranking_reason,
      'criteria',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'criterionId',sc.id,'label',sc.label,'outcome',cr.outcome,'scoreContribution',cr.score_contribution,
        'explanation',cr.explanation,'evidence',cr.evidence_json) order by sc.ordinal)
        from app.criterion_evaluations cr join app.strategy_criteria sc on sc.id=cr.strategy_criterion_id and sc.strategy_version_id=cr.strategy_version_id
        where cr.candidate_evaluation_id=ce.id),'[]'::jsonb)) end
  ) into detail_value
  from app.sourcing_run_results rr
  join app.sourcing_runs sr on sr.id=rr.sourcing_run_id and sr.role_id=rr.role_id
  join app.roles r on r.id=rr.role_id left join app.role_brains rb on rb.role_id=r.id
  join app.strategy_versions sv on sv.id=rr.strategy_version_id join app.strategies s on s.id=sv.strategy_id and s.role_id=rr.role_id
  join app.person_profile_snapshots ps on ps.id=rr.profile_snapshot_id and ps.person_id=rr.person_id
  left join app.candidacies ca on ca.id=rr.candidacy_id and ca.role_id=rr.role_id and ca.person_id=rr.person_id
  left join lateral (select ra.* from app.review_actions ra where ra.sourcing_run_result_id=rr.id and ra.action in ('approve','reject') limit 1) terminal on true
  left join lateral (select ra.* from app.review_actions ra where ra.sourcing_run_result_id=rr.id and ra.action='skip' order by ra.occurred_at desc,ra.id desc limit 1) skipped on true
  left join app.feedback_events fe on fe.id=terminal.feedback_event_id and fe.candidacy_id=terminal.candidacy_id
  left join app.candidate_evaluations ce on ce.sourcing_run_result_id=rr.id and ce.strategy_version_id=rr.strategy_version_id
    and ce.profile_snapshot_id=rr.profile_snapshot_id and ce.person_id=rr.person_id
  where rr.id=p_result_id and rr.sourcing_run_id=p_run_id and rr.role_id=p_role_id and sr.status='completed'::app.run_status;
  if detail_value is null then return query select 'not_found',null::jsonb; return; end if;
  return query select 'loaded',detail_value;
end
$function$;

revoke all privileges on function private.load_candidate_review_queue(uuid,uuid,uuid,uuid,uuid,text,uuid),
  private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer),
  private.skip_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_candidate_review_queue(uuid,uuid,uuid,uuid,uuid,text,uuid),
  private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer),
  private.skip_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid) to provena_web;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20260922004517','20260920150000',null);
reset role;
reset search_path;
commit;
