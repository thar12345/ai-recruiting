-- PRO-503: the unfinished-runs read and the review-facets read resolve the
-- Company's suppressed people once per call instead of looking suppression up
-- for every row and every aggregate. This suite pins that the set still covers
-- everything the per-person lookup covers (a Person suppression, a LinkedIn
-- identifier in another accepted spelling, an email identifier that differs in
-- case and plus-subaddress) and nothing it does not (a revoked suppression,
-- another Company's suppression), that the answer stays live, and that neither
-- door calls the per-person lookup again. The run is also made an exa_search
-- run, which both doors must keep reading. The fixture uses the real request,
-- claim, persist, completion and suppression doors; revocation and the
-- detached Person are stored directly because no command writes them.
begin;

select plan(37);

-- ---------------------------------------------------------------------------
-- Structure, privileges and the guard against per-row lookups.
-- ---------------------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261104210000'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the once-per-call suppression revision keeps the previous runtime floor');

select has_function('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'the unfinished-review list read keeps its signature');
select has_function('private','load_sourcing_run_review_facets',array['uuid','uuid','uuid','uuid','uuid[]','boolean','boolean'],'the review facets read keeps its signature');

select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'provena_web',array['EXECUTE'],'the web runtime can read the unfinished-review list');
select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'provena_worker',array[]::text[],'the worker runtime cannot read the unfinished-review list');
select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'authenticated',array[]::text[],'the browser role cannot read the unfinished-review list');
select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'anon',array[]::text[],'the anonymous role cannot read the unfinished-review list');
select function_privs_are('private','load_sourcing_run_review_facets',array['uuid','uuid','uuid','uuid','uuid[]','boolean','boolean'],'provena_web',array['EXECUTE'],'the web runtime can read review facets');
select function_privs_are('private','load_sourcing_run_review_facets',array['uuid','uuid','uuid','uuid','uuid[]','boolean','boolean'],'provena_worker',array[]::text[],'the worker runtime cannot read review facets');
select function_privs_are('private','load_sourcing_run_review_facets',array['uuid','uuid','uuid','uuid','uuid[]','boolean','boolean'],'authenticated',array[]::text[],'the browser role cannot read review facets');
select function_privs_are('private','load_sourcing_run_review_facets',array['uuid','uuid','uuid','uuid','uuid[]','boolean','boolean'],'anon',array[]::text[],'the anonymous role cannot read review facets');

select is((select p.provolatile::text from pg_catalog.pg_proc as p
  where p.oid = 'private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)'::pg_catalog.regprocedure),
  's','the unfinished-review list stays a stable read');
select is((select p.provolatile::text from pg_catalog.pg_proc as p
  where p.oid = 'private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)'::pg_catalog.regprocedure),
  's','the review facets read stays a stable read');

select ok(pg_catalog.pg_get_functiondef('private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)'::pg_catalog.regprocedure)
    not like '%find_person_suppression%'
  and pg_catalog.pg_get_functiondef('private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)'::pg_catalog.regprocedure)
    like '%= any (suppressed_person_ids)%',
  'the unfinished-review list tests rows against the suppressed set and never calls the per-person lookup');
select ok(pg_catalog.pg_get_functiondef('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)'::pg_catalog.regprocedure)
    not like '%find_person_suppression%'
  and pg_catalog.pg_get_functiondef('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)'::pg_catalog.regprocedure)
    like '%= any (suppressed_person_ids)%',
  'the review facets read tests rows against the suppressed set and never calls the per-person lookup');
select ok(pg_catalog.pg_get_functiondef('private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)'::pg_catalog.regprocedure)
    like '%is_search_run_source(sr.source)%'
  and pg_catalog.pg_get_functiondef('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)'::pg_catalog.regprocedure)
    like '%is_search_run_source(sr.source)%',
  'both reads still accept every search run, Exa included');
select is((select p.procost::integer from pg_catalog.pg_proc as p
  where p.oid = 'private.normalize_linkedin_url(text)'::pg_catalog.regprocedure),
  1000,'the LinkedIn normaliser carries a planner cost above the expression index probe');
