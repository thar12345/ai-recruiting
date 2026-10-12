begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-347: a Member's per-criterion verdict corrections are stored with the
-- decision they were made on.
--
-- 1. app.criterion_verdict_corrections holds one immutable row per criterion
--    the Member disagreed with when approving or rejecting a candidate: the
--    judge's outcome at that moment, the verdict the Member picked and an
--    optional note. Only a disagreement is stored; agreeing is the absence of
--    a row.
-- 2. The approve door gains a 17-argument signature and the reject door a
--    20-argument one, each with a trailing p_criterion_corrections jsonb: an
--    array of {criterionEvaluationId, humanVerdict, note}. Every entry must
--    name a criterion of the evaluation stored for the fenced result and
--    strategy version (evidence_conflict otherwise) and the rows are written in
--    the decision's transaction, so a refused decision stores none. The 16- and
--    19-argument signatures stay as wrappers passing none.
-- 3. private.load_sourcing_run_review_facets gains a 7-argument overload with
--    p_include_criteria. Each row then carries its judged criteria and the
--    correction stored with its decision. The 6-argument signature stays as a
--    wrapper whose rows are unchanged.
--
-- A null and an empty array are the same request, so a retry through a wrapper
-- replays the key a 17- or 20-argument call without corrections wrote.
--
-- Coverage per judged criterion: how many judged evaluations of a criterion
-- carry a correction, and what the Members said.
--
--   select sc.criterion_key,
--     pg_catalog.count(distinct cr.candidate_evaluation_id) as judged_evaluations,
--     pg_catalog.count(corr.id) as corrections,
--     pg_catalog.count(corr.id) filter (where corr.human_verdict = 'met') as said_met,
--     pg_catalog.count(corr.id) filter (where corr.human_verdict = 'partly') as said_partly,
--     pg_catalog.count(corr.id) filter (where corr.human_verdict = 'not') as said_not,
--     pg_catalog.count(corr.id) filter (where corr.human_verdict = 'not_enough_evidence') as said_not_enough_evidence
--   from app.strategy_criteria sc
--   left join app.criterion_evaluations cr on cr.strategy_criterion_id = sc.id
--     and cr.strategy_version_id = sc.strategy_version_id
--   left join app.criterion_verdict_corrections corr on corr.criterion_evaluation_id = cr.id
--   where sc.strategy_version_id = <version>
--   group by sc.criterion_key, sc.ordinal
--   order by sc.ordinal;
-- ---------------------------------------------------------------------------

do $correction_preconditions$
begin
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean)') is null
    or pg_catalog.to_regprocedure('private.sourcing_version_judgement_criteria(uuid)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
  then
    raise exception using errcode = '55000',
      message = 'PRO-347: a review door this migration builds on is missing.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_constraint as c
      where c.conname in ('candidate_evaluations_result_strategy_key',
        'candidate_evaluations_id_strategy_key', 'strategy_criteria_id_strategy_key')) <> 3
  then
    raise exception using errcode = '55000',
      message = 'PRO-347: an evaluation key this migration references is missing.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as c
    where c.conrelid = 'app.criterion_evaluations'::pg_catalog.regclass
      and c.conname = 'criterion_evaluations_outcome_check'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%''partial''%')
  then
    raise exception using errcode = '55000',
      message = 'PRO-347: criterion_evaluations.outcome does not allow partial.';
  end if;
end
$correction_preconditions$;

-- ---------------------------------------------------------------------------
-- Composite foreign key targets. Both are additive unique indexes over tables
-- whose id is already unique, so they cannot fail on existing rows.
-- ---------------------------------------------------------------------------
alter table app.criterion_evaluations
  add constraint criterion_evaluations_id_candidate_evaluation_key
    unique (id, candidate_evaluation_id);
alter table app.review_actions
  add constraint review_actions_id_actor_key unique (id, actor_member_id);

comment on constraint criterion_evaluations_id_candidate_evaluation_key on app.criterion_evaluations is
  'PRO-347. Target of the composite foreign key that ties a stored correction to the evaluation its criterion row belongs to.';
comment on constraint review_actions_id_actor_key on app.review_actions is
  'PRO-347. Target of the composite foreign key that ties a stored correction to the Member who made the decision it was submitted with.';

