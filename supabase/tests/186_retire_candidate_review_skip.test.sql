-- PRO-333 (P4): Skip and the per-candidate review queue and detail reads are
-- gone from the database. Stored skipped rows stay legal history (D4) and are
-- decided through Approve and Reject like pending ones; nothing rewrites them.
-- The fixture uses the real request, claim, persist and completion doors and
-- stores its skipped rows directly, because no command writes them any more.
begin;

select plan(32);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261010000000'
    and revision.minimum_runtime_revision = '20261010000000'
    and revision.release_sha is null),
  'the skip retirement revision pins the runtime floor to itself');

select hasnt_function('private','skip_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'the Skip command is gone');
select hasnt_function('private','load_candidate_review_queue',array['uuid','uuid','uuid','uuid','uuid'],'the five-argument review queue read is gone');
select hasnt_function('private','load_candidate_review_queue',array['uuid','uuid','uuid','uuid','uuid','text','uuid'],'the pass-aware review queue read is gone');
select hasnt_function('private','load_candidate_review_queue_unchecked',array['uuid','uuid','uuid','uuid','uuid','text','uuid'],'the unchecked review queue body is gone');
select hasnt_function('private','load_candidate_review_detail',array['uuid','uuid','uuid','uuid','uuid'],'the review detail read is gone');
select hasnt_function('private','load_candidate_review_detail_unchecked',array['uuid','uuid','uuid','uuid','uuid'],'the unchecked review detail body is gone');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname in ('skip_reviewed_candidate','load_candidate_review_queue',
    'load_candidate_review_queue_unchecked','load_candidate_review_detail','load_candidate_review_detail_unchecked')),
  0,'no overload of a retired function survives under any signature');

select has_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'Approve stays');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_web',array['EXECUTE'],'the web runtime keeps Approve');
select has_function('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'],'Reject stays');
select function_privs_are('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'],'provena_web',array['EXECUTE'],'the web runtime keeps Reject');
select has_function('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'the unfinished-review list read stays');
select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'provena_web',array['EXECUTE'],'the web runtime keeps the unfinished-review list read');
select has_function('private','load_sourcing_run_review_facets',array['uuid','uuid','uuid','uuid','uuid[]','boolean'],'the page-scoped review facets read stays');
select ok((select pg_catalog.pg_get_constraintdef(c.oid) from pg_catalog.pg_constraint as c
  where c.conrelid = 'app.sourcing_run_results'::pg_catalog.regclass
    and c.conname = 'sourcing_run_results_disposition_check') like '%''skipped''%',
  'skipped remains a legal stored review disposition');
select ok(exists (select 1 from pg_catalog.pg_enum as e
  join pg_catalog.pg_type as t on t.oid = e.enumtypid
  join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
  where n.nspname = 'app' and t.typname = 'review_action' and e.enumlabel = 'skip'),
  'the review_action enum keeps its historical skip label');

grant provena_web to postgres with inherit false, set true;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000018601');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','retire-skip@example.test','Retire Skip');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018621','Retire Co','retire-co','UTC','00000000-0000-4000-8000-000000018611');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018631','00000000-0000-4000-8000-000000018621','Retire Role','active','UTC','00000000-0000-4000-8000-000000018611');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000018641','00000000-0000-4000-8000-000000018631');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018651','00000000-0000-4000-8000-000000018641',1,'human_edit',1,'retire-v1','{}','00000000-0000-4000-8000-000000018611');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000018651',latest_approved_version_id='00000000-0000-4000-8000-000000018651'
where id='00000000-0000-4000-8000-000000018641';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000018661','00000000-0000-4000-8000-000000018631');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018671','00000000-0000-4000-8000-000000018661',1,'human_edit','00000000-0000-4000-8000-000000018651',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Retire fixture','00000000-0000-4000-8000-000000018611');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000018671',latest_approved_version_id='00000000-0000-4000-8000-000000018671'
where id='00000000-0000-4000-8000-000000018661';
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601',
  '00000000-0000-4000-8000-000000018631','00000000-0000-4000-8000-000000018671',
  null,300,null,'retire-run',pg_catalog.gen_random_uuid()) \gset retire_
select claim_token from private.claim_sourcing_run(:'retire_job_id'::uuid) \gset retire_claim_
select outcome from private.persist_sourcing_run_chunk(:'retire_job_id'::uuid,:'retire_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','retire-person-'||n,'linkedinUrl','https://www.linkedin.com/in/retire-'||n,
    'firstName','Retire','lastName',n::text,'fullName','Retire '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Retire '||n,
      'linkedinUrl','https://www.linkedin.com/in/retire-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5('retire-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(1,4)n));
select outcome from private.complete_sourcing_run(:'retire_job_id'::uuid,:'retire_claim_claim_token'::uuid,4,4,null);
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'retire_run_id'::uuid)),
  '4:4:0','the fixture is a fully evaluated completed run');