select is((select p.procost::integer from pg_catalog.pg_proc as p
  where p.oid = 'private.normalize_email(text)'::pg_catalog.regprocedure),
  1000,'the email normaliser carries a planner cost above the expression index probe');

-- ---------------------------------------------------------------------------
-- Fixture: one Role in one Company, a second Company for cross-Company rows.
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000026301');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301','once-263@example.test','Once Reviewer');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000026321','Once Co','once-co-263','UTC','00000000-0000-4000-8000-000000026311'),
  ('00000000-0000-4000-8000-000000026322','Other Once Co','other-once-co-263','UTC','00000000-0000-4000-8000-000000026311');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000026331','00000000-0000-4000-8000-000000026321','Once Role','active','UTC','00000000-0000-4000-8000-000000026311');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000026341','00000000-0000-4000-8000-000000026331');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000026351','00000000-0000-4000-8000-000000026341',1,'human_edit',1,'once-v1','{}','00000000-0000-4000-8000-000000026311');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000026351',latest_approved_version_id='00000000-0000-4000-8000-000000026351'
where id='00000000-0000-4000-8000-000000026341';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000026361','00000000-0000-4000-8000-000000026331');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000026371','00000000-0000-4000-8000-000000026361',1,'human_edit','00000000-0000-4000-8000-000000026351',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Once fixture','00000000-0000-4000-8000-000000026311');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000026371',latest_approved_version_id='00000000-0000-4000-8000-000000026371'
where id='00000000-0000-4000-8000-000000026361';

create function pg_temp.p503_rows(p_prefix text, p_count integer)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId',p_prefix||'-person-'||n,'linkedinUrl','https://www.linkedin.com/in/'||p_prefix||'-'||n,
    'firstName','Once','lastName',n::text,'fullName','Once '||p_prefix||' '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Once '||p_prefix||' '||n,
      'linkedinUrl','https://www.linkedin.com/in/'||p_prefix||'-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5(p_prefix||'-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
  from pg_catalog.generate_series(1,p_count) as n;
$function$;

-- One run's counts and entry as the list reports them, or absent.
create function pg_temp.p503_run(p_run uuid)
returns text language sql as $function$
  select coalesce((select pg_catalog.concat_ws(':',t.row_json->>'pendingCount',t.row_json->>'skippedCount',
      t.row_json->>'approvedCount',t.row_json->>'rejectedCount',t.row_json->>'unavailableCount',
      t.row_json->>'storedCount',t.row_json->>'entryPass',t.row_json->>'entryResultId')
    from private.load_unfinished_candidate_review_runs(
      '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301',
      '00000000-0000-4000-8000-000000026331',null,25) as t
    where t.row_json->>'runId' = p_run::text),'absent');
$function$;

-- The run figures of the facets read: undecided:unavailable.
create function pg_temp.p503_facets_run(p_run uuid, p_ids uuid[])
returns text language sql as $function$
  select coalesce((select t.run_json->>'undecidedCount'||':'||(t.run_json->>'unavailableCount')
    from private.load_sourcing_run_review_facets(
      '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301',
      '00000000-0000-4000-8000-000000026331',p_run,p_ids,false,false) as t
    where t.run_json is not null),'absent');
$function$;

-- Every row of the facets read in rank order: reviewable and its reason.
create function pg_temp.p503_facets_rows(p_run uuid, p_ids uuid[])
returns text language sql as $function$
  select coalesce(pg_catalog.string_agg((t.row_json->>'reviewable')||'/'||coalesce(t.row_json->>'unavailableReason','-'),
    ',' order by t.ord),'none')
  from private.load_sourcing_run_review_facets(
    '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301',
    '00000000-0000-4000-8000-000000026331',p_run,p_ids,false,false) with ordinality as t(outcome,run_json,row_json,ord)
  where t.row_json is not null;
$function$;

