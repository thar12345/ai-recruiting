begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-346: an approval states why, as a rejection always has.
--
-- 1. app.feedback_kind gains cpl_approval. A Member's approval writes a
--    feedback event of that kind, linked from review_actions.feedback_event_id,
--    whose structured_feedback_json is
--      {schemaVersion:2, sourceKind:'approval', sourceCatalogVersion:2,
--       tags:[<codes in the order the Member picked them>],
--       sourceText:'<English labels joined by ", ">', note:<text|null>}
--    and whose reason_code is the first tag. sourceKind, sourceText and note
--    are the three keys private.load_sourcing_run_review_facets already
--    projects, so the decision caption reads an approval like a rejection.
-- 2. private.approve_reviewed_candidate gains a 16-argument signature with
--    p_reason_codes text[], p_reason_catalog_version integer and p_reason_text
--    text after p_context. It refuses an approval without a valid reason
--    (reason_required, reason_invalid, reason_too_long). Catalogue version 2
--    adds six approval codes to the five rejection standards; the rejection
--    door and the review facets keep speaking version 1 for the standards, which
--    did not change, so a web build from before this change keeps rejecting.
-- 3. The 13- and 12-argument signatures stay as rolling-compatibility wrappers
--    for web builds from before this change, which approve without a reason.
--    They record none and leave feedback_event_id null, exactly as before. They
--    are removed in a follow-up migration once the web floor has moved past
--    this revision.
-- 4. Decision context version 2 adds firstReasonCode (the tag picked first,
--    even if later unpicked) and dialogOpenMs (how long the decision dialog was
--    open). Neither joins the idempotency request, because an uncertain retry
--    measures a different dialog time.
-- ---------------------------------------------------------------------------

do $approval_preconditions$
begin
  if (select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
      from pg_catalog.pg_enum as label
      where label.enumtypid = 'app.feedback_kind'::pg_catalog.regtype)
    is distinct from array['cpl_rejection', 'client_pass', 'strategy_edit',
      'reply_label_correction', 'manual_note', 'triage_decline',
      'candidate_not_interested', 'copy_redraft', 'draft_regenerate']
  then
    raise exception using errcode = '55000',
      message = 'app.feedback_kind has unexpected labels; reconcile before swapping.';
  end if;
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_v1_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_request_part(jsonb)') is null
  then
    raise exception using errcode = '55000',
      message = 'PRO-346: a review door this migration builds on is missing.';
  end if;
end
$approval_preconditions$;

-- ---------------------------------------------------------------------------
-- The enum swap of 20260917050000_triage_decisions_and_submission.sql. The
-- label is appended because pgTAP compares enumsortorder. The checks that name
-- kind are captured from the catalogue, asserted to be the known five and
-- restored except feedback_events_reason_check, which is rewritten below.
-- ---------------------------------------------------------------------------
do $swap_feedback_kind$
declare
  captured record;
  object_kinds text[] := array[]::text[];
  object_names text[] := array[]::text[];
  restore_statements text[] := array[]::text[];
  position_index integer;