create table app.criterion_verdict_corrections (
  id uuid not null default pg_catalog.gen_random_uuid(),
  criterion_evaluation_id uuid not null,
  candidate_evaluation_id uuid not null,
  strategy_criterion_id uuid not null,
  strategy_version_id uuid not null,
  review_action_id uuid not null,
  actor_member_id uuid not null,
  judge_outcome text not null,
  human_verdict text not null,
  note text,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint criterion_verdict_corrections_pkey primary key (id),
  constraint criterion_verdict_corrections_criterion_action_key
    unique (criterion_evaluation_id, review_action_id),
  constraint criterion_verdict_corrections_criterion_evaluation_id_fkey
    foreign key (criterion_evaluation_id, candidate_evaluation_id)
    references app.criterion_evaluations (id, candidate_evaluation_id) on delete restrict,
  constraint criterion_verdict_corrections_candidate_evaluation_id_fkey
    foreign key (candidate_evaluation_id, strategy_version_id)
    references app.candidate_evaluations (id, strategy_version_id) on delete restrict,
  constraint criterion_verdict_corrections_strategy_criterion_id_fkey
    foreign key (strategy_criterion_id, strategy_version_id)
    references app.strategy_criteria (id, strategy_version_id) on delete restrict,
  constraint criterion_verdict_corrections_review_action_id_fkey
    foreign key (review_action_id, actor_member_id)
    references app.review_actions (id, actor_member_id) on delete restrict,
  constraint criterion_verdict_corrections_actor_member_id_fkey
    foreign key (actor_member_id) references app.members (id) on delete restrict,
  constraint criterion_verdict_corrections_strategy_version_id_fkey
    foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict,
  constraint criterion_verdict_corrections_judge_outcome_check check (
    judge_outcome in ('matched', 'partial', 'missed', 'unknown', 'not_applicable')),
  constraint criterion_verdict_corrections_human_verdict_check check (
    human_verdict in ('met', 'partly', 'not', 'not_enough_evidence')),
  constraint criterion_verdict_corrections_disagreement_check check (
    human_verdict is distinct from case judge_outcome
      when 'matched' then 'met'
      when 'partial' then 'partly'
      when 'missed' then 'not'
      when 'unknown' then 'not_enough_evidence' end),
  constraint criterion_verdict_corrections_note_check check (
    note is null
    or (pg_catalog.btrim(note) = note and note <> '' and pg_catalog.char_length(note) <= 2000)),
  constraint criterion_verdict_corrections_timing_check check (recorded_at >= occurred_at)
);

comment on table app.criterion_verdict_corrections is
  'PRO-347. One row per judged criterion a Member disagreed with when approving or rejecting a candidate. Written only by private.approve_reviewed_candidate and private.reject_reviewed_candidate, in the decision''s own transaction, so none exists without its review action; read by private.load_sourcing_run_review_facets. Immutable.';
comment on column app.criterion_verdict_corrections.judge_outcome is
  'The criterion_evaluations.outcome at decision time, kept here so a training export reads the disagreement without a join.';
comment on column app.criterion_verdict_corrections.human_verdict is
  'The verdict the Member picked, in the judge''s own vocabulary (met, partly, not, not_enough_evidence). Never the verdict the judge gave.';
comment on column app.criterion_verdict_corrections.note is
  'Member-typed free text; it can name people. Classified exported like feedback_events.reason_text. No retention door exists until the data-use governance decision (PRO-342).';
comment on column app.criterion_verdict_corrections.review_action_id is
  'The decision this correction was submitted with. A correction never persists without one.';
comment on column app.criterion_verdict_corrections.occurred_at is
  'The review action''s occurred_at.';

create index criterion_verdict_corrections_review_action_idx
  on app.criterion_verdict_corrections (review_action_id, strategy_criterion_id);
create index criterion_verdict_corrections_criterion_idx
  on app.criterion_verdict_corrections (strategy_version_id, strategy_criterion_id);

