-- PRO-347: per-criterion verdict corrections stored with a decision.
-- app.criterion_verdict_corrections holds one immutable row per judged criterion
-- a Member disagreed with when approving or rejecting a candidate. The 17-argument
-- approve door and the 20-argument reject door take them as p_criterion_corrections
-- and write them in the decision's own transaction; the 16-, 13-, 12-, 19- and
-- 18-argument signatures remain as wrappers that store none. The review facets
-- gain a 7-argument overload that returns each row's judged criteria with the
-- stored correction. The fixture uses the real request, claim, persist,
-- judgement-settle and finalize doors.
begin;

select plan(160);

\set k2 '{"schemaVersion":2,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321,"firstReasonCode":"strong_trajectory","dialogOpenMs":4210}'

select ok((exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012150500'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null)), 'the corrections revision keeps the runtime floor of its predecessor');
select has_table('app', 'criterion_verdict_corrections', 'the corrections table exists');
select columns_are('app', 'criterion_verdict_corrections', array['id','criterion_evaluation_id','candidate_evaluation_id',
  'strategy_criterion_id','strategy_version_id','review_action_id','actor_member_id','judge_outcome','human_verdict','note',
  'occurred_at','recorded_at'], 'the corrections table has exactly its twelve columns');
select is((select pg_catalog.array_agg(attribute.attname::text order by attribute.attnum)
  from pg_catalog.pg_attribute as attribute
  where attribute.attrelid = 'app.criterion_verdict_corrections'::pg_catalog.regclass
    and attribute.attnum > 0 and not attribute.attisdropped and attribute.attnotnull), array['id','criterion_evaluation_id','candidate_evaluation_id','strategy_criterion_id','strategy_version_id','review_action_id','actor_member_id','judge_outcome','human_verdict','occurred_at','recorded_at'], 'every column but the note is required');
select ok(((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.criterion_verdict_corrections'::pg_catalog.regclass)), 'row-level security is enabled on the corrections table');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'), ('anon'), ('service_role')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.criterion_verdict_corrections'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)), 0, 'no runtime role holds a privilege on the corrections table');
select ok((pg_catalog.has_table_privilege('provena_backup', 'app.criterion_verdict_corrections', 'select')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.criterion_verdict_corrections', 'insert')), 'the backup role can read the corrections table and nothing else');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.criterion_verdict_corrections'::pg_catalog.regclass), array['backup_select','criterion_verdict_corrections_dataset_reader_select'], 'only the backup and dataset reader read policies exist on the corrections table');
select is((select pg_catalog.array_agg(c.conname::text order by c.conname::text)
  from pg_catalog.pg_constraint as c
  where c.conname in ('criterion_evaluations_id_candidate_evaluation_key', 'review_actions_id_actor_key')
    and c.contype = 'u'), array['criterion_evaluations_id_candidate_evaluation_key','review_actions_id_actor_key'], 'the two composite foreign key targets exist');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as t
  where t.tgrelid = 'app.criterion_verdict_corrections'::pg_catalog.regclass
    and t.tgname = 'criterion_verdict_corrections_immutable' and not t.tgisinternal
    and t.tgtype & 1 = 1 and t.tgtype & 2 = 2 and t.tgtype & 8 = 8 and t.tgtype & 16 = 16), 1, 'an immutability trigger fires before every update and delete');
select is((select pg_catalog.array_agg(c.conname::text order by c.conname::text)
  from pg_catalog.pg_constraint as c
  where c.conrelid = 'app.criterion_verdict_corrections'::pg_catalog.regclass and c.contype = 'f'), array['criterion_verdict_corrections_actor_member_id_fkey','criterion_verdict_corrections_candidate_evaluation_id_fkey','criterion_verdict_corrections_criterion_evaluation_id_fkey','criterion_verdict_corrections_review_action_id_fkey','criterion_verdict_corrections_strategy_criterion_id_fkey','criterion_verdict_corrections_strategy_version_id_fkey'], 'the corrections table references its evaluation, criterion, version, decision and actor');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as c
  where c.conrelid = 'app.criterion_verdict_corrections'::pg_catalog.regclass and c.contype = 'f'
    and c.confdeltype <> 'r'), 0, 'every correction foreign key restricts deletes');