create function pg_temp.p503_page(p_before bigint, p_limit integer)
returns text language sql as $function$
  select pg_catalog.min(t.outcome)||':'||
    coalesce(pg_catalog.string_agg(t.row_json->>'runNumber',',' order by t.ord) filter (where t.row_json is not null),'none')||':'||
    coalesce(pg_catalog.bool_or(t.has_more)::text,'null')
  from private.load_unfinished_candidate_review_runs(
    '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301',
    '00000000-0000-4000-8000-000000026331',p_before,p_limit) with ordinality as t(outcome,row_json,has_more,ord);
$function$;

grant execute on function pg_temp.p503_run(uuid) to provena_web;
grant execute on function pg_temp.p503_facets_run(uuid,uuid[]) to provena_web;
grant execute on function pg_temp.p503_facets_rows(uuid,uuid[]) to provena_web;
grant execute on function pg_temp.p503_page(bigint,integer) to provena_web;

-- Run X: nine undecided people.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301',
  '00000000-0000-4000-8000-000000026331','00000000-0000-4000-8000-000000026371',
  null,300,null,'once-run-x',pg_catalog.gen_random_uuid()) \gset x_
select claim_token from private.claim_sourcing_run(:'x_job_id'::uuid) \gset x_claim_
select outcome from private.persist_sourcing_run_chunk(:'x_job_id'::uuid,:'x_claim_claim_token'::uuid,pg_temp.p503_rows('p503x',9)) \gset x_chunk_
select outcome from private.complete_sourcing_run(:'x_job_id'::uuid,:'x_claim_claim_token'::uuid,9,9,null) \gset x_done_
-- Both reads must keep listing an Exa search run.
update app.sourcing_runs set source='exa_search'::app.run_source,cost_cap_micro_usd=100000,query_variant_cap=1
where id=:'x_run_id'::uuid;
select run_number x_no from app.sourcing_runs where id=:'x_run_id'::uuid \gset
select pg_catalog.array_agg(id order by match_rank) x_ids from app.sourcing_run_results where sourcing_run_id=:'x_run_id'::uuid \gset
select id x1,person_id xperson1 from app.sourcing_run_results where sourcing_run_id=:'x_run_id'::uuid and match_rank=1 \gset
select person_id xperson5 from app.sourcing_run_results where sourcing_run_id=:'x_run_id'::uuid and match_rank=5 \gset
select person_id xperson6 from app.sourcing_run_results where sourcing_run_id=:'x_run_id'::uuid and match_rank=6 \gset
select person_id xperson4 from app.sourcing_run_results where sourcing_run_id=:'x_run_id'::uuid and match_rank=4 \gset
select is(:'x_done_outcome'::text||':'||(select pg_catalog.count(*)::text from app.sourcing_run_results rr join app.candidacies ca on ca.id=rr.candidacy_id
    where rr.sourcing_run_id=:'x_run_id'::uuid and rr.eligibility='eligible' and rr.review_disposition='pending'
      and ca.current_pipeline_state='surfaced'::app.candidate_pipeline_state)||':'||(select r.source::text from app.sourcing_runs r where r.id=:'x_run_id'::uuid),
  'completed:9:exa_search','run X is a completed Exa run of nine eligible, undecided, surfaced results');

-- Normal forms of the spellings the suppressions will use. A null here would
-- mean the fixture spelling is not an accepted one.
select private.normalize_linkedin_url('http://linkedin.com/in/P503X-2/?x=1') x2_linkedin \gset
select private.normalize_linkedin_url('https://www.linkedin.com/mwlite/in/p503x-3#frag') x3_linkedin \gset
select private.normalize_linkedin_url('https://www.linkedin.com/in/p503x-7') x7_linkedin \gset
select private.normalize_linkedin_url('HTTPS://LinkedIn.com/in/p503x-8/') x8_linkedin \gset
select private.normalize_email('p503.four@example.test') x4_email \gset
select is(:'x2_linkedin'||'|'||:'x3_linkedin'||'|'||:'x8_linkedin'||'|'||:'x4_email',
  'linkedin.com/in/p503x-2|linkedin.com/in/p503x-3|linkedin.com/in/p503x-8|p503.four@example.test',
  'the fixture spellings normalise to the stored people''s forms');