begin
  for captured in
    select dependent.object_kind, dependent.object_name, dependent.restore_statement
    from (
      select 'constraint'::text as object_kind,
        constraint_row.conname::text as object_name,
        'alter table app.feedback_events add constraint '
          || pg_catalog.quote_ident(constraint_row.conname) || ' '
          || pg_catalog.pg_get_constraintdef(constraint_row.oid) as restore_statement
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.feedback_events'::pg_catalog.regclass
        and constraint_row.contype = 'c'
        and exists (
          select 1 from pg_catalog.pg_attribute as attribute
          where attribute.attrelid = constraint_row.conrelid
            and attribute.attname = 'kind'
            and attribute.attnum = any (constraint_row.conkey))
      union all
      select 'index'::text,
        index_class.relname::text,
        pg_catalog.pg_get_indexdef(index_row.indexrelid)
      from pg_catalog.pg_index as index_row
      join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
      where index_row.indrelid = 'app.feedback_events'::pg_catalog.regclass
        and pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%kind%'
    ) as dependent
    order by dependent.object_name collate pg_catalog."C"
  loop
    object_kinds := object_kinds || captured.object_kind;
    object_names := object_names || captured.object_name;
    restore_statements := restore_statements || captured.restore_statement;
  end loop;

  if object_names is distinct from array[
      'feedback_events_candidate_reason_source_check',
      'feedback_events_copy_redraft_pointer_check',
      'feedback_events_draft_regenerate_pointer_check',
      'feedback_events_reason_check',
      'feedback_events_triage_decline_member_check']
    or object_kinds is distinct from array['constraint', 'constraint', 'constraint',
      'constraint', 'constraint']
  then
    raise exception using errcode = '55000',
      message = 'app.feedback_events.kind dependents are not the known set; reconcile before swapping.';
  end if;

  for position_index in 1 .. pg_catalog.cardinality(object_names) loop
    execute 'alter table app.feedback_events drop constraint '
      || pg_catalog.quote_ident(object_names[position_index]);
  end loop;

  create type app.feedback_kind__new as enum (
    'cpl_rejection',
    'client_pass',
    'strategy_edit',
    'reply_label_correction',
    'manual_note',
    'triage_decline',
    'candidate_not_interested',
    'copy_redraft',
    'draft_regenerate',
    'cpl_approval'
  );

  alter table app.feedback_events
    alter column kind type app.feedback_kind__new
      using kind::text::app.feedback_kind__new;

  drop type app.feedback_kind;
  alter type app.feedback_kind__new rename to feedback_kind;

  -- The captured definitions print `'x'::app.feedback_kind`, which now names
  -- the new type.
  for position_index in 1 .. pg_catalog.cardinality(object_names) loop
    if object_names[position_index] <> 'feedback_events_reason_check' then
      execute restore_statements[position_index];
    end if;
  end loop;
end
$swap_feedback_kind$;

revoke all on type app.feedback_kind
from public, anon, authenticated, service_role, authenticator;
grant usage on type app.feedback_kind
  to provena_web, provena_worker, provena_backup;

alter table app.feedback_events
  -- An approval states its reason as a rejection does.
  add constraint feedback_events_reason_check check (
    kind not in ('cpl_rejection', 'cpl_approval', 'client_pass', 'strategy_edit',
      'triage_decline', 'candidate_not_interested', 'copy_redraft', 'draft_regenerate')
    or coalesce(pg_catalog.btrim(reason_code), '') <> ''
    or coalesce(pg_catalog.btrim(reason_text), '') <> ''
    or coalesce((kind = 'client_pass' and role_brain_version_id is not null
      and pg_catalog.jsonb_typeof(structured_feedback_json->'reasonCodes') = 'array'
      and pg_catalog.jsonb_array_length(structured_feedback_json->'reasonCodes') > 0), false)),
  add constraint feedback_events_cpl_approval_shape_check check (
    kind <> 'cpl_approval'
    or (actor_kind = 'member' and actor_member_id is not null
      and candidacy_id is not null
      and source_type = 'review_action'
      and coalesce(pg_catalog.btrim(reason_code), '') <> ''
      and pg_catalog.jsonb_typeof(structured_feedback_json) = 'object'
      and structured_feedback_json->'schemaVersion' = '2'::pg_catalog.jsonb
      and structured_feedback_json->>'sourceKind' = 'approval'
      and pg_catalog.jsonb_typeof(structured_feedback_json->'tags') = 'array'
      and pg_catalog.jsonb_array_length(structured_feedback_json->'tags') between 1 and 3));