select has_function('private', 'approve_reviewed_candidate', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'], 'the 17-argument approve exists');
select has_function('private', 'approve_reviewed_candidate', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text'], 'the 16-argument approve exists');
select has_function('private', 'approve_reviewed_candidate', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb'], 'the 13-argument approve exists');
select has_function('private', 'approve_reviewed_candidate', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'], 'the 12-argument approve exists');
select has_function('private', 'reject_reviewed_candidate', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb','jsonb'], 'the 20-argument reject exists');
select has_function('private', 'reject_reviewed_candidate', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text','jsonb'], 'the 19-argument reject exists');
select has_function('private', 'reject_reviewed_candidate', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'], 'the 18-argument reject exists');
select has_function('private', 'load_sourcing_run_review_facets', array['uuid','uuid','uuid','uuid','uuid[]','boolean','boolean'], 'the 7-argument review facets exist');
select has_function('private', 'load_sourcing_run_review_facets', array['uuid','uuid','uuid','uuid','uuid[]','boolean'], 'the 6-argument review facets exist');
select has_function('private', 'approve_reviewed_candidate_unchecked', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','boolean','jsonb'], 'the 18-argument approval body exists');
select has_function('private', 'approve_reviewed_candidate_guarded', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','boolean','jsonb'], 'the 18-argument approval guard exists');
select hasnt_function('private', 'approve_reviewed_candidate_unchecked', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','boolean'], 'the 17-argument approval body is gone');
select hasnt_function('private', 'approve_reviewed_candidate_guarded', array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','boolean'], 'the 17-argument approval guard is gone');
select is((select pg_catalog.count(*)::integer
  from (values ('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)'),('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text)'),('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)'),('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)'),('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)'),('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb)'),('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)'),('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)'),('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean)')) as f(signature)
  where pg_catalog.has_function_privilege('provena_web', f.signature, 'EXECUTE')), 9, 'the web runtime can call every decision and facets signature');
select is((select pg_catalog.count(*)::integer
  from (values ('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)'),('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text)'),('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb)'),('private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)'),('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb,jsonb)'),('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text,jsonb)'),('private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)'),('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)'),('private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean)')) as f(signature),
    (values ('provena_worker'),('provena_backup'),('authenticated'),('anon'),('service_role')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')), 0, 'no other application role can call a decision or facets signature');
select is((select pg_catalog.count(*)::integer
  from (values ('private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean,jsonb)'),('private.approve_reviewed_candidate_guarded(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,boolean,jsonb)'),('private.criterion_corrections_v1_valid(jsonb)'),('private.review_criterion_corrections_request_part(jsonb)')) as f(signature),
    (values ('provena_web'),('provena_worker'),('provena_backup'),('authenticated'),('anon'),('service_role')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')), 0, 'no application role can call a body, a guard or a corrections helper');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname in ('criterion_corrections_v1_valid', 'review_criterion_corrections_request_part',
      'approve_reviewed_candidate_guarded', 'approve_reviewed_candidate_unchecked')
    and (p.proacl is null or exists (select 1 from pg_catalog.aclexplode(p.proacl) as a where a.grantee = 0))), 0, 'no corrections helper is executable by PUBLIC');
set local role provena_migrator;
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":null}]'::jsonb)), true, 'one correction with no note is valid');
select is((private.criterion_corrections_v1_valid('[]'::jsonb)), true, 'no corrections is valid');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"partly","note":"Only adjacent work."},{"criterionEvaluationId":"00000000-0000-4000-8000-000000019282","humanVerdict":"met","note":null}]'::jsonb)), true, 'two corrections, one with a note, are valid');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not_enough_evidence","note":null}]'::jsonb)), true, 'an upper-case criterion id is valid');
select is((private.criterion_corrections_v1_valid(null)), false, 'null is not a list of corrections');
select is((private.criterion_corrections_v1_valid('{}'::jsonb)), false, 'an object is not a list of corrections');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"maybe","note":null}]'::jsonb)), false, 'a verdict outside the judge vocabulary is refused');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":null},{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"met","note":null}]'::jsonb)), false, 'the same criterion twice is refused');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":null},{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"met","note":null}]'::jsonb)), false, 'the same criterion twice in another letter case is refused');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"not-a-uuid","humanVerdict":"not","note":null}]'::jsonb)), false, 'a criterion id that is not a uuid is refused');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not"}]'::jsonb)), false, 'a correction without a note key is refused');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":null,"agrees":false}]'::jsonb)), false, 'a correction with an extra key is refused');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":""}]'::jsonb)), false, 'an empty note is refused');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":"   "}]'::jsonb)), false, 'a blank note is refused');
select is((private.criterion_corrections_v1_valid('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":5}]'::jsonb)), false, 'a note that is not text is refused');
select is((private.criterion_corrections_v1_valid(jsonb_build_array(jsonb_build_object('criterionEvaluationId','00000000-0000-4000-8000-000000019281','humanVerdict','not','note',pg_catalog.repeat('x',2001))))), false, 'a note over 2000 characters is refused');
select is((private.criterion_corrections_v1_valid(jsonb_build_array(jsonb_build_object('criterionEvaluationId','00000000-0000-4000-8000-000000019281','humanVerdict','not','note',pg_catalog.repeat('x',2000))))), true, 'a note of exactly 2000 characters is valid');
select is((private.criterion_corrections_v1_valid('[1]'::jsonb)), false, 'an element that is not an object is refused');
select is((private.criterion_corrections_v1_valid((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('criterionEvaluationId', pg_catalog.format('00000000-0000-4000-8000-%s', pg_catalog.lpad(series.i::text, 12, '0')), 'humanVerdict', 'not', 'note', null))
  from pg_catalog.generate_series(1, 12) as series(i)))), true, 'twelve corrections are valid');
select is((private.criterion_corrections_v1_valid((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('criterionEvaluationId', pg_catalog.format('00000000-0000-4000-8000-%s', pg_catalog.lpad(series.i::text, 12, '0')), 'humanVerdict', 'not', 'note', null))
  from pg_catalog.generate_series(1, 13) as series(i)))), false, 'thirteen corrections are refused');
select is((private.review_criterion_corrections_request_part(null)), '{}'::jsonb, 'no corrections add nothing to the request hash');
select is((private.review_criterion_corrections_request_part('[]'::jsonb)), '{}'::jsonb, 'an empty list adds nothing to the request hash');
select is((private.review_criterion_corrections_request_part('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":null}]'::jsonb) = private.review_criterion_corrections_request_part('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":"x"}]'::jsonb)), false, 'the request part binds the note');
select is((private.review_criterion_corrections_request_part('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":null},{"criterionEvaluationId":"00000000-0000-4000-8000-000000019282","humanVerdict":"met","note":null}]'::jsonb) = private.review_criterion_corrections_request_part('[{"criterionEvaluationId":"00000000-0000-4000-8000-000000019282","humanVerdict":"met","note":null},{"criterionEvaluationId":"00000000-0000-4000-8000-000000019281","humanVerdict":"not","note":null}]'::jsonb)), false, 'the request part binds the order');

