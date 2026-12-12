-- PRO-346: an approval states why. app.feedback_kind gains cpl_approval; the
-- 16-argument approve door takes one to three catalogue version 2 tags in pick
-- order and an optional note (required for "other"), writes a cpl_approval
-- feedback event before the review action and links it. The 13- and 12-argument
-- wrappers that recorded no reason were dropped in 20261013071000 (PRO-355).
-- Decision context version 2 adds firstReasonCode and dialogOpenMs; neither
-- joins the idempotency request. The fixture uses the real request, claim,
-- persist and completion doors.
begin;

select plan(119);

\set k1 '{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321}'
\set k2 '{"schemaVersion":2,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321,"firstReasonCode":"strong_trajectory","dialogOpenMs":4210}'

-- Revision, enum, constraints.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012150400'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null),
  'the approval reasons revision keeps the runtime floor of its predecessor');
select is((select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
  from pg_catalog.pg_enum as label where label.enumtypid = 'app.feedback_kind'::pg_catalog.regtype),
  array['cpl_rejection','client_pass','strategy_edit','reply_label_correction','manual_note',
    'triage_decline','candidate_not_interested','copy_redraft','draft_regenerate','cpl_approval'],
  'feedback_kind keeps its nine labels in order and appends cpl_approval');
select ok((select pg_catalog.bool_and(pg_catalog.has_type_privilege(role_name, 'app.feedback_kind', 'USAGE'))
  from pg_catalog.unnest(array['provena_web','provena_worker','provena_backup']) as grantee(role_name))
  and not exists (select 1 from pg_catalog.pg_type as type_row
    cross join lateral pg_catalog.aclexplode(type_row.typacl) as grant_row
    where type_row.oid = 'app.feedback_kind'::pg_catalog.regtype and grant_row.grantee = 0),
  'the swapped type grants usage to the three runtime roles and nothing to PUBLIC');
select ok(not exists (select 1 from pg_catalog.pg_type where typname = 'feedback_kind__new'),
  'no temporary swap type is left behind');
select is((select pg_catalog.array_agg(c.conname::text order by c.conname::text)
  from pg_catalog.pg_constraint as c
  where c.conrelid = 'app.feedback_events'::pg_catalog.regclass and c.contype = 'c'
    and exists (select 1 from pg_catalog.pg_attribute as a
      where a.attrelid = c.conrelid and a.attname = 'kind' and a.attnum = any (c.conkey))),
  array['feedback_events_candidate_reason_source_check','feedback_events_copy_redraft_pointer_check',
    'feedback_events_cpl_approval_shape_check','feedback_events_cpl_rejection_v2_shape_check','feedback_events_draft_regenerate_pointer_check',
    'feedback_events_reason_check','feedback_events_triage_decline_member_check'],
  'every kind-dependent check was restored, plus the approval and rejection shape checks');
select is((select pg_catalog.count(*) from pg_catalog.pg_index as i
  where i.indrelid = 'app.feedback_events'::pg_catalog.regclass
    and pg_catalog.pg_get_expr(i.indpred, i.indrelid) like '%kind%'),
  0::bigint, 'no kind-dependent partial index on feedback_events exists');
select matches(pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
    where conname = 'feedback_events_reason_check' and conrelid = 'app.feedback_events'::pg_catalog.regclass)),
  'cpl_approval', 'the rewritten reason check names cpl_approval');
select matches(pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
    where conname = 'feedback_events_reason_check' and conrelid = 'app.feedback_events'::pg_catalog.regclass)),
  'client_pass', 'the rewritten reason check keeps the client pass clause');

