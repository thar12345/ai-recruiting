-- PRO-434: the unfinished-review list walks the Role's runs newest first and
-- reads a run's results only after the review queue index shows an eligible
-- pending or skipped row. This suite pins what that rewrite must keep: which
-- runs are listed, every count, the entry result, paging, the refusals and the
-- live, fail-closed suppression check. The fixture uses the real request,
-- claim, persist, completion, Approve, Reject and suppression doors; skipped
-- rows, a moved candidacy and a revoked suppression are stored directly
-- because no command writes them. The lineage-tip exclusion is covered by
-- 178_sourcing_run_lineage.test.sql.
begin;

select plan(41);

-- ---------------------------------------------------------------------------
-- Structure and privileges.
-- ---------------------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261014052855'
    and revision.minimum_runtime_revision = '20261013221715'
    and revision.release_sha is null),
  'the bounded unfinished-review read revision keeps the previous runtime floor');

select has_function('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'the unfinished-review list read keeps its signature');
select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'provena_web',array['EXECUTE'],'the web runtime can read the unfinished-review list');
select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'provena_worker',array[]::text[],'the worker runtime cannot read the unfinished-review list');
select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'authenticated',array[]::text[],'the browser role cannot read the unfinished-review list');
select is((select p.provolatile::text from pg_catalog.pg_proc as p
  where p.oid = 'private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)'::pg_catalog.regprocedure),
  's','the unfinished-review list stays a stable read');

-- ---------------------------------------------------------------------------
-- Fixture: one Role with one thread and five completed runs, built in order
-- because only one crust run is active at a time.
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000208001');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001','bounded-208@example.test','Bounded Reviewer');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000208021','Bounded Co','bounded-co','UTC','00000000-0000-4000-8000-000000208011');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000208031','00000000-0000-4000-8000-000000208021','Bounded Role','active','UTC','00000000-0000-4000-8000-000000208011');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000208041','00000000-0000-4000-8000-000000208031');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000208051','00000000-0000-4000-8000-000000208041',1,'human_edit',1,'bounded-v1','{}','00000000-0000-4000-8000-000000208011');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000208051',latest_approved_version_id='00000000-0000-4000-8000-000000208051'
where id='00000000-0000-4000-8000-000000208041';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000208061','00000000-0000-4000-8000-000000208031');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000208071','00000000-0000-4000-8000-000000208061',1,'human_edit','00000000-0000-4000-8000-000000208051',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Bounded fixture','00000000-0000-4000-8000-000000208011');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000208071',latest_approved_version_id='00000000-0000-4000-8000-000000208071'
where id='00000000-0000-4000-8000-000000208061';

-- A chunk of n people whose provider ids and LinkedIn slugs are unique to the
-- prefix, so no two runs share a Person.
create function pg_temp.p434_rows(p_prefix text, p_count integer)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId',p_prefix||'-person-'||n,'linkedinUrl','https://www.linkedin.com/in/'||p_prefix||'-'||n,
    'firstName','Bounded','lastName',n::text,'fullName','Bounded '||p_prefix||' '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Bounded '||p_prefix||' '||n,
      'linkedinUrl','https://www.linkedin.com/in/'||p_prefix||'-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5(p_prefix||'-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
  from pg_catalog.generate_series(1,p_count) as n;
$function$;

-- The read as the web runtime calls it, flattened to
-- outcome:runNumbers newest first:hasMore.
create function pg_temp.p434_page(p_auth uuid, p_role uuid, p_before bigint, p_limit integer)
returns text language sql as $function$
  select pg_catalog.min(t.outcome)||':'||
    coalesce(pg_catalog.string_agg(t.row_json->>'runNumber',',' order by t.ord) filter (where t.row_json is not null),'none')||':'||
    coalesce(pg_catalog.bool_or(t.has_more)::text,'null')
  from private.load_unfinished_candidate_review_runs(
    '00000000-0000-4000-8000-000000208011',p_auth,p_role,p_before,p_limit) with ordinality as t(outcome,row_json,has_more,ord);
$function$;