reset role;
grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000019201');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', 'corrections-fixture@example.test', 'Corrections Fixture');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000019221', 'Corrections Fixture Co', 'corrections-fixture-co', 'America/New_York', '00000000-0000-4000-8000-000000019211');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000019231', '00000000-0000-4000-8000-000000019221', 'Corrections Role', 'active'::app.role_status, 'America/New_York', '00000000-0000-4000-8000-000000019211');
insert into app.role_brains (id, role_id) values ('00000000-0000-4000-8000-000000019241', '00000000-0000-4000-8000-000000019231');
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000019251', '00000000-0000-4000-8000-000000019241', 1, 'human_edit'::app.brain_version_source, 1, 'corrections-fixture-checksum', '{}'::jsonb, '00000000-0000-4000-8000-000000019211');
update app.role_brains set current_version_id = '00000000-0000-4000-8000-000000019251', latest_approved_version_id = '00000000-0000-4000-8000-000000019251'
where id = '00000000-0000-4000-8000-000000019241';
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values ('00000000-0000-4000-8000-000000019261', '00000000-0000-4000-8000-000000019231', '00000000-0000-4000-8000-000000019271', '00000000-0000-4000-8000-000000019271');

insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
values ('00000000-0000-4000-8000-000000019271', '00000000-0000-4000-8000-000000019261', 1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000019251',
  ('{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],"requirements":[{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}')::jsonb,
  'Employer Acme plus payments infra judgement', 'One judgement preference', 'Synthetic PRO-347 fixture.', '00000000-0000-4000-8000-000000019211');


select outcome, run_id, job_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', '00000000-0000-4000-8000-000000019271', (select lock_version from app.strategies where id = '00000000-0000-4000-8000-000000019261'), 100, null, 'r-corrections-a', pg_catalog.gen_random_uuid(), 50, 3500
) \gset a_request_
select is((:'a_request_outcome'::text), 'created', 'a run on strategy version 1 is requested');
select claim_token, run_id, page_id from private.claim_sourcing_run_page(:'a_request_job_id'::uuid, 1) \gset a_claim_
select outcome from private.mark_sourcing_run_page_dispatched(:'a_request_job_id'::uuid, :'a_claim_claim_token'::uuid, :'a_claim_page_id'::uuid) \gset a_dispatch_
select outcome, persisted_count from private.persist_sourcing_run_chunk(:'a_request_job_id'::uuid, :'a_claim_claim_token'::uuid, $rows$[{"providerRank":1,"providerPersonId":"a-1","linkedinUrl":null,"firstName":"Pat","lastName":"One","fullName":"Pat One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat One"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":2,"providerPersonId":"a-2","linkedinUrl":null,"firstName":"Pat","lastName":"Two","fullName":"Pat Two","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Two"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":2,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":3,"providerPersonId":"a-3","linkedinUrl":null,"firstName":"Pat","lastName":"Three","fullName":"Pat Three","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Three"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":3,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":4,"providerPersonId":"a-4","linkedinUrl":null,"firstName":"Pat","lastName":"Four","fullName":"Pat Four","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Four"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":4,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":5,"providerPersonId":"a-5","linkedinUrl":null,"firstName":"Pat","lastName":"Five","fullName":"Pat Five","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Five"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":5,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":6,"providerPersonId":"a-6","linkedinUrl":null,"firstName":"Pat","lastName":"Six","fullName":"Pat Six","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Six"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":6,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":7,"providerPersonId":"a-7","linkedinUrl":null,"firstName":"Pat","lastName":"Seven","fullName":"Pat Seven","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Seven"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":7,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}}]$rows$::jsonb) \gset a_chunk_
select outcome from private.settle_sourcing_run_page(:'a_request_job_id'::uuid, :'a_claim_claim_token'::uuid, :'a_claim_page_id'::uuid, 'persisted', 100, 1500, 'cursor-1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":7},{"id":"payments-infra","passedCount":0}]'::jsonb) \gset a_settle_page_
select outcome, stop_reason, claim_token from private.claim_sourcing_run_page(:'a_request_job_id'::uuid, 2) \gset a_stop_
select outcome, run_id from private.complete_sourcing_run(:'a_request_job_id'::uuid, :'a_stop_claim_token'::uuid, 0, 0, null, :'a_stop_stop_reason'::text) \gset a_completed_
select id as evaluation_job_id from app.job_runs where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'a_completed_run_id'::uuid \gset a_eval_
select outcome from private.begin_sourcing_run_evaluation(:'a_eval_evaluation_job_id'::uuid) \gset a_begin_
select outcome, ai_run_id, claim_token, criteria_json from private.begin_sourcing_judgement_batch(:'a_eval_evaluation_job_id'::uuid, 0) \gset a_batch_
select criterion.value ->> 'strategyCriterionId' as requirement_id from pg_catalog.jsonb_array_elements(:'a_batch_criteria_json'::jsonb) criterion(value) where criterion.value ->> 'role' = 'requirement' \gset a_crit_
select criterion.value ->> 'strategyCriterionId' as preference_id from pg_catalog.jsonb_array_elements(:'a_batch_criteria_json'::jsonb) criterion(value) where criterion.value ->> 'role' = 'preference' \gset a_crit_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 1 \gset a1_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 2 \gset a2_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 3 \gset a3_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 4 \gset a4_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 5 \gset a5_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 6 \gset a6_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 7 \gset a7_


