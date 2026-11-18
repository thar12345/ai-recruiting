begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-518: a rejection carries several reasons and an optional note.
--
-- 1. private.reject_reviewed_candidate gains a 16-argument door that takes
--    p_reasons, a jsonb array of picks in the order the Member made them, and
--    p_reason_text, the optional note (or, with no pick, the custom reason).
--    A pick is {kind, code, catalogVersion, itemId, versionId}: a standard
--    from catalogue version 1, or an anti-pattern of the current approved Role
--    Brain. There is no fixed count. The picks are distinct, so they are
--    bounded by the five standards and the Brain's anti-patterns.
-- 2. The feedback event a rejection writes is schemaVersion 2:
--      {schemaVersion:2, sourceKind, sourceCode, sourceCatalogVersion,
--       sourceItemId, sourceVersionId, sourceStableKey, sourceText, note,
--       reasons:[{kind, code, catalogVersion, itemId, versionId, stableKey, text}]}
--    The top-level source* keys describe the first pick, as they described the
--    only pick of schemaVersion 1, so every reader of those keys, including
--    the review facets, keeps working. sourceText is every label joined by
--    "; " in pick order, cut to 2,000 UTF-16 units with a closing ellipsis so a
--    web build that reads it under that limit still decodes the row; the full
--    labels stay in reasons[].text. reasons is [] for a custom reason. reason_code is the
--    first pick's code. feedback_events_cpl_rejection_v2_shape_check pins the
--    shape of a version 2 row; version 1 rows are untouched.
-- 3. The 20-argument signature stays as a wrapper that forwards its one
--    reason, so the web build from before this change keeps rejecting, and a
--    retry through either signature replays: up to one reason the idempotency
--    request is exactly the one the single-reason door hashed. The 19- and
--    18-argument wrappers are unchanged. All three are removed in a follow-up
--    once the web floor has moved past this revision.
-- 3b. private.switch_reviewed_candidate_to_rejected (PRO-527) gains a list
--    signature with the same reason rules and snapshot; the signature PRO-527
--    shipped stays as a wrapper that forwards its one reason.
-- 4. private.load_agent_sourcing_feedback counts each reason a rejection cites
--    once, and each decision once.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_request_part(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_criterion_corrections_request_part(jsonb)') is null
    or pg_catalog.to_regprocedure('private.criterion_corrections_v1_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regprocedure('private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)') is null
    or pg_catalog.to_regclass('app.review_actions') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as column_row
      where column_row.attrelid = 'app.review_actions'::pg_catalog.regclass
        and column_row.attname = 'supersedes_review_action_id' and not column_row.attisdropped)
  then
    raise exception 'PRO-518: a review door this migration builds on is missing.';
  end if;
  -- This migration replaces the Find more read and copies the switch door. Both
  -- must be the bodies PRO-527 left, so a decision a later switch supersedes
  -- stays out of the counts.
  if pg_catalog.pg_get_functiondef(
      'private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure)
    not like '%successor.supersedes_review_action_id = action_row.id%'
    or pg_catalog.pg_get_functiondef(
      'private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)'::pg_catalog.regprocedure)
    not like '%supersedes_review_action_id%current_action_id%'
  then
    raise exception 'PRO-518: the Find more read or the switch door does not carry the PRO-527 supersedes handling this migration copies.';
  end if;
  if pg_catalog.pg_get_functiondef(
      'private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)'::pg_catalog.regprocedure)
    not like '%private.is_search_run_source(run_record.source)%'
  then
    raise exception 'PRO-518: the 20-argument rejection does not carry the run source check this migration copies.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Structural validators. They hold the shape only; the door applies the
-- meaning.
-- ---------------------------------------------------------------------------

create function private.rejection_reasons_v1_valid(p_value pg_catalog.jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  element pg_catalog.jsonb;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'array' then
    return false;
  end if;
  for element in select e.value from pg_catalog.jsonb_array_elements(p_value) as e(value)
  loop
    if pg_catalog.jsonb_typeof(element) <> 'object'
      or array(select k.key from pg_catalog.jsonb_object_keys(element) as k(key) order by k.key collate "C")
        is distinct from array['catalogVersion', 'code', 'itemId', 'kind', 'versionId']::text[]
      or pg_catalog.jsonb_typeof(element -> 'kind') <> 'string'
      or not (pg_catalog.jsonb_typeof(element -> 'code') = 'null'
        or (pg_catalog.jsonb_typeof(element -> 'code') = 'string'
          and (element ->> 'code') ~ '^[a-z_]{1,64}$'))
      or not (pg_catalog.jsonb_typeof(element -> 'catalogVersion') = 'null'
        or (pg_catalog.jsonb_typeof(element -> 'catalogVersion') = 'number'
          and (element ->> 'catalogVersion') ~ '^[0-9]{1,9}$'))
      or not (pg_catalog.jsonb_typeof(element -> 'itemId') = 'null'
        or (pg_catalog.jsonb_typeof(element -> 'itemId') = 'string'
          and (element ->> 'itemId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
      or not (pg_catalog.jsonb_typeof(element -> 'versionId') = 'null'
        or (pg_catalog.jsonb_typeof(element -> 'versionId') = 'string'
          and (element ->> 'versionId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
    then
      return false;
    end if;
  end loop;
  return true;
end
$function$;

create function private.cpl_rejection_snapshot_v2_valid(p_value pg_catalog.jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  reasons pg_catalog.jsonb;
  reason pg_catalog.jsonb;
  first_reason pg_catalog.jsonb;
  seen text[] := array[]::text[];
  identity_key text;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object' then
    return false;
  end if;
  reasons := p_value -> 'reasons';
  if reasons is null or pg_catalog.jsonb_typeof(reasons) <> 'array'
    or (p_value ->> 'sourceKind') is null
    or (p_value ->> 'sourceKind') not in ('standard', 'brain', 'custom')
    or (pg_catalog.jsonb_array_length(reasons) = 0) is distinct from ((p_value ->> 'sourceKind') = 'custom')
  then
    return false;
  end if;
  for reason in select e.value from pg_catalog.jsonb_array_elements(reasons) as e(value)
  loop
    if pg_catalog.jsonb_typeof(reason) <> 'object'
      or (reason ->> 'kind') is null
      or (reason ->> 'kind') not in ('standard', 'brain')
      or ((reason ->> 'kind') = 'standard' and coalesce(reason ->> 'code', '') = '')
      or ((reason ->> 'kind') = 'brain' and coalesce(reason ->> 'itemId', '') = '')
    then
      return false;
    end if;
    identity_key := case reason ->> 'kind'
      when 'standard' then 'code:' || (reason ->> 'code')
      else 'item:' || pg_catalog.lower(reason ->> 'itemId') end;
    if identity_key = any (seen) then
      return false;
    end if;
    seen := pg_catalog.array_append(seen, identity_key);
  end loop;
  if pg_catalog.jsonb_array_length(reasons) > 0 then
    first_reason := reasons -> 0;
    if (first_reason ->> 'kind') is distinct from (p_value ->> 'sourceKind')
      or ((first_reason ->> 'kind') = 'standard'
        and (first_reason ->> 'code') is distinct from (p_value ->> 'sourceCode'))
      or ((first_reason ->> 'kind') = 'brain'
        and ((p_value ->> 'sourceCode') is distinct from 'role_brain_anti_pattern'
          or pg_catalog.lower(first_reason ->> 'itemId')
            is distinct from pg_catalog.lower(p_value ->> 'sourceItemId')))
    then
      return false;
    end if;
  end if;
  return true;
end
$function$;

-- ---------------------------------------------------------------------------
-- The 16-argument door. The body is the 20-argument door's, with the reason
-- checks, the request hash and the snapshot widened to a list. Every fence and
-- refusal outside the reason is unchanged.
-- ---------------------------------------------------------------------------

create function private.reject_reviewed_candidate(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_result_id uuid, p_candidacy_id uuid, p_profile_snapshot_id uuid, p_strategy_version_id uuid, p_expected_lock_version bigint, p_expected_review_disposition text, p_idempotency_key uuid, p_correlation_id uuid, p_reasons jsonb, p_reason_text text, p_context jsonb, p_criterion_corrections jsonb)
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
  company_id_value uuid; person_id_value uuid; source_text text; source_code text; joined_text text; clip_text text;
  source_stable_key text; note_value text; transition_reason text; subject record; new_subject_id uuid;
  new_subject_ids uuid[]:=array[]::uuid[];
  evaluation_id uuid; correction_count integer:=0;
  reason_count integer; reason_element jsonb; reason_position integer:=0; reason_rows jsonb:='[]'::pg_catalog.jsonb;
  reason_request_part jsonb; reason_kind_value text; reason_code_value text; reason_catalog_value integer;
  reason_item_value uuid; reason_version_value uuid; reason_label text; reason_stable_key text;
  seen_codes text[]:=array[]::text[]; seen_items uuid[]:=array[]::uuid[]; labels text[]:=array[]::text[];
  first_kind text:='custom'; first_catalog_version integer; first_item_id uuid; first_version_id uuid;
  standard_codes constant text[]:=pg_catalog.string_to_array($rejection_codes$too_senior,too_junior,wrong_industry,tenure_too_long,already_done_exact_role$rejection_codes$,',');
begin
  if p_idempotency_key is null or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or (p_expected_review_disposition is null or p_expected_review_disposition not in ('pending','skipped'))
    or p_reasons is null or not private.rejection_reasons_v1_valid(p_reasons)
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
  reason_count:=pg_catalog.jsonb_array_length(p_reasons);
  -- Up to one reason, the request is exactly the one the single-reason doors
  -- have always hashed, so a retry through either door replays. Two or more
  -- bind the ordered list.
  reason_request_part:=case when reason_count>=2 then pg_catalog.jsonb_build_object(
      'reasons',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind',e.value->>'kind','code',e.value->>'code',
          'catalogVersion',(e.value->>'catalogVersion')::integer,
          'itemId',(e.value->>'itemId')::uuid,'versionId',(e.value->>'versionId')::uuid) order by e.position)
        from pg_catalog.jsonb_array_elements(p_reasons) with ordinality as e(value,position)),
      'reasonText',p_reason_text)
    else pg_catalog.jsonb_build_object(
      'reasonKind',case when reason_count=0 then 'custom' else p_reasons->0->>'kind' end,
      'reasonCode',p_reasons->0->>'code','reasonCatalogVersion',(p_reasons->0->>'catalogVersion')::integer,
      'reasonItemId',(p_reasons->0->>'itemId')::uuid,'reasonVersionId',(p_reasons->0->>'versionId')::uuid,
      'reasonText',p_reason_text) end;
  hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
    'action','reject','roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewDisposition',p_expected_review_disposition)
    || reason_request_part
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
  if reason_count=0 then
    source_text:=note_value; note_value:=null; source_code:='custom';
    if source_text is null then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_required',null::jsonb; return; end if;
  else
    -- No fixed cap: the picks are distinct, so they are bounded by the five
    -- standards and the current Role Brain's anti-patterns. This stops an
    -- oversized list before any row is read.
    if reason_count>5+(select pg_catalog.count(*) from app.role_brain_items bi
      where bi.role_brain_version_id=brain_record.current_version_id and bi.section='anti_pattern') then
      delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_invalid',null::jsonb; return;
    end if;
    for reason_element in select e.value from pg_catalog.jsonb_array_elements(p_reasons) with ordinality as e(value,position) order by e.position
    loop
      reason_position:=reason_position+1;
      reason_kind_value:=reason_element->>'kind'; reason_code_value:=reason_element->>'code';
      reason_catalog_value:=(reason_element->>'catalogVersion')::integer;
      reason_item_value:=(reason_element->>'itemId')::uuid; reason_version_value:=(reason_element->>'versionId')::uuid;
      reason_stable_key:=null;
      if reason_kind_value='standard' then
        if reason_catalog_value is distinct from 1 or reason_item_value is not null or reason_version_value is not null
          or reason_code_value is null or reason_code_value<>all(standard_codes) or reason_code_value=any(seen_codes) then
          delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_invalid',null::jsonb; return;
        end if;
        seen_codes:=pg_catalog.array_append(seen_codes,reason_code_value);
        reason_label:=case reason_code_value when 'too_senior' then 'Too senior' when 'too_junior' then 'Too junior'
          when 'wrong_industry' then 'Wrong industry' when 'tenure_too_long' then 'Tenure too long'
          when 'already_done_exact_role' then 'Already done this exact role' end;
      elsif reason_kind_value='brain' then
        if reason_code_value is not null or reason_catalog_value is not null or reason_item_value is null or reason_version_value is null
          or reason_item_value=any(seen_items) then
          delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_invalid',null::jsonb; return;
        end if;
        seen_items:=pg_catalog.array_append(seen_items,reason_item_value);
        select * into brain_item_record from app.role_brain_items bi where bi.id=reason_item_value
          and bi.role_brain_version_id=reason_version_value and bi.section='anti_pattern';
        if brain_item_record.id is null or reason_version_value is distinct from brain_record.current_version_id then
          delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_stale',null::jsonb; return;
        end if;
        reason_label:=brain_item_record.display_text; reason_stable_key:=brain_item_record.stable_key;
      else
        delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'reason_invalid',null::jsonb; return;
      end if;
      if reason_position=1 then
        first_kind:=reason_kind_value; first_catalog_version:=reason_catalog_value;
        first_item_id:=reason_item_value; first_version_id:=reason_version_value;
        source_code:=case when reason_kind_value='standard' then reason_code_value else 'role_brain_anti_pattern' end;
        source_stable_key:=reason_stable_key;
      end if;
      labels:=pg_catalog.array_append(labels,reason_label);
      reason_rows:=reason_rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'kind',reason_kind_value,'code',reason_code_value,'catalogVersion',reason_catalog_value,
        'itemId',reason_item_value,'versionId',reason_version_value,'stableKey',reason_stable_key,'text',reason_label));
    end loop;
    joined_text:=pg_catalog.array_to_string(labels,$rejection_separator$; $rejection_separator$);
    -- The stored sourceText is bounded to the 2,000 UTF-16 units the web
    -- page schema reads it under, ending in an ellipsis inside the limit; the
    -- state event keeps the whole joined text and reasons[].text each full label.
    source_text:=joined_text;
    if pg_catalog.char_length(joined_text)+pg_catalog.char_length(pg_catalog.regexp_replace(joined_text,'[^\U00010000-\U0010FFFF]','','g'))>2000 then
      clip_text:=pg_catalog.left(joined_text,1999);
      while pg_catalog.char_length(clip_text)+pg_catalog.char_length(pg_catalog.regexp_replace(clip_text,'[^\U00010000-\U0010FFFF]','','g'))>1999 loop
        clip_text:=pg_catalog.left(clip_text,pg_catalog.char_length(clip_text)-1);
      end loop;
      source_text:=clip_text||'…';
    end if;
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
  if not (private.is_search_run_source(run_record.source) or run_record.source = 'linkedin_url_import'::app.run_source) or run_record.status<>'completed'::app.run_status then delete from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text; return query select 'run_not_finished',null::jsonb; return; end if;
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

  feedback_snapshot:=pg_catalog.jsonb_build_object('schemaVersion',2,'sourceKind',first_kind,
    'sourceCode',source_code,'sourceCatalogVersion',first_catalog_version,
    'sourceItemId',first_item_id,'sourceVersionId',first_version_id,
    'sourceStableKey',source_stable_key,'sourceText',source_text,'note',note_value,'reasons',reason_rows);
  insert into app.feedback_events(id,company_id,role_id,candidacy_id,strategy_version_id,kind,reason_code,reason_text,
    structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values(feedback_id,company_id_value,p_role_id,p_candidacy_id,p_strategy_version_id,'cpl_rejection',source_code,
    case when reason_count=0 then source_text else note_value end,feedback_snapshot,'member',p_actor_member_id,decision_time,'review_action',review_id);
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
  transition_reason:=coalesce(joined_text,source_text)||case when note_value is null then '' else E'\n\n'||note_value end;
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
  p_context jsonb, p_criterion_corrections jsonb)
returns table (outcome text, receipt_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if p_reason_kind is null or p_reason_kind not in ('standard','brain','custom') then
    return query select 'invalid_request'::text, null::pg_catalog.jsonb;
    return;
  end if;
  -- A custom reason with no stray field is the empty list plus its text. Every
  -- other call forwards its one reason as given, so the door applies the
  -- single-reason signature's refusals, stray fields included. One difference:
  -- a code that is not lower-case letters and underscores, or a catalogue
  -- version that is not a small integer, is refused as invalid_request by the
  -- structural check before the actor check, where this signature once said
  -- reason_invalid after it. A single Brain item whose text passes 2,000
  -- characters now has its stored sourceText clipped like a list's.
  return query select * from private.reject_reviewed_candidate(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_result_id,
    p_candidacy_id, p_profile_snapshot_id, p_strategy_version_id,
    p_expected_lock_version, p_expected_review_disposition,
    p_idempotency_key, p_correlation_id,
    case when p_reason_kind='custom' and p_reason_code is null and p_reason_catalog_version is null
        and p_reason_item_id is null and p_reason_version_id is null
      then '[]'::pg_catalog.jsonb
      else pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'kind',p_reason_kind,'code',p_reason_code,'catalogVersion',p_reason_catalog_version,
        'itemId',p_reason_item_id,'versionId',p_reason_version_id)) end,
    p_reason_text, p_context, p_criterion_corrections);
end
$function$;

-- ---------------------------------------------------------------------------
-- PRO-527 switch to rejected takes the same list of reasons. A switch to
-- rejected is a rejection, so the reason rules and the version 2 snapshot are
-- the reject door's. The 20-argument signature PRO-527 shipped stays as a
-- wrapper over the new one, with the same forwarding as the 20-argument reject.
-- ---------------------------------------------------------------------------

create function private.switch_reviewed_candidate_to_rejected(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_run_id uuid, p_result_id uuid, p_candidacy_id uuid,
  p_profile_snapshot_id uuid, p_strategy_version_id uuid,
  p_expected_lock_version bigint, p_expected_review_action_id uuid,
  p_idempotency_key uuid, p_correlation_id uuid,
  p_reasons jsonb, p_reason_text text,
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
  reason_count integer; reason_element jsonb; reason_position integer:=0; reason_rows jsonb:='[]'::pg_catalog.jsonb;
  reason_request_part jsonb; reason_kind_value text; reason_code_value text; reason_catalog_value integer;
  reason_item_value uuid; reason_version_value uuid; reason_label text; reason_stable_key text;
  seen_codes text[]:=array[]::text[]; seen_items uuid[]:=array[]::uuid[]; labels text[]:=array[]::text[];
  first_kind text:='custom'; first_catalog_version integer; first_item_id uuid; first_version_id uuid;
  standard_codes constant text[]:=pg_catalog.string_to_array($rejection_codes$too_senior,too_junior,wrong_industry,tenure_too_long,already_done_exact_role$rejection_codes$,',');
  joined_text text; clip_text text;
begin
  if p_role_id is null or p_run_id is null or p_result_id is null or p_candidacy_id is null
    or p_profile_snapshot_id is null or p_strategy_version_id is null
    or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_expected_review_action_id is null
    or p_idempotency_key is null or p_correlation_id is null
    or p_reasons is null or not private.rejection_reasons_v1_valid(p_reasons)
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
  reason_count:=pg_catalog.jsonb_array_length(p_reasons);
  -- Up to one reason, the request is exactly the one the single-reason doors
  -- have always hashed, so a retry through either door replays. Two or more
  -- bind the ordered list.
  reason_request_part:=case when reason_count>=2 then pg_catalog.jsonb_build_object(
      'reasons',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind',e.value->>'kind','code',e.value->>'code',
          'catalogVersion',(e.value->>'catalogVersion')::integer,
          'itemId',(e.value->>'itemId')::uuid,'versionId',(e.value->>'versionId')::uuid) order by e.position)
        from pg_catalog.jsonb_array_elements(p_reasons) with ordinality as e(value,position)),
      'reasonText',p_reason_text)
    else pg_catalog.jsonb_build_object(
      'reasonKind',case when reason_count=0 then 'custom' else p_reasons->0->>'kind' end,
      'reasonCode',p_reasons->0->>'code','reasonCatalogVersion',(p_reasons->0->>'catalogVersion')::integer,
      'reasonItemId',(p_reasons->0->>'itemId')::uuid,'reasonVersionId',(p_reasons->0->>'versionId')::uuid,
      'reasonText',p_reason_text) end;
  hash_value:=pg_catalog.encode(extensions.digest((pg_catalog.jsonb_build_object(
    'action','switch_to_reject','roleId',p_role_id,'runId',p_run_id,'resultId',p_result_id,'candidacyId',p_candidacy_id,
    'profileSnapshotId',p_profile_snapshot_id,'strategyVersionId',p_strategy_version_id,
    'expectedLockVersion',p_expected_lock_version::text,'expectedReviewActionId',p_expected_review_action_id)
    || reason_request_part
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
  if reason_count=0 then
    source_text:=note_value; note_value:=null; source_code:='custom';
    if source_text is null then refusal:='reason_required'; exit gate; end if;
  else
    -- No fixed cap: the picks are distinct, so they are bounded by the five
    -- standards and the current Role Brain's anti-patterns. This stops an
    -- oversized list before any row is read.
    if reason_count>5+(select pg_catalog.count(*) from app.role_brain_items bi
      where bi.role_brain_version_id=brain_record.current_version_id and bi.section='anti_pattern') then
      refusal:='reason_invalid'; exit gate;
    end if;
    for reason_element in select e.value from pg_catalog.jsonb_array_elements(p_reasons) with ordinality as e(value,position) order by e.position
    loop
      reason_position:=reason_position+1;
      reason_kind_value:=reason_element->>'kind'; reason_code_value:=reason_element->>'code';
      reason_catalog_value:=(reason_element->>'catalogVersion')::integer;
      reason_item_value:=(reason_element->>'itemId')::uuid; reason_version_value:=(reason_element->>'versionId')::uuid;
      reason_stable_key:=null;
      if reason_kind_value='standard' then
        if reason_catalog_value is distinct from 1 or reason_item_value is not null or reason_version_value is not null
          or reason_code_value is null or reason_code_value<>all(standard_codes) or reason_code_value=any(seen_codes) then
          refusal:='reason_invalid'; exit gate;
        end if;
        seen_codes:=pg_catalog.array_append(seen_codes,reason_code_value);
        reason_label:=case reason_code_value when 'too_senior' then 'Too senior' when 'too_junior' then 'Too junior'
          when 'wrong_industry' then 'Wrong industry' when 'tenure_too_long' then 'Tenure too long'
          when 'already_done_exact_role' then 'Already done this exact role' end;
      elsif reason_kind_value='brain' then
        if reason_code_value is not null or reason_catalog_value is not null or reason_item_value is null or reason_version_value is null
          or reason_item_value=any(seen_items) then
          refusal:='reason_invalid'; exit gate;
        end if;
        seen_items:=pg_catalog.array_append(seen_items,reason_item_value);
        select * into brain_item_record from app.role_brain_items bi where bi.id=reason_item_value
          and bi.role_brain_version_id=reason_version_value and bi.section='anti_pattern';
        if brain_item_record.id is null or reason_version_value is distinct from brain_record.current_version_id then
          refusal:='reason_stale'; exit gate;
        end if;
        reason_label:=brain_item_record.display_text; reason_stable_key:=brain_item_record.stable_key;
      else
        refusal:='reason_invalid'; exit gate;
      end if;
      if reason_position=1 then
        first_kind:=reason_kind_value; first_catalog_version:=reason_catalog_value;
        first_item_id:=reason_item_value; first_version_id:=reason_version_value;
        source_code:=case when reason_kind_value='standard' then reason_code_value else 'role_brain_anti_pattern' end;
        source_stable_key:=reason_stable_key;
      end if;
      labels:=pg_catalog.array_append(labels,reason_label);
      reason_rows:=reason_rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'kind',reason_kind_value,'code',reason_code_value,'catalogVersion',reason_catalog_value,
        'itemId',reason_item_value,'versionId',reason_version_value,'stableKey',reason_stable_key,'text',reason_label));
    end loop;
    joined_text:=pg_catalog.array_to_string(labels,$rejection_separator$; $rejection_separator$);
    -- The stored sourceText is bounded to the 2,000 UTF-16 units the web
    -- page schema reads it under, ending in an ellipsis inside the limit; the
    -- state event keeps the whole joined text and reasons[].text each full label.
    source_text:=joined_text;
    if pg_catalog.char_length(joined_text)+pg_catalog.char_length(pg_catalog.regexp_replace(joined_text,'[^\U00010000-\U0010FFFF]','','g'))>2000 then
      clip_text:=pg_catalog.left(joined_text,1999);
      while pg_catalog.char_length(clip_text)+pg_catalog.char_length(pg_catalog.regexp_replace(clip_text,'[^\U00010000-\U0010FFFF]','','g'))>1999 loop
        clip_text:=pg_catalog.left(clip_text,pg_catalog.char_length(clip_text)-1);
      end loop;
      source_text:=clip_text||'…';
    end if;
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

  feedback_snapshot:=pg_catalog.jsonb_build_object('schemaVersion',2,'sourceKind',first_kind,
    'sourceCode',source_code,'sourceCatalogVersion',first_catalog_version,
    'sourceItemId',first_item_id,'sourceVersionId',first_version_id,
    'sourceStableKey',source_stable_key,'sourceText',source_text,'note',note_value,'reasons',reason_rows);
  insert into app.feedback_events(id,company_id,role_id,candidacy_id,strategy_version_id,kind,reason_code,reason_text,
    structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values(feedback_id,company_id_value,p_role_id,p_candidacy_id,p_strategy_version_id,'cpl_rejection',source_code,
    case when reason_count=0 then source_text else note_value end,feedback_snapshot,'member',p_actor_member_id,decision_time,'review_action',review_id);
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
  transition_reason:=coalesce(joined_text,source_text)||case when note_value is null then '' else E'\n\n'||note_value end;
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

create or replace function private.switch_reviewed_candidate_to_rejected(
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
volatile
security definer
set search_path = ''
as $function$
begin
  if p_reason_kind is null or p_reason_kind not in ('standard','brain','custom') then
    return query select 'invalid_request'::text, null::pg_catalog.jsonb;
    return;
  end if;
  -- The same forwarding as the 20-argument reject: a custom reason with no stray
  -- field is the empty list plus its text, any other call forwards its one
  -- reason as given.
  return query select * from private.switch_reviewed_candidate_to_rejected(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_result_id,
    p_candidacy_id, p_profile_snapshot_id, p_strategy_version_id,
    p_expected_lock_version, p_expected_review_action_id,
    p_idempotency_key, p_correlation_id,
    case when p_reason_kind='custom' and p_reason_code is null and p_reason_catalog_version is null
        and p_reason_item_id is null and p_reason_version_id is null
      then '[]'::pg_catalog.jsonb
      else pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'kind',p_reason_kind,'code',p_reason_code,'catalogVersion',p_reason_catalog_version,
        'itemId',p_reason_item_id,'versionId',p_reason_version_id)) end,
    p_reason_text, p_context, p_criterion_corrections);
end
$function$;

-- ---------------------------------------------------------------------------
-- The shape of a version 2 rejection snapshot.
-- ---------------------------------------------------------------------------

alter table app.feedback_events
  add constraint feedback_events_cpl_rejection_v2_shape_check check (
    kind <> 'cpl_rejection'
    or (structured_feedback_json -> 'schemaVersion') is distinct from '2'::pg_catalog.jsonb
    or private.cpl_rejection_snapshot_v2_valid(structured_feedback_json));

-- ---------------------------------------------------------------------------
-- Find more counts each reason a rejection cites once.
-- ---------------------------------------------------------------------------

create or replace function private.load_agent_sourcing_feedback(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid, p_role_id uuid, p_run_id uuid)
returns table (outcome text, feedback_json jsonb)
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  conversation_record app.agent_conversations%rowtype;
  thread_id uuid;
  pack_id uuid;
  lineage_root_id uuid;
  lineage_run_count integer;
  decided_json jsonb;
  standard_json jsonb;
  brain_json jsonb;
  custom_json jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_conversation_id is null or p_role_id is null
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id;
  if conversation_record.id is null
    or conversation_record.role_id is distinct from p_role_id
  then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and role_row.company_id = conversation_record.company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select thread_row.id into thread_id
  from app.strategies as thread_row
  where thread_row.agent_conversation_id = p_conversation_id
    and thread_row.role_id = p_role_id
    and thread_row.archived_at is null;
  if thread_id is null then
    return query select 'no_search'::text, null::jsonb;
    return;
  end if;

  -- The pack: the one asked for, or the thread's newest search run.
  select run_row.id, coalesce(run_row.lineage_root_run_id, run_row.id)
  into pack_id, lineage_root_id
  from app.sourcing_runs as run_row
  where run_row.strategy_id = thread_id
    and run_row.role_id = p_role_id
    and private.is_search_run_source(run_row.source)
    and run_row.status <> 'cancelled'::app.run_status
    and (p_run_id is null or run_row.id = p_run_id)
  order by run_row.run_number desc
  limit 1;
  if pack_id is null then
    return query select case when p_run_id is null then 'no_search' else 'run_not_found' end::text,
      null::jsonb;
    return;
  end if;

  select pg_catalog.count(*)::integer into lineage_run_count
  from app.sourcing_runs as run_row
  where run_row.strategy_id = thread_id
    and run_row.role_id = p_role_id
    and private.is_search_run_source(run_row.source)
    and run_row.status <> 'cancelled'::app.run_status
    and coalesce(run_row.lineage_root_run_id, run_row.id) = lineage_root_id;

  with decisions as (
    select action_row.action::text as action,
      (action_row.decision_context_json ->> 'view') is not distinct from 'agent_batch' as agent_batch,
      feedback_row.structured_feedback_json ->> 'sourceKind' as source_kind,
      feedback_row.structured_feedback_json -> 'schemaVersion' as schema_version,
      feedback_row.structured_feedback_json -> 'reasons' as reasons_json,
      feedback_row.reason_code,
      case when feedback_row.structured_feedback_json ->> 'sourceItemId'
          ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (feedback_row.structured_feedback_json ->> 'sourceItemId')::uuid end as item_id,
      pg_catalog.left(feedback_row.structured_feedback_json ->> 'sourceText', 200) as item_text
    from app.review_actions as action_row
    join app.sourcing_run_results as result_row
      on result_row.id = action_row.sourcing_run_result_id
    join app.sourcing_runs as run_row on run_row.id = result_row.sourcing_run_id
    left join app.feedback_events as feedback_row
      on feedback_row.id = action_row.feedback_event_id
      and feedback_row.kind = 'cpl_rejection'::app.feedback_kind
    where action_row.action in ('approve'::app.review_action, 'reject'::app.review_action)
      and not exists (select 1 from app.review_actions as successor
        where successor.supersedes_review_action_id = action_row.id)
      and run_row.strategy_id = thread_id
      and run_row.role_id = p_role_id
      and result_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status <> 'cancelled'::app.run_status
      and coalesce(run_row.lineage_root_run_id, run_row.id) = lineage_root_id
  ),
  -- One row per reason a rejection cites: a version 2 snapshot lists them all,
  -- an older one cites exactly the reason its top-level keys name.
  cited as (
    select decision.agent_batch, reason_row.source_kind, reason_row.reason_code,
      reason_row.item_id, reason_row.item_text
    from decisions as decision
    cross join lateral (
      select element.value ->> 'kind' as source_kind,
        element.value ->> 'code' as reason_code,
        case when element.value ->> 'itemId'
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then (element.value ->> 'itemId')::uuid end as item_id,
        pg_catalog.left(element.value ->> 'text', 200) as item_text
      from pg_catalog.jsonb_array_elements(
        case when decision.schema_version = '2'::pg_catalog.jsonb
            and pg_catalog.jsonb_typeof(decision.reasons_json) = 'array'
          then decision.reasons_json else '[]'::pg_catalog.jsonb end) as element(value)
      where decision.action = 'reject'
      union all
      select decision.source_kind, decision.reason_code, decision.item_id, decision.item_text
      where decision.action = 'reject'
        and decision.source_kind is not null
        and decision.schema_version is distinct from '2'::pg_catalog.jsonb
    ) as reason_row
  )
  select
    (select pg_catalog.jsonb_build_object(
      'approved', pg_catalog.jsonb_build_object(
        'agentBatch', pg_catalog.count(*) filter (where decision.action = 'approve' and decision.agent_batch),
        'oneByOne', pg_catalog.count(*) filter (where decision.action = 'approve' and not decision.agent_batch)),
      'rejected', pg_catalog.jsonb_build_object(
        'agentBatch', pg_catalog.count(*) filter (where decision.action = 'reject' and decision.agent_batch),
        'oneByOne', pg_catalog.count(*) filter (where decision.action = 'reject' and not decision.agent_batch)))
     from decisions as decision),
    (select pg_catalog.jsonb_build_object(
      'agentBatch', pg_catalog.count(*) filter (
        where decision.action = 'reject' and decision.source_kind = 'custom' and decision.agent_batch),
      'oneByOne', pg_catalog.count(*) filter (
        where decision.action = 'reject' and decision.source_kind = 'custom' and not decision.agent_batch))
     from decisions as decision),
    (select coalesce(pg_catalog.jsonb_agg(reason_row.reason_json
        order by reason_row.total desc, reason_row.code), '[]'::jsonb)
     from (
       select decision.reason_code as code,
         pg_catalog.count(*) as total,
         pg_catalog.jsonb_build_object(
           'code', decision.reason_code,
           'counts', pg_catalog.jsonb_build_object(
             'agentBatch', pg_catalog.count(*) filter (where decision.agent_batch),
             'oneByOne', pg_catalog.count(*) filter (where not decision.agent_batch))) as reason_json
       from cited as decision
       where decision.source_kind = 'standard'
         and decision.reason_code in ('too_senior', 'too_junior', 'wrong_industry',
           'tenure_too_long', 'already_done_exact_role')
       group by decision.reason_code
       order by pg_catalog.count(*) desc, decision.reason_code
       limit 5
     ) as reason_row),
    (select coalesce(pg_catalog.jsonb_agg(reason_row.reason_json
        order by reason_row.total desc, reason_row.item_id), '[]'::jsonb)
     from (
       select decision.item_id,
         pg_catalog.count(*) as total,
         pg_catalog.jsonb_build_object(
           'itemId', decision.item_id,
           'text', pg_catalog.max(decision.item_text),
           'counts', pg_catalog.jsonb_build_object(
             'agentBatch', pg_catalog.count(*) filter (where decision.agent_batch),
             'oneByOne', pg_catalog.count(*) filter (where not decision.agent_batch))) as reason_json
       from cited as decision
       where decision.source_kind = 'brain'
         and decision.item_id is not null
         and pg_catalog.btrim(coalesce(decision.item_text, '')) <> ''
       group by decision.item_id
       order by pg_catalog.count(*) desc, decision.item_id
       limit 10
     ) as reason_row)
  into decided_json, custom_json, standard_json, brain_json;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'brainReasons', brain_json,
    'customCounts', custom_json,
    'decided', decided_json,
    'packId', pack_id,
    'runCount', lineage_run_count,
    'standardReasons', standard_json);