-- Functions and privileges.
select has_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text'],'16-argument Approve exists');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text'],'provena_web',array['EXECUTE'],'the web runtime can execute the 16-argument Approve');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text'],'provena_worker',array[]::text[],'the worker cannot execute the 16-argument Approve');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text'],'authenticated',array[]::text[],'the browser role cannot execute the 16-argument Approve');
select hasnt_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb'],'the 13-argument wrapper is gone');
select hasnt_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'the 12-argument wrapper is gone');
select function_privs_are('private','approve_reviewed_candidate_guarded',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_web',array[]::text[],'the web runtime cannot call the guard');
select function_privs_are('private','approve_reviewed_candidate_unchecked',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_web',array[]::text[],'the web runtime cannot call the unchecked approval');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname in ('review_decision_context_v2_valid','review_approval_reason_request_part',
      'approve_reviewed_candidate_guarded','approve_reviewed_candidate_unchecked')
    and (p.proacl is null or exists (select 1 from pg_catalog.aclexplode(p.proacl) as a where a.grantee = 0))),
  0, 'no approval helper is executable by PUBLIC');
select is((select pg_catalog.count(*)::integer
  from (values ('private.review_decision_context_v2_valid(jsonb)'),('private.review_approval_reason_request_part(text[],integer,text)')) as f(signature),
    (values ('provena_web'),('provena_worker'),('provena_backup'),('authenticated'),('anon'),('service_role')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')),
  0, 'no application role can call a helper');

-- The context validators, as the owner. K2 is a valid version 2 context.
set local role provena_migrator;
select is(private.review_decision_context_valid(:'k2'::jsonb), true, 'a full version 2 context is valid');
select is(private.review_decision_context_valid(:'k1'::jsonb), true, 'a version 1 context is still valid');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"firstReasonCode":null,"dialogOpenMs":null,"dwellMs":null}'::jsonb)), true, 'a version 2 context with no first reason and no timings is valid');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"dialogOpenMs":86400000}'::jsonb)), true, 'the longest dialog time is valid');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"firstReasonCode":"too_senior","view":"cards","band":"near_miss"}'::jsonb)), true, 'a rejection standard as the first reason is valid');
select is(private.review_decision_context_valid((:'k2'::jsonb - 'firstReasonCode')), false, 'a version 2 context without firstReasonCode is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb - 'dialogOpenMs')), false, 'a version 2 context without dialogOpenMs is refused');
select is(private.review_decision_context_valid((:'k1'::jsonb || '{"firstReasonCode":null,"dialogOpenMs":null}'::jsonb)), false, 'version 2 keys on a version 1 tag are refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"sort":"match_rank"}'::jsonb)), false, 'a version 2 context with an extra key is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"schemaVersion":3}'::jsonb)), false, 'a later schema version is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"schemaVersion":2.0}'::jsonb)), false, 'a fractional version 2 tag is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"firstReasonCode":""}'::jsonb)), false, 'an empty first reason is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"firstReasonCode":"Strong"}'::jsonb)), false, 'an upper-case first reason is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"firstReasonCode":5}'::jsonb)), false, 'a first reason that is not text is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || jsonb_build_object('firstReasonCode', pg_catalog.repeat('a', 65)))), false, 'a 65-character first reason is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"dialogOpenMs":-1}'::jsonb)), false, 'a negative dialog time is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"dialogOpenMs":86400001}'::jsonb)), false, 'a dialog time beyond one day is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"dialogOpenMs":1.5}'::jsonb)), false, 'a fractional dialog time is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"dialogOpenMs":"5"}'::jsonb)), false, 'a dialog time that is not a number is refused');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"band":"hidden"}'::jsonb)), false, 'a version 2 context repeats the version 1 vocabularies');
select is(private.review_decision_context_valid((:'k2'::jsonb || '{"pageSize":25,"ordinalOnPage":26}'::jsonb)), false, 'a version 2 ordinal beyond the page size is refused');
select is(private.review_decision_context_request_part(:'k2'::jsonb) = private.review_decision_context_request_part((:'k2'::jsonb || '{"dwellMs":1,"dialogOpenMs":2}'::jsonb)), true, 'the request part ignores the dwell and the dialog time');
select is(private.review_decision_context_request_part(:'k2'::jsonb) = private.review_decision_context_request_part((:'k2'::jsonb || '{"firstReasonCode":"other"}'::jsonb)), false, 'the request part binds the first reason');
select is(private.review_decision_context_request_part(:'k1'::jsonb) = private.review_decision_context_request_part((:'k1'::jsonb || '{"dwellMs":9}'::jsonb)), true, 'the version 1 request part still ignores the dwell');
select is(private.review_approval_reason_request_part(null, null, null), '{}'::jsonb, 'no reason adds nothing to the request hash');
select is(private.review_approval_reason_request_part(array['a','b'], 2, 'n') = private.review_approval_reason_request_part(array['b','a'], 2, 'n'), false, 'the request part binds the pick order');
select is(private.review_approval_reason_request_part(array['a'], 2, 'n') = private.review_approval_reason_request_part(array['a'], 2, 'm'), false, 'the request part binds the note');