-- Rank 4's stored email differs from the suppressed form in case and plus-subaddress.
insert into app.contact_methods(person_id,kind,classification,value,normalized_value,verification_status,first_seen_at,last_seen_at) values
  (:'xperson4'::uuid,'email','personal','P503.Four+Tag@Example.TEST','p503.four@example.test','unverified',pg_catalog.now(),pg_catalog.now());

-- Rank 1: suppressed by Person. Rank 5: a Person suppression that is revoked
-- below. Rank 6: a Person suppression in another Company.
insert into app.company_suppressions(id,company_id,person_id,display_name,reason,source_type,created_by_actor_kind) values
  ('00000000-0000-4000-8000-000000026391','00000000-0000-4000-8000-000000026321',:'xperson1'::uuid,'Once X1','manual','test','system'),
  ('00000000-0000-4000-8000-000000026392','00000000-0000-4000-8000-000000026321',:'xperson5'::uuid,'Once X5','manual','test','system'),
  ('00000000-0000-4000-8000-000000026393','00000000-0000-4000-8000-000000026322',:'xperson6'::uuid,'Once X6','manual','test','system');
update app.company_suppressions set is_active=false,revoked_at=pg_catalog.now(),revoked_by_member_id='00000000-0000-4000-8000-000000026311'
where id='00000000-0000-4000-8000-000000026392';

set local role provena_web;
-- Rank 2: LinkedIn identifier only, in another accepted spelling.
select outcome,suppression_id from private.apply_company_suppression(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301','00000000-0000-4000-8000-000000026321',
  'Once X2','manual','manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind','linkedin_url','rawValue','http://linkedin.com/in/P503X-2/?x=1','normalizedValue',:'x2_linkedin'::text)),
  pg_catalog.now(),pg_catalog.gen_random_uuid()) \gset s2_
-- Rank 3: LinkedIn identifier only, through the mobile-web path and a fragment.
select outcome,suppression_id from private.apply_company_suppression(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301','00000000-0000-4000-8000-000000026321',
  'Once X3','manual','manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind','linkedin_url','rawValue','https://www.linkedin.com/mwlite/in/p503x-3#frag','normalizedValue',:'x3_linkedin'::text)),
  pg_catalog.now(),pg_catalog.gen_random_uuid()) \gset s3_
-- Rank 4: email identifier only.
select outcome,suppression_id from private.apply_company_suppression(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301','00000000-0000-4000-8000-000000026321',
  'Once X4','manual','manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind','email','rawValue','p503.four@example.test','normalizedValue',:'x4_email'::text)),
  pg_catalog.now(),pg_catalog.gen_random_uuid()) \gset s4_
-- Rank 7: LinkedIn identifier suppressed in another Company only.
select outcome,suppression_id from private.apply_company_suppression(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301','00000000-0000-4000-8000-000000026322',
  'Once X7','manual','manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind','linkedin_url','rawValue','https://www.linkedin.com/in/p503x-7','normalizedValue',:'x7_linkedin'::text)),
  pg_catalog.now(),pg_catalog.gen_random_uuid()) \gset s7_
-- Rank 8: LinkedIn identifier suppression that is revoked below.
select outcome,suppression_id from private.apply_company_suppression(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301','00000000-0000-4000-8000-000000026321',
  'Once X8','manual','manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind','linkedin_url','rawValue','HTTPS://LinkedIn.com/in/p503x-8/','normalizedValue',:'x8_linkedin'::text)),
  pg_catalog.now(),pg_catalog.gen_random_uuid()) \gset s8_
