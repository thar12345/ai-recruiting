begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-644. A target list build that rejects the agent's answer used to say only
-- `output_invalid`, so the rule that failed could not be found without the model's
-- text, which is never stored. The worker now reads an answer entry by entry, drops
-- the entries that are not usable, and records what became of it as counts and
-- paths: how many entries came in and stayed, how many were dropped for each closed
-- reason, and which rule failed where (`recommended.3.domain`). The detail holds no
-- company name, reason, domain or other model text.
--
-- The proposals door keeps its signature and its answer check: the worker now only
-- sends it entries the code has already normalized, which the door already accepts,
-- so a detail door is added beside it instead of widening that one.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_target_list_builds') is null
    or pg_catalog.to_regprocedure(
      'private.record_autonomous_sourcing_target_list_proposals(uuid,uuid,text,jsonb,text,integer,integer,bigint,text)')
      is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_list_answer_is_valid(jsonb)') is null
  then
    raise exception 'An object the target list answer detail relies on is missing.';
  end if;
end
$check$;

alter table app.autonomous_sourcing_target_list_builds
  add column answer_detail_json jsonb,
  add constraint autonomous_sourcing_target_list_builds_detail_check check (
    answer_detail_json is null or (
      pg_catalog.jsonb_typeof(answer_detail_json) = 'object'
      and ai_run_id is not null
      and pg_catalog.char_length(answer_detail_json::pg_catalog.text) <= 4096));

comment on column app.autonomous_sourcing_target_list_builds.answer_detail_json is
  'PRO-644. What became of the agent''s answer, as counts and paths only: schemaVersion, result (kept or invalid), the invalid reason, the entries received and kept per list, the number dropped for each closed reason, and up to 20 issues, each a code and a path such as recommended.3.domain. Written once by note_autonomous_sourcing_target_list_answer after the call settled. Holds no company name, reason, domain or other model text. Null until then, and for a call that failed before it answered.';

-- True when a detail document has exactly the shape the worker writes: the closed
-- keys, integers in range, and issues that are a short code and a path made of our
-- own list names, indexes and field names.
create function private.autonomous_sourcing_target_list_answer_detail_is_valid(
  p_detail jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  list_counts jsonb;
  count_name text;
  drop_name text;
  issue jsonb;
begin
  if p_detail is null or pg_catalog.jsonb_typeof(p_detail) <> 'object'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_detail)) <> 7
    or not (p_detail ?& array[
      'schemaVersion', 'result', 'reason', 'received', 'kept', 'drops', 'issues'])
    or p_detail -> 'schemaVersion' is distinct from '1'::pg_catalog.jsonb
    or p_detail ->> 'result' is null
    or p_detail ->> 'result' not in ('kept', 'invalid')
    or (p_detail ->> 'result' = 'kept') <> (pg_catalog.jsonb_typeof(p_detail -> 'reason') = 'null')
    or (pg_catalog.jsonb_typeof(p_detail -> 'reason') = 'string'
      and p_detail ->> 'reason' not in ('output_invalid', 'protected_attribute'))
    or pg_catalog.jsonb_typeof(p_detail -> 'reason') not in ('string', 'null')
    or (p_detail ->> 'result' = 'kept' and (
      pg_catalog.jsonb_typeof(p_detail -> 'kept') <> 'object'
      or pg_catalog.jsonb_typeof(p_detail -> 'received') <> 'object'))
  then
    return false;
  end if;

  foreach count_name in array array['received', 'kept'] loop
    list_counts := p_detail -> count_name;
    if pg_catalog.jsonb_typeof(list_counts) = 'null' then
      continue;
    end if;
    if pg_catalog.jsonb_typeof(list_counts) <> 'object'
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(list_counts)) <> 3
      or not (list_counts ?& array[
        'recommended', 'clientAffiliates', 'antiPatternExclusions'])
    then
      return false;
    end if;
    foreach drop_name in array array[
      'recommended', 'clientAffiliates', 'antiPatternExclusions'] loop
      if pg_catalog.jsonb_typeof(list_counts -> drop_name) <> 'number'
        or (list_counts ->> drop_name) !~ '^[0-9]{1,4}$' then
        return false;
      end if;
    end loop;
  end loop;

  if pg_catalog.jsonb_typeof(p_detail -> 'drops') <> 'object'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_detail -> 'drops')) <> 8
    or not ((p_detail -> 'drops') ?& array[
      'anti_pattern_ref_unknown', 'domain_cleared', 'entry_malformed',
      'name_unusable', 'over_limit', 'reason_unusable', 'relation_invalid',
      'repeated_company'])
  then
    return false;
  end if;
  foreach drop_name in array array[
    'anti_pattern_ref_unknown', 'domain_cleared', 'entry_malformed',
    'name_unusable', 'over_limit', 'reason_unusable', 'relation_invalid',
    'repeated_company'] loop
    if pg_catalog.jsonb_typeof(p_detail -> 'drops' -> drop_name) <> 'number'
      or (p_detail -> 'drops' ->> drop_name) !~ '^[0-9]{1,4}$' then
      return false;
    end if;
  end loop;

  if pg_catalog.jsonb_typeof(p_detail -> 'issues') <> 'array'
    or pg_catalog.jsonb_array_length(p_detail -> 'issues') > 20 then
    return false;
  end if;
  for issue in select value from pg_catalog.jsonb_array_elements(p_detail -> 'issues')
  loop
    if pg_catalog.jsonb_typeof(issue) <> 'object'
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(issue)) <> 2
      or not (issue ?& array['code', 'path'])
      or pg_catalog.jsonb_typeof(issue -> 'code') <> 'string'
      or pg_catalog.jsonb_typeof(issue -> 'path') <> 'string'
      or (issue ->> 'code') !~ '^[a-z_]{1,40}$'
      or (issue ->> 'path') !~ '^(\$|[A-Za-z]{1,40}(\.[0-9]{1,4})?(\.[A-Za-z]{1,40})?)$'
    then
      return false;
    end if;
  end loop;
  return true;
