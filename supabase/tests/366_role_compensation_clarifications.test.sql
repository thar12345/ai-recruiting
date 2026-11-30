begin;
select plan(45);
grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000366' || pg_catalog.lpad(n::text,5,'0'))::uuid
$$;
grant execute on function pg_temp.id(integer) to public;

select has_table('app','role_compensation_clarifications','confirmed clarifications have durable storage');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.role_compensation_clarifications'::pg_catalog.regclass),'clarifications have RLS');
select ok(not pg_catalog.has_table_privilege('provena_web','app.role_compensation_clarifications','SELECT,INSERT,UPDATE,DELETE'),'the web runtime cannot access clarification rows directly');
select ok(not pg_catalog.has_table_privilege('provena_worker','app.role_compensation_clarifications','SELECT,INSERT,UPDATE,DELETE'),'the worker cannot access clarification rows directly');
select ok(pg_catalog.has_table_privilege('provena_backup','app.role_compensation_clarifications','SELECT'),'backup can read the confirmed default');
select ok(not pg_catalog.has_function_privilege('provena_web','private.role_compensation_policy(uuid)','EXECUTE'),'the default resolver stays internal');

insert into auth.users(id) values(pg_temp.id(1)),(pg_temp.id(2));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.id(11),pg_temp.id(1),'comp-confirm-a@example.test','Comp Confirm A'),
  (pg_temp.id(12),pg_temp.id(2),'comp-confirm-b@example.test','Comp Confirm B');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.id(21),'Comp Confirmation','comp-confirmation-366','UTC',pg_temp.id(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
select pg_temp.id(30+n),pg_temp.id(21),'Comp Role '||n,'active'::app.role_status,'UTC',pg_temp.id(11)
from pg_catalog.generate_series(1,7)n;
insert into app.role_brains(id,role_id)
select pg_temp.id(40+n),pg_temp.id(30+n) from pg_catalog.generate_series(1,7)n;
insert into app.role_brain_versions(
  id,role_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
)
select pg_temp.id(50+n),pg_temp.id(40+n),1,'human_edit'::app.brain_version_source,1,'comp-clarification-'||n,'{}'::jsonb,pg_temp.id(11)
from pg_catalog.generate_series(1,7)n;
update app.role_brains b set current_version_id=v.id,latest_approved_version_id=v.id
from app.role_brain_versions v where v.role_brain_id=b.id and v.content_checksum like 'comp-clarification-%';
insert into app.agent_conversations(id,owner_member_id,company_id,role_id)
select pg_temp.id(80+n),pg_temp.id(11),pg_temp.id(21),pg_temp.id(30+n)
from pg_catalog.generate_series(1,7)n;
insert into app.agent_sourcing_briefs(
  id,conversation_id,company_id,role_id,version_number,brief_json,source,
  created_by_member_id
)
select pg_temp.id(90+n),pg_temp.id(80+n),pg_temp.id(21),pg_temp.id(30+n),1,
  pg_catalog.jsonb_build_object('schemaVersion',1,'roleBrainVersionId',pg_temp.id(case when n=4 then 51 else 50+n end),
    'items',pg_catalog.jsonb_build_object('compensation',pg_catalog.jsonb_build_object('status','answered','source',case when n=6 then 'agent' else 'member' end,
      'answer',pg_catalog.jsonb_build_object('currency','CAD','min',200000,'max',250000,'note','annual total comp')))),
  'member',pg_temp.id(case when n=3 then 12 else 11 end)
from pg_catalog.generate_series(1,7)n;
insert into app.strategies(id,role_id,current_version_id,latest_approved_version_id)
select pg_temp.id(60+n),pg_temp.id(30+n),pg_temp.id(70+n),pg_temp.id(70+n)
from pg_catalog.generate_series(1,7)n;
insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,filters_json,
  filters_display_text,criteria_display_text,change_reason,created_by_member_id,
  prompt_text,query_plan_json,agent_sourcing_brief_id
)
select pg_temp.id(70+n),pg_temp.id(60+n),1,'human_edit'::app.strategy_version_source,pg_temp.id(50+n),
  '{"kind":"checklist","schemaVersion":2,"queryPlan":{"schemaVersion":1,"variants":[{"query":"synthetic software engineers","numResults":10}]},"ranking":[],"requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Synthetic engineers','No extra criteria','Compensation confirmation fixture',pg_temp.id(11),'Synthetic engineers',
  '{"schemaVersion":1,"variants":[{"query":"synthetic software engineers","numResults":10}]}'::jsonb,pg_temp.id(90+n)