select outcome, scored_count from private.settle_sourcing_judgement_batch(
  :'a_eval_evaluation_job_id'::uuid, 0, :'a_batch_ai_run_id'::uuid, :'a_batch_claim_token'::uuid,
  ('[' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a1_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"unknown","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a2_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a3_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a4_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a5_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a6_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a7_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ']')::jsonb,
  '{"expectedCount":7,"validCount":7,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 900, 400, 0) \gset a_settle_
select outcome from private.finalize_sourcing_run_evaluation(:'a_eval_evaluation_job_id'::uuid) \gset a_finalize_

select is((:'a_settle_outcome'::text || ':' || :'a_settle_scored_count'::integer), 'settled:7', 'the judge verdicts for run A settle, one admitted row each');
select is((:'a_finalize_outcome'::text), 'completed', 'run A completes');
select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a1_id'::uuid \gset a1_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a2_id'::uuid \gset a2_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a3_id'::uuid \gset a3_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a4_id'::uuid \gset a4_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a5_id'::uuid \gset a5_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a6_id'::uuid \gset a6_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a7_id'::uuid \gset a7_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a1_id'::uuid \gset a1_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a2_id'::uuid \gset a2_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a3_id'::uuid \gset a3_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a4_id'::uuid \gset a4_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a5_id'::uuid \gset a5_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a6_id'::uuid \gset a6_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a7_id'::uuid \gset a7_ce_

select is((select pg_catalog.count(*)::integer from app.criterion_evaluations ce
  join app.candidate_evaluations ev on ev.id = ce.candidate_evaluation_id
  where ev.sourcing_run_result_id in (select id from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid)), 14, 'every admitted row of run A has a judged requirement and a judged preference');
insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
values ('00000000-0000-4000-8000-000000019272', '00000000-0000-4000-8000-000000019261', 2, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000019251',
  ('{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],"requirements":[{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}')::jsonb,
  'Employer Acme plus payments infra judgement', 'One judgement preference', 'Synthetic PRO-347 fixture.', '00000000-0000-4000-8000-000000019211');

-- The first run's page spaced the next Crust admission; clear it, as 176 and 178 do.
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
update app.strategies set current_version_id = '00000000-0000-4000-8000-000000019272', latest_approved_version_id = '00000000-0000-4000-8000-000000019272' where id = '00000000-0000-4000-8000-000000019261';


select outcome, run_id, job_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', '00000000-0000-4000-8000-000000019272', (select lock_version from app.strategies where id = '00000000-0000-4000-8000-000000019261'), 100, null, 'r-corrections-b', pg_catalog.gen_random_uuid(), 50, 3500
) \gset b_request_
select is((:'b_request_outcome'::text), 'created', 'a run on strategy version 2 is requested');
select claim_token, run_id, page_id from private.claim_sourcing_run_page(:'b_request_job_id'::uuid, 1) \gset b_claim_
select outcome from private.mark_sourcing_run_page_dispatched(:'b_request_job_id'::uuid, :'b_claim_claim_token'::uuid, :'b_claim_page_id'::uuid) \gset b_dispatch_
select outcome, persisted_count from private.persist_sourcing_run_chunk(:'b_request_job_id'::uuid, :'b_claim_claim_token'::uuid, $rows$[{"providerRank":1,"providerPersonId":"b-1","linkedinUrl":null,"firstName":"Quinn","lastName":"One","fullName":"Quinn One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Quinn One"},"contentChecksum":"b111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}}]$rows$::jsonb) \gset b_chunk_
select outcome from private.settle_sourcing_run_page(:'b_request_job_id'::uuid, :'b_claim_claim_token'::uuid, :'b_claim_page_id'::uuid, 'persisted', 100, 1500, 'cursor-1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":1},{"id":"payments-infra","passedCount":0}]'::jsonb) \gset b_settle_page_
select outcome, stop_reason, claim_token from private.claim_sourcing_run_page(:'b_request_job_id'::uuid, 2) \gset b_stop_
select outcome, run_id from private.complete_sourcing_run(:'b_request_job_id'::uuid, :'b_stop_claim_token'::uuid, 0, 0, null, :'b_stop_stop_reason'::text) \gset b_completed_
select id as evaluation_job_id from app.job_runs where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'b_completed_run_id'::uuid \gset b_eval_
select outcome from private.begin_sourcing_run_evaluation(:'b_eval_evaluation_job_id'::uuid) \gset b_begin_
select outcome, ai_run_id, claim_token, criteria_json from private.begin_sourcing_judgement_batch(:'b_eval_evaluation_job_id'::uuid, 0) \gset b_batch_
select criterion.value ->> 'strategyCriterionId' as requirement_id from pg_catalog.jsonb_array_elements(:'b_batch_criteria_json'::jsonb) criterion(value) where criterion.value ->> 'role' = 'requirement' \gset b_crit_
select criterion.value ->> 'strategyCriterionId' as preference_id from pg_catalog.jsonb_array_elements(:'b_batch_criteria_json'::jsonb) criterion(value) where criterion.value ->> 'role' = 'preference' \gset b_crit_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'b_completed_run_id'::uuid and provider_rank = 1 \gset b1_


select outcome, scored_count from private.settle_sourcing_judgement_batch(
  :'b_eval_evaluation_job_id'::uuid, 0, :'b_batch_ai_run_id'::uuid, :'b_batch_claim_token'::uuid,
  ('[' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'b1_id', :'b_crit_requirement_id', :'b_crit_preference_id') || ']')::jsonb,
  '{"expectedCount":1,"validCount":1,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 900, 400, 0) \gset b_settle_
select outcome from private.finalize_sourcing_run_evaluation(:'b_eval_evaluation_job_id'::uuid) \gset b_finalize_
select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'b1_id'::uuid \gset b1_ce_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'b1_id'::uuid \gset b1_

select is((:'b_settle_outcome'::text || ':' || :'b_finalize_outcome'::text), 'settled:completed', 'the judge verdicts for run B, on strategy version 2, settle and complete');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192500', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"partly","note":"Only adjacent work."},{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a1_ce_req', :'a1_ce_pref')::jsonb) \gset ap1_

set local role provena_migrator;
select is((:'ap1_outcome'::text), 'approved', 'an approval with two corrections is approved');
select is((:'ap1_receipt_json'::jsonb ->> 'criterionCorrectionCount'), '2', 'the receipt reports two stored corrections');
select is((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('criterion', corr.criterion_evaluation_id = :'a1_ce_req'::uuid, 'judge', corr.judge_outcome, 'human', corr.human_verdict, 'note', corr.note,
    'actor', corr.actor_member_id = '00000000-0000-4000-8000-000000019211', 'action', corr.review_action_id = (:'ap1_receipt_json'::jsonb ->> 'reviewActionId')::uuid,
    'occurred', corr.occurred_at = ra.occurred_at, 'version', corr.strategy_version_id = '00000000-0000-4000-8000-000000019271'))
  from app.criterion_verdict_corrections corr join app.review_actions ra on ra.id = corr.review_action_id
  where corr.criterion_evaluation_id = :'a1_ce_req'::uuid), '[{"note":"Only adjacent work.","human":"partly","judge":"matched","actor":true,"action":true,"occurred":true,"version":true,"criterion":true}]'::jsonb, 'the stored correction snapshots the judge outcome, the verdict, the note, the actor, the decision and its time');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where review_action_id = (:'ap1_receipt_json'::jsonb ->> 'reviewActionId')::uuid), 2, 'both corrections hang off the approvals review action');