create trigger criterion_verdict_corrections_immutable
  before update or delete on app.criterion_verdict_corrections
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array['criterion_verdict_corrections'] loop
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
-- The shape of p_criterion_corrections, once, for both doors.
-- ---------------------------------------------------------------------------
create function private.criterion_corrections_v1_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  entry jsonb;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'array'
    or pg_catalog.jsonb_array_length(p_value) > 12
  then return false; end if;

  for entry in select element.value from pg_catalog.jsonb_array_elements(p_value) as element(value)
  loop
    if pg_catalog.jsonb_typeof(entry) <> 'object'
      or not (entry ?& array['criterionEvaluationId', 'humanVerdict', 'note'])
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(entry)) <> 3
    then return false; end if;
    if pg_catalog.jsonb_typeof(entry -> 'criterionEvaluationId') <> 'string'
      or entry ->> 'criterionEvaluationId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then return false; end if;
    if pg_catalog.jsonb_typeof(entry -> 'humanVerdict') <> 'string'
      or entry ->> 'humanVerdict' not in ('met', 'partly', 'not', 'not_enough_evidence')
    then return false; end if;
    if pg_catalog.jsonb_typeof(entry -> 'note') = 'string' then
      if pg_catalog.char_length(entry ->> 'note') > 2000
        or pg_catalog.btrim(entry ->> 'note') = ''
      then return false; end if;
    elsif pg_catalog.jsonb_typeof(entry -> 'note') <> 'null' then
      return false;
    end if;
  end loop;

  -- One correction per criterion, whatever the letter case of its id.
  return (select pg_catalog.count(distinct (element.value ->> 'criterionEvaluationId')::uuid)
    from pg_catalog.jsonb_array_elements(p_value) as element(value))
    = pg_catalog.jsonb_array_length(p_value);
exception when data_exception then return false;
end
$function$;

-- What of the corrections an idempotency key is bound to. No corrections, as
-- null or an empty array, add nothing, so a request without them keeps the hash
-- it had before this change and replays across the wrapper signatures.
create function private.review_criterion_corrections_request_part(p_corrections jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_corrections is null or p_corrections = '[]'::pg_catalog.jsonb
      then '{}'::pg_catalog.jsonb
    else pg_catalog.jsonb_build_object('criterionCorrections', p_corrections)
  end;
$function$;

revoke all privileges on function private.criterion_corrections_v1_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.review_criterion_corrections_request_part(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- Approve. The body and its guard take p_criterion_corrections after
-- p_reason_optional. Everything the web calls goes through the 17-argument
-- door; the 16- and 13-argument signatures forward none.
-- ---------------------------------------------------------------------------
create function private.approve_reviewed_candidate_unchecked(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_context jsonb, p_reason_codes text[], p_reason_catalog_version integer,
  p_reason_text text, p_reason_optional boolean,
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
    or p_reason_optional is null
    or (p_criterion_corrections is not null and not private.criterion_corrections_v1_valid(p_criterion_corrections))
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
      || case when feedback_id is null then '{}'::pg_catalog.jsonb else pg_catalog.jsonb_build_object('feedbackEventId',feedback_id) end
      || pg_catalog.jsonb_build_object('criterionCorrectionCount',correction_count),decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,
    'stateEventId',transition_record.state_event_id,'auditEventId',audit_id,'actorMemberId',p_actor_member_id,
    'occurredAt',decision_time,'resultingLockVersion',transition_record.lock_version::text)
    || case when feedback_id is null then '{}'::pg_catalog.jsonb else pg_catalog.jsonb_build_object('feedbackEventId',feedback_id) end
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
  p_reason_text text, p_reason_optional boolean,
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
    or p_reason_optional is null
    or (p_criterion_corrections is not null and not private.criterion_corrections_v1_valid(p_criterion_corrections))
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
    p_reason_codes,p_reason_catalog_version,p_reason_text,p_reason_optional,
    p_criterion_corrections);
end
$function$;

-- The 17-argument door the web calls.
create function private.approve_reviewed_candidate(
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
    p_reason_codes, p_reason_catalog_version, p_reason_text, false,
    p_criterion_corrections);
$function$;

-- The 13-argument signature keeps its grant and now forwards to the new guard.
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
    null::text[], null::pg_catalog.int4, null::text, true,
    null::pg_catalog.jsonb);
$function$;

-- The 16-argument signature keeps its grant and forwards without corrections.
create or replace function private.approve_reviewed_candidate(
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
  select * from private.approve_reviewed_candidate(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_result_id,
    p_candidacy_id, p_profile_snapshot_id, p_strategy_version_id,
    p_expected_lock_version, p_expected_review_disposition,
    p_idempotency_key, p_correlation_id, p_context,
    p_reason_codes, p_reason_catalog_version, p_reason_text,
    null::pg_catalog.jsonb);
$function$;

drop function private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean);
drop function private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean);