from pg_catalog.generate_series(1,7)n;
reset role;

create function pg_temp.policy(
  n integer,source text default 'role_clarification',maximum integer default 250000
) returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_build_object(
    'budgets',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'basis','total','currency','CAD','period','annual','min',200000,'max',maximum)),
    'source',source,'roleBrainVersionId',pg_temp.id(50+n))
$$;
create function pg_temp.request(
  n integer,policy jsonb,key text default null
) returns text language sql as $$
  select outcome from private.request_sourcing_run_with_compensation(
    pg_temp.id(11),pg_temp.id(1),pg_temp.id(30+n),pg_temp.id(70+n),0,100,null,
    coalesce(key,'comp-clarification-'||n),pg_catalog.gen_random_uuid(),50,null,
    null,current_date,pg_temp.id(60+n),'exa_search',null,null,policy)
$$;
grant execute on function pg_temp.policy(integer,text,integer),pg_temp.request(integer,jsonb,text) to public;

set local role provena_web;
select is((select policy_json->>'source' from private.load_sourcing_compensation_policy(pg_temp.id(11),pg_temp.id(1),pg_temp.id(31),null)),'unresolved','an ambiguous role starts without an inferred budget');
select is(pg_temp.request(1,pg_temp.policy(1)),'created','a confirmed member-authored clarification starts the search');
select is((select policy_json from private.load_sourcing_compensation_policy(pg_temp.id(11),pg_temp.id(1),pg_temp.id(31),null)),pg_temp.policy(1),'a fresh search reads the remembered role default');
select is(pg_temp.request(1,pg_temp.policy(1)),'replayed','a repeated confirmation reuses its search');
select is(pg_temp.request(1,pg_temp.policy(1,'role_clarification',260000),'conflict-default'),'invalid_request','an old or contradictory brief cannot replace the first clarification');
select is(pg_temp.request(2,pg_temp.policy(2,'search_override',280000)),'created','a search override can confirm a different cap');
select is((select policy_json->>'source' from private.load_sourcing_compensation_policy(pg_temp.id(11),pg_temp.id(1),pg_temp.id(32),null)),'unresolved','a search-only override leaves the role default unresolved');
select is(pg_temp.request(3,pg_temp.policy(3)),'invalid_request','another Member''s brief cannot establish the default');
select is((select outcome from private.request_sourcing_run_with_compensation(
  pg_temp.id(11),pg_temp.id(1),pg_temp.id(32),pg_temp.id(71),0,100,null,
  'wrong-role-clarification',pg_catalog.gen_random_uuid(),50,null,null,current_date,
  pg_temp.id(61),'exa_search',null,null,pg_temp.policy(1))),
  'invalid_request','a brief belonging to another role cannot establish its default');

select is(pg_temp.request(4,pg_temp.policy(4)),'invalid_request','a brief from a different approved version is refused');
select is(pg_temp.request(5,pg_temp.policy(5,'role_clarification',260000)),'invalid_request','the confirmed amount must equal the supplied answer');
select is(pg_temp.request(6,pg_temp.policy(6)),'invalid_request','agent-authored compensation cannot become a remembered Member answer');
select is(pg_temp.request(7,pg_temp.policy(1)),'role_brain_not_approved','the policy version must match the search version');
select is((select outcome from private.load_sourcing_compensation_policy(pg_temp.id(11),pg_temp.id(2),pg_temp.id(31),null)),'actor_forbidden','reading the saved default still validates the actor pair');
reset role;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.role_compensation_clarifications),1,'only the successful clarification writes a remembered default');
select is((select pg_catalog.count(*)::integer from app.sourcing_runs where role_id in(select pg_temp.id(30+n) from pg_catalog.generate_series(3,7)n)),0,'refused clarifications create no search or paid work');
select is((select source_brief_id from app.role_compensation_clarifications where role_brain_version_id=pg_temp.id(51)),pg_temp.id(91),'the default retains the immutable source brief');
select is((select confirmed_by_member_id from app.role_compensation_clarifications where role_brain_version_id=pg_temp.id(51)),pg_temp.id(11),'the default records the confirming Member');
select throws_ok($$update app.role_compensation_clarifications set policy_json=policy_json where role_brain_version_id=pg_temp.id(51)$$,'P0001','A confirmed role compensation clarification is immutable.','a confirmed default cannot be edited in place');
select throws_ok($$delete from app.role_compensation_clarifications where role_brain_version_id=pg_temp.id(51)$$,'P0001','A confirmed role compensation clarification is immutable.','a confirmed default cannot be deleted in place');
update app.sourcing_runs set status='completed'::app.run_status,
  completed_at=pg_catalog.transaction_timestamp(),stop_reason='pool_exhausted'