reset role;
grant provena_web to postgres with inherit false, set true;
-- A helper that calls the 16-argument door as the invoking role.
set local check_function_bodies = off;
create function public.t191_approve(p_result uuid, p_candidacy uuid, p_snapshot uuid, p_key uuid,
  p_context jsonb, p_codes text[], p_version integer, p_text text,
  p_actor uuid default '00000000-0000-4000-8000-000000019111')
returns text language sql volatile as $f$
  select outcome from private.approve_reviewed_candidate(
    p_actor, '00000000-0000-4000-8000-000000019101',
    '00000000-0000-4000-8000-000000019131', current_setting('t191.run')::uuid,
    p_result, p_candidacy, p_snapshot, '00000000-0000-4000-8000-000000019171',
    0, 'pending', p_key, pg_catalog.gen_random_uuid(),
    p_context, p_codes, p_version, p_text);
$f$;
grant execute on function public.t191_approve(uuid,uuid,uuid,uuid,jsonb,text[],integer,text,uuid) to provena_web;
grant usage on schema public to provena_web;

insert into auth.users(id) values ('00000000-0000-4000-8000-000000019101');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101','approval-reason@example.test','Approval Reason');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000019121','Approval Co','approval-co','UTC','00000000-0000-4000-8000-000000019111');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000019131','00000000-0000-4000-8000-000000019121','Approval Role','active','UTC','00000000-0000-4000-8000-000000019111');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000019141','00000000-0000-4000-8000-000000019131');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000019151','00000000-0000-4000-8000-000000019141',1,'human_edit',1,'apr-v1','{}','00000000-0000-4000-8000-000000019111');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000019151',latest_approved_version_id='00000000-0000-4000-8000-000000019151'
where id='00000000-0000-4000-8000-000000019141';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000019161','00000000-0000-4000-8000-000000019131');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000019171','00000000-0000-4000-8000-000000019161',1,'human_edit','00000000-0000-4000-8000-000000019151',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Approval fixture','00000000-0000-4000-8000-000000019111');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000019171',latest_approved_version_id='00000000-0000-4000-8000-000000019171'
where id='00000000-0000-4000-8000-000000019161';
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101',
  '00000000-0000-4000-8000-000000019131','00000000-0000-4000-8000-000000019171',
  null,300,null,'apr-run',pg_catalog.gen_random_uuid()) \gset apr_
select claim_token from private.claim_sourcing_run(:'apr_job_id'::uuid) \gset apr_claim_
select outcome from private.persist_sourcing_run_chunk(:'apr_job_id'::uuid,:'apr_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','apr-person-'||n,'linkedinUrl','https://www.linkedin.com/in/apr-'||n,
    'firstName','Apr','lastName',n::text,'fullName','Apr '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Apr '||n,
      'linkedinUrl','https://www.linkedin.com/in/apr-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5('apr-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(1,8)n));
select outcome from private.complete_sourcing_run(:'apr_job_id'::uuid,:'apr_claim_claim_token'::uuid,8,8,null);
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'apr_run_id'::uuid)),
  '8:8:0','the fixture is a fully evaluated completed run');