end
$function$;

revoke all privileges on function private.rejection_reasons_v1_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.cpl_rejection_snapshot_v2_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text, jsonb, jsonb)
to provena_web;
revoke all privileges on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)
to provena_web;
revoke all privileges on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, jsonb, text, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, jsonb, text, jsonb, jsonb)
to provena_web;
revoke all privileges on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)
to provena_web;
revoke all privileges on function private.load_agent_sourcing_feedback(uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_sourcing_feedback(uuid, uuid, uuid, uuid, uuid)
to provena_web;

comment on function private.rejection_reasons_v1_valid(jsonb) is
  'PRO-518. Structural check of the p_reasons argument of the 16-argument private.reject_reviewed_candidate: an array, possibly empty, of objects with exactly the keys kind, code, catalogVersion, itemId and versionId, each of the right JSON type. It holds no catalogue or Role Brain meaning and no count limit; the door applies those.';
comment on function private.cpl_rejection_snapshot_v2_valid(jsonb) is
  'PRO-518. Shape of a schemaVersion 2 cpl_rejection snapshot: reasons is an array that is empty exactly when sourceKind is custom, each element a standard or a brain pick, no code or Role Brain item twice, and the first element agrees with sourceKind, sourceCode and sourceItemId. Used by feedback_events_cpl_rejection_v2_shape_check.';
comment on constraint feedback_events_cpl_rejection_v2_shape_check on app.feedback_events is
  'PRO-518. A cpl_rejection event whose snapshot is schemaVersion 2 lists its reasons distinctly, in pick order, with the first agreeing with the top-level source keys. Version 1 snapshots are not constrained.';
comment on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text, jsonb, jsonb) is
  'PRO-518. Rejects one surfaced candidate with any number of distinct reasons in pick order, each a catalogue version 1 standard or an anti-pattern of the current approved Role Brain, and an optional note; with no reason, a non-blank p_reason_text is a custom reason. Writes one schemaVersion 2 cpl_rejection feedback event whose reason_code is the first pick. Refuses reason_required, reason_invalid, reason_stale or reason_too_long, and a malformed p_reasons is invalid_request. Binds the ordered reasons, the note, the decision context and the corrections to the idempotency key; up to one reason it is the request the single-reason signature hashes, so a retry through either replays. The stored sourceText is cut to 2,000 UTF-16 units with a closing ellipsis; reasons[].text and the state event keep the full labels. A refused rejection stores nothing.';