select is((select ((after_json ->> 'criterionCorrectionCount')::integer) from app.audit_events where id = (:'ap1_receipt_json'::jsonb ->> 'auditEventId')::uuid), 2, 'the audit event records how many corrections were stored');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where note is null and human_verdict = 'not' and judge_outcome = 'matched' and criterion_evaluation_id = :'a1_ce_pref'::uuid), 1, 'a correction without a note stores a null note');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192500', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"partly","note":"Only adjacent work."},{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a1_ce_req', :'a1_ce_pref')::jsonb) \gset ap1r_

set local role provena_migrator;
select is((:'ap1r_outcome'::text), 'replayed', 'the same request with the same corrections replays');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where review_action_id = (:'ap1_receipt_json'::jsonb ->> 'reviewActionId')::uuid), 2, 'a replay stores nothing more');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192500', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"partly","note":"A different note."},{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a1_ce_req', :'a1_ce_pref')::jsonb) \gset ap1c_

select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192500', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null},{"criterionEvaluationId":"%s","humanVerdict":"partly","note":"Only adjacent work."}]', :'a1_ce_pref', :'a1_ce_req')::jsonb) \gset ap1d_

select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192500', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, '[]'::jsonb) \gset ap1e_

set local role provena_migrator;
select is((:'ap1c_outcome'::text), 'idempotency_conflict', 'the same key with an edited note is an idempotency conflict');
select is((:'ap1d_outcome'::text), 'idempotency_conflict', 'the same key with the corrections reordered is an idempotency conflict');
select is((:'ap1e_outcome'::text), 'idempotency_conflict', 'the same key with the corrections dropped is an idempotency conflict');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192501', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a1_ce_req')::jsonb) \gset rf_other_

set local role provena_migrator;
select is((:'rf_other_outcome'::text), 'evidence_conflict', 'a criterion of another candidates evaluation is refused as an evidence conflict');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'another candidates criterion: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'another candidates criterion: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192501'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'another candidates criterion: the idempotency key is free to try again');
select is((select review_disposition from app.sourcing_run_results where id = :'a2_id'::uuid), 'pending', 'the refused candidate is still pending');
select is((select pg_catalog.count(*)::integer from app.contact_safety_subjects where company_id = '00000000-0000-4000-8000-000000019221' and subject_key = (select person_id::text from app.sourcing_run_results where id = :'a2_id'::uuid)), 0, 'a refused correction leaves no contact safety subject behind');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'b_completed_run_id'::uuid, :'b1_id'::uuid, :'b1_cand'::uuid, :'b1_snap'::uuid, '00000000-0000-4000-8000-000000019272', :'b1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192502', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a1_ce_req')::jsonb) \gset rf_version_

set local role provena_migrator;
select is((:'rf_version_outcome'::text), 'evidence_conflict', 'a criterion from another strategy version is refused as an evidence conflict');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'b1_id'::uuid), 0, 'a criterion of strategy version 1 against version 2: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'b1_id'::uuid)), 0, 'a criterion of strategy version 1 against version 2: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192502'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a criterion of strategy version 1 against version 2: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'b_completed_run_id'::uuid, :'b1_id'::uuid, :'b1_cand'::uuid, :'b1_snap'::uuid, '00000000-0000-4000-8000-000000019272', :'b1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192503', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, jsonb_build_array(jsonb_build_object('criterionEvaluationId', gen_random_uuid(), 'humanVerdict', 'not', 'note', null))) \gset rf_unknown_

set local role provena_migrator;
select is((:'rf_unknown_outcome'::text), 'evidence_conflict', 'a criterion that does not exist is refused as an evidence conflict');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192504', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, '{}'::jsonb) \gset inv_obj_

set local role provena_migrator;
select is((:'inv_obj_outcome'::text), 'invalid_request', 'a correction list with an object instead of a list is an invalid request');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'a correction list with an object instead of a list: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'a correction list with an object instead of a list: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192504'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a correction list with an object instead of a list: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192505', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null},{"criterionEvaluationId":"%s","humanVerdict":"partly","note":null}]', :'a2_ce_req', :'a2_ce_req')::jsonb) \gset inv_same_