where role_id=pg_temp.id(31);
reset role;
set local role provena_web;
select is(pg_temp.request(1,pg_temp.policy(1,'search_override',280000),'override-existing-default'),'created',
  'an existing remembered budget can be overridden for a fresh search');
select is((select policy_json from private.load_sourcing_compensation_policy(pg_temp.id(11),pg_temp.id(1),pg_temp.id(31),null)),pg_temp.policy(1),
  'the override leaves the remembered default unchanged');
reset role;
set local role provena_migrator;
insert into app.role_brain_versions(
  id,role_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
)
values(pg_temp.id(151),pg_temp.id(41),2,'human_edit'::app.brain_version_source,1,'comp-new-approved-version','{}'::jsonb,pg_temp.id(11));
update app.role_brains set current_version_id=pg_temp.id(151),latest_approved_version_id=pg_temp.id(151) where id=pg_temp.id(41);
reset role;
set local role provena_web;
select is((select policy_json->>'source' from private.load_sourcing_compensation_policy(pg_temp.id(11),pg_temp.id(1),pg_temp.id(31),null)),'unresolved','a newly approved Role Brain version gets its own unresolved default');
reset role;
create temporary table normal_compensation_claim(payload jsonb) on commit drop;
grant all on normal_compensation_claim to public;
set local role provena_migrator;
insert into app.people(id,full_name) values(pg_temp.id(201),'Synthetic compensation admission');
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
values(pg_temp.id(202),pg_temp.id(201),5,'Synthetic compensation admission','{"schemaVersion":5,"profileText":"Built software systems."}'::jsonb,'comp-source-admission',pg_catalog.transaction_timestamp());
insert into app.candidate_compensation_estimates(id,profile_snapshot_id,person_id,role_id,sourcing_run_id,prompt_version_id)
select pg_temp.id(203),pg_temp.id(202),pg_temp.id(201),r.role_id,r.id,p.id
from app.sourcing_runs r cross join app.ai_prompt_versions p
where r.role_id=pg_temp.id(32) and p.capability='candidate_compensation_estimation' and p.version_number=1;
reset role;
set local role provena_worker;
insert into normal_compensation_claim select private.claim_candidate_compensation(pg_temp.id(203));
select is((select payload->>'outcome' from normal_compensation_claim),'busy','a queued normal search preserves its discovery budget');
select ok((select (payload->>'retryAt')::timestamptz>pg_catalog.transaction_timestamp() and (payload->>'retryAt')::timestamptz<=pg_catalog.transaction_timestamp()+interval '30 seconds' from normal_compensation_claim),'normal search admission gives a bounded future recheck');
select is(private.dead_letter_candidate_compensation(pg_temp.id(203))->>'outcome','busy','a waiting normal search cannot exhaust the estimate');
reset role;
set local role provena_migrator;
select is((select status || ':' || charged_micro_usd::text || ':' || (ai_run_id is null)::text from app.candidate_compensation_estimates where id=pg_temp.id(203)),'queued:0:true','waiting creates no AI attempt or reserved compensation charge');
update app.sourcing_runs set status='running'::app.run_status where role_id=pg_temp.id(32);
reset role;
set local role provena_worker;
select is(private.claim_candidate_compensation(pg_temp.id(203))->>'outcome','busy','a running normal search also keeps its compensation queued');
reset role;
set local role provena_migrator;
select is((select cost_micro_usd from app.sourcing_runs where role_id=pg_temp.id(32)),0::bigint,'compensation waiting never consumes search discovery spend');
update app.sourcing_runs set status='completed'::app.run_status,completed_at=pg_catalog.transaction_timestamp(),stop_reason='pool_exhausted' where role_id=pg_temp.id(32);
reset role;
set local role provena_worker;
select is(private.claim_candidate_compensation(pg_temp.id(203))->>'outcome','claimed','a finished normal search can admit its first estimate');
reset role;
set local role provena_web;
select is(pg_temp.request(2,pg_temp.policy(2,'search_override',280000),'compensation-stop-admission'),'created','a fresh normal search starts before the Member stops it');
reset role;
set local role provena_migrator;
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
values(pg_temp.id(204),pg_temp.id(201),5,'Synthetic compensation admission','{"schemaVersion":5,"profileText":"Built software systems."}'::jsonb,'comp-source-stopped',pg_catalog.transaction_timestamp());
insert into app.candidate_compensation_estimates(id,profile_snapshot_id,person_id,role_id,sourcing_run_id,prompt_version_id)
select pg_temp.id(205),pg_temp.id(204),pg_temp.id(201),r.role_id,r.id,p.id
from app.sourcing_runs r cross join app.ai_prompt_versions p
where r.role_id=pg_temp.id(32) and r.status='queued'::app.run_status and p.capability='candidate_compensation_estimation' and p.version_number=1;
reset role;
create temporary table stopped_compensation_run(id uuid) on commit drop;
grant all on stopped_compensation_run to public;
set local role provena_migrator;
insert into stopped_compensation_run select sourcing_run_id from app.candidate_compensation_estimates where id=pg_temp.id(205);
reset role;
set local role provena_web;
select is((select outcome from private.stop_sourcing_run(pg_temp.id(11),pg_temp.id(1),pg_temp.id(32),
  (select id from stopped_compensation_run),
  pg_catalog.gen_random_uuid())),'stopped','the Member stops the pending source search');
