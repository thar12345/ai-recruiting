begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-671. The judge reads where each person sits against the seniority band of the Role Brain version the
-- cycle pinned, and a person below or above it is no. The rule is code: the worker computes a level and a
-- fit for each profile and the verdict rules cap the verdict. What the database holds is the band, which a
-- worker reads from the door that admits the batch so the pin and the band cannot come from two reads, the
-- level and fit it stores on each judgement, a check that no judgement outside the band is anything but no,
-- and a commit-time trigger that no judged row is stored without the fit its pinned version's band calls for.
--
-- app.autonomous_sourcing_judgements gains seniority_level and seniority_fit. seniority_level is the ladder
-- level the person's current title states, or null when the title states none and the work dates decided.
-- seniority_fit is below, within, above or unknown. Both are null on a judgement made before the band
-- existed, on one made under a version with no band, and on an invalid answer. A level always has a fit that
-- places it, so a level is never stored with a null or unknown fit. A trigger, below, holds the other half at
-- commit: a judged row has a fit exactly when the version it was judged under has a band, whichever door wrote it.
--
-- private.autonomous_sourcing_judgement_is_bounded gets a fifth argument, the fit. A fit of below or above
-- requires a final verdict of no, and a null or unknown fit adds nothing to the rules it already held: a no is
-- still allowed with every must-have met. The four-argument function stays, now the same rules with a null
-- fit, for the doors and checks that call it. The table check is replaced by one that passes the fit, so the
-- band's cap holds over what is stored, and no existing row can break it: every row has a null fit.
--
-- private.assert_autonomous_sourcing_judgement_band_fit() is the constraint trigger that holds the rule a check
-- cannot, because it reads another table: a judged row on a Role Brain version with a band has a fit, and one
-- on a version with none has none. It is deferred, so it runs at commit over the row as the transaction leaves
-- it. The new settle door writes a judgement through the old door and then its level and fit, and a deferred
-- check sees both. A deployed persona-band worker still calls the old settle door, which writes no fit, so for
-- a cycle whose pinned version has a band its transaction cannot commit: the settlement is lost, the batch
-- stays claimed until its lease lapses, and the new worker judges it again. It is a constraint trigger on the
-- table rather than a check in one door so that no door, present or later, stores a judgement outside the band
-- unseen, and it holds no session setting a runtime could set.
--
-- Doors, all new, each wrapping the door a deployed build calls, which stays:
--   private.begin_autonomous_sourcing_judgement_batch_v4(...)       worker. The version-3 door plus
--     seniority_band_json, the band of the Role Brain version the cycle pinned, or null when it has none.
--   private.settle_autonomous_sourcing_judgement_batch_v2(...)      worker. The settle door, with seniorityLevel
--     and seniorityFit on every row. The old door writes nulls and keeps working for a deployed worker.
--   private.begin_autonomous_sourcing_judge_replay_batch_v2(...)    worker. The replay's begin door plus the band
--     of the batch's Role Brain version. A replay stores no level and no fit, so its settle door is unchanged:
--     a verdict the band lowers to no is within what that door already allows.
--   private.load_autonomous_sourcing_review_queue_v4(...)           web. The version-3 read, with each card's
--     level, fit and the band of the judgement's own Role Brain version.
--
-- Rolling compatibility. A deployed build calls the old doors and reads and writes nothing new: the new
-- columns are nullable, the replaced check is the old rules plus one that a null fit never meets, and every old
-- door keeps its signature and shape. The one change a deployed build meets is the trigger. The old settle door
-- answers as it did, but for a cycle whose pinned Role Brain version has a band the transaction fails at commit
-- for want of a fit, and writes nothing, so a deployed persona-band worker cannot store an unbanded judgement
-- while it drains: its batch is claimed until the lease lapses and the new worker judges it. A cycle whose
-- version has no band settles through the old door as before. The ledger floor stays, because an old build still
-- starts and still reads. The new worker build calls three new doors and the new web build one, so both
-- minimums move to this revision.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature text;
begin
  foreach function_signature in array array[
    'private.autonomous_sourcing_judgement_is_bounded(jsonb,jsonb,text,text)',
    'private.begin_autonomous_sourcing_judgement_batch_v3(uuid,uuid,uuid)',
    'private.settle_autonomous_sourcing_judgement_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)',
    'private.begin_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_review_queue_v3(uuid,uuid,uuid)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the judge band relies on is missing: %', function_signature;
    end if;
  end loop;
  foreach function_signature in array array[
    'private.autonomous_sourcing_judgement_is_bounded(jsonb,jsonb,text,text,text)',
    'private.assert_autonomous_sourcing_judgement_band_fit()',
    'private.begin_autonomous_sourcing_judgement_batch_v4(uuid,uuid,uuid)',
    'private.settle_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)',
    'private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_review_queue_v4(uuid,uuid,uuid)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is not null then
      raise exception 'A function the judge band adds already exists: %', function_signature;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.role_brain_versions'::pg_catalog.regclass
      and attribute_row.attname = 'seniority_band_json'
      and not attribute_row.attisdropped) then
    raise exception 'The Role Brain seniority band column is missing.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
      and attribute_row.attname in ('seniority_level', 'seniority_fit')
      and not attribute_row.attisdropped) then
    raise exception 'The judgement seniority columns already exist.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
      and constraint_row.conname = 'autonomous_sourcing_judgements_bounded_check'
      and constraint_row.convalidated) then
    raise exception 'The judgement bounded check the judge band replaces is missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The bounded rule with the fit, and the four-argument rule as its null-fit case