-- ---------------------------------------------------------------------------
-- Decision context version 2.
-- ---------------------------------------------------------------------------
create function private.review_decision_context_v2_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object'
    or not (p_value ?& array['schemaVersion', 'firstReasonCode', 'dialogOpenMs'])
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value)) <> 13
    or pg_catalog.jsonb_typeof(p_value -> 'schemaVersion') <> 'number'
    or p_value ->> 'schemaVersion' <> '2'
  then return false; end if;

  if pg_catalog.jsonb_typeof(p_value -> 'firstReasonCode') = 'string' then
    if p_value ->> 'firstReasonCode' !~ '^[a-z_]{1,64}$' then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'firstReasonCode') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dialogOpenMs') = 'number' then
    if p_value ->> 'dialogOpenMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dialogOpenMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dialogOpenMs') <> 'null' then
    return false;
  end if;

  -- Everything else is the version 1 shape.
  return private.review_decision_context_v1_valid(
    pg_catalog.jsonb_set(p_value - 'firstReasonCode' - 'dialogOpenMs',
      '{schemaVersion}', '1'::pg_catalog.jsonb));
exception when data_exception then return false;
end
$function$;

create or replace function private.review_decision_context_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object' then false
    when p_value -> 'schemaVersion' = '1'::pg_catalog.jsonb
      then private.review_decision_context_v1_valid(p_value)
    when p_value -> 'schemaVersion' = '2'::pg_catalog.jsonb
      then private.review_decision_context_v2_valid(p_value)
    else false
  end;
$function$;

create or replace function private.review_decision_context_request_part(p_context jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_context is null then '{}'::pg_catalog.jsonb
    else pg_catalog.jsonb_build_object('decisionContext',
      p_context - 'dwellMs' - 'dialogOpenMs')
  end;
$function$;

-- What of the approval reason an idempotency key is bound to. A call with no
-- reason at all, which only the rolling-compatibility wrappers make, adds
-- nothing, so an in-flight old-signature key keeps its request hash and
-- replays.
create function private.review_approval_reason_request_part(
  p_reason_codes text[], p_reason_catalog_version integer, p_reason_text text)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_reason_codes is null and p_reason_catalog_version is null and p_reason_text is null
      then '{}'::pg_catalog.jsonb
    else pg_catalog.jsonb_build_object('approvalReason', pg_catalog.jsonb_build_object(
      'codes', pg_catalog.to_jsonb(p_reason_codes),
      'catalogVersion', p_reason_catalog_version,
      'text', p_reason_text))
  end;
$function$;

revoke all privileges on function private.review_decision_context_v2_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.review_approval_reason_request_part(text[], integer, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- The approval body and its guard take a trailing p_reason_optional that only
-- the rolling-compatibility wrappers set. Everything the web calls goes
-- through the 16-argument door, which never sets it.
-- ---------------------------------------------------------------------------
create function private.approve_reviewed_candidate_unchecked(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb, p_reason_codes text[], p_reason_catalog_version integer,
  p_reason_text text, p_reason_optional boolean)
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
  feedback_id uuid; feedback_snapshot jsonb; note_value text; source_code text; source_text text;
  -- The approval catalogue (version 2). The English labels are in the case below.
  approval_catalog constant text[]:=pg_catalog.string_to_array($approval_codes$strong_trajectory,target_company_match,exact_skill_match,brain_must_have_met,near_miss_worth_a_look,other$approval_codes$, ',');
begin
  if p_idempotency_key is null or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or (p_expected_review_disposition is null or p_expected_review_disposition not in ('pending','skipped'))
    or (p_context is not null and not private.review_decision_context_valid(p_context))
    or p_reason_optional is null
    or (p_reason_optional and (p_reason_codes is not null or p_reason_catalog_version is not null or p_reason_text is not null)) then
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
    || private.review_approval_reason_request_part(p_reason_codes,p_reason_catalog_version,p_reason_text))::text,'sha256'),'hex');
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

  if not p_reason_optional then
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

  if not p_reason_optional then
    feedback_id:=pg_catalog.gen_random_uuid();
    feedback_snapshot:=pg_catalog.jsonb_build_object('schemaVersion',2,'sourceKind','approval','sourceCatalogVersion',p_reason_catalog_version,
      'tags',pg_catalog.to_jsonb(p_reason_codes),'sourceText',source_text,'note',note_value);
    insert into app.feedback_events(id,company_id,role_id,candidacy_id,strategy_version_id,kind,reason_code,reason_text,
      structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
    values(feedback_id,company_id_value,p_role_id,p_candidacy_id,p_strategy_version_id,'cpl_approval',source_code,note_value,
      feedback_snapshot,'member',p_actor_member_id,decision_time,'review_action',review_id);
  end if;
  insert into app.review_actions(id,sourcing_run_result_id,candidacy_id,action,actor_member_id,feedback_event_id,occurred_at,decision_context_json)
  values(review_id,p_result_id,p_candidacy_id,'approve',p_actor_member_id,feedback_id,decision_time,p_context);
  select * into transition_record from private.transition_candidate(p_candidacy_id,'cpl_approved','member',p_actor_member_id,null,null,null,'review_action',review_id,null,p_expected_lock_version,decision_time,p_correlation_id,null,
    pg_catalog.jsonb_build_object('sourcingRunResultId',p_result_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id));
  if transition_record.outcome is distinct from 'transitioned' then raise exception using errcode='40001',message='candidate approval transition failed'; end if;
  update app.sourcing_run_results set review_disposition='approved',reviewed_at=decision_time where id=p_result_id;
  insert into app.audit_events(id,action,resource_type,resource_id,actor_kind,member_id,request_id,correlation_id,after_json,occurred_at)
  values(audit_id,'candidate_review.approved','sourcing_run_result',p_result_id,'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'candidacyId',p_candidacy_id,'reviewActionId',review_id,'stateEventId',transition_record.state_event_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id)
      || case when feedback_id is null then '{}'::pg_catalog.jsonb else pg_catalog.jsonb_build_object('feedbackEventId',feedback_id) end,decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,
    'stateEventId',transition_record.state_event_id,'auditEventId',audit_id,'actorMemberId',p_actor_member_id,
    'occurredAt',decision_time,'resultingLockVersion',transition_record.lock_version::text)
    || case when feedback_id is null then '{}'::pg_catalog.jsonb else pg_catalog.jsonb_build_object('feedbackEventId',feedback_id) end;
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
  p_reason_text text, p_reason_optional boolean)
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
    or p_reason_optional is null
    or (p_reason_optional and (p_reason_codes is not null or p_reason_catalog_version is not null or p_reason_text is not null)) then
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
      || private.review_approval_reason_request_part(p_reason_codes,p_reason_catalog_version,p_reason_text))::text,'sha256'),'hex');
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
    p_reason_codes,p_reason_catalog_version,p_reason_text,p_reason_optional);