-- One run's counts and entry as the list reports them, or absent.
create function pg_temp.p434_run(p_run uuid)
returns text language sql as $function$
  select coalesce((select pg_catalog.concat_ws(':',t.row_json->>'pendingCount',t.row_json->>'skippedCount',
      t.row_json->>'approvedCount',t.row_json->>'rejectedCount',t.row_json->>'unavailableCount',
      t.row_json->>'storedCount',t.row_json->>'entryPass',t.row_json->>'entryResultId')
    from private.load_unfinished_candidate_review_runs(
      '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001',
      '00000000-0000-4000-8000-000000208031',null,25) as t
    where t.row_json->>'runId' = p_run::text),'absent');
$function$;

grant execute on function pg_temp.p434_page(uuid,uuid,bigint,integer) to provena_web;
grant execute on function pg_temp.p434_run(uuid) to provena_web;

-- Run A: two people, both decided through the real doors.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001',
  '00000000-0000-4000-8000-000000208031','00000000-0000-4000-8000-000000208071',
  null,300,null,'bounded-run-a',pg_catalog.gen_random_uuid()) \gset a_
select claim_token from private.claim_sourcing_run(:'a_job_id'::uuid) \gset a_claim_
select outcome from private.persist_sourcing_run_chunk(:'a_job_id'::uuid,:'a_claim_claim_token'::uuid,pg_temp.p434_rows('p434a',2)) \gset a_chunk_
select outcome from private.complete_sourcing_run(:'a_job_id'::uuid,:'a_claim_claim_token'::uuid,2,2,null) \gset a_done_
select id a1,candidacy_id ac1,profile_snapshot_id ap1 from app.sourcing_run_results where sourcing_run_id=:'a_run_id'::uuid and match_rank=1 \gset
select id a2,candidacy_id ac2,profile_snapshot_id ap2 from app.sourcing_run_results where sourcing_run_id=:'a_run_id'::uuid and match_rank=2 \gset
set local role provena_web;
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',:'a_run_id'::uuid,
  :'a1'::uuid,:'ac1'::uuid,:'ap1'::uuid,'00000000-0000-4000-8000-000000208071',0,'pending','00000000-0000-4000-8000-000000208081',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb) \gset a_approve_
select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',:'a_run_id'::uuid,
  :'a2'::uuid,:'ac2'::uuid,:'ap2'::uuid,'00000000-0000-4000-8000-000000208071',0,'pending','00000000-0000-4000-8000-000000208082',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,'Not the right problem space') \gset a_reject_
set local role provena_migrator;
select is(:'a_done_outcome'::text||':'||:'a_approve_outcome'::text||':'||:'a_reject_outcome'::text,'completed:approved:rejected',
  'run A completes and both of its candidates are decided by the real commands');

-- Run B: four undecided people, then rank 1 suppressed by Person, rank 2 by
-- LinkedIn identifier only, rank 3 left actionable and rank 4 moved on.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001',
  '00000000-0000-4000-8000-000000208031','00000000-0000-4000-8000-000000208071',
  null,300,null,'bounded-run-b',pg_catalog.gen_random_uuid()) \gset b_
select claim_token from private.claim_sourcing_run(:'b_job_id'::uuid) \gset b_claim_
select outcome from private.persist_sourcing_run_chunk(:'b_job_id'::uuid,:'b_claim_claim_token'::uuid,pg_temp.p434_rows('p434b',4)) \gset b_chunk_
select outcome from private.complete_sourcing_run(:'b_job_id'::uuid,:'b_claim_claim_token'::uuid,4,4,null) \gset b_done_
select id b1,person_id bperson1 from app.sourcing_run_results where sourcing_run_id=:'b_run_id'::uuid and match_rank=1 \gset
select id b2,person_id bperson2 from app.sourcing_run_results where sourcing_run_id=:'b_run_id'::uuid and match_rank=2 \gset
select id b3 from app.sourcing_run_results where sourcing_run_id=:'b_run_id'::uuid and match_rank=3 \gset
select id b4,candidacy_id bc4 from app.sourcing_run_results where sourcing_run_id=:'b_run_id'::uuid and match_rank=4 \gset
select private.normalize_linkedin_url(raw_value) b2_linkedin from app.person_identifiers where person_id=:'bperson2'::uuid and kind='linkedin_url' \gset
select is((select pg_catalog.count(*)::integer from app.sourcing_run_results rr join app.candidacies ca on ca.id=rr.candidacy_id
    where rr.sourcing_run_id=:'b_run_id'::uuid and rr.eligibility='eligible' and rr.review_disposition='pending'
      and ca.current_pipeline_state='surfaced'::app.candidate_pipeline_state),
  4,'run B starts with four eligible, undecided, surfaced results');