-- ---------------------------------------------------------------------------
-- Reject. The 20-argument door takes p_criterion_corrections after p_context;
-- the 19-argument signature forwards none, and the 18-argument wrapper keeps
-- forwarding into it.
-- ---------------------------------------------------------------------------

create function private.reject_reviewed_candidate(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_disposition text,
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
begin
  if p_idempotency_key is null or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or (p_expected_review_disposition is null or p_expected_review_disposition not in ('pending','skipped'))
    or p_reason_kind is null or p_reason_kind not in ('standard','brain','custom')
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

  -- Share the legacy approval namespace so one browser key cannot name two
  -- different terminal decisions. The approval request hash itself is unchanged.
  scope_value:='candidate-review-approve:'||p_actor_member_id::text;
  hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
    'action','reject','roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewDisposition',p_expected_review_disposition,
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
    pg_catalog.jsonb_build_object('sourcingRunResultId',p_result_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'feedbackEventId',feedback_id));
  if transition_record.outcome is distinct from 'transitioned' then raise exception using errcode='40001',message='candidate rejection transition failed'; end if;
  update app.sourcing_run_results set review_disposition='rejected',reviewed_at=decision_time where id=p_result_id;
  insert into app.audit_events(id,action,resource_type,resource_id,actor_kind,member_id,request_id,correlation_id,after_json,occurred_at)
  values(audit_id,'candidate_review.rejected','sourcing_run_result',p_result_id,'member',p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'candidacyId',p_candidacy_id,'reviewActionId',review_id,
      'feedbackEventId',feedback_id,'stateEventId',transition_record.state_event_id,'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
      'criterionCorrectionCount',correction_count),decision_time);
  receipt:=pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,'reviewActionId',review_id,'feedbackEventId',feedback_id,
    'stateEventId',transition_record.state_event_id,'auditEventId',audit_id,'actorMemberId',p_actor_member_id,
    'occurredAt',decision_time,'resultingLockVersion',transition_record.lock_version::text,
    'criterionCorrectionCount',correction_count);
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
  p_reason_item_id uuid, p_reason_version_id uuid, p_reason_text text,
  p_context jsonb)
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
    p_reason_version_id, p_reason_text, p_context,
    null::pg_catalog.jsonb);
$function$;

-- ---------------------------------------------------------------------------
-- Review facets. The 7-argument overload adds each row's judged criteria and
-- the corrections stored with its decision. The 6-argument signature stays for
-- web builds from before this change and returns exactly the rows it did.
-- ---------------------------------------------------------------------------