end
$function$;

-- The 13-argument signature keeps its grant and now forwards without a reason.
create or replace function private.approve_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb)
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
    null::text[], null::pg_catalog.int4, null::text, true);
$function$;

drop function private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb);

create function private.approve_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb, p_reason_codes text[], p_reason_catalog_version integer,
  p_reason_text text)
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
    p_reason_codes, p_reason_catalog_version, p_reason_text, false);
$function$;

revoke all privileges on function private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.approve_reviewed_candidate_guarded(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text)
to provena_web;

comment on type app.feedback_kind is
  'PRO-346 appends cpl_approval: the reason a Member gave when approving a surfaced candidate. Written by private.approve_reviewed_candidate and linked from app.review_actions.feedback_event_id.';
comment on constraint feedback_events_reason_check on app.feedback_events is
  'PRO-346. A rejection, an approval, a client pass, a strategy edit, a Triage decline, a not-interested note, a redraft and a regeneration each name a reason by code or text; a client pass may instead carry Role Brain reason codes.';
comment on constraint feedback_events_cpl_approval_shape_check on app.feedback_events is
  'PRO-346. An approval event is a Member''s, on a candidacy, about a review action, with a first tag as its reason_code and a schemaVersion 2 snapshot of one to three tags.';
comment on function private.review_decision_context_v2_valid(jsonb) is
  'PRO-346. Exact schemaVersion 2 shape of app.review_actions.decision_context_json: the version 1 keys plus firstReasonCode (null or a lower-case code) and dialogOpenMs (null or 0 to 86400000). Mirrors candidateDecisionContextV2Schema in packages/contracts.';