insert into app.company_suppressions(id,company_id,person_id,display_name,reason,source_type,created_by_actor_kind) values
  ('00000000-0000-4000-8000-000000208091','00000000-0000-4000-8000-000000208021',:'bperson1'::uuid,'Bounded B1','manual','test','system');
update app.candidacies set current_pipeline_state='published'::app.candidate_pipeline_state where id=:'bc4'::uuid;
set local role provena_web;
select outcome,suppression_id from private.apply_company_suppression(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208021',
  'Bounded B2','manual','manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind','linkedin_url','rawValue','https://www.linkedin.com/in/p434b-2','normalizedValue',:'b2_linkedin'::text)),
  pg_catalog.now(),pg_catalog.gen_random_uuid()) \gset b_suppress_
set local role provena_migrator;
-- The door may attach the single matching Person to the suppression; detach
-- it so only the identifier can match.
update app.company_suppressions set person_id=null where id=:'b_suppress_suppression_id'::uuid;
select is((select (s.person_id is null)::text||':'||(select pg_catalog.count(*)::text from app.company_suppression_identifiers i where i.suppression_id=s.id)
    from app.company_suppressions s where s.id=:'b_suppress_suppression_id'::uuid),
  'true:1','rank 2 is suppressed by its LinkedIn identifier alone');

-- Run C: three undecided people who will all be suppressed by Person.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001',
  '00000000-0000-4000-8000-000000208031','00000000-0000-4000-8000-000000208071',
  null,300,null,'bounded-run-c',pg_catalog.gen_random_uuid()) \gset c_
select claim_token from private.claim_sourcing_run(:'c_job_id'::uuid) \gset c_claim_
select outcome from private.persist_sourcing_run_chunk(:'c_job_id'::uuid,:'c_claim_claim_token'::uuid,pg_temp.p434_rows('p434c',3)) \gset c_chunk_
select outcome from private.complete_sourcing_run(:'c_job_id'::uuid,:'c_claim_claim_token'::uuid,3,3,null) \gset c_done_
insert into app.company_suppressions(id,company_id,person_id,display_name,reason,source_type,created_by_actor_kind)
select ('00000000-0000-4000-8000-00000020830'||rr.match_rank)::uuid,'00000000-0000-4000-8000-000000208021',rr.person_id,'Bounded C'||rr.match_rank,'manual','test','system'
from app.sourcing_run_results rr where rr.sourcing_run_id=:'c_run_id'::uuid;
select id c1 from app.sourcing_run_results where sourcing_run_id=:'c_run_id'::uuid and match_rank=1 \gset
select is((select pg_catalog.count(*)::integer from app.company_suppressions where id::text like '00000000-0000-4000-8000-00000020830%'),
  3,'every result of run C belongs to a suppressed Person');

-- Run D: one skipped row, one approved and one rejected through the real doors.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001',
  '00000000-0000-4000-8000-000000208031','00000000-0000-4000-8000-000000208071',
  null,300,null,'bounded-run-d',pg_catalog.gen_random_uuid()) \gset d_
select claim_token from private.claim_sourcing_run(:'d_job_id'::uuid) \gset d_claim_
select outcome from private.persist_sourcing_run_chunk(:'d_job_id'::uuid,:'d_claim_claim_token'::uuid,pg_temp.p434_rows('p434d',3)) \gset d_chunk_
select outcome from private.complete_sourcing_run(:'d_job_id'::uuid,:'d_claim_claim_token'::uuid,3,3,null) \gset d_done_
select id d1,person_id dperson1 from app.sourcing_run_results where sourcing_run_id=:'d_run_id'::uuid and match_rank=1 \gset
select id d2,candidacy_id dc2,profile_snapshot_id dp2 from app.sourcing_run_results where sourcing_run_id=:'d_run_id'::uuid and match_rank=2 \gset
select id d3,candidacy_id dc3,profile_snapshot_id dp3 from app.sourcing_run_results where sourcing_run_id=:'d_run_id'::uuid and match_rank=3 \gset
update app.sourcing_run_results set review_disposition='skipped',reviewed_at=pg_catalog.now() where id=:'d1'::uuid;
set local role provena_web;
select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',:'d_run_id'::uuid,
  :'d2'::uuid,:'dc2'::uuid,:'dp2'::uuid,'00000000-0000-4000-8000-000000208071',0,'pending','00000000-0000-4000-8000-000000208083',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb) \gset d_approve_