select id r1,candidacy_id c1,profile_snapshot_id p1 from app.sourcing_run_results where sourcing_run_id=:'apr_run_id'::uuid and match_rank=1 \gset
select id r2,candidacy_id c2,profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id=:'apr_run_id'::uuid and match_rank=2 \gset
select id r3,candidacy_id c3,profile_snapshot_id p3 from app.sourcing_run_results where sourcing_run_id=:'apr_run_id'::uuid and match_rank=3 \gset
select id r4,candidacy_id c4,profile_snapshot_id p4 from app.sourcing_run_results where sourcing_run_id=:'apr_run_id'::uuid and match_rank=4 \gset
select id r5,candidacy_id c5,profile_snapshot_id p5 from app.sourcing_run_results where sourcing_run_id=:'apr_run_id'::uuid and match_rank=5 \gset
select id r6,candidacy_id c6,profile_snapshot_id p6 from app.sourcing_run_results where sourcing_run_id=:'apr_run_id'::uuid and match_rank=6 \gset

select set_config('t191.run', :'apr_run_id', true);

set local role provena_web;
-- Every refusal leaves nothing behind. r2 stays pending throughout.
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,null,null,null),
  'reason_required','an approval with no reason at all is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array[]::text[],2,null),
  'reason_required','an approval with an empty tag list is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array[]::text[],2,'A note alone is not a reason'),
  'reason_required','a note without a tag is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['great_vibes'],2,null),
  'reason_invalid','an unknown tag is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['too_senior'],2,null),
  'reason_invalid','a rejection standard is not an approval tag');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['strong_trajectory','strong_trajectory'],2,null),
  'reason_invalid','a repeated tag is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['strong_trajectory','target_company_match','exact_skill_match','brain_must_have_met'],2,null),
  'reason_invalid','four tags are refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['strong_trajectory',null],2,null),
  'reason_invalid','a null tag is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,'{{strong_trajectory},{other}}'::text[],2,'n'),
  'reason_invalid','a nested tag array is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,'[0:0]={strong_trajectory}'::text[],2,null),
  'reason_invalid','a tag array that does not start at one is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['strong_trajectory'],1,null),
  'reason_invalid','catalogue version 1 is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['strong_trajectory'],null,null),
  'reason_invalid','tags without a catalogue version are refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['other'],2,null),
  'reason_required','other without a note is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['strong_trajectory','other'],2,E' \t\n'),
  'reason_required','other with a blank note is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['other'],2,E'  '),
  'reason_required','other with a note of Unicode spaces is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['strong_trajectory'],2,pg_catalog.repeat('x', 2001)),
  'reason_too_long','a note beyond 2000 characters is refused');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182','{"schemaVersion":1}'::jsonb,array['strong_trajectory'],2,null),
  'invalid_request','a malformed context is still refused first');
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',:'k2'::jsonb,array['strong_trajectory'],2,null,pg_catalog.gen_random_uuid()),
  'actor_forbidden','an unknown actor is refused before the reason is looked at');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'r2'::uuid)
  + (select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id = :'c2'::uuid)
  + (select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019111'
      and idempotency_key = '00000000-0000-4000-8000-000000019182'),
  0, 'a refused reason leaves no review action, no feedback event and no idempotency record');
select is((select review_disposition from app.sourcing_run_results where id = :'r2'::uuid), 'pending', 'a refused reason leaves the row pending');

-- Approve r1 with two tags, a padded note and a version 2 context.
set local role provena_web;
select is(public.t191_approve(:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000019181',:'k2'::jsonb,array['exact_skill_match','strong_trajectory'],2,E'  Led the migration  '),
  'approved','Approve with two tags in pick order and a note succeeds');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id = :'c1'::uuid and kind = 'cpl_approval'), 1, 'the approval wrote one cpl_approval feedback event');