set local role provena_migrator;
-- The door may attach the matching Person to a suppression; detach it so only
-- the identifier can match. Revoke rank 8's suppression.
update app.company_suppressions set person_id=null
where id in (:'s2_suppression_id'::uuid,:'s3_suppression_id'::uuid,:'s4_suppression_id'::uuid);
update app.company_suppressions set person_id=null,is_active=false,revoked_at=pg_catalog.now(),revoked_by_member_id='00000000-0000-4000-8000-000000026311'
where id=:'s8_suppression_id'::uuid;
select is(:'s2_outcome'||':'||:'s3_outcome'||':'||:'s4_outcome'||':'||:'s7_outcome'||':'||:'s8_outcome','created:created:created:created:created',
  'the identifier suppressions are written by the real door');
select is((select pg_catalog.count(*)::text||':'||pg_catalog.count(*) filter (where s.person_id is null)::text
    from app.company_suppressions s
    where s.company_id='00000000-0000-4000-8000-000000026321' and s.is_active),
  '4:3','four active suppressions: one by Person and three by identifier alone');

-- Run Y: two undecided people, both suppressed by identifier alone.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301',
  '00000000-0000-4000-8000-000000026331','00000000-0000-4000-8000-000000026371',
  null,300,null,'once-run-y',pg_catalog.gen_random_uuid()) \gset y_
select claim_token from private.claim_sourcing_run(:'y_job_id'::uuid) \gset y_claim_
select outcome from private.persist_sourcing_run_chunk(:'y_job_id'::uuid,:'y_claim_claim_token'::uuid,pg_temp.p503_rows('p503y',2)) \gset y_chunk_
select outcome from private.complete_sourcing_run(:'y_job_id'::uuid,:'y_claim_claim_token'::uuid,2,2,null) \gset y_done_
select run_number y_no from app.sourcing_runs where id=:'y_run_id'::uuid \gset
select person_id yperson1 from app.sourcing_run_results where sourcing_run_id=:'y_run_id'::uuid and match_rank=1 \gset
select id y1 from app.sourcing_run_results where sourcing_run_id=:'y_run_id'::uuid and match_rank=1 \gset
select private.normalize_linkedin_url('https://linkedin.com/in/P503Y-2?utm=1') y2_linkedin \gset
select private.normalize_email('p503.yone@example.test') y1_email \gset
insert into app.contact_methods(person_id,kind,classification,value,normalized_value,verification_status,first_seen_at,last_seen_at) values
  (:'yperson1'::uuid,'email','personal','P503.YOne+Tag@Example.TEST','p503.yone@example.test','unverified',pg_catalog.now(),pg_catalog.now());
set local role provena_web;
select outcome,suppression_id from private.apply_company_suppression(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301','00000000-0000-4000-8000-000000026321',
  'Once Y1','manual','manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind','email','rawValue','p503.yone@example.test','normalizedValue',:'y1_email'::text)),
  pg_catalog.now(),pg_catalog.gen_random_uuid()) \gset sy1_
select outcome,suppression_id from private.apply_company_suppression(
  '00000000-0000-4000-8000-000000026311','00000000-0000-4000-8000-000000026301','00000000-0000-4000-8000-000000026321',
  'Once Y2','manual','manual',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind','linkedin_url','rawValue','https://linkedin.com/in/P503Y-2?utm=1','normalizedValue',:'y2_linkedin'::text)),
  pg_catalog.now(),pg_catalog.gen_random_uuid()) \gset sy2_
set local role provena_migrator;
update app.company_suppressions set person_id=null
where id in (:'sy1_suppression_id'::uuid,:'sy2_suppression_id'::uuid);
select is(:'y_done_outcome'::text||':'||:'sy1_outcome'||':'||:'sy2_outcome','completed:created:created',
  'run Y completes and both of its people are suppressed by identifier alone');

select pg_catalog.count(*)::text c_audit_before from app.audit_events \gset
select pg_catalog.count(*)::text c_outbox_before from app.outbox_events \gset
select pg_catalog.md5(pg_catalog.string_agg(rr::text,',' order by rr.id)) c_rows_before from app.sourcing_run_results rr \gset

-- ---------------------------------------------------------------------------
-- Unfinished-runs read: ranks 1 to 4 are unavailable, ranks 5 to 9 pending.
-- ---------------------------------------------------------------------------

