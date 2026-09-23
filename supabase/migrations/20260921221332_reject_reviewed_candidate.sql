begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set local check_function_bodies = on;
set local search_path = '';
set role provena_migrator;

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
    and ce.strategy_version_id=rr.strategy_version_id
    and ce.profile_snapshot_id=rr.profile_snapshot_id and ce.person_id=rr.person_id;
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
      when ra.id is not null then pg_catalog.jsonb_build_object('available',false,'reason','already_decided')
      when r.status<>'active'::app.role_status then pg_catalog.jsonb_build_object('available',false,'reason','role_inactive')
      when rb.id is null or rb.current_version_id is null or rb.latest_approved_version_id is distinct from rb.current_version_id then pg_catalog.jsonb_build_object('available',false,'reason','role_brain_not_approved')
      when rr.eligibility<>'eligible' then pg_catalog.jsonb_build_object('available',false,'reason','ineligible')
      when rr.review_disposition<>'pending' then pg_catalog.jsonb_build_object('available',false,'reason','already_decided')
      when ca.current_pipeline_state is distinct from 'surfaced'::app.candidate_pipeline_state then pg_catalog.jsonb_build_object('available',false,'reason','candidate_changed')
      when private.find_person_suppression(r.company_id,rr.person_id) is not null then pg_catalog.jsonb_build_object('available',false,'reason','suppressed')
      else pg_catalog.jsonb_build_object('available',true,'reason',null) end,
    'rejectionReasons',pg_catalog.jsonb_build_object(
      'standardCatalogVersion',1,
      'standards',pg_catalog.jsonb_build_array('too_senior','too_junior','wrong_industry','tenure_too_long','already_done_exact_role'),
      'brainVersionId',case when rb.latest_approved_version_id=rb.current_version_id then rb.current_version_id else null end,
      'brain',case when rb.latest_approved_version_id=rb.current_version_id then coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'itemId',bi.id,'stableKey',bi.stable_key,'text',bi.display_text) order by bi.ordinal,bi.id)
        from app.role_brain_items bi where bi.role_brain_version_id=rb.current_version_id
          and bi.section='anti_pattern'),'[]'::jsonb) else '[]'::jsonb end),
    'decision',case when ra.id is null then null else pg_catalog.jsonb_build_object(
      'id',ra.id,'action',ra.action,'actorMemberId',ra.actor_member_id,'occurredAt',ra.occurred_at,
      'feedback',case when fe.id is null then null else pg_catalog.jsonb_build_object(
        'id',fe.id,'sourceKind',fe.structured_feedback_json->>'sourceKind',
        'sourceCode',fe.structured_feedback_json->>'sourceCode',
        'sourceCatalogVersion',(fe.structured_feedback_json->>'sourceCatalogVersion')::integer,
        'sourceItemId',fe.structured_feedback_json->>'sourceItemId',
        'sourceVersionId',fe.structured_feedback_json->>'sourceVersionId',
        'sourceStableKey',fe.structured_feedback_json->>'sourceStableKey',
        'sourceText',fe.structured_feedback_json->>'sourceText',
        'note',fe.structured_feedback_json->>'note') end) end,
    'evaluation',case when ce.id is null then null else pg_catalog.jsonb_build_object(
      'id',ce.id,'score',ce.score,'tier',ce.tier,'rankingReason',ce.ranking_reason,
      'criteria',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'criterionId',sc.id,'label',sc.label,'outcome',cr.outcome,
        'scoreContribution',cr.score_contribution,'explanation',cr.explanation,'evidence',cr.evidence_json) order by sc.ordinal)
        from app.criterion_evaluations cr join app.strategy_criteria sc
          on sc.id=cr.strategy_criterion_id and sc.strategy_version_id=cr.strategy_version_id
        where cr.candidate_evaluation_id=ce.id),'[]'::jsonb)) end
  ) into detail_value
  from app.sourcing_run_results rr
  join app.sourcing_runs sr on sr.id=rr.sourcing_run_id and sr.role_id=rr.role_id
  join app.roles r on r.id=rr.role_id left join app.role_brains rb on rb.role_id=r.id
  join app.strategy_versions sv on sv.id=rr.strategy_version_id
  join app.strategies s on s.id=sv.strategy_id and s.role_id=rr.role_id
  join app.person_profile_snapshots ps on ps.id=rr.profile_snapshot_id and ps.person_id=rr.person_id
  left join app.candidacies ca on ca.id=rr.candidacy_id and ca.role_id=rr.role_id and ca.person_id=rr.person_id
  left join app.review_actions ra on ra.sourcing_run_result_id=rr.id and ra.action in ('approve','reject')
  left join app.feedback_events fe on fe.id=ra.feedback_event_id and fe.candidacy_id=ra.candidacy_id
  left join app.candidate_evaluations ce on ce.sourcing_run_result_id=rr.id
    and ce.strategy_version_id=rr.strategy_version_id and ce.profile_snapshot_id=rr.profile_snapshot_id and ce.person_id=rr.person_id
  where rr.id=p_result_id and rr.sourcing_run_id=p_run_id and rr.role_id=p_role_id
    and sr.status='completed'::app.run_status;
  if detail_value is null then return query select 'not_found',null::jsonb; return; end if;
  return query select 'loaded',detail_value;
end
$function$;

create function private.reject_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_reason_kind text, p_reason_code text, p_reason_catalog_version integer,
  p_reason_item_id uuid, p_reason_version_id uuid, p_reason_text text
)
returns table (outcome text, receipt_json jsonb)
language plpgsql security definer set search_path=''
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
    or p_expected_lock_version < 0 or p_expected_review_disposition is distinct from 'pending'
    or p_reason_kind is null or p_reason_kind not in ('standard','brain','custom') then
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
  hash_value:=pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object(
    'action','reject','roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewDisposition',p_expected_review_disposition,
    'reasonKind',p_reason_kind,'reasonCode',p_reason_code,'reasonCatalogVersion',p_reason_catalog_version,
    'reasonItemId',p_reason_item_id,'reasonVersionId',p_reason_version_id,'reasonText',p_reason_text)::text,'sha256'),'hex');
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
  insert into app.review_actions(id,sourcing_run_result_id,candidacy_id,action,actor_member_id,feedback_event_id,occurred_at)
  values(review_id,p_result_id,p_candidacy_id,'reject',p_actor_member_id,feedback_id,decision_time);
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

revoke all privileges on function private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text) to provena_web;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20260921221332','20260920150000',null);
reset role;
reset search_path;
commit;