select is((select reason_code from app.feedback_events where candidacy_id = :'c1'::uuid and kind = 'cpl_approval'), 'exact_skill_match', 'the first picked tag is the reason_code');
select is((select reason_text from app.feedback_events where candidacy_id = :'c1'::uuid and kind = 'cpl_approval'), 'Led the migration', 'the trimmed note is the reason_text');
select is((select structured_feedback_json from app.feedback_events where candidacy_id = :'c1'::uuid and kind = 'cpl_approval'),
  '{"schemaVersion":2,"sourceKind":"approval","sourceCatalogVersion":2,"tags":["exact_skill_match","strong_trajectory"],"sourceText":"Exact skill match, Strong trajectory","note":"Led the migration"}'::jsonb,
  'the snapshot holds the tags in pick order, the English labels and the note');
select ok((select fe.actor_kind = 'member' and fe.actor_member_id = '00000000-0000-4000-8000-000000019111'
    and fe.source_type = 'review_action' and fe.source_id = ra.id and fe.role_id = '00000000-0000-4000-8000-000000019131'
    and fe.company_id = '00000000-0000-4000-8000-000000019121' and fe.strategy_version_id = '00000000-0000-4000-8000-000000019171'
    and ra.feedback_event_id = fe.id and ra.occurred_at = fe.occurred_at
  from app.feedback_events fe join app.review_actions ra on ra.candidacy_id = fe.candidacy_id and ra.action = 'approve'
  where fe.candidacy_id = :'c1'::uuid and fe.kind = 'cpl_approval'),
  'the feedback event is the Member''s, scoped to the Role and linked from the review action');
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'r1'::uuid), :'k2'::jsonb, 'the review action carries the version 2 context exactly as sent');
select is((select receipt.response_json->>'feedbackEventId' from app.idempotency_records receipt
    where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019111' and idempotency_key = '00000000-0000-4000-8000-000000019181'),
  (select id::text from app.feedback_events where candidacy_id = :'c1'::uuid and kind = 'cpl_approval'), 'the stored receipt names the feedback event');
select is((select after_json->>'feedbackEventId' from app.audit_events where action = 'candidate_review.approved' and resource_id = :'r1'::uuid),
  (select id::text from app.feedback_events where candidacy_id = :'c1'::uuid and kind = 'cpl_approval'), 'the audit event names the feedback event');
select is((select review_disposition from app.sourcing_run_results where id = :'r1'::uuid), 'approved', 'the row is approved');

-- Replay and idempotency.
set local role provena_web;
select is(public.t191_approve(:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000019181',:'k2'::jsonb,array['exact_skill_match','strong_trajectory'],2,E'  Led the migration  '),
  'replayed','the same key and request replays');
select is(public.t191_approve(:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000019181',(:'k2'::jsonb || '{"dwellMs":9000,"dialogOpenMs":12000}'::jsonb),array['exact_skill_match','strong_trajectory'],2,E'  Led the migration  '),
  'replayed','a different dwell and dialog time replays rather than conflicting');
select is(public.t191_approve(:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000019181',:'k2'::jsonb,array['strong_trajectory','exact_skill_match'],2,E'  Led the migration  '),
  'idempotency_conflict','the same key with the tags reordered conflicts');
select is(public.t191_approve(:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000019181',:'k2'::jsonb,array['exact_skill_match'],2,E'  Led the migration  '),
  'idempotency_conflict','the same key with fewer tags conflicts');
select is(public.t191_approve(:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000019181',:'k2'::jsonb,array['exact_skill_match','strong_trajectory'],2,'Another note'),
  'idempotency_conflict','the same key with another note conflicts');
select is(public.t191_approve(:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000019181',(:'k2'::jsonb || '{"firstReasonCode":"other"}'::jsonb),array['exact_skill_match','strong_trajectory'],2,E'  Led the migration  '),
  'idempotency_conflict','the same key with another first reason conflicts');
select is(public.t191_approve(:'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000019183',:'k2'::jsonb,array['other'],2,'again'),
  'state_conflict','a second approval of the same candidate is a state conflict');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id = :'c1'::uuid and kind = 'cpl_approval')
  + (select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019111'
      and idempotency_key = '00000000-0000-4000-8000-000000019183'),
  1, 'replays, conflicts and a state conflict add no feedback event and clean up their key');

-- r2: Other with a note, and no tag needs a note but other.
set local role provena_web;
select is(public.t191_approve(:'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000019182',(:'k2'::jsonb || '{"firstReasonCode":"other"}'::jsonb),array['other'],2,'Referred by a trusted peer'),
  'approved','other with a note succeeds, on the key a refused attempt used');
set local role provena_migrator;
select is((select structured_feedback_json from app.feedback_events where candidacy_id = :'c2'::uuid and kind = 'cpl_approval'),
  '{"schemaVersion":2,"sourceKind":"approval","sourceCatalogVersion":2,"tags":["other"],"sourceText":"Other","note":"Referred by a trusted peer"}'::jsonb,
  'the other snapshot keeps the note');
select is((select decision_context_json->>'firstReasonCode' from app.review_actions where sourcing_run_result_id = :'r2'::uuid), 'other', 'the context records the first reason');

-- The English labels, every code, through the door.
set local role provena_web;
select is(public.t191_approve(:'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000019184',:'k1'::jsonb,array['target_company_match','brain_must_have_met','near_miss_worth_a_look'],2,null),
  'approved','three tags without a note succeed under a version 1 context');
set local role provena_migrator;
select is((select structured_feedback_json->>'sourceText' from app.feedback_events where candidacy_id = :'c3'::uuid and kind = 'cpl_approval'),
  'Target company match, Role Brain must-have met, Near miss worth a look', 'the labels follow the pick order');
select is((select structured_feedback_json->'note' from app.feedback_events where candidacy_id = :'c3'::uuid and kind = 'cpl_approval'), 'null'::jsonb, 'a missing note is a JSON null');
select is((select reason_text from app.feedback_events where candidacy_id = :'c3'::uuid and kind = 'cpl_approval'), null::text, 'a missing note leaves reason_text null');

-- The review facets read the approval like a rejection.
set local role provena_web;
select is((select row_json->'decision'->'feedback' from private.load_sourcing_run_review_facets(
    '00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101','00000000-0000-4000-8000-000000019131',
    :'apr_run_id'::uuid, array[:'r1'::uuid], false) where row_json is not null),
  '{"sourceKind":"approval","sourceText":"Exact skill match, Strong trajectory","note":"Led the migration"}'::jsonb,
  'the facets project the approval reason');
select is((select run_json->'rejectionReasons'->>'standardCatalogVersion' from private.load_sourcing_run_review_facets(
    '00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101','00000000-0000-4000-8000-000000019131',
    :'apr_run_id'::uuid, array[:'r1'::uuid], false) where run_json is not null),
  '1', 'the rejection standards keep speaking version 1');

-- No signature approves without a reason: the 16-argument wrapper and the
-- 17-argument door refuse null reason arguments, and the 13- and 12-argument
-- wrappers are gone.
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101','00000000-0000-4000-8000-000000019131',:'apr_run_id'::uuid,:'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000019171',0,'pending','00000000-0000-4000-8000-000000019185',pg_catalog.gen_random_uuid(),:'k1'::jsonb,null::text[],null::integer,null::text)),
  'reason_required','the 16-argument wrapper refuses null reason arguments');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101','00000000-0000-4000-8000-000000019131',:'apr_run_id'::uuid,:'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000019171',0,'pending','00000000-0000-4000-8000-000000019185',pg_catalog.gen_random_uuid(),:'k1'::jsonb,null::text[],null::integer,null::text,null::jsonb)),
  'reason_required','the 17-argument door refuses null reason arguments');
select is(public.t191_approve(:'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000019185',:'k1'::jsonb,array[]::text[],2,null),
  'reason_required','an empty tag list is refused');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'r4'::uuid)
    + (select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019111'
        and idempotency_key = '00000000-0000-4000-8000-000000019185')
    + (select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id = :'c4'::uuid),
  0, 'the refused approvals left no review action, idempotency record or feedback event');
set local role provena_web;
select is(public.t191_approve(:'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000019185',:'k1'::jsonb,array['strong_trajectory'],2,null),
  'approved','the same key approves once it states a reason');
select is(public.t191_approve(:'r4'::uuid,:'c4'::uuid,:'p4'::uuid,'00000000-0000-4000-8000-000000019185',:'k1'::jsonb,array['strong_trajectory'],2,null),
  'replayed','and replays its own receipt');
select is(public.t191_approve(:'r5'::uuid,:'c5'::uuid,:'p5'::uuid,'00000000-0000-4000-8000-000000019186',null,array['exact_skill_match'],2,null),
  'approved','a second approval with a reason and no context');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id in (:'c4'::uuid, :'c5'::uuid) and kind = 'cpl_approval'), 2, 'each approval writes its cpl_approval feedback event');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id in (:'r4'::uuid, :'r5'::uuid) and action = 'approve' and feedback_event_id is null), 0, 'each approval links its feedback event');
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'r4'::uuid), :'k1'::jsonb, 'the 16-argument wrapper stores its version 1 context');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000019111'
    and idempotency_key in ('00000000-0000-4000-8000-000000019185','00000000-0000-4000-8000-000000019186') and response_json ? 'feedbackEventId'),
  2, 'each receipt names its feedback event');
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'candidate_review.approved' and resource_id in (:'r4'::uuid, :'r5'::uuid) and after_json ? 'feedbackEventId'),
  2, 'each audit event names its feedback event');