reset role;
set local role provena_worker;
select is(private.claim_candidate_compensation(pg_temp.id(205))->>'outcome','unavailable','Stop prevents a queued estimate from making a new paid call');
reset role;
set local role provena_migrator;
select is((select status || ':' || failure_code || ':' || reserved_micro_usd::text || ':' || charged_micro_usd::text || ':' || (ai_run_id is null)::text from app.candidate_compensation_estimates where id=pg_temp.id(205)),'unavailable:source_cancelled:0:0:true','a stopped source has no compensation reserve or AI attempt');
select is((select r.cost_micro_usd from app.sourcing_runs r join app.candidate_compensation_estimates e on e.sourcing_run_id=r.id where e.id=pg_temp.id(205)),0::bigint,'Stop preserves the unspent provider budget');
reset role;
-- Older workers may already have admitted a provider call when Stop cancels its source.
set local role provena_migrator;
update app.sourcing_runs set status='cancelled'::app.run_status where id=(select sourcing_run_id from app.candidate_compensation_estimates where id=pg_temp.id(203));
update normal_compensation_claim set payload=pg_catalog.jsonb_build_object('claimToken',(select claim_token from app.candidate_compensation_estimates where id=pg_temp.id(203)));
reset role;
set local role provena_worker;
select is(private.claim_candidate_compensation(pg_temp.id(203))->>'outcome','busy','Stop never dispatches an already-admitted provider attempt twice');
select is(private.settle_candidate_compensation(pg_temp.id(203),(select (payload->>'claimToken')::uuid from normal_compensation_claim),null,'provider_unavailable',10,20,2200,'calculated'),'settled','an in-flight provider attempt can still settle its measured cost after Stop');
reset role;
set local role provena_migrator;
select is((select r.cost_micro_usd from app.sourcing_runs r join app.candidate_compensation_estimates e on e.sourcing_run_id=r.id where e.id=pg_temp.id(203)),2200::bigint,'in-flight settlement replaces the reservation on a stopped source');
select is((select a.cost_calculation_status || ':' || a.cost_micro_usd::text from app.ai_runs a join app.candidate_compensation_estimates e on e.ai_run_id=a.id where e.id=pg_temp.id(203)),'calculated:2200','the AI ledger preserves the measured cost after Stop');
reset role;
select * from finish();
rollback;