select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',:'d_run_id'::uuid,
  :'d3'::uuid,:'dc3'::uuid,:'dp3'::uuid,'00000000-0000-4000-8000-000000208071',0,'pending','00000000-0000-4000-8000-000000208084',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,'Not the right problem space') \gset d_reject_
set local role provena_migrator;
select is(:'d_done_outcome'::text||':'||:'d_approve_outcome'::text||':'||:'d_reject_outcome'::text,'completed:approved:rejected',
  'run D completes with one approved and one rejected candidate beside its skipped row');

-- Run E: completed with no results at all.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001',
  '00000000-0000-4000-8000-000000208031','00000000-0000-4000-8000-000000208071',
  null,300,null,'bounded-run-e',pg_catalog.gen_random_uuid()) \gset e_
select claim_token from private.claim_sourcing_run(:'e_job_id'::uuid) \gset e_claim_
select outcome from private.complete_sourcing_run(:'e_job_id'::uuid,:'e_claim_claim_token'::uuid,0,0,null) \gset e_done_
select run_number b_no from app.sourcing_runs where id=:'b_run_id'::uuid \gset
select run_number c_no from app.sourcing_runs where id=:'c_run_id'::uuid \gset
select run_number d_no from app.sourcing_runs where id=:'d_run_id'::uuid \gset
select is((select pg_catalog.count(*)::integer from app.sourcing_runs where role_id='00000000-0000-4000-8000-000000208031'
    and status='completed'::app.run_status)||':'||(select pg_catalog.count(*)::integer from app.sourcing_run_results where sourcing_run_id=:'e_run_id'::uuid),
  '5:0','the Role has five completed runs and the last has no results');

-- ---------------------------------------------------------------------------
-- Which runs are listed and what they count, with run C fully suppressed.
-- ---------------------------------------------------------------------------

select pg_catalog.count(*)::text c_audit_before from app.audit_events \gset
select pg_catalog.count(*)::text c_outbox_before from app.outbox_events \gset
select pg_catalog.md5(pg_catalog.string_agg(rr::text,',' order by rr.id)) c_rows_before from app.sourcing_run_results rr \gset

set local role provena_web;
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',null,10),
  'loaded:'||:'d_no'||','||:'b_no'||':false',
  'only the runs with an actionable undecided candidate are listed, newest first');
select is(pg_temp.p434_run(:'a_run_id'::uuid),'absent','a fully decided run is not listed');
select is(pg_temp.p434_run(:'c_run_id'::uuid),'absent','a run whose every undecided candidate is suppressed is not listed');
select is(pg_temp.p434_run(:'e_run_id'::uuid),'absent','a completed run with no results is not listed');
select is(pg_temp.p434_run(:'b_run_id'::uuid),'1:0:0:0:3:4:pending:'||:'b3',
  'run B counts one actionable pending row and three unavailable rows, suppressed by Person, by identifier and by a moved candidacy');
select is(pg_temp.p434_run(:'d_run_id'::uuid),'0:1:1:1:0:3:skipped:'||:'d1',
  'run D is listed for its skipped row and enters the skipped pass');
select is((select pg_catalog.bool_and((select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(t.row_json) as k)
      = array['approvedCount','completedAt','entryPass','entryResultId','pendingCount','rejectedCount','runId','runNumber',
        'skippedCount','storedCount','strategyId','threadNumber','threadTitle','unavailableCount'])
    from private.load_unfinished_candidate_review_runs('00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001',
      '00000000-0000-4000-8000-000000208031',null,10) as t where t.row_json is not null),
  true,'every row carries exactly the keys the repository reader checks');