create function private.load_sourcing_run_review_facets(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[],
  p_include_profiles boolean,
  p_include_criteria boolean
)
returns table (outcome text, run_json jsonb, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  coverage_record record;
  count_record record;
  superseded boolean;
  run_finished boolean;
  role_active boolean;
  brain_approved boolean;
  reasons_json jsonb;
begin
  if p_result_ids is null or p_include_profiles is null or p_include_criteria is null
    or pg_catalog.cardinality(p_result_ids) > 100
  then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.members m where m.id = p_actor_member_id
      and m.auth_user_id = p_actor_auth_user_id
      and m.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.roles r join app.companies c on c.id = r.company_id
    where r.id = p_role_id and c.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select sr.* into run_record from app.sourcing_runs sr
  where sr.id = p_run_id and sr.role_id = p_role_id
    and sr.source = 'crust_search'::app.run_source;
  if run_record.id is null then
    return query select 'run_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select r.* into role_record from app.roles r where r.id = p_role_id;
  select rb.* into brain_record from app.role_brains rb where rb.role_id = p_role_id;

  superseded := exists (
    select 1 from app.sourcing_runs child
    where child.parent_run_id = run_record.id
      and child.status = 'completed'::app.run_status
  );
  select * into coverage_record
  from private.sourcing_run_evaluation_coverage(run_record.id);
  run_finished := run_record.status = 'completed'::app.run_status
    and coverage_record.missing_count = 0
    and not coverage_record.inconsistent_evidence;
  role_active := role_record.status = 'active'::app.role_status;
  brain_approved := brain_record.id is not null
    and brain_record.current_version_id is not null
    and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id;

  -- "Actionable" is the queue read's own definition, so the counts agree with
  -- the figures Members saw on the review route.
  with classified as (
    select rr.id, rr.candidacy_id, rr.review_disposition,
      coalesce(rr.eligibility = 'eligible'
        and rr.review_disposition in ('pending', 'skipped')
        and ca.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
        and private.find_person_suppression(role_record.company_id, rr.person_id) is null,
        false) as actionable,
      ca.current_pipeline_state as pipeline_state
    from app.sourcing_run_results rr
    left join app.candidacies ca on ca.id = rr.candidacy_id
      and ca.role_id = rr.role_id and ca.person_id = rr.person_id
    where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
  )
  select
    pg_catalog.count(*) filter (where actionable)::integer as undecided_count,
    pg_catalog.count(*) filter (where review_disposition = 'approved')::integer as approved_count,
    pg_catalog.count(*) filter (where review_disposition = 'rejected')::integer as rejected_count,
    pg_catalog.count(*) filter (where review_disposition not in ('approved', 'rejected')
      and not actionable)::integer as unavailable_count,
    pg_catalog.count(distinct candidacy_id) filter (where candidacy_id is not null
      and pipeline_state = 'cpl_approved'::app.candidate_pipeline_state)::integer as ready_count
  into count_record
  from classified;

  reasons_json := pg_catalog.jsonb_build_object(
    'standardCatalogVersion', 1,
    'standards', pg_catalog.jsonb_build_array('too_senior', 'too_junior',
      'wrong_industry', 'tenure_too_long', 'already_done_exact_role'),
    'brainVersionId', case when brain_approved then brain_record.current_version_id else null end,
    'brain', case when brain_approved then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'itemId', bi.id, 'stableKey', bi.stable_key, 'text', bi.display_text)
        order by bi.ordinal, bi.id)
      from app.role_brain_items bi
      where bi.role_brain_version_id = brain_record.current_version_id
        and bi.section = 'anti_pattern'), '[]'::jsonb) else '[]'::jsonb end);

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'runId', run_record.id,
      'runSuperseded', superseded,
      'roleActive', role_active,
      'roleBrainApproved', brain_approved,
      'undecidedCount', count_record.undecided_count,
      'approvedCount', count_record.approved_count,
      'rejectedCount', count_record.rejected_count,
      'unavailableCount', count_record.unavailable_count,
      'readyCount', count_record.ready_count,
      'rejectionReasons', reasons_json),
    null::jsonb;

  return query
  select 'loaded'::text, null::jsonb,
    pg_catalog.jsonb_build_object(
      'resultId', rr.id,
      'candidacyId', rr.candidacy_id,
      'profileSnapshotId', rr.profile_snapshot_id,
      'strategyVersionId', rr.strategy_version_id,
      'candidacyLockVersion', ca.lock_version::text,
      'reviewDisposition', rr.review_disposition,
      'reviewable', reason.value is null,
      'unavailableReason', reason.value,
      'decision', case when terminal.id is null then null
        else pg_catalog.jsonb_build_object(
          'action', terminal.action,
          'actorMemberId', terminal.actor_member_id,
          'actorDisplayName', actor.display_name,
          'occurredAt', terminal.occurred_at,
          'feedback', case when fe.id is null then null
            else pg_catalog.jsonb_build_object(
              'sourceKind', fe.structured_feedback_json->>'sourceKind',
              'sourceText', fe.structured_feedback_json->>'sourceText',
              'note', fe.structured_feedback_json->>'note') end) end)
    || case when p_include_profiles then pg_catalog.jsonb_build_object(
        'profileSchemaVersion', ps.profile_schema_version,
        'profile', ps.profile_json) else '{}'::jsonb end
    || case when p_include_criteria then pg_catalog.jsonb_build_object('criteria', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'criterionEvaluationId', cr.id,
            'strategyCriterionId', sc.id,
            'requirementId', jc.requirement_id,
            'role', jc.role,
            'judgeOutcome', cr.outcome,
            'correction', case when corr.id is null then null
              else pg_catalog.jsonb_build_object(
                'humanVerdict', corr.human_verdict,
                'note', corr.note,
                'actorMemberId', corr.actor_member_id,
                'occurredAt', corr.occurred_at) end)
          order by sc.ordinal, sc.id)
        from app.candidate_evaluations ce
        join app.criterion_evaluations cr on cr.candidate_evaluation_id = ce.id
        join app.strategy_criteria sc on sc.id = cr.strategy_criterion_id
          and sc.strategy_version_id = cr.strategy_version_id
        join private.sourcing_version_judgement_criteria(rr.strategy_version_id) jc
          on jc.criterion_key = sc.criterion_key
        left join app.criterion_verdict_corrections corr
          on corr.review_action_id = terminal.id and corr.strategy_criterion_id = sc.id
        where ce.sourcing_run_result_id = rr.id
          and ce.strategy_version_id = rr.strategy_version_id), '[]'::pg_catalog.jsonb))
      else '{}'::pg_catalog.jsonb end
  from app.sourcing_run_results rr
  join app.person_profile_snapshots ps
    on ps.id = rr.profile_snapshot_id and ps.person_id = rr.person_id
  left join app.candidacies ca on ca.id = rr.candidacy_id
    and ca.role_id = rr.role_id and ca.person_id = rr.person_id
  -- A decision lives on the result it was made on. A row a continuation or a
  -- rescore carried forward is a different result of the same Candidacy, so it
  -- reads the Candidacy's decision once its own disposition says one was made.
  left join lateral (
    select ra.* from app.review_actions ra
    where ra.action in ('approve', 'reject')
      and (ra.sourcing_run_result_id = rr.id
        or (rr.candidacy_id is not null
          and ra.candidacy_id = rr.candidacy_id
          and rr.review_disposition in ('approved', 'rejected')))
    order by (ra.sourcing_run_result_id = rr.id) desc, ra.occurred_at desc, ra.id
    limit 1) terminal on true
  left join app.members actor on actor.id = terminal.actor_member_id
  left join app.feedback_events fe on fe.id = terminal.feedback_event_id
    and fe.candidacy_id = terminal.candidacy_id
  cross join lateral (select case
    when terminal.id is not null
      or rr.review_disposition in ('approved', 'rejected') then 'already_decided'
    when superseded then 'run_superseded'
    when not role_active then 'role_inactive'
    when not brain_approved then 'role_brain_not_approved'
    when not run_finished
      or (rr.eligibility = 'eligible'
        and not private.sourcing_run_result_evaluation_complete(rr.id)) then 'candidate_changed'
    when rr.eligibility <> 'eligible' then 'ineligible'
    when ca.id is null
      or ca.current_pipeline_state is distinct from 'surfaced'::app.candidate_pipeline_state
      then 'candidate_changed'
    when private.find_person_suppression(role_record.company_id, rr.person_id) is not null
      then 'suppressed'
    else null end as value) reason
  where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
    and rr.id = any (p_result_ids)
  order by rr.match_rank, rr.id;