set local role provena_migrator;
select is((:'inv_same_outcome'::text), 'invalid_request', 'a correction list with the same criterion twice is an invalid request');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'a correction list with the same criterion twice: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'a correction list with the same criterion twice: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192505'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a correction list with the same criterion twice: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192506', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"maybe","note":null}]', :'a2_ce_req')::jsonb) \gset inv_verdict_

set local role provena_migrator;
select is((:'inv_verdict_outcome'::text), 'invalid_request', 'a correction list with a verdict outside the judge vocabulary is an invalid request');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'a correction list with a verdict outside the judge vocabulary: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'a correction list with a verdict outside the judge vocabulary: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192506'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a correction list with a verdict outside the judge vocabulary: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192507', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"met","note":null}]', :'a2_ce_req')::jsonb) \gset inv_agree_

set local role provena_migrator;
select is((:'inv_agree_outcome'::text), 'invalid_request', 'a correction list with the judges own verdict repeated is an invalid request');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'a correction list with the judges own verdict repeated: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'a correction list with the judges own verdict repeated: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192507'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a correction list with the judges own verdict repeated: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192508', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not_enough_evidence","note":null}]', :'a2_ce_pref')::jsonb) \gset inv_agree_unknown_

set local role provena_migrator;
select is((:'inv_agree_unknown_outcome'::text), 'invalid_request', 'a correction list with the judges unknown verdict repeated is an invalid request');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'a correction list with the judges unknown verdict repeated: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'a correction list with the judges unknown verdict repeated: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192508'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a correction list with the judges unknown verdict repeated: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192509', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":"%s"}]', :'a2_ce_req', pg_catalog.repeat('x', 2001))::jsonb) \gset inv_long_

set local role provena_migrator;
select is((:'inv_long_outcome'::text), 'invalid_request', 'a correction list with a note over 2000 characters is an invalid request');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'a correction list with a note over 2000 characters: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'a correction list with a note over 2000 characters: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192509'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a correction list with a note over 2000 characters: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192510', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('criterionEvaluationId', pg_catalog.format('00000000-0000-4000-8000-%s', pg_catalog.lpad(series.i::text, 12, '0')), 'humanVerdict', 'not', 'note', null)) from pg_catalog.generate_series(1, 13) as series(i))) \gset inv_many_

set local role provena_migrator;
select is((:'inv_many_outcome'::text), 'invalid_request', 'a correction list with thirteen corrections is an invalid request');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'a correction list with thirteen corrections: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'a correction list with thirteen corrections: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192510'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a correction list with thirteen corrections: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', 7, 'pending', '00000000-0000-4000-8000-000000192511', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a2_ce_req')::jsonb) \gset rf_state_

select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192512', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['invented'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a2_ce_req')::jsonb) \gset rf_reason_

select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192513', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array[]::text[], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a2_ce_req')::jsonb) \gset rf_noreason_

set local role provena_migrator;
select is((:'rf_state_outcome'::text), 'state_conflict', 'a stale lock version refuses the approval');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'a stale approval with a correction: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'a stale approval with a correction: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192511'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'a stale approval with a correction: the idempotency key is free to try again');
select is((:'rf_reason_outcome'::text), 'reason_invalid', 'an invalid reason refuses the approval');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'an approval with an invalid reason and a correction: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'an approval with an invalid reason and a correction: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192512'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'an approval with an invalid reason and a correction: the idempotency key is free to try again');
select is((:'rf_noreason_outcome'::text), 'reason_required', 'a missing reason refuses the approval');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid), 0, 'an approval with no reason and a correction: no decision was recorded');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a2_id'::uuid)), 0, 'an approval with no reason and a correction: no correction was stored');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000192513'::text and scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019211'), 0, 'an approval with no reason and a correction: the idempotency key is free to try again');
set local role provena_web;
select outcome, receipt_json from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192514', pg_catalog.gen_random_uuid(), 'standard', 'too_senior', 1, null, null, null, :'k2'::jsonb, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a2_ce_req')::jsonb) \gset rj2_

set local role provena_migrator;
select is((:'rj2_outcome'::text), 'rejected', 'a rejection with a correction is rejected');
select is((:'rj2_receipt_json'::jsonb ->> 'criterionCorrectionCount'), '1', 'the rejection receipt reports one stored correction');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections corr join app.review_actions ra on ra.id = corr.review_action_id
  where ra.action = 'reject' and ra.id = (:'rj2_receipt_json'::jsonb ->> 'reviewActionId')::uuid and corr.criterion_evaluation_id = :'a2_ce_req'::uuid
    and corr.human_verdict = 'not' and corr.judge_outcome = 'matched'), 1, 'the correction is stored with the rejections review action');
select is((select ((after_json ->> 'criterionCorrectionCount')::integer) from app.audit_events where id = (:'rj2_receipt_json'::jsonb ->> 'auditEventId')::uuid), 1, 'the rejection audit event records the stored corrections');
set local role provena_web;
select outcome, receipt_json from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a3_id'::uuid, :'a3_cand'::uuid, :'a3_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a3_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192515', pg_catalog.gen_random_uuid(), 'standard', 'too_senior', 1, null, null, null, :'k2'::jsonb, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a1_ce_req')::jsonb) \gset rjx_

select outcome, receipt_json from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a3_id'::uuid, :'a3_cand'::uuid, :'a3_snap'::uuid, '00000000-0000-4000-8000-000000019271', 7, 'pending', '00000000-0000-4000-8000-000000192516', pg_catalog.gen_random_uuid(), 'standard', 'too_senior', 1, null, null, null, :'k2'::jsonb, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a3_ce_req')::jsonb) \gset rjs_