comment on function private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb) is
  'Kept for rolling compatibility with web builds from before PRO-518. Forwards its one reason to the 16-argument door. Removed with the 18- and 19-argument signatures once the web floor has moved past PRO-518.';
comment on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, jsonb, text, jsonb, jsonb) is
  'PRO-518, PRO-527. Switches an approved Candidacy to rejected with any number of distinct reasons, as private.reject_reviewed_candidate takes them: a list of picks in pick order and an optional note, or text alone as a custom reason. Writes the same schemaVersion 2 snapshot, with the stored sourceText cut to 2,000 UTF-16 units, as a new reject review action that supersedes the approval, under the decide doors'' idempotency scope. Refuses everything PRO-527''s door did, including candidate_published once the Candidacy is published or later. Web only.';
comment on function private.switch_reviewed_candidate_to_rejected(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb) is
  'Kept for rolling compatibility with web builds from before PRO-518. Forwards its one reason to the list signature. Removed with the 18-, 19- and 20-argument reject signatures once the web floor has moved past PRO-518.';
comment on function private.load_agent_sourcing_feedback(uuid, uuid, uuid, uuid, uuid) is
  'PRO-588, PRO-527, PRO-518. The decisions the Member made on the search of this agent chat for the Role in its focus and the searches it continued (the lineage of the given run, or of the thread''s newest non-cancelled search run), as counts: packId, runCount, decided {approved, rejected}, standardReasons (at most 5 of the standard codes), brainReasons (at most 10 Role Brain items a rejection cited, with the item''s own text cut to 200 characters) and customCounts. Every count is split into oneByOne and agentBatch (a decision confirmed from an agent proposal, decision context view agent_batch); both count in full. Each decision counts once, in decided and customCounts: a continuation carries earlier rows without a review action of their own, and a decision that a later switch supersedes is not counted, so a switched person counts once by the decision that stands. A rejection that cites several reasons counts each reason once, in standardReasons or brainReasons. Custom wording and notes, person ids and candidacy ids are never returned. Outcomes: loaded, no_search (no thread or no search run yet), run_not_found (a run of another thread, a cancelled run or an import), actor_forbidden (active-Member-pair checked), not_found (not the owner, or a Role other than the one in focus), role_not_found (also an inactive or archived Company), invalid_request. Web only.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure('private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb,text,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure('private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as c
      where c.conrelid = 'app.feedback_events'::pg_catalog.regclass
        and c.conname = 'feedback_events_cpl_rejection_v2_shape_check')
  then
    raise exception 'PRO-518: a rejection door or the version 2 shape check is missing.';
  end if;
  if pg_catalog.pg_get_functiondef(
      'private.load_agent_sourcing_feedback(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure)
    not like '%successor.supersedes_review_action_id = action_row.id%'
    or pg_catalog.pg_get_functiondef(
      'private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb,text,jsonb,jsonb)'::pg_catalog.regprocedure)
    not like '%supersedes_review_action_id%current_action_id%'
  then
    raise exception 'PRO-518: a replaced body lost its PRO-527 supersedes handling.';
  end if;
  if pg_catalog.has_function_privilege('provena_worker',
      'private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb,text,jsonb,jsonb)', 'execute')
    or not pg_catalog.has_function_privilege('provena_web',
      'private.switch_reviewed_candidate_to_rejected(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb,text,jsonb,jsonb)', 'execute')
  then
    raise exception 'PRO-518: the list switch door must execute for the web runtime only.';
  end if;
  if not private.rejection_reasons_v1_valid('[]'::pg_catalog.jsonb)
    or not private.rejection_reasons_v1_valid(
      '[{"kind":"standard","code":"too_senior","catalogVersion":1,"itemId":null,"versionId":null}]'::pg_catalog.jsonb)
    or private.rejection_reasons_v1_valid('{}'::pg_catalog.jsonb)
    or private.rejection_reasons_v1_valid(
      '[{"kind":"standard","code":"too_senior","catalogVersion":1,"itemId":null,"versionId":null,"note":"x"}]'::pg_catalog.jsonb)
    or not private.cpl_rejection_snapshot_v2_valid(
      '{"schemaVersion":2,"sourceKind":"custom","sourceCode":"custom","reasons":[]}'::pg_catalog.jsonb)
    or private.cpl_rejection_snapshot_v2_valid(
      '{"schemaVersion":2,"sourceKind":"standard","sourceCode":"too_senior","reasons":[]}'::pg_catalog.jsonb)
    or private.cpl_rejection_snapshot_v2_valid(
      '{"schemaVersion":2,"sourceKind":"standard","sourceCode":"too_senior","reasons":[{"kind":"standard","code":"too_senior"},{"kind":"standard","code":"too_senior"}]}'::pg_catalog.jsonb)
  then
    raise exception 'PRO-518: the rejection reason validators do not hold.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261118161124', '20261117030958', null);

reset search_path;
reset role;

commit;