end
$function$;


create or replace function private.load_sourcing_run_review_facets(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[],
  p_include_profiles boolean
)
returns table (outcome text, run_json jsonb, row_json jsonb)
language sql stable security definer set search_path = ''
as $function$
  select * from private.load_sourcing_run_review_facets(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id,
    p_result_ids, p_include_profiles, false);
$function$;

revoke all privileges on function private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, boolean, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.approve_reviewed_candidate_guarded(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, boolean, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)
to provena_web;
revoke all privileges on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)
to provena_web;
revoke all privileges on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)
to provena_web;

comment on function private.criterion_corrections_v1_valid(jsonb) is
  'PRO-347. Exact shape of the p_criterion_corrections argument: an array of at most 12 objects whose only keys are criterionEvaluationId (a uuid, once per array), humanVerdict (met, partly, not or not_enough_evidence) and note (null, or text of 1 to 2000 characters that is not blank). Mirrors criterionVerdictCorrectionsSchema in packages/contracts.';
comment on function private.review_criterion_corrections_request_part(jsonb) is
  'PRO-347. The corrections an approve or reject idempotency key is bound to, as sent. Empty for null or an empty array.';
comment on function private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, boolean, jsonb) is
  'PRO-347. The approval body, reached only through private.approve_reviewed_candidate_guarded. Each correction must name a criterion of the evaluation stored for the fenced result and strategy version (evidence_conflict otherwise) and disagree with the judge (invalid_request otherwise); the rows are written after the review action, in the same transaction.';