set local role provena_migrator;
select is((:'rjx_outcome'::text), 'evidence_conflict', 'a rejection naming another candidates criterion is an evidence conflict');
select is((:'rjs_outcome'::text), 'state_conflict', 'a stale rejection is a state conflict');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a3_id'::uuid), 0, 'a refused rejection records no decision');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id = :'a3_id'::uuid)), 0, 'a refused rejection stores no correction');
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id = :'a3_cand'::uuid), 0, 'a refused rejection stores no feedback event');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a4_id'::uuid, :'a4_cand'::uuid, :'a4_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a4_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192517', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null) \gset w16_

select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a5_id'::uuid, :'a5_cand'::uuid, :'a5_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a5_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192518', pg_catalog.gen_random_uuid(), :'k2'::jsonb) \gset w13_

select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a6_id'::uuid, :'a6_cand'::uuid, :'a6_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a6_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192519', pg_catalog.gen_random_uuid()) \gset w12_

select outcome, receipt_json from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a7_id'::uuid, :'a7_cand'::uuid, :'a7_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a7_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192520', pg_catalog.gen_random_uuid(), 'standard', 'too_senior', 1, null, null, null, :'k2'::jsonb) \gset w19_

set local role provena_migrator;
select is((:'w16_outcome'::text), 'approved', 'the 16-argument signature still approves');
select is((:'w13_outcome'::text), 'approved', 'the 13-argument signature still approves');
select is((:'w12_outcome'::text), 'approved', 'the 12-argument signature still approves');
select is((:'w19_outcome'::text), 'rejected', 'the 19-argument signature still rejects');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections where review_action_id in (select id from app.review_actions where sourcing_run_result_id in (:'a4_id'::uuid, :'a5_id'::uuid, :'a6_id'::uuid, :'a7_id'::uuid))), 0, 'decisions through the wrappers store no corrections');
select is((:'w16_receipt_json'::jsonb ->> 'criterionCorrectionCount'), '0', 'a wrapper receipt reports no corrections');
set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a4_id'::uuid, :'a4_cand'::uuid, :'a4_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a4_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192517', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, '[]'::jsonb) \gset w17_

select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, :'a4_id'::uuid, :'a4_cand'::uuid, :'a4_snap'::uuid, '00000000-0000-4000-8000-000000019271', :'a4_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000192517', pg_catalog.gen_random_uuid(), :'k2'::jsonb, array['strong_trajectory'], 2, null, null) \gset w17n_

set local role provena_migrator;
select is((:'w17_outcome'::text), 'replayed', 'an empty correction list replays the key a wrapper call stored');
select is((:'w17n_outcome'::text), 'replayed', 'a null correction list replays it as well');
select is((:'w17_receipt_json'::jsonb = :'w16_receipt_json'::jsonb), true, 'the replayed receipt is the stored one');
set local role provena_web;
select row_json from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, array[:'a1_id'::uuid], false, true) where row_json is not null \gset f1_
select row_json from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, array[:'a3_id'::uuid], false, true) where row_json is not null \gset f3_
select row_json from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, array[:'a1_id'::uuid], false, false) where row_json is not null \gset f1off_
select row_json from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, array[:'a1_id'::uuid], true, true) where row_json is not null \gset f1p_
select row_json from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, array[:'a1_id'::uuid], false) where row_json is not null \gset f1six_

set local role provena_migrator;
select is(((:'f1_row_json'::jsonb - 'criteria') ?& array['resultId','candidacyId','profileSnapshotId','strategyVersionId','candidacyLockVersion','reviewDisposition','reviewable','unavailableReason','decision']), true, 'the row keeps the keys it always carried');
select is((select pg_catalog.jsonb_array_length(:'f1_row_json'::jsonb -> 'criteria')), 2, 'a judged row lists its two judged criteria');
select is((select crit ->> 'role' || ':' || coalesce(crit ->> 'requirementId', 'null') || ':' || (crit ->> 'judgeOutcome') || ':' || (crit -> 'correction' ->> 'humanVerdict') || ':' || (crit -> 'correction' ->> 'note')
  from pg_catalog.jsonb_array_elements(:'f1_row_json'::jsonb -> 'criteria') as crit where crit ->> 'role' = 'requirement'), 'requirement:payments-infra:matched:partly:Only adjacent work.', 'the requirement criterion carries its requirement id, the judge outcome and the stored correction');
select is((select crit ->> 'role' || ':' || coalesce(crit ->> 'requirementId', 'null') || ':' || (crit -> 'correction' ->> 'humanVerdict')
  from pg_catalog.jsonb_array_elements(:'f1_row_json'::jsonb -> 'criteria') as crit where crit ->> 'role' = 'preference'), 'preference:null:not', 'the preference criterion carries no requirement id and its own correction');
select is((select pg_catalog.array_agg(crit ->> 'role' order by ord) from pg_catalog.jsonb_array_elements(:'f1_row_json'::jsonb -> 'criteria') with ordinality as t(crit, ord)), array['preference','requirement'], 'criteria come in strategy order');
select is((select pg_catalog.array_agg(distinct pg_catalog.jsonb_typeof(crit -> 'correction')) from pg_catalog.jsonb_array_elements(:'f3_row_json'::jsonb -> 'criteria') as crit), array['null'], 'an undecided candidates criteria carry no correction');
select is((select pg_catalog.jsonb_array_length(:'f3_row_json'::jsonb -> 'criteria')), 2, 'an undecided candidate still lists its judged criteria');
select is((:'f1off_row_json'::jsonb ? 'criteria'), false, 'asking for no criteria returns no criteria key');
select is((:'f1six_row_json'::jsonb ? 'criteria'), false, 'the 6-argument wrapper returns the row shape it always did');
select is((:'f1p_row_json'::jsonb ?& array['criteria','profile','profileSchemaVersion']), true, 'profiles and criteria can be asked for together');
select is((:'f1six_row_json'::jsonb = :'f1off_row_json'::jsonb), true, 'the 6-argument wrapper and the 7-argument overload with false agree');
set local role provena_web;
select outcome from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000019211', '00000000-0000-4000-8000-000000019201', '00000000-0000-4000-8000-000000019231', :'a_completed_run_id'::uuid, array[:'a1_id'::uuid], false, null) limit 1 \gset fnull_

