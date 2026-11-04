-- Synthetic identifiers only; the normalizer spy is rolled back with the suite.
begin;
select no_plan();
set local role provena_migrator;
create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('18800000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
insert into app.people(id,full_name) values
  (pg_temp.tid(1),'Synthetic Candidate'),(pg_temp.tid(2),'Synthetic Other Candidate');
insert into app.person_identifiers(id,person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values
  (pg_temp.tid(11),pg_temp.tid(1),'linkedin_url','https://www.linkedin.com/in/synthetic-primary','linkedin.com/in/synthetic-primary',true,now()-interval '2 days',now()-interval '1 day'),
  (pg_temp.tid(12),pg_temp.tid(1),'linkedin_url','https://www.linkedin.com/in/synthetic-recent','linkedin.com/in/synthetic-recent',false,now(),now()),
  (pg_temp.tid(13),pg_temp.tid(1),'linkedin_url','https://invalid.example/in/synthetic-invalid','synthetic-invalid',false,now(),now());
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at)
select pg_temp.tid(2),'linkedin_url','https://www.linkedin.com/in/synthetic-unrelated-'||n,
  'linkedin.com/in/synthetic-unrelated-'||n,now(),now() from pg_catalog.generate_series(1,1000)n;
select is(private.triage_submission_linkedin_url(pg_temp.tid(1)),
  'https://linkedin.com/in/synthetic-primary','primary valid link wins over a newer non-primary link');
update app.person_identifiers set is_primary=false where id=pg_temp.tid(11);
select is(private.triage_submission_linkedin_url(pg_temp.tid(1)),
  'https://linkedin.com/in/synthetic-recent','newest valid link wins when none is primary; invalid host is excluded');
select is(private.triage_submission_linkedin_url(pg_temp.tid(9999)),null::text,'missing Person has no link');
select is(private.triage_submission_linkedin_url(null),null::text,'null Person has no link');

create temporary table normalized_calls(value text) on commit drop;
create or replace function private.normalize_linkedin_url(p_value text)
returns text language plpgsql volatile set search_path='' as $fn$
begin
  insert into normalized_calls(value) values(p_value);
  if p_value like '%unrelated%' then
    raise exception using errcode='P0001',message='unrelated_identifier_normalized';
  end if;
  return pg_catalog.regexp_replace(p_value,'^https://www\.','');
end
$fn$;
select lives_ok(pg_catalog.format('select private.triage_submission_linkedin_url(%L::uuid)',pg_temp.tid(1)),
  'unrelated identifiers are never passed to the normalizer');
select is((select count(*)::integer from normalized_calls),3,
  'each scoped identifier is normalized exactly once, including a rejected link');
select is((select count(distinct value)::integer from normalized_calls),3,
  'normalization is not repeated by filtering or result projection');
select alike(pg_catalog.pg_get_functiondef('private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)'::regprocedure),
  '%triage_submission_linkedin_url(candidacy_row.person_id)%','submission command uses the scoped helper');
select ok(not pg_catalog.has_function_privilege(runtime,'private.triage_submission_linkedin_url(uuid)','EXECUTE'),
  runtime||' cannot read identifiers through the internal helper')
from pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','anon','authenticated','service_role'])runtime;
select ok(not exists(select 1 from pg_catalog.pg_proc p cross join lateral pg_catalog.aclexplode(p.proacl)acl
  where p.oid='private.triage_submission_linkedin_url(uuid)'::regprocedure and acl.grantee=0 and acl.privilege_type='EXECUTE'),
  'helper has no PUBLIC execution');
select ok(prosecdef and provolatile='s' and proconfig=array['search_path=""'],
  'helper is stable with security definer and empty search path')
from pg_catalog.pg_proc where oid='private.triage_submission_linkedin_url(uuid)'::regprocedure;
select ok(exists(select 1 from app.schema_revisions where revision='20261012204026'
  and minimum_runtime_revision='20261012150000'),'compatible command keeps the existing runtime floor');
select * from finish();
rollback;