end
$function$;

comment on function private.autonomous_sourcing_target_list_answer_detail_is_valid(jsonb) is
  'PRO-644. True when a detail document has exactly the keys the worker writes, counts that are small integers, and issues that are a short code and a path of list names, indexes and field names. A helper for note_autonomous_sourcing_target_list_answer; granted to no runtime role.';

-- Writes what became of the answer of the build's one agent call. It is the call
-- that settled, not the claim, that fences it: the diagnostic is worth writing
-- whichever worker settled the call, and it never changes the build's status, cost,
-- version or any other column. The first write wins.
create function private.note_autonomous_sourcing_target_list_answer(
  p_build_id uuid,
  p_ai_run_id uuid,
  p_detail_json jsonb
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  build_record app.autonomous_sourcing_target_list_builds%rowtype;
  run_status app.work_status;
begin
  if p_build_id is null or p_ai_run_id is null
    or not private.autonomous_sourcing_target_list_answer_detail_is_valid(p_detail_json)
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select build_row.* into build_record
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id
  for update;
  if build_record.id is null or build_record.ai_run_id is distinct from p_ai_run_id then
    return query select 'not_found'::text;
    return;
  end if;

  select run_row.status into run_status
  from app.ai_runs as run_row
  where run_row.id = p_ai_run_id
    and run_row.capability = 'autonomous_sourcing_target_companies';
  if run_status is null then
    return query select 'not_found'::text;
    return;
  end if;
  if run_status in ('pending'::app.work_status, 'processing'::app.work_status) then
    return query select 'invalid_request'::text;
    return;
  end if;

  if build_record.answer_detail_json is not null then
    return query select 'replayed'::text;
    return;
  end if;
  update app.autonomous_sourcing_target_list_builds as build_row set
    answer_detail_json = p_detail_json
  where build_row.id = build_record.id;
  return query select 'recorded'::text;
end
$function$;

comment on function private.note_autonomous_sourcing_target_list_answer(uuid, uuid, jsonb) is
  'PRO-644. Worker only. Writes what became of the agent''s answer, as counts and paths with no model text, once the build''s call has settled, and changes nothing else on the build. The first write wins. Closed outcomes: recorded, replayed, invalid_request, not_found.';

revoke all privileges on function
  private.autonomous_sourcing_target_list_answer_detail_is_valid(jsonb),
  private.note_autonomous_sourcing_target_list_answer(uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.note_autonomous_sourcing_target_list_answer(uuid, uuid, jsonb)
to provena_worker;

do $check$
declare
  runtime_role text;
begin
  if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid
        = 'app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass
        and attribute_row.attname = 'answer_detail_json'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_target_list_builds_detail_check'
        and constraint_row.convalidated)
  then
    raise exception 'The target list answer detail column is incomplete.';
  end if;
  foreach runtime_role in array array[
    'provena_web', 'provena_backup', 'provena_release_operator', 'anon',
    'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public']
  loop
    if pg_catalog.has_function_privilege(runtime_role,
        'private.note_autonomous_sourcing_target_list_answer(uuid,uuid,jsonb)', 'EXECUTE')
      or pg_catalog.has_function_privilege(runtime_role,
        'private.autonomous_sourcing_target_list_answer_detail_is_valid(jsonb)', 'EXECUTE')
    then
      raise exception 'A target list answer detail function is callable by %.', runtime_role;
    end if;
  end loop;
  if not pg_catalog.has_function_privilege('provena_worker',
      'private.note_autonomous_sourcing_target_list_answer(uuid,uuid,jsonb)', 'EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker',
      'private.autonomous_sourcing_target_list_answer_detail_is_valid(jsonb)', 'EXECUTE')
  then
    raise exception 'The target list answer detail grants are wrong.';
  end if;
end
$check$;

-- One new worker door and one helper, and one nullable column no deployed reader
-- selects. A deployed worker never calls the door and a deployed web build never
-- reads the column, so the ledger floor stays; the new worker calls the door, so
-- only its minimum moves to this revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261121160531', '20261117030958', null);

reset search_path;
reset role;

commit;