-- A direct write cannot store a malformed approval.
select throws_ok(format($sql$insert into app.feedback_events(company_id,role_id,candidacy_id,kind,reason_code,structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131',%L,'cpl_approval','strong_trajectory',
  '{"schemaVersion":2,"sourceKind":"approval","tags":["a","b","c","d"]}','member','00000000-0000-4000-8000-000000019111',pg_catalog.now(),'review_action',pg_catalog.gen_random_uuid())$sql$, :'c6'),
  '23514',null,'four tags are refused by the table');
select throws_ok(format($sql$insert into app.feedback_events(company_id,role_id,candidacy_id,kind,reason_code,structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131',%L,'cpl_approval','strong_trajectory',
  '{"schemaVersion":2,"sourceKind":"approval","tags":[]}','member','00000000-0000-4000-8000-000000019111',pg_catalog.now(),'review_action',pg_catalog.gen_random_uuid())$sql$, :'c6'),
  '23514',null,'no tags are refused by the table');
select throws_ok(format($sql$insert into app.feedback_events(company_id,role_id,candidacy_id,kind,reason_code,structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131',%L,'cpl_approval','strong_trajectory',
  '{"schemaVersion":1,"sourceKind":"approval","tags":["a"]}','member','00000000-0000-4000-8000-000000019111',pg_catalog.now(),'review_action',pg_catalog.gen_random_uuid())$sql$, :'c6'),
  '23514',null,'a snapshot of another schema version is refused by the table');