select id r1,candidacy_id c1,profile_snapshot_id p1 from app.sourcing_run_results where sourcing_run_id=:'retire_run_id'::uuid and match_rank=1 \gset
select id r2,candidacy_id c2,profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id=:'retire_run_id'::uuid and match_rank=2 \gset
select id r3,candidacy_id c3,profile_snapshot_id p3 from app.sourcing_run_results where sourcing_run_id=:'retire_run_id'::uuid and match_rank=3 \gset
select id r4,candidacy_id c4,profile_snapshot_id p4 from app.sourcing_run_results where sourcing_run_id=:'retire_run_id'::uuid and match_rank=4 \gset

-- History as the retired command left it: three deferred rows and one
-- attributed Skip action, written directly because nothing writes them now.
update app.sourcing_run_results set review_disposition='skipped',reviewed_at=pg_catalog.now()
where sourcing_run_id=:'retire_run_id'::uuid and match_rank in (1,2,3);
insert into app.review_actions(sourcing_run_result_id,candidacy_id,action,actor_member_id,occurred_at)
values (:'r1'::uuid,:'c1'::uuid,'skip','00000000-0000-4000-8000-000000018611',pg_catalog.now());
select is((select review_disposition||':'||(select pg_catalog.count(*)::text from app.review_actions where sourcing_run_result_id=:'r1'::uuid and action='skip')
  from app.sourcing_run_results where id=:'r1'::uuid),'skipped:1','a historical skipped row and its Skip action are stored without any command');

set local role provena_web;
select throws_ok(
  $$select * from private.skip_reviewed_candidate('00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),0,'pending',pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())$$,
  '42883',null,'the web runtime has no Skip to call');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018671',0,'skipped','00000000-0000-4000-8000-000000018681',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),
  'approved','Approve accepts a stored skipped disposition');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000018671',0,'pending','00000000-0000-4000-8000-000000018682',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),
  'state_conflict','a stored skipped row still fences the exact disposition the caller saw');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
  :'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000018671',0,'skipped','00000000-0000-4000-8000-000000018683',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,'Not the right problem space')),
  'rejected','Reject accepts a stored skipped disposition');
set local role provena_migrator;
select is((select r.review_disposition||':'||c.current_pipeline_state::text||':'||c.lock_version from app.sourcing_run_results r join app.candidacies c on c.id=r.candidacy_id where r.id=:'r1'::uuid),
  'approved:cpl_approved:1','approving a skipped row performs the ordinary surfaced to Ready transition');
select is((select (select pg_catalog.count(*)::text from app.review_actions where sourcing_run_result_id=:'r1'::uuid and action='skip')||':'||
  (select pg_catalog.count(*)::text from app.review_actions where sourcing_run_result_id=:'r1'::uuid and action in ('approve','reject'))),
  '1:1','the historical Skip action coexists with the one terminal decision');
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id=:'c2'::uuid and kind='cpl_rejection'),1,'rejecting a skipped row saves its one reason');

set local role provena_web;
select
  (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null)) -> 0 as run,
  pg_catalog.jsonb_agg(f.row_json order by f.ord) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
  array[:'r1'::uuid,:'r2'::uuid,:'r3'::uuid,:'r4'::uuid],false) with ordinality as f(outcome,run_json,row_json,ord) \gset f_
select is((:'f_run'::jsonb->>'undecidedCount')||':'||(:'f_run'::jsonb->>'approvedCount')||':'||(:'f_run'::jsonb->>'rejectedCount'),
  '2:1:1','the remaining skipped row counts as undecided beside the pending one');
select is((select (row_value->>'reviewable')||':'||(row_value->>'reviewDisposition')||':'||coalesce(row_value->>'unavailableReason','none')||':'||(row_value->'decision'='null'::jsonb)::text
  from pg_catalog.jsonb_array_elements(:'f_rows'::jsonb) row_value where row_value->>'resultId'=:'r3'::text),
  'true:skipped:none:true','a stored skipped row is reviewable, undecided and carries no decision');
select is((select (row_value->>'reviewable')||':'||(row_value->>'reviewDisposition')
  from pg_catalog.jsonb_array_elements(:'f_rows'::jsonb) row_value where row_value->>'resultId'=:'r4'::text),
  'true:pending','a pending row reads exactly as before');
select is((select pg_catalog.array_agg((row_value->>'providerRank')::integer order by (row_value->>'providerRank')::integer)
  from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
    1,25,null,'all','all','all','00000000-0000-4000-8000-000000018661','undecided') as page,
    pg_catalog.jsonb_array_elements(page.rows_json) as row_value),
  array[3,4],'the Decision filter lists the skipped row beside the pending one');
select is((select (row_json->>'pendingCount')||':'||(row_json->>'skippedCount') from private.load_unfinished_candidate_review_runs(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',null,10) where row_json is not null),
  '1:1','the unfinished-review list still counts pending and skipped rows separately');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions r join app.sourcing_run_results rr on rr.id=r.sourcing_run_result_id
  where rr.sourcing_run_id=:'retire_run_id'::uuid and r.action='skip'),1,'nothing in this suite wrote a new Skip action');

select * from finish();
rollback;