select is((select pg_catalog.bool_and(t.row_json->>'strategyId' = '00000000-0000-4000-8000-000000208061'
      and (t.row_json->>'threadNumber') ~ '^[0-9]+$')
    from private.load_unfinished_candidate_review_runs('00000000-0000-4000-8000-000000208011','00000000-0000-4000-8000-000000208001',
      '00000000-0000-4000-8000-000000208031',null,10) as t where t.row_json is not null),
  true,'every row names its owning thread');

-- Paging while run C is still suppressed.
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',null,1),
  'loaded:'||:'d_no'||':true','a page of one reports that more runs follow');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',:'d_no'::bigint,1),
  'loaded:'||:'b_no'||':false','the next page skips the unlisted runs and reports the end');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',1,10),
  'loaded:none:false','a page before the first run is empty');

-- ---------------------------------------------------------------------------
-- Refusals.
-- ---------------------------------------------------------------------------

select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',null,26),
  'invalid_request:none:null','a limit above 25 is refused');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',null,0),
  'invalid_request:none:null','a limit below 1 is refused');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',0,10),
  'invalid_request:none:null','a before-run number below 1 is refused');
select is(pg_temp.p434_page(pg_catalog.gen_random_uuid(),'00000000-0000-4000-8000-000000208031',null,10),
  'actor_forbidden:none:null','an auth user that does not belong to the Member is refused');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001',pg_catalog.gen_random_uuid(),null,10),
  'role_not_found:none:null','a Role that does not exist is refused');
select is(pg_temp.p434_page(pg_catalog.gen_random_uuid(),'00000000-0000-4000-8000-000000208031',null,26),
  'invalid_request:none:null','a malformed request is refused before the actor is checked');

-- ---------------------------------------------------------------------------
-- Suppression is read live: revoking it lists run C, suppressing again hides it.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
update app.company_suppressions set is_active=false,revoked_at=pg_catalog.now(),revoked_by_member_id='00000000-0000-4000-8000-000000208011'
where id::text like '00000000-0000-4000-8000-00000020830%';
set local role provena_web;
select is(pg_temp.p434_run(:'c_run_id'::uuid),'3:0:0:0:0:3:pending:'||:'c1',
  'revoking the suppressions lists run C with all three candidates actionable');

select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',null,10),
  'loaded:'||:'d_no'||','||:'c_no'||','||:'b_no'||':false','the revoked suppressions put run C back between D and B');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',null,1),
  'loaded:'||:'d_no'||':true','the first page of one holds the newest run');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',:'d_no'::bigint,1),
  'loaded:'||:'c_no'||':true','the second page of one holds the next run and more follow');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',:'c_no'::bigint,1),
  'loaded:'||:'b_no'||':false','the last page of one holds the oldest listed run and reports the end');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',null,2),
  'loaded:'||:'d_no'||','||:'c_no'||':true','a page of two reports that one more run follows');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',:'c_no'::bigint,2),
  'loaded:'||:'b_no'||':false','the page after it holds the last run');

-- Suppressing the only skipped row of run D removes the run; its decided rows
-- do not keep it listed.
set local role provena_migrator;
insert into app.company_suppressions(id,company_id,person_id,display_name,reason,source_type,created_by_actor_kind) values
  ('00000000-0000-4000-8000-000000208092','00000000-0000-4000-8000-000000208021',:'dperson1'::uuid,'Bounded D1','manual','test','system');
set local role provena_web;
select is(pg_temp.p434_run(:'d_run_id'::uuid),'absent','suppressing the only skipped candidate removes its run');
select is(pg_temp.p434_page('00000000-0000-4000-8000-000000208001','00000000-0000-4000-8000-000000208031',null,10),
  'loaded:'||:'c_no'||','||:'b_no'||':false','the remaining runs keep their order');

-- ---------------------------------------------------------------------------
-- The read writes nothing.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select is((select pg_catalog.count(*)::text from app.audit_events),:'c_audit_before','reading the list wrote no audit event');
select is((select pg_catalog.count(*)::text from app.outbox_events),:'c_outbox_before','reading the list wrote no outbox event');
select is((select pg_catalog.md5(pg_catalog.string_agg(rr::text,',' order by rr.id)) from app.sourcing_run_results rr),:'c_rows_before',
  'reading the list changed no result row');

select * from finish();
rollback;