comment on function private.review_decision_context_valid(jsonb) is
  'PRO-344. Dispatches on schemaVersion to that version''s validator (1 and 2); an unknown version is invalid. A new version adds a validator and a branch here.';
comment on function private.review_decision_context_request_part(jsonb) is
  'PRO-344. The slice of a decision context an approve or reject idempotency key is bound to: everything except dwellMs and dialogOpenMs, which an uncertain retry measures afresh. Empty for a null context.';
comment on function private.review_approval_reason_request_part(text[], integer, text) is
  'PRO-346. The approval reason an approve idempotency key is bound to: the codes in pick order, the catalogue version and the note as sent. Empty when all three are null.';
comment on function private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, boolean) is
  'PRO-346. The approval body, reached only through private.approve_reviewed_candidate_guarded. With p_reason_optional false it validates the reason, writes the cpl_approval feedback event before the review action and links it; true is the legacy path and requires all three reason arguments to be null.';
comment on function private.approve_reviewed_candidate_guarded(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, boolean) is
  'PRO-346. Replay, supersession and evidence guard in front of private.approve_reviewed_candidate_unchecked. Reached only through the 16-argument door (p_reason_optional false) and the 13-argument wrapper (true).';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text) is
  'PRO-346. Approves one surfaced candidate with a required reason: one to three catalogue version 2 tags in pick order and an optional note, required when the tags include other. Refuses reason_required, reason_invalid or reason_too_long. Stores p_context and binds it, except dwellMs and dialogOpenMs, and the reason to the idempotency key.';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb) is
  'Kept for rolling compatibility with web builds from before PRO-346. Records no approval reason and leaves feedback_event_id null. Removed once the web floor has moved past PRO-346.';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid) is
  'Kept for rolling compatibility with web builds from before PRO-344. Passes a null context and, through the 13-argument wrapper, no reason. Removed with it.';

do $check$
declare
  valid_v2 constant pg_catalog.jsonb := '{"schemaVersion":2,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321,"firstReasonCode":"strong_trajectory","dialogOpenMs":4210}';
begin
  if (select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
      from pg_catalog.pg_enum as label
      where label.enumtypid = 'app.feedback_kind'::pg_catalog.regtype)
    is distinct from array['cpl_rejection', 'client_pass', 'strategy_edit',
      'reply_label_correction', 'manual_note', 'triage_decline',
      'candidate_not_interested', 'copy_redraft', 'draft_regenerate', 'cpl_approval']
  then
    raise exception 'PRO-346: app.feedback_kind does not end with cpl_approval';
  end if;
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)') is null
  then
    raise exception 'PRO-346: a review door this migration relies on is missing';
  end if;
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is not null then
    raise exception 'PRO-346: the 13-argument unchecked approval must be gone';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_constraint as c
      where c.conrelid = 'app.feedback_events'::pg_catalog.regclass
        and c.conname in ('feedback_events_reason_check', 'feedback_events_cpl_approval_shape_check',
          'feedback_events_candidate_reason_source_check', 'feedback_events_copy_redraft_pointer_check',
          'feedback_events_draft_regenerate_pointer_check', 'feedback_events_triage_decline_member_check')) <> 6
  then
    raise exception 'PRO-346: a feedback_events kind check is missing';
  end if;
  if not private.review_decision_context_valid(valid_v2)
    or not private.review_decision_context_valid(
      '{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321}'::pg_catalog.jsonb)
    or private.review_decision_context_valid(valid_v2 - 'dialogOpenMs')
    or private.review_decision_context_valid(valid_v2 || '{"schemaVersion":3}'::pg_catalog.jsonb)
    or private.review_decision_context_valid(valid_v2 || '{"firstReasonCode":"Bad Code"}'::pg_catalog.jsonb)
    or private.review_decision_context_request_part(valid_v2)
      is distinct from private.review_decision_context_request_part(
        valid_v2 || '{"dwellMs":1,"dialogOpenMs":2}'::pg_catalog.jsonb)
  then
    raise exception 'PRO-346: the decision context validators do not hold';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261011040000', '20261010000000', null);

reset search_path;
reset role;

commit;