set local role provena_migrator;
select is((:'fnull_outcome'::text), 'invalid_request', 'an unspecified criteria flag is an invalid request');
select throws_ok($sql$update app.criterion_verdict_corrections set note = 'edited'$sql$, '55000', null::text, 'a stored correction cannot be updated');
select throws_ok($sql$delete from app.criterion_verdict_corrections$sql$, '55000', null::text, 'a stored correction cannot be deleted');
select throws_ok(pg_catalog.format($sql$insert into app.criterion_verdict_corrections (criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, human_verdict, occurred_at) select criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, 'maybe', occurred_at from app.criterion_verdict_corrections where criterion_evaluation_id = %L::uuid$sql$, :'a1_ce_req'), '23514', null::text, 'a verdict outside the judge vocabulary is refused by the table');
select throws_ok(pg_catalog.format($sql$insert into app.criterion_verdict_corrections (criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, human_verdict, occurred_at) select criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, 'met', occurred_at from app.criterion_verdict_corrections where criterion_evaluation_id = %L::uuid$sql$, :'a1_ce_req'), '23514', null::text, 'a verdict equal to the judges outcome is refused by the table');
select throws_ok(pg_catalog.format($sql$insert into app.criterion_verdict_corrections (criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, human_verdict, occurred_at) select criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, 'not', occurred_at from app.criterion_verdict_corrections where criterion_evaluation_id = %L::uuid$sql$, :'a1_ce_req'), '23505', null::text, 'a second correction of one criterion by one decision is refused');
select throws_ok(pg_catalog.format($sql$insert into app.criterion_verdict_corrections (criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, human_verdict, occurred_at) select ce.id, c.candidate_evaluation_id, c.strategy_criterion_id, c.strategy_version_id, c.review_action_id, c.actor_member_id, 'matched', 'not', c.occurred_at from app.criterion_verdict_corrections c, app.criterion_evaluations ce where c.criterion_evaluation_id = %L::uuid and ce.id = %L::uuid$sql$, :'a1_ce_req', :'a3_ce_req'), '23503', null::text, 'a criterion row of another evaluation is refused by the composite key');
select throws_ok(pg_catalog.format($sql$insert into app.criterion_verdict_corrections (criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, human_verdict, occurred_at) select ce.id, ce.candidate_evaluation_id, ce.strategy_criterion_id, ce.strategy_version_id, c.review_action_id, '00000000-0000-4000-8000-000000019299', 'matched', 'not', c.occurred_at from app.criterion_verdict_corrections c, app.criterion_evaluations ce where c.criterion_evaluation_id = %L::uuid and ce.id = %L::uuid$sql$, :'a1_ce_req', :'a3_ce_req'), '23503', null::text, 'a decision cannot be tied to another Member');
select throws_ok(pg_catalog.format($sql$insert into app.criterion_verdict_corrections (criterion_evaluation_id, candidate_evaluation_id, strategy_criterion_id, strategy_version_id, review_action_id, actor_member_id, judge_outcome, human_verdict, note, occurred_at) select c.criterion_evaluation_id, c.candidate_evaluation_id, c.strategy_criterion_id, c.strategy_version_id, c.review_action_id, c.actor_member_id, 'matched', 'not', ' padded ', c.occurred_at from app.criterion_verdict_corrections c where c.criterion_evaluation_id = %L::uuid$sql$, :'a1_ce_pref'), '23514', null::text, 'a note with surrounding whitespace is refused by the table');
select is((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(coverage) order by coverage.ordinal)
  from (
    select sc.criterion_key, sc.ordinal,
      pg_catalog.count(distinct cr.candidate_evaluation_id)::integer as judged_evaluations,
      pg_catalog.count(corr.id)::integer as corrections,
      pg_catalog.count(corr.id) filter (where corr.human_verdict = 'met')::integer as said_met,
      pg_catalog.count(corr.id) filter (where corr.human_verdict = 'partly')::integer as said_partly,
      pg_catalog.count(corr.id) filter (where corr.human_verdict = 'not')::integer as said_not,
      pg_catalog.count(corr.id) filter (where corr.human_verdict = 'not_enough_evidence')::integer as said_not_enough_evidence
    from app.strategy_criteria sc
    left join app.criterion_evaluations cr on cr.strategy_criterion_id = sc.id and cr.strategy_version_id = sc.strategy_version_id
    left join app.criterion_verdict_corrections corr on corr.criterion_evaluation_id = cr.id
    where sc.strategy_version_id = '00000000-0000-4000-8000-000000019271'
    group by sc.criterion_key, sc.ordinal) as coverage), '[{"ordinal":0,"said_met":0,"said_not":1,"corrections":1,"said_partly":0,"criterion_key":"judgement|Seems ambitious","judged_evaluations":7,"said_not_enough_evidence":0},{"ordinal":101,"said_met":0,"said_not":1,"corrections":2,"said_partly":1,"criterion_key":"requirement|has worked on payments infrastructure","judged_evaluations":7,"said_not_enough_evidence":0}]'::jsonb, 'the coverage query shows the corrections per judged criterion of a strategy version');

select * from finish();
rollback;
