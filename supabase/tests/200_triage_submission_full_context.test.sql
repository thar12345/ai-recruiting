-- Synthetic saved profiles only; no provider calls or hosted data.
begin;
select no_plan();
set local role provena_migrator;
create temporary table submission_profile_case(id uuid) on commit drop;
with person as (
  insert into app.people(full_name) values ('Synthetic Candidate') returning id
), snapshot as (
  insert into app.person_profile_snapshots(person_id,profile_schema_version,full_name,current_title,profile_json,content_checksum,observed_at)
  select id,4,'Synthetic Candidate','Growth',pg_catalog.jsonb_build_object(
    'schemaVersion',4,
    'pastEmployment',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'title',case when n=1 then 'Sales Development Representative' when n=2 then 'Senior Sales Development Representative' else 'Earlier role '||n end,
      'employerName','Synthetic Payments Co','startDate',pg_catalog.jsonb_build_object('precision','year','value',(2000+n)::text)) order by n)
      from pg_catalog.generate_series(1,20) n),
    'schools',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('name','Synthetic School '||n,
      'degree','Bachelor of Arts','description',pg_catalog.repeat('x',4000))) from pg_catalog.generate_series(1,10)n)),
    'synthetic-full-context',pg_catalog.transaction_timestamp() from person returning id
) insert into submission_profile_case select id from snapshot;
select is((private.triage_submission_profile_text(id)::jsonb->'savedProfile'),
  (select profile_json from app.person_profile_snapshots where id=submission_profile_case.id),
  'complete saved profile reaches the note without field loss') from submission_profile_case;
select alike(private.triage_submission_profile_text(id),'%Sales Development Representative%',
  'v4 job history survives the projection') from submission_profile_case;
select alike(private.triage_submission_profile_text(id),'%Earlier role 20%',
  'twentieth saved employment entry survives') from submission_profile_case;
select ok(pg_catalog.length(private.triage_submission_profile_text(id)) > 40000,
  'saved education descriptions are not clipped by the old 16000-character projection') from submission_profile_case;
select is(private.triage_submission_context_pinned('profile_snapshot',id,
  pg_catalog.encode(extensions.digest(pg_catalog.convert_to(private.triage_submission_profile_text(id),'UTF8'),'sha256'),'hex')),
  private.triage_submission_profile_text(id),'matching context checksum returns the exact input') from submission_profile_case;
select throws_ok(pg_catalog.format('select private.triage_submission_context_pinned(%L,%L::uuid,%L)',
  'profile_snapshot',id,'wrong'),'23514','submission_context_checksum_mismatch','mismatched context checksum refuses') from submission_profile_case;
select throws_ok('select private.triage_submission_context_pinned(''role_brain_version'',pg_catalog.gen_random_uuid(),''wrong'')',
  '23514','submission_context_checksum_mismatch','missing pinned Brain refuses');
select ok(not pg_catalog.has_function_privilege(runtime,helper,'EXECUTE'),
  runtime||' cannot directly read '||helper)
from pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','anon','authenticated'])runtime
cross join pg_catalog.unnest(array['private.triage_submission_profile_text(uuid)',
  'private.triage_submission_role_brain_text(uuid)','private.triage_submission_context_pinned(text,uuid,text)'])helper;
select ok(exists(select 1 from app.schema_revisions where revision='20261012204221'
  and minimum_runtime_revision='20261012204221'),'strict v2 claim keys raise the runtime floor');
select is((select version_number from app.ai_prompt_versions where capability='triage_submission_note'
  and activated_at is not null and retired_at is null),3,'new requests use prompt v3');
select is((select output_schema_json from app.ai_prompt_versions where capability='triage_submission_note' and version_number=2),
  (select output_schema_json from app.ai_prompt_versions where capability='triage_submission_note' and version_number=1),
  'v2 keeps the structured output schema unchanged');
select * from finish();
rollback;
