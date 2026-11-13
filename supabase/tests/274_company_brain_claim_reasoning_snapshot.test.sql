begin;
grant provena_worker to postgres with inherit false, set true;
select plan(9);

select ok(exists (
  select 1 from app.schema_revisions
  where revision = '20261113220401'
    and minimum_runtime_revision = '20261101021046'
    and release_sha is null
), 'the claim reasoning settlement retains the runtime floor');
select ok(exists (
  select 1 from pg_catalog.pg_proc
  where oid = 'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)'::pg_catalog.regprocedure
    and proowner = 'provena_migrator'::pg_catalog.regrole
    and prosecdef and proconfig = array['search_path=""']::text[]
), 'the filtered claim retains migrator ownership and its empty search path');
select ok(not exists (
  select 1 from pg_catalog.unnest(array['provena_web', 'provena_backup', 'anon', 'authenticated', 'service_role']) runtime(name)
  where pg_catalog.has_function_privilege(runtime.name,
    'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)', 'EXECUTE')
) and pg_catalog.has_function_privilege('provena_worker',
  'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)', 'EXECUTE'),
  'only workers can claim Company Brain work');

create function pg_temp.rid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid
$$;
insert into auth.users(id) values (pg_temp.rid(274001));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, status)
values (pg_temp.rid(274011), pg_temp.rid(274001), 'claim-reasoning@example.test', 'active');
insert into app.companies(id, name, slug, primary_domain, status, time_zone, created_by_member_id)
values (pg_temp.rid(274021), 'Claim Reasoning Company', 'claim-reasoning-company',
  'claim-reasoning.example.test', 'active', 'UTC', pg_temp.rid(274011));
insert into app.company_brains(id, company_id) values (pg_temp.rid(274031), pg_temp.rid(274021));
insert into app.company_brain_versions(id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id)
values (pg_temp.rid(274041), pg_temp.rid(274031), 1, 'human_edit', 1, pg_catalog.repeat('a', 64),
  '{"what_they_do":true,"stage_and_funding":true,"competitor":true,"talent_source":true,"selling_point":true}'::jsonb,
  pg_temp.rid(274011));
insert into app.company_brain_items(company_brain_version_id, section, display_text, ordinal, stable_key, origin_kind)
select pg_temp.rid(274041), section, 'Historical ' || section, 0, section || ':original', 'legacy_unverified'
from pg_catalog.unnest(array['what_they_do', 'stage_and_funding', 'competitor', 'talent_source', 'selling_point']) as section;
update app.company_brains set current_version_id = pg_temp.rid(274041), lock_version = 1
where id = pg_temp.rid(274031);
create temporary table refresh_request on commit drop as
select * from private.request_company_brain_refresh(pg_temp.rid(274011), pg_temp.rid(274001),
  pg_temp.rid(274021), 1, pg_temp.rid(274041), null, pg_temp.rid(274051), pg_temp.rid(274052));
update app.outbox_events set status = 'succeeded', published_at = pg_catalog.transaction_timestamp()
where id = (select outbox_event_id from refresh_request);
create temporary table claims(slot integer, prompt_version_id uuid, outcome text,
  reasoning_effort text) on commit drop;
grant select, insert on refresh_request, claims to provena_worker;

-- The worker pins whichever prompt is active when its claim reads it. Rotating
-- the prompt from inside the claim reproduces, in one session, a successor that
-- commits while the claim waits: it is newer than the snapshot of the statement
-- that called the claim but visible to every later statement.
create function pg_temp.rotate_company_brain_prompt() returns trigger
language plpgsql as $function$
declare
  previous_id uuid;
begin
  update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
  where capability = 'company_brain_generation' and activated_at is not null
    and retired_at is null
  returning id into previous_id;
  insert into app.ai_prompt_versions (
    id, capability, version_number, provider, model_default, prompt_template,
    output_schema_json, schema_hash, reasoning_effort, activated_at
  ) select '00000000-0000-4000-8000-000000274061'::uuid, capability,
    (select pg_catalog.max(version_number) + 1 from app.ai_prompt_versions
     where capability = 'company_brain_generation'),
    provider, model_default, prompt_template, output_schema_json, schema_hash,
    reasoning_effort, pg_catalog.transaction_timestamp()
  from app.ai_prompt_versions where id = previous_id;
  return new;
end
$function$;
reset role;

set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run(
  (select job_id from refresh_request), (select outbox_event_id from refresh_request),
  'claim-reasoning-run')), 'registered', 'the refresh registers its workflow run');
insert into claims
select 1, claim.prompt_version_id, claim.outcome, claim.reasoning_effort
from private.claim_company_brain_generation((select job_id from refresh_request),
  (select outbox_event_id from refresh_request), pg_temp.rid(274053), 120, 'claim-reasoning-run') as claim;
reset role;
select is((select outcome from claims where slot = 1), 'claimed', 'the first claim succeeds');

set local role provena_migrator;
update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 minute'
where id = (select job_id from refresh_request);
create trigger rotate_company_brain_prompt_during_claim
before update on app.ai_runs for each row
when (old.status = 'processing' and new.status = 'cancelled')
execute function pg_temp.rotate_company_brain_prompt();
reset role;

set local role provena_worker;
insert into claims
select 2, claim.prompt_version_id, claim.outcome, claim.reasoning_effort
from private.claim_company_brain_generation((select job_id from refresh_request),
  (select outbox_event_id from refresh_request), pg_temp.rid(274054), 120, 'claim-reasoning-run') as claim;
reset role;

select is((select outcome from claims where slot = 2), 'claimed',
  'the lapsed lease is reclaimed while the prompt switches');
select is((select prompt_version_id from claims where slot = 2), pg_temp.rid(274061),
  'the reclaim pins the successor prompt');
select is((select prompt_version_id from app.ai_runs
  where job_run_id = (select job_id from refresh_request) and status = 'processing'),
  pg_temp.rid(274061), 'the processing run records the successor prompt');
select is((select reasoning_effort from claims where slot = 2), 'high',
  'the claim returns the successor prompt''s reasoning effort instead of a stale null');

select * from finish();
rollback;