select throws_ok(format($sql$insert into app.feedback_events(company_id,role_id,candidacy_id,kind,reason_code,structured_feedback_json,actor_kind,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131',%L,'cpl_approval','strong_trajectory',
  '{"schemaVersion":2,"sourceKind":"approval","tags":["a"]}','system',pg_catalog.now(),'review_action',pg_catalog.gen_random_uuid())$sql$, :'c6'),
  '23514',null,'an approval from a system actor is refused by the table');
select throws_ok(format($sql$insert into app.feedback_events(company_id,role_id,kind,reason_code,structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131','cpl_approval','strong_trajectory',
  '{"schemaVersion":2,"sourceKind":"approval","tags":["a"]}','member','00000000-0000-4000-8000-000000019111',pg_catalog.now(),'review_action',pg_catalog.gen_random_uuid())$sql$),
  '23514',null,'an approval without a candidacy is refused by the table');
select throws_ok(format($sql$insert into app.feedback_events(company_id,role_id,candidacy_id,kind,structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131',%L,'cpl_approval',
  '{"schemaVersion":2,"sourceKind":"approval","tags":["a"]}','member','00000000-0000-4000-8000-000000019111',pg_catalog.now(),'review_action',pg_catalog.gen_random_uuid())$sql$, :'c6'),
  '23514',null,'an approval without a reason code is refused by the table');