-- ---------------------------------------------------------------------------

-- True only for a stored judgement the verdict rules allow: well-formed readings and hits, a final verdict no
-- higher than the model's, no for any not_met reading or any anti-pattern hit, strong only when there is at
-- least one reading and every reading is met, and no for a person whose fit is below or above the band. A
-- null fit is a judgement with no band to read, and unknown is a person neither title nor work dates placed:
-- neither changes the verdict. The table's check calls it, and so does the settle door before it writes.
create function private.autonomous_sourcing_judgement_is_bounded(
  p_readings jsonb,
  p_hits jsonb,
  p_model text,
  p_final text,
  p_fit text
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  reading_count integer;
  met_count integer;
  not_met_count integer;
  hit_count integer;
begin
  if p_readings is null or p_hits is null or p_model is null or p_final is null
    or pg_catalog.jsonb_typeof(p_readings) <> 'array'
    or pg_catalog.jsonb_typeof(p_hits) <> 'array'
    or p_model not in ('strong', 'maybe', 'no')
    or p_final not in ('strong', 'maybe', 'no')
    or (p_fit is not null and p_fit not in ('below', 'within', 'above', 'unknown')) then
    return false;
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_readings) as reading(entry)
    where not coalesce(
      pg_catalog.jsonb_typeof(reading.entry) = 'object'
      and (
        select pg_catalog.array_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
        from pg_catalog.jsonb_object_keys(reading.entry) as entry_key(key)
      ) = array['evidence', 'modelReading', 'reading', 'stableKey']::text[]
      and pg_catalog.jsonb_typeof(reading.entry -> 'stableKey') = 'string'
      and pg_catalog.char_length(reading.entry ->> 'stableKey') between 1 and 200
      and pg_catalog.jsonb_typeof(reading.entry -> 'modelReading') = 'string'
      and (reading.entry ->> 'modelReading') in ('met', 'not_met', 'cant_tell')
      and pg_catalog.jsonb_typeof(reading.entry -> 'reading') = 'string'
      and (reading.entry ->> 'reading') in ('met', 'not_met', 'cant_tell')
      and ((reading.entry ->> 'reading') = (reading.entry ->> 'modelReading')
        or (reading.entry ->> 'reading') = 'cant_tell')
      and pg_catalog.jsonb_typeof(reading.entry -> 'evidence') in ('string', 'null')
      and (pg_catalog.jsonb_typeof(reading.entry -> 'evidence') = 'null'
        or pg_catalog.char_length(reading.entry ->> 'evidence') between 1 and 300)
      and ((reading.entry ->> 'reading') = 'cant_tell'
        or pg_catalog.jsonb_typeof(reading.entry -> 'evidence') = 'string'),
      false)
  ) then
    return false;
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_hits) as hit(entry)
    where not coalesce(
      pg_catalog.jsonb_typeof(hit.entry) = 'object'
      and (
        select pg_catalog.array_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
        from pg_catalog.jsonb_object_keys(hit.entry) as entry_key(key)
      ) = array['evidence', 'stableKey']::text[]
      and pg_catalog.jsonb_typeof(hit.entry -> 'stableKey') = 'string'
      and pg_catalog.char_length(hit.entry ->> 'stableKey') between 1 and 200
      and pg_catalog.jsonb_typeof(hit.entry -> 'evidence') = 'string'
      and pg_catalog.char_length(hit.entry ->> 'evidence') between 1 and 300,
      false)
  ) then
    return false;
  end if;

  select
    pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where reading.entry ->> 'reading' = 'met'))::integer,
    (pg_catalog.count(*) filter (where reading.entry ->> 'reading' = 'not_met'))::integer
  into reading_count, met_count, not_met_count
  from pg_catalog.jsonb_array_elements(p_readings) as reading(entry);
  hit_count := pg_catalog.jsonb_array_length(p_hits);

  if (select pg_catalog.count(distinct reading.entry ->> 'stableKey')
      from pg_catalog.jsonb_array_elements(p_readings) as reading(entry)) <> reading_count
    or (select pg_catalog.count(distinct hit.entry ->> 'stableKey')
      from pg_catalog.jsonb_array_elements(p_hits) as hit(entry)) <> hit_count then
    return false;
  end if;

  -- no < maybe < strong: code may lower the model's verdict and never raises it.
  if (case p_final when 'strong' then 2 when 'maybe' then 1 else 0 end)
    > (case p_model when 'strong' then 2 when 'maybe' then 1 else 0 end) then
    return false;
  end if;
  if (not_met_count > 0 or hit_count > 0) and p_final <> 'no' then
    return false;
  end if;
  if p_final = 'strong' and (reading_count = 0 or met_count <> reading_count) then
    return false;
  end if;
  -- Below and above the band are one rule: the band lowers a verdict to no, on either side.
  if p_fit in ('below', 'above') and p_final <> 'no' then
    return false;
  end if;
  return true;