set local role provena_web;
select is(pg_temp.p503_run(:'x_run_id'::uuid),'5:0:0:0:4:9:pending:'||((:'x_ids'::uuid[])[5])::text,
  'run X counts five actionable rows and four unavailable ones, suppressed by Person, two LinkedIn spellings and an email, and its entry skips them');
select is(pg_temp.p503_run(:'y_run_id'::uuid),'absent','a run whose every undecided candidate is suppressed by identifier is not listed');
select is(pg_temp.p503_page(null,10),'loaded:'||:'x_no'||':false','only run X is listed');

-- ---------------------------------------------------------------------------
-- Facets read: the run figures agree and each row says why or that it is open.
-- ---------------------------------------------------------------------------

select is(pg_temp.p503_facets_run(:'x_run_id'::uuid,:'x_ids'::uuid[]),'5:4','the facets run figures agree with the list for run X');
select is(pg_temp.p503_facets_rows(:'x_run_id'::uuid,:'x_ids'::uuid[]),
  'false/suppressed,false/suppressed,false/suppressed,false/suppressed,true/-,true/-,true/-,true/-,true/-',
  'ranks 1 to 4 read as suppressed; a revoked, another-Company and untouched row stay reviewable');

-- ---------------------------------------------------------------------------
-- Suppression is read live: revoking a suppression makes the person actionable.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
update app.company_suppressions set is_active=false,revoked_at=pg_catalog.now(),revoked_by_member_id='00000000-0000-4000-8000-000000026311'
where id='00000000-0000-4000-8000-000000026391';
update app.company_suppressions set is_active=false,revoked_at=pg_catalog.now(),revoked_by_member_id='00000000-0000-4000-8000-000000026311'
where id=:'s4_suppression_id'::uuid;
update app.company_suppressions set is_active=false,revoked_at=pg_catalog.now(),revoked_by_member_id='00000000-0000-4000-8000-000000026311'
where id=:'sy1_suppression_id'::uuid;
set local role provena_web;
select is(pg_temp.p503_run(:'x_run_id'::uuid),'7:0:0:0:2:9:pending:'||:'x1',
  'revoking the Person and email suppressions makes ranks 1 and 4 actionable and the entry moves to rank 1');
select is(pg_temp.p503_facets_rows(:'x_run_id'::uuid,:'x_ids'::uuid[]),
  'true/-,false/suppressed,false/suppressed,true/-,true/-,true/-,true/-,true/-,true/-',
  'the facets rows follow the revocation at once');
select is(pg_temp.p503_facets_run(:'x_run_id'::uuid,:'x_ids'::uuid[]),'7:2','the facets run figures follow the revocation');
select is(pg_temp.p503_run(:'y_run_id'::uuid),'1:0:0:0:1:2:pending:'||:'y1',
  'revoking run Y''s email suppression lists the run with that person actionable and the LinkedIn-suppressed one unavailable');
select is(pg_temp.p503_page(null,10),'loaded:'||:'y_no'||','||:'x_no'||':false','both runs are listed once a suppression is revoked, newest first');

-- Suppressing again hides the person again.
set local role provena_migrator;
update app.company_suppressions set is_active=true,revoked_at=null,revoked_by_member_id=null
where id='00000000-0000-4000-8000-000000026391';
set local role provena_web;
select is(pg_temp.p503_run(:'x_run_id'::uuid),'6:0:0:0:3:9:pending:'||((:'x_ids'::uuid[])[4])::text,
  'reinstating the Person suppression hides rank 1 again while rank 4 stays actionable');

-- ---------------------------------------------------------------------------
-- The reads write nothing.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select is((select pg_catalog.count(*)::text from app.audit_events),:'c_audit_before','reading wrote no audit event');
select is((select pg_catalog.count(*)::text from app.outbox_events),:'c_outbox_before','reading wrote no outbox event');
select is((select pg_catalog.md5(pg_catalog.string_agg(rr::text,',' order by rr.id)) from app.sourcing_run_results rr),:'c_rows_before',
  'reading changed no result row');

select * from finish();
rollback;