select throws_ok(format($sql$insert into app.feedback_events(company_id,role_id,candidacy_id,kind,reason_code,structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131',%L,'cpl_approval','strong_trajectory',
  '{"schemaVersion":2,"sourceKind":"approval","tags":["a"]}','member','00000000-0000-4000-8000-000000019111',pg_catalog.now(),'message',pg_catalog.gen_random_uuid())$sql$, :'c6'),
  '23514',null,'an approval about something other than a review action is refused by the table');
select lives_ok(format($sql$insert into app.feedback_events(company_id,role_id,candidacy_id,kind,reason_code,structured_feedback_json,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131',%L,'cpl_approval','strong_trajectory',
  '{"schemaVersion":2,"sourceKind":"approval","tags":["strong_trajectory"]}','member','00000000-0000-4000-8000-000000019111',pg_catalog.now(),'review_action',pg_catalog.gen_random_uuid())$sql$, :'c6'),
  'a well-formed approval event is accepted by the table');
select lives_ok(format($sql$insert into app.feedback_events(company_id,role_id,candidacy_id,kind,reason_code,actor_kind,actor_member_id,occurred_at,source_type,source_id)
  values ('00000000-0000-4000-8000-000000019121','00000000-0000-4000-8000-000000019131',%L,'cpl_rejection','too_senior','member','00000000-0000-4000-8000-000000019111',pg_catalog.now(),'review_action',pg_catalog.gen_random_uuid())$sql$, :'c6'),
  'a rejection event is unaffected by the approval shape check');

-- Reject still speaks catalogue version 1 and accepts the version 2 context.
set local role provena_web;
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101','00000000-0000-4000-8000-000000019131',:'apr_run_id'::uuid,:'r6'::uuid,:'c6'::uuid,:'p6'::uuid,'00000000-0000-4000-8000-000000019171',0,'pending','00000000-0000-4000-8000-000000019187',pg_catalog.gen_random_uuid(),'standard','too_senior',2,null,null,null,:'k2'::jsonb || '{"firstReasonCode":"too_senior"}'::jsonb)),
  'reason_invalid','Reject does not accept the approval catalogue version');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101','00000000-0000-4000-8000-000000019131',:'apr_run_id'::uuid,:'r6'::uuid,:'c6'::uuid,:'p6'::uuid,'00000000-0000-4000-8000-000000019171',0,'pending','00000000-0000-4000-8000-000000019187',pg_catalog.gen_random_uuid(),'standard','too_senior',1,null,null,'Scope too wide',:'k2'::jsonb || '{"firstReasonCode":"too_senior"}'::jsonb)),
  'rejected','Reject accepts a version 2 context with the standard as the first reason');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000019111','00000000-0000-4000-8000-000000019101','00000000-0000-4000-8000-000000019131',:'apr_run_id'::uuid,:'r6'::uuid,:'c6'::uuid,:'p6'::uuid,'00000000-0000-4000-8000-000000019171',0,'pending','00000000-0000-4000-8000-000000019187',pg_catalog.gen_random_uuid(),'standard','too_senior',1,null,null,'Scope too wide',:'k2'::jsonb || '{"firstReasonCode":"too_senior","dwellMs":1,"dialogOpenMs":2}'::jsonb)),
  'replayed','Reject replays when only the dwell and the dialog time differ');
set local role provena_migrator;
select is((select decision_context_json->>'dialogOpenMs' from app.review_actions where sourcing_run_result_id = :'r6'::uuid), '4210', 'the rejection carries the dialog time');
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id = :'c6'::uuid and kind = 'cpl_rejection' and source_type = 'review_action' and structured_feedback_json->>'sourceKind' = 'standard'), 1, 'the rejection saved its one standard reason');

select * from finish();
rollback;
