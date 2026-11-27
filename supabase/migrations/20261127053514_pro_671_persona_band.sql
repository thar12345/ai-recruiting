begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-671. The persona stage clamps what the persona agent wrote to the seniority band of the Role
-- Brain version the cycle pinned, so a persona never asks for people outside the band the Role aims
-- at. The clamp is code: the worker applies it to the model's answer before the persona is saved.
-- What it needs from the database is the band, and a worker reads it from the same door that admits
-- the attempt, so the pin and the band cannot come from two reads.
--
-- private.begin_autonomous_sourcing_persona_v3 is a new door that wraps the version-2 door. It
-- returns every column the version-2 door returns, unchanged, plus seniority_band_json: the band of
-- the cycle's pinned Role Brain version, or null when that version has none. A cycle opened before the
-- band existed pins a version without one, and a cycle is never refused for it after it has opened, so
-- null is an answer a worker must handle: it clamps nothing. An attempt the version-2 door does not
-- admit is returned as it answered, with a null band. The band is not part of the model's input and
-- the prompt is unchanged.
--
-- Nothing else changes. The persona tables, the stored persona shape and its check are as they were,
-- the version-2 door stays for a deployed worker, and the new door is granted to the worker runtime
-- only, as the version-2 door is.
--
-- Rolling compatibility. The change adds a function and nothing a deployed build reads or writes, so
-- the ledger floor does not move. The new worker build calls the new door and the web build does not,
-- so only the worker minimum moves to this revision.

do $check$
begin
  if pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_persona_v2(uuid,uuid,uuid)') is null then
    raise exception 'The version-2 persona begin door the band door wraps is missing.';
  end if;
  if pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_persona_v3(uuid,uuid,uuid)') is not null then
    raise exception 'The version-3 persona begin door already exists.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.role_brain_versions'::pg_catalog.regclass
      and attribute_row.attname = 'seniority_band_json'
      and not attribute_row.attisdropped) then
    raise exception 'The Role Brain seniority band column is missing.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
      and attribute_row.attname = 'role_brain_version_id'
      and not attribute_row.attisdropped) then
    raise exception 'The cycle''s pinned Role Brain version column is missing.';
  end if;
end
$check$;

create function private.begin_autonomous_sourcing_persona_v3(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_cycle_persona_id uuid
)
returns table (
  outcome text,
  ai_run_id uuid,
  attempt_number integer,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  input_json jsonb,
  target_json jsonb,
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
  select second_row.* into begun
  from private.begin_autonomous_sourcing_persona_v2(
    p_cycle_id, p_claim_token, p_cycle_persona_id) as second_row;

  if begun.outcome is distinct from 'admitted' then
    return query select begun.outcome, begun.ai_run_id, begun.attempt_number,
      begun.prompt_version_id, begun.model, begun.prompt_template,
      begun.output_schema_json, begun.reasoning_effort, begun.input_json,
      begun.target_json, null::jsonb;
    return;
  end if;

  -- The version-2 door holds the cycle, and a Role Brain version never changes after it is
  -- written, so the band read here is the one the pin names.
  select version_row.seniority_band_json into pinned_band
  from app.autonomous_sourcing_cycles as cycle_row
  join app.role_brain_versions as version_row
    on version_row.id = cycle_row.role_brain_version_id
  where cycle_row.id = p_cycle_id;

  return query select begun.outcome, begun.ai_run_id, begun.attempt_number,
    begun.prompt_version_id, begun.model, begun.prompt_template,
    begun.output_schema_json, begun.reasoning_effort, begun.input_json,
    begun.target_json, pinned_band;
end
$function$;

comment on function private.begin_autonomous_sourcing_persona_v3(uuid, uuid, uuid) is
  'PRO-671. Worker only. begin_autonomous_sourcing_persona_v2, plus seniority_band_json: the seniority band of the Role Brain version the cycle pinned, or null when that version has none. An attempt the version-2 door does not admit is returned as it answered, with a null band. The band is for the worker''s clamp of the persona and is not part of the model''s input.';

revoke all privileges on function private.begin_autonomous_sourcing_persona_v3(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.begin_autonomous_sourcing_persona_v3(uuid, uuid, uuid)
to provena_worker;

do $check$
begin
  if exists (
    select 1
    from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.begin_autonomous_sourcing_persona_v3(uuid,uuid,uuid)', 'EXECUTE'))
    or not pg_catalog.has_function_privilege('provena_worker',
      'private.begin_autonomous_sourcing_persona_v3(uuid,uuid,uuid)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_worker',
      'private.begin_autonomous_sourcing_persona_v2(uuid,uuid,uuid)', 'EXECUTE') then
    raise exception 'A persona begin door is callable by the wrong runtime.';
  end if;
end
$check$;

-- Additive: one function, no table, no column, no change to any door a deployed build calls. The
-- ledger floor stays; the worker minimum moves because the new worker build calls the new door.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261127053514', '20261117030958', null);

reset search_path;
reset role;

commit;