end
$function$;

-- The rules as they were, for the doors and checks that name four arguments: the same function with no band
-- to read.
create or replace function private.autonomous_sourcing_judgement_is_bounded(
  p_readings jsonb,
  p_hits jsonb,
  p_model text,
  p_final text
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select private.autonomous_sourcing_judgement_is_bounded(
    p_readings, p_hits, p_model, p_final, null::text);
$function$;

-- ---------------------------------------------------------------------------
-- 2. Judgements: the level, the fit and the check that holds the band's cap
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_judgements
  drop constraint autonomous_sourcing_judgements_bounded_check,
  add column seniority_level text,
  add column seniority_fit text,
  add constraint autonomous_sourcing_judgements_seniority_level_check check (
    seniority_level is null or seniority_level in (
      'junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive')),
  add constraint autonomous_sourcing_judgements_seniority_fit_check check (
    seniority_fit is null or seniority_fit in ('below', 'within', 'above', 'unknown')),
  add constraint autonomous_sourcing_judgements_seniority_judged_check check (
    status = 'judged' or (seniority_level is null and seniority_fit is null)),
  add constraint autonomous_sourcing_judgements_seniority_placed_check check (
    seniority_level is null
    or (seniority_fit is not null and seniority_fit in ('below', 'within', 'above'))),
  add constraint autonomous_sourcing_judgements_bounded_check check (
    status <> 'judged' or private.autonomous_sourcing_judgement_is_bounded(
      must_have_readings_json, anti_patterns_json, model_verdict, verdict, seniority_fit));

comment on column app.autonomous_sourcing_judgements.seniority_level is
  'PRO-671. The ladder level the person''s current title stated when the judge read it: junior, mid, senior, lead, manager, director or executive. For a title that spans several levels it is the one of the span nearest the band, so a span the band overlaps stores its first level inside the band, and a span wholly below or above stores its top or bottom level. Staff and principal read as lead. Null when the title stated none and the work dates decided, when the pinned Role Brain version had no band, for a judgement made before the band existed and for an invalid answer. Never set without a fit of below, within or above.';
comment on column app.autonomous_sourcing_judgements.seniority_fit is
  'PRO-671. Where the person sat against the seniority band of the Role Brain version the cycle pinned: below, within, above, or unknown when neither the title nor the work dates placed them. The title decides when it states a level, and the work dates otherwise. Null when that version had no band, for a judgement made before the band existed and for an invalid answer. Below and above require a final verdict of no, which a table check holds with the other verdict rules. A judged row has a fit exactly when its Role Brain version has a band, which a deferred constraint trigger holds at commit.';
comment on column app.autonomous_sourcing_judgements.verdict is
  'PRO-635, PRO-671. The final verdict after code applied the rules: any not_met reading or anti-pattern hit is no, strong needs every must-have met, a person below or above the seniority band is no, and the model''s verdict is never raised. A table check holds the same rules. Null for an invalid judgement.';
comment on function private.autonomous_sourcing_judgement_is_bounded(jsonb, jsonb, text, text, text) is
  'PRO-635, PRO-671. True only for a stored judgement the verdict rules allow, including no for a fit of below or above. A null or unknown fit adds nothing to the rules. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_judgement_is_bounded(jsonb, jsonb, text, text) is
  'PRO-635, PRO-671. The verdict rules with no seniority fit, the five-argument function with a null fit. Helper, granted to no runtime.';

-- A judged row has a seniority fit exactly when the Role Brain version it was judged under has a band: a band
-- with no fit is a judgement the cap never read, and a fit with no band names a band that did not exist. A row
-- with no verdict, an invalid answer, carries neither. The check is deferred so the settle door may write the
-- fit after the old door inserts the row, and it reads the row as it stands at commit, not as the insert left
-- it, so the earlier event of a row the settle door then updated passes. A row deleted since is skipped. Only an
-- insert and an update of the columns it reads queue the check, so the redaction of a rejected profile's
-- evidence, which touches neither, never re-reads an older judgement.
create function private.assert_autonomous_sourcing_judgement_band_fit()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  stored record;
begin
  select judgement_row.status, judgement_row.seniority_fit,
    version_row.seniority_band_json is not null as version_has_band
  into stored
  from app.autonomous_sourcing_judgements as judgement_row
  join app.role_brain_versions as version_row
    on version_row.id = judgement_row.role_brain_version_id
  where judgement_row.id = new.id;

  if found and stored.status = 'judged'
    and (stored.seniority_fit is null) = stored.version_has_band then
    raise exception using
      errcode = 'check_violation',
      constraint = 'autonomous_sourcing_judgements_band_fit_check',
      message = 'A judgement has a seniority fit exactly when its Role Brain version has a band.';
  end if;
  return null;
end
$function$;

create constraint trigger autonomous_sourcing_judgements_band_fit_check
after insert or update of status, seniority_fit, role_brain_version_id
on app.autonomous_sourcing_judgements
deferrable initially deferred
for each row execute function private.assert_autonomous_sourcing_judgement_band_fit();

comment on function private.assert_autonomous_sourcing_judgement_band_fit() is
  'PRO-671. Trigger function of the deferred constraint trigger autonomous_sourcing_judgements_band_fit_check: at commit a judged judgement has a seniority fit exactly when its Role Brain version has a band, whichever door wrote it, so the old settle door cannot commit a judgement for a cycle whose version has a band. Granted to no runtime.';
comment on trigger autonomous_sourcing_judgements_band_fit_check on app.autonomous_sourcing_judgements is
  'PRO-671. Deferred to commit so the settle door can write the fit after the old door inserts the row. A judged row has a fit exactly when its Role Brain version has a band.';

-- ---------------------------------------------------------------------------
-- 3. The begin door for a judgement batch, with the pinned band
-- ---------------------------------------------------------------------------

create function private.begin_autonomous_sourcing_judgement_batch_v4(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_batch_id uuid
)
returns table (
  outcome text,
  batch_claim_token uuid,
  ai_run_id uuid,
  attempt_number integer,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  projection_version integer,
  role_brain_json jsonb,
  rows_json jsonb,
  learnings_version_id uuid,
  learnings_json jsonb,
  examples_json jsonb,
  seniority_band_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  begun record;
  pinned_band jsonb;
begin
  select third_row.* into begun
  from private.begin_autonomous_sourcing_judgement_batch_v3(
    p_cycle_id, p_claim_token, p_batch_id) as third_row;

  if begun.outcome is distinct from 'admitted' then
    return query select begun.outcome, begun.batch_claim_token, begun.ai_run_id,
      begun.attempt_number, begun.prompt_version_id, begun.model, begun.prompt_template,
      begun.output_schema_json, begun.reasoning_effort, begun.projection_version,
      begun.role_brain_json, begun.rows_json, begun.learnings_version_id,
      begun.learnings_json, begun.examples_json, null::jsonb;
    return;
  end if;

  -- A Role Brain version never changes after it is written, so the band read here is the one the pin names.
  select version_row.seniority_band_json into pinned_band
  from app.autonomous_sourcing_cycles as cycle_row
  join app.role_brain_versions as version_row
    on version_row.id = cycle_row.role_brain_version_id
  where cycle_row.id = p_cycle_id;

  return query select begun.outcome, begun.batch_claim_token, begun.ai_run_id,
    begun.attempt_number, begun.prompt_version_id, begun.model, begun.prompt_template,
    begun.output_schema_json, begun.reasoning_effort, begun.projection_version,
    begun.role_brain_json, begun.rows_json, begun.learnings_version_id,
    begun.learnings_json, begun.examples_json, pinned_band;
end
$function$;

comment on function private.begin_autonomous_sourcing_judgement_batch_v4(uuid, uuid, uuid) is
  'PRO-671. Worker only. begin_autonomous_sourcing_judgement_batch_v3, plus seniority_band_json: the seniority band of the Role Brain version the cycle pinned, or null when that version has none. A batch the version-3 door does not admit is returned as it answered, with a null band. The band is for the worker''s verdict rules and is not part of the model''s input.';

-- ---------------------------------------------------------------------------
-- 4. The settle door, with the level and fit of each row
-- ---------------------------------------------------------------------------

-- Settle: the old door's rules over rows that also carry seniorityLevel and seniorityFit. A row is exactly the
-- old door's keys plus those two, and a row with any other shape is invalid_request, as the old door answers.
-- A judged row's level is null or on the ladder, its fit is null or one of the four, a level comes with a
-- fit of below, within or above, and the verdict rules hold with the fit: below and above are no. A fit is
-- null exactly when the cycle's pinned Role Brain version has no band, so a fit always names a band that
-- existed, which the commit-time trigger holds for every door. An invalid row carries neither. Every refusal
-- writes nothing. The rows then go to the old door without the two keys, and when it settles them the level
-- and fit are written onto the judgements it inserted for this AI run, in the same transaction and before the
-- trigger reads them at commit. A replayed settlement writes nothing again. The old door stays and writes
-- nulls, which commit only for a cycle whose pinned version has no band.
create function private.settle_autonomous_sourcing_judgement_batch_v2(
  p_batch_id uuid,
  p_batch_claim_token uuid,
  p_ai_run_id uuid,
  p_outcome text,
  p_rows jsonb,
  p_error_code text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (
  outcome text,
  judged_count integer,
  queued_count integer,
  hidden_count integer,
  invalid_count integer,
  not_judged_count integer,
  batch_status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  row_entry record;
  forwarded_rows jsonb := p_rows;
  batch_found boolean := false;
  pinned_band jsonb;
  row_level text;
  row_fit text;
  settled record;
begin
  if p_outcome = 'answered' and p_rows is not null
    and pg_catalog.jsonb_typeof(p_rows) = 'array' then
    select true, version_row.seniority_band_json into batch_found, pinned_band
    from app.autonomous_sourcing_judgement_batches as batch_row
    join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = batch_row.cycle_id
    join app.role_brain_versions as version_row
      on version_row.id = cycle_row.role_brain_version_id
    where batch_row.id = p_batch_id;
    batch_found := coalesce(batch_found, false);

    for row_entry in
      select entry.value as entry
      from pg_catalog.jsonb_array_elements(p_rows) as entry(value)
    loop
      if pg_catalog.jsonb_typeof(row_entry.entry) <> 'object'
        or not (row_entry.entry ? 'seniorityLevel')
        or not (row_entry.entry ? 'seniorityFit')
        or pg_catalog.jsonb_typeof(row_entry.entry -> 'seniorityLevel') not in ('string', 'null')
        or pg_catalog.jsonb_typeof(row_entry.entry -> 'seniorityFit') not in ('string', 'null')
        or (row_entry.entry ->> 'status') is null
        or (row_entry.entry ->> 'status') not in ('judged', 'invalid')
      then
        return query select 'invalid_request'::text, null::integer, null::integer,
          null::integer, null::integer, null::integer, null::text;
        return;
      end if;
      row_level := row_entry.entry ->> 'seniorityLevel';
      row_fit := row_entry.entry ->> 'seniorityFit';
      if row_entry.entry ->> 'status' = 'invalid' then
        if row_level is not null or row_fit is not null then
          return query select 'invalid_request'::text, null::integer, null::integer,
            null::integer, null::integer, null::integer, null::text;
          return;
        end if;
      elsif (row_level is not null and row_level not in (
          'junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'))
        or (row_fit is not null and row_fit not in ('below', 'within', 'above', 'unknown'))
        or (row_level is not null
          and (row_fit is null or row_fit not in ('below', 'within', 'above')))
        or (batch_found and ((row_fit is null) <> (pinned_band is null)))
        or not private.autonomous_sourcing_judgement_is_bounded(
          row_entry.entry -> 'mustHaveReadings', row_entry.entry -> 'antiPatternHits',
          row_entry.entry ->> 'modelVerdict', row_entry.entry ->> 'verdict', row_fit)
      then
        return query select 'invalid_request'::text, null::integer, null::integer,
          null::integer, null::integer, null::integer, null::text;
        return;
      end if;
    end loop;

    select coalesce(pg_catalog.jsonb_agg(
      row_value.value - 'seniorityLevel' - 'seniorityFit' order by row_value.position),
      '[]'::jsonb)
    into forwarded_rows
    from pg_catalog.jsonb_array_elements(p_rows)
      with ordinality as row_value(value, position);
  end if;

  select old_door.* into settled
  from private.settle_autonomous_sourcing_judgement_batch(
    p_batch_id, p_batch_claim_token, p_ai_run_id, p_outcome, forwarded_rows, p_error_code,
    p_input_token_count, p_output_token_count, p_ai_cost_micro_usd,
    p_ai_cost_calculation_status) as old_door;

  if settled.outcome = 'settled' and p_outcome = 'answered' then
    update app.autonomous_sourcing_judgements as judgement_row set
      seniority_level = sent.seniority_level,
      seniority_fit = sent.seniority_fit
    from (
      select (entry.value ->> 'resultId')::uuid as result_id,
        entry.value ->> 'seniorityLevel' as seniority_level,
        entry.value ->> 'seniorityFit' as seniority_fit
      from pg_catalog.jsonb_array_elements(p_rows) as entry(value)
      where entry.value ->> 'status' = 'judged'
    ) as sent
    where judgement_row.ai_run_id = p_ai_run_id
      and judgement_row.result_id = sent.result_id;
  end if;

  return query select settled.outcome, settled.judged_count, settled.queued_count,
    settled.hidden_count, settled.invalid_count, settled.not_judged_count,
    settled.batch_status;
end
$function$;

comment on function private.settle_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text) is
  'PRO-671. Worker only. settle_autonomous_sourcing_judgement_batch with seniorityLevel and seniorityFit on every row: a judged row carries a level that is null or on the ladder and a fit that is null only when the pinned Role Brain version has no band, below and above are no, and an invalid row carries neither. A refusal writes nothing. The old door stays for a deployed worker and writes nulls, which commit only for a cycle whose pinned version has no band.';

-- ---------------------------------------------------------------------------
-- 5. The replay's begin door, with the band of the batch's Role Brain version
-- ---------------------------------------------------------------------------

create function private.begin_autonomous_sourcing_judge_replay_batch_v2(
  p_replay_id uuid,
  p_claim_token uuid,
  p_batch_id uuid
)
returns table (
  outcome text,
  batch_claim_token uuid,
  ai_run_id uuid,
  attempt_number integer,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  projection_version integer,
  role_brain_json jsonb,
  learnings_version_id uuid,
  learnings_json jsonb,
  examples_json jsonb,
  rows_json jsonb,
  seniority_band_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  begun record;
  pinned_band jsonb;
begin
  select first_row.* into begun
  from private.begin_autonomous_sourcing_judge_replay_batch(
    p_replay_id, p_claim_token, p_batch_id) as first_row;

  if begun.outcome is distinct from 'admitted' then
    return query select begun.outcome, begun.batch_claim_token, begun.ai_run_id,
      begun.attempt_number, begun.prompt_version_id, begun.model, begun.prompt_template,
      begun.output_schema_json, begun.reasoning_effort, begun.projection_version,
      begun.role_brain_json, begun.learnings_version_id, begun.learnings_json,
      begun.examples_json, begun.rows_json, null::jsonb;
    return;
  end if;

  -- The batch is keyed by the Role Brain version the original judgement was given, which never changes.
  select version_row.seniority_band_json into pinned_band
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  join app.role_brain_versions as version_row
    on version_row.id = batch_row.role_brain_version_id
  where batch_row.id = p_batch_id;

  return query select begun.outcome, begun.batch_claim_token, begun.ai_run_id,
    begun.attempt_number, begun.prompt_version_id, begun.model, begun.prompt_template,
    begun.output_schema_json, begun.reasoning_effort, begun.projection_version,
    begun.role_brain_json, begun.learnings_version_id, begun.learnings_json,
    begun.examples_json, begun.rows_json, pinned_band;
end
$function$;

comment on function private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid, uuid, uuid) is
  'PRO-671. Worker only. begin_autonomous_sourcing_judge_replay_batch, plus seniority_band_json: the seniority band of the batch''s Role Brain version, or null when that version has none, so a replay applies the band as the engine''s judge does. A batch the first door does not admit is returned as it answered, with a null band. The band is not part of the model''s input.';

-- ---------------------------------------------------------------------------
-- 6. The review queue read, with each card's level, fit and band
-- ---------------------------------------------------------------------------

-- The version-3 read, with each card gaining seniority: {level, fit, band}, from the judgement the card shows
-- (the latest judged one of the result, as the card is built from). The band is the one of that judgement's own
-- Role Brain version, and is null when the judgement has no fit, which is every judgement made before the band
-- existed and every one made under a version with none.
create function private.load_autonomous_sourcing_review_queue_v4(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, summary_json jsonb, cards_json jsonb, decided_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome, loaded.summary_json,
    case when loaded.cards_json is null then null else coalesce((
      select pg_catalog.jsonb_agg(
        card.value || pg_catalog.jsonb_build_object('seniority',
          pg_catalog.jsonb_build_object(
            'level', latest.seniority_level,
            'fit', latest.seniority_fit,
            'band', case when latest.seniority_fit is null
              then null else latest.seniority_band_json end))
        order by card.position)
      from pg_catalog.jsonb_array_elements(loaded.cards_json)
        with ordinality as card(value, position)
      left join lateral (
        select judgement_row.seniority_level, judgement_row.seniority_fit,
          version_row.seniority_band_json
        from app.autonomous_sourcing_judgements as judgement_row
        join app.role_brain_versions as version_row
          on version_row.id = judgement_row.role_brain_version_id
        where judgement_row.result_id = (card.value ->> 'resultId')::uuid
          and judgement_row.status = 'judged'
        order by judgement_row.created_at desc, judgement_row.id desc
        limit 1
      ) as latest on true
    ), '[]'::jsonb) end,
    loaded.decided_json
  from private.load_autonomous_sourcing_review_queue_v3(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

comment on function private.load_autonomous_sourcing_review_queue_v4(uuid, uuid, uuid) is
  'PRO-671. Web only. load_autonomous_sourcing_review_queue_v3, with each card gaining seniority: the level and fit the judge recorded and the seniority band of the judgement''s own Role Brain version. A judgement with no fit, made before the band existed or under a version with none, has a null level, fit and band, and the card says nothing of level.';

-- ---------------------------------------------------------------------------
-- 7. Grants and the post-check
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_judgement_is_bounded(jsonb, jsonb, text, text, text),
  private.assert_autonomous_sourcing_judgement_band_fit()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function
  private.begin_autonomous_sourcing_judgement_batch_v4(uuid, uuid, uuid),
  private.settle_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text),
  private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid, uuid, uuid),
  private.load_autonomous_sourcing_review_queue_v4(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.begin_autonomous_sourcing_judgement_batch_v4(uuid, uuid, uuid),
  private.settle_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text),
  private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid, uuid, uuid)
to provena_worker;
grant execute on function private.load_autonomous_sourcing_review_queue_v4(uuid, uuid, uuid)
to provena_web;

do $check$
declare
  function_signature text;
  role_name text;
begin
  foreach function_signature in array array[
    'private.autonomous_sourcing_judgement_is_bounded(jsonb,jsonb,text,text,text)',
    'private.autonomous_sourcing_judgement_is_bounded(jsonb,jsonb,text,text)',
    'private.assert_autonomous_sourcing_judgement_band_fit()'
  ] loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(
        role_name, function_signature::pg_catalog.regprocedure, 'EXECUTE') then
        raise exception 'A role can execute a judge band helper: % by %',
          function_signature, role_name;
      end if;
    end loop;
  end loop;
  foreach function_signature in array array[
    'private.begin_autonomous_sourcing_judgement_batch_v4(uuid,uuid,uuid)',
    'private.settle_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)',
    'private.begin_autonomous_sourcing_judge_replay_batch_v2(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_review_queue_v4(uuid,uuid,uuid)'
  ] loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(
        role_name, function_signature::pg_catalog.regprocedure, 'EXECUTE')
        <> (role_name = case
          when function_signature like 'private.load_%' then 'provena_web'
          else 'provena_worker' end) then
        raise exception 'A judge band door is callable by the wrong runtime: % by %',
          function_signature, role_name;
      end if;
    end loop;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
      and constraint_row.conname = 'autonomous_sourcing_judgements_bounded_check'
      and constraint_row.convalidated
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%seniority_fit%')
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
        and constraint_row.conname in (
          'autonomous_sourcing_judgements_seniority_level_check',
          'autonomous_sourcing_judgements_seniority_fit_check',
          'autonomous_sourcing_judgements_seniority_judged_check',
          'autonomous_sourcing_judgements_seniority_placed_check')
        and constraint_row.convalidated) <> 4 then
    raise exception 'A judgement seniority check is missing or not validated.';
  end if;
  -- tgtype bits: 1 row, 2 before, 4 insert, 16 update.
  if not exists (
    select 1 from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
      and trigger_row.tgname = 'autonomous_sourcing_judgements_band_fit_check'
      and trigger_row.tgfoid = 'private.assert_autonomous_sourcing_judgement_band_fit()'::pg_catalog.regprocedure
      and trigger_row.tgconstraint <> 0
      and trigger_row.tgdeferrable
      and trigger_row.tginitdeferred
      and trigger_row.tgenabled = 'O'
      and trigger_row.tgtype & 1 = 1
      and trigger_row.tgtype & 2 = 0
      and trigger_row.tgtype & 4 = 4
      and trigger_row.tgtype & 16 = 16) then
    raise exception 'The judgement band fit trigger is missing or not a deferred row trigger on insert and update.';
  end if;
end
$check$;

-- A deployed build calls the old doors and nothing it reads or writes changes, so the ledger floor stays. The
-- new worker build calls three of the new doors and the new web build one, so both minimums move to this
-- revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261127071815', '20261117030958', null);

reset search_path;
reset role;

commit;
