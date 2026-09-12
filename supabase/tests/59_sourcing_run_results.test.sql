-- A5-10 protected Run history and exact 50-row persisted result pages.
-- Synthetic rows only; the reads perform no provider or network operation.
begin;

select no_plan();

grant provena_web to postgres with inherit false,set true;

create function pg_temp.a510_id(n integer)
returns uuid language sql immutable as $function$
  select ('59000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.a510_id(1));
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260909130000'
    and minimum_runtime_revision='20260908022000'
),'A5-10 advances only the web read floor');

select ok(
  pg_catalog.has_function_privilege(
    'provena_web','private.load_sourcing_run_history(uuid,uuid,uuid)','EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'authenticated','private.load_sourcing_run_history(uuid,uuid,uuid)','EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)',
    'EXECUTE'
  ),
  'only the web runtime receives the protected result reads'
);

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(
    caller.role_name,
    'private.sourcing_run_result_evaluation_json(uuid)','EXECUTE'
  )
),'the evaluation composition helper remains internal');

reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a510_id(10),pg_temp.a510_id(1),
  'a510@example.test','A5-10 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values
  (pg_temp.a510_id(20),'A5-10 Company','a510-company','UTC',pg_temp.a510_id(10)),
  (pg_temp.a510_id(21),'A5-10 Other Company','a510-other','UTC',pg_temp.a510_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values
  (pg_temp.a510_id(30),pg_temp.a510_id(20),'A5-10 Role','active','UTC',pg_temp.a510_id(10)),
  (pg_temp.a510_id(31),pg_temp.a510_id(21),'Other Role','active','UTC',pg_temp.a510_id(10));

insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,qualified_count,requested_by_member_id,started_at,completed_at
)
select pg_temp.a510_id(100+n),pg_temp.a510_id(30),n,'crust_search',
  pg_temp.a510_id(500+n),pg_temp.a510_id(600+n),pg_temp.a510_id(700+n),
  100,'completed',case when n=51 then 51 else 0 end,0,0,
  pg_temp.a510_id(10),now()-interval '2 minutes',now()-interval '1 minute'
from pg_catalog.generate_series(1,51) series(n);

insert into app.people(id,full_name)
select pg_temp.a510_id(1000+n),'A5-10 Synthetic Person '||n
from pg_catalog.generate_series(1,51) series(n);
insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope
)
select pg_temp.a510_id(1100+n),pg_temp.a510_id(1000+n),1,
  'A5-10 Synthetic Person '||n,'{}'::jsonb,
  pg_catalog.lpad(n::text,64,'0'),now(),'search'
from pg_catalog.generate_series(1,51) series(n);
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,
  exclusion_reason,review_disposition
)
select pg_temp.a510_id(1200+n),pg_temp.a510_id(151),pg_temp.a510_id(30),
  pg_temp.a510_id(551),pg_temp.a510_id(1000+n),null,
  pg_temp.a510_id(1100+n),n,false,'duplicate','existing_candidacy',
  'not_reviewable'
from pg_catalog.generate_series(1,51) series(n);

reset role;
reset session_replication_role;

set local role provena_web;
select private.load_sourcing_run_history(
  pg_temp.a510_id(10),pg_temp.a510_id(1),pg_temp.a510_id(30)
) as history_result \gset
select private.load_sourcing_run_results_page(
  pg_temp.a510_id(10),pg_temp.a510_id(1),pg_temp.a510_id(30),
  pg_temp.a510_id(151),1,'fit'
) as first_page_result \gset
select private.load_sourcing_run_results_page(
  pg_temp.a510_id(10),pg_temp.a510_id(1),pg_temp.a510_id(30),
  pg_temp.a510_id(151),2,'fit'
) as second_page_result \gset
select private.load_sourcing_run_results_page(
  pg_temp.a510_id(10),pg_temp.a510_id(1),pg_temp.a510_id(31),
  pg_temp.a510_id(151),1,'fit'
) as foreign_result \gset
reset role;

select is((:'history_result'::jsonb)->>'outcome','ready',
  'active Member can read the exact Role history');
select is(pg_catalog.jsonb_array_length(
  :'history_result'::jsonb#>'{history,runs}'
),50,'history is bounded to the newest fifty Runs');
select ok((:'history_result'::jsonb#>>'{history,truncated}')::boolean
  and :'history_result'::jsonb#>>'{history,latestRunId}'=
    pg_temp.a510_id(151)::text,
  'history reports truncation and the exact latest Run');

select is((:'first_page_result'::jsonb#>>'{page,page,totalRows}')::integer,51,
  'complete totals are retained independently of the 50-row page');
select is(pg_catalog.jsonb_array_length(
  :'first_page_result'::jsonb#>'{page,rows}'
),50,'the first result page contains exactly fifty rows');
select is(pg_catalog.jsonb_array_length(
  :'second_page_result'::jsonb#>'{page,rows}'
),1,'the second result page contains the remaining row');
select is(:'first_page_result'::jsonb#>>'{page,rows,0,evaluation,outcome}',
  'not_applicable','excluded rows do not invent scoring evidence');
select ok(not (:'first_page_result'::jsonb)::text ~
  '(email|phone|externalProfileId|professionalNetworkProfileUrl)',
  'the protected SQL projection contains no contact or provider identity key');
select is((:'foreign_result'::jsonb)->>'outcome','not_found',
  'a Run owned by another Role is not substituted or disclosed');

set local role provena_migrator;
update app.members set status='revoked',revoked_at=now()
where id=pg_temp.a510_id(10);
reset role;
set local role provena_web;
select private.load_sourcing_run_history(
  pg_temp.a510_id(10),pg_temp.a510_id(1),pg_temp.a510_id(30)
) as revoked_result \gset
reset role;
select is((:'revoked_result'::jsonb)->>'outcome','forbidden',
  'revoked Member access fails closed');

select * from finish();
rollback;