comment on function private.approve_reviewed_candidate_guarded(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, boolean, jsonb) is
  'PRO-347. Replay, supersession and evidence guard in front of private.approve_reviewed_candidate_unchecked. Reached only through the 17-argument door (p_reason_optional false) and the 13-argument wrapper (true).';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb) is
  'PRO-347. Approves one surfaced candidate with a required reason and, optionally, the Member''s per-criterion verdict corrections: an array of {criterionEvaluationId, humanVerdict, note}. A malformed array is invalid_request, a criterion outside the fenced evaluation is evidence_conflict, and a refused approval stores none. Binds the corrections as sent to the idempotency key; null and an empty array are the same request.';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text) is
  'Kept for rolling compatibility with web builds from before PRO-347. Records no criterion corrections. Removed with the 13- and 12-argument signatures once the web floor has moved past PRO-347.';
comment on function private.approve_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb) is
  'Kept for rolling compatibility with web builds from before PRO-346. Records no approval reason and no criterion corrections, and leaves feedback_event_id null. Removed once the web floor has moved past PRO-346.';
comment on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb) is
  'PRO-347. Rejects one surfaced candidate with a reason and, optionally, the Member''s per-criterion verdict corrections, exactly as private.approve_reviewed_candidate takes them. A refused rejection stores none.';
comment on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb) is
  'Kept for rolling compatibility with web builds from before PRO-347. Records no criterion corrections. Removed with the 18-argument signature once the web floor has moved past PRO-347.';
comment on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean) is
  'PRO-347. private.load_sourcing_run_review_facets plus, when p_include_criteria is true, one criteria key per row: the judged criteria of the row''s stored evaluation in strategy order, each with the Member''s correction stored with the row''s decision, if any. Active-Member-pair checked; web only; reads nothing a Member cannot already open on the review route.';
comment on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean) is
  'PRO-329. The 6-argument signature, kept for rolling compatibility: it forwards p_include_criteria false, so its rows are the ones it always returned.';

do $check$
declare
  evaluation constant text := '00000000-0000-4000-8000-000000000001';
begin
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean,jsonb)') is null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)') is null
    or pg_catalog.to_regprocedure('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean)') is null
  then
    raise exception 'PRO-347: a review door this migration relies on is missing';
  end if;
  if pg_catalog.to_regprocedure('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean)') is not null
    or pg_catalog.to_regprocedure('private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean)') is not null
  then
    raise exception 'PRO-347: the 17-argument approval body and guard must be gone';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_constraint as c
      where c.conrelid = 'app.criterion_verdict_corrections'::pg_catalog.regclass
        and c.contype in ('p', 'u', 'f', 'c')) <> 13
    or not exists (select 1 from pg_catalog.pg_constraint as c
      where c.conname = 'criterion_evaluations_id_candidate_evaluation_key')
    or not exists (select 1 from pg_catalog.pg_constraint as c
      where c.conname = 'review_actions_id_actor_key')
  then
    raise exception 'PRO-347: the corrections table is incomplete';
  end if;
  if not private.criterion_corrections_v1_valid(
        pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'criterionEvaluationId', evaluation, 'humanVerdict', 'not', 'note', null)))
    or not private.criterion_corrections_v1_valid('[]'::pg_catalog.jsonb)
    or private.criterion_corrections_v1_valid('{}'::pg_catalog.jsonb)
    or private.criterion_corrections_v1_valid(
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('criterionEvaluationId', evaluation, 'humanVerdict', 'not', 'note', null),
          pg_catalog.jsonb_build_object('criterionEvaluationId', evaluation, 'humanVerdict', 'met', 'note', null)))
    or private.criterion_corrections_v1_valid(
        pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'criterionEvaluationId', evaluation, 'humanVerdict', 'maybe', 'note', null)))
    or private.review_criterion_corrections_request_part(null)
      is distinct from private.review_criterion_corrections_request_part('[]'::pg_catalog.jsonb)
  then
    raise exception 'PRO-347: the criterion corrections validator does not hold';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012150500', '20261010000000', null);

reset search_path;
reset role;

commit;
