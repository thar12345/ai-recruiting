-- Projection work must depend on the selected page, including empty pages.
begin;
select no_plan();
set local track_functions='all';
grant provena_web to postgres with inherit false,set true;
create function pg_temp.opt2_id(n integer)
returns uuid language sql immutable as $function$
  select ('22100000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;
insert into auth.users(id) values(pg_temp.opt2_id(1));
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.opt2_id(10),pg_temp.opt2_id(1),
  'opt2@example.test','OPT-2 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values
  (pg_temp.opt2_id(20),'OPT-2 Company','opt2-company','UTC',pg_temp.opt2_id(10)),
  (pg_temp.opt2_id(21),'OPT-2 Other Company','opt2-other','UTC',pg_temp.opt2_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values
  (pg_temp.opt2_id(30),pg_temp.opt2_id(20),'OPT-2 Role','active','UTC',pg_temp.opt2_id(10)),
  (pg_temp.opt2_id(31),pg_temp.opt2_id(21),'Other Role','active','UTC',pg_temp.opt2_id(10));

insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,qualified_count,requested_by_member_id,started_at,completed_at
)
select pg_temp.opt2_id(100+n),pg_temp.opt2_id(30),n,'crust_search',
  pg_temp.opt2_id(500+n),pg_temp.opt2_id(600+n),pg_temp.opt2_id(700+n),
  100,'completed',case when n=151 then 151 else 0 end,0,0,
  pg_temp.opt2_id(10),now()-interval '2 minutes',now()-interval '1 minute'
from pg_catalog.generate_series(1,151) series(n);

insert into app.people(id,full_name)
select pg_temp.opt2_id(1000+n),'OPT-2 Synthetic Person '||n
from pg_catalog.generate_series(1,151) series(n);
insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope
)
select pg_temp.opt2_id(2000+n),pg_temp.opt2_id(1000+n),1,
  'OPT-2 Synthetic Person '||n,'{}'::jsonb,
  pg_catalog.lpad(n::text,64,'0'),now(),'search'
from pg_catalog.generate_series(1,151) series(n);
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,
  exclusion_reason,review_disposition
)
select pg_temp.opt2_id(3000+n),pg_temp.opt2_id(251),pg_temp.opt2_id(30),
  pg_temp.opt2_id(651),pg_temp.opt2_id(1000+n),null,
  pg_temp.opt2_id(2000+n),n,false,'duplicate','existing_candidacy',
  'not_reviewable'
from pg_catalog.generate_series(1,151) series(n);

reset role;
reset session_replication_role;


select ok((select provolatile='s' and prosecdef and proconfig=array['search_path=""']
  from pg_catalog.pg_proc
  where oid='private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure),
  'the protected reader retains one STABLE snapshot, definer ownership and empty search_path');

create temp table projection_counts as
select funcid,calls from pg_catalog.pg_stat_xact_user_functions where false;
create temp table selected_result(value jsonb);
grant all on table projection_counts,selected_result to provena_web;

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,1,'fit');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'fit page 1 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','fit page 1 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','fit page 1 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'fit page 1 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'fit page 1 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,2,'fit');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'fit page 2 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','fit page 2 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','fit page 2 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'fit page 2 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'fit page 2 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,3,'fit');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'fit page 3 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','fit page 3 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','fit page 3 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'fit page 3 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'fit page 3 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,4,'fit');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  1,'fit page 4 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','fit page 4 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','fit page 4 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  1::bigint,'fit page 4 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  1::bigint,'fit page 4 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,5,'fit');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  0,'fit page 5 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','fit page 5 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','fit page 5 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  0::bigint,'fit page 5 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  0::bigint,'fit page 5 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,1000000,'fit');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  0,'fit page 1000000 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','fit page 1000000 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','fit page 1000000 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  0::bigint,'fit page 1000000 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  0::bigint,'fit page 1000000 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,1,'receptivity');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'receptivity page 1 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','receptivity page 1 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','receptivity page 1 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'receptivity page 1 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'receptivity page 1 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,2,'receptivity');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'receptivity page 2 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','receptivity page 2 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','receptivity page 2 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'receptivity page 2 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'receptivity page 2 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,3,'receptivity');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'receptivity page 3 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','receptivity page 3 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','receptivity page 3 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'receptivity page 3 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'receptivity page 3 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,4,'receptivity');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  1,'receptivity page 4 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','receptivity page 4 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','receptivity page 4 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  1::bigint,'receptivity page 4 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  1::bigint,'receptivity page 4 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,5,'receptivity');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  0,'receptivity page 5 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','receptivity page 5 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','receptivity page 5 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  0::bigint,'receptivity page 5 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  0::bigint,'receptivity page 5 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,1000000,'receptivity');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  0,'receptivity page 1000000 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','receptivity page 1000000 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','receptivity page 1000000 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  0::bigint,'receptivity page 1000000 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  0::bigint,'receptivity page 1000000 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,1,'quadrant');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'quadrant page 1 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','quadrant page 1 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','quadrant page 1 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'quadrant page 1 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'quadrant page 1 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,2,'quadrant');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'quadrant page 2 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','quadrant page 2 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','quadrant page 2 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'quadrant page 2 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'quadrant page 2 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,3,'quadrant');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  50,'quadrant page 3 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','quadrant page 3 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','quadrant page 3 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  50::bigint,'quadrant page 3 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  50::bigint,'quadrant page 3 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,4,'quadrant');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  1,'quadrant page 4 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','quadrant page 4 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','quadrant page 4 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  1::bigint,'quadrant page 4 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  1::bigint,'quadrant page 4 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,5,'quadrant');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  0,'quadrant page 5 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','quadrant page 5 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','quadrant page 5 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  0::bigint,'quadrant page 5 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  0::bigint,'quadrant page 5 composes enrichment details only for selected candidates');

truncate projection_counts,selected_result;
insert into projection_counts select funcid,calls
from pg_catalog.pg_stat_xact_user_functions;
set local role provena_web;
insert into selected_result select private.load_sourcing_run_results_page(
  pg_temp.opt2_id(10),pg_temp.opt2_id(1),pg_temp.opt2_id(30),null,1000000,'quadrant');
reset role;
select is((select pg_catalog.jsonb_array_length(value#>'{page,rows}') from selected_result),
  0,'quadrant page 1000000 has the requested bounded rows');
select is((select value#>>'{page,page,totalRows}' from selected_result),
  '151','quadrant page 1000000 preserves whole-Run totals');
select is((select value#>>'{page,summary,candidateCount}' from selected_result),
  '151','quadrant page 1000000 preserves whole-Run summary');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_evaluation_json(uuid)'::regprocedure),0),
  0::bigint,'quadrant page 1000000 composes evaluation details only for selected candidates');
select is(coalesce((select stats.calls-coalesce(prior.calls,0)
  from pg_catalog.pg_stat_xact_user_functions stats
  left join projection_counts prior using(funcid)
  where stats.funcid='private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure),0),
  0::bigint,'quadrant page 1000000 composes enrichment details only for selected candidates');

select * from finish();
rollback;
