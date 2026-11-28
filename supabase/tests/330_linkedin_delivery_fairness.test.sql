begin;
select no_plan();
grant provena_web,provena_worker,provena_release_operator to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('33000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
-- Operator doors run under provena_release_operator, which has no access to the
-- pgTAP extension schema, so only the door call switches role; every
-- assertion runs as the session owner.
create function pg_temp.as_operator(p_statement text) returns jsonb language plpgsql as $f$
declare result_value jsonb;
begin
  execute 'set local role provena_release_operator';
  execute p_statement into result_value;
  execute 'reset role';
  return result_value;
end
$f$;
create temporary table results(name text primary key,result jsonb);
grant select,insert,update on results to provena_migrator,provena_worker,provena_web,provena_release_operator;
create function pg_temp.r(p_name text) returns jsonb language sql stable as $f$ select result from results where name=p_name; $f$;
create function pg_temp.claims(p_name text) returns jsonb language sql stable as $f$ select result->'claims' from results where name=p_name; $f$;
create function pg_temp.claim_of(p_name text,p_index integer) returns jsonb language sql stable as $f$ select result->'claims'->p_index from results where name=p_name; $f$;
create function pg_temp.admit(p_claim jsonb) returns jsonb language sql as $f$
 select private.admit_linkedin_delivery_effect((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,(p_claim->>'subjectId')::uuid);
$f$;
create function pg_temp.mark(p_claim jsonb,p_credential text default repeat('a',64)) returns jsonb language sql as $f$
 select private.mark_linkedin_delivery_dispatching((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,(p_claim->>'subjectId')::uuid,p_credential);
$f$;
create function pg_temp.record(p_claim jsonb,p_result jsonb) returns jsonb language sql as $f$
 select private.record_linkedin_delivery_result((p_claim->>'dispatchId')::uuid,(p_claim->>'claimToken')::uuid,(p_claim->>'claimGeneration')::bigint,p_result);
$f$;
grant execute on function pg_temp.lid(integer),pg_temp.r(text),pg_temp.claims(text),pg_temp.claim_of(text,integer),pg_temp.admit(jsonb),pg_temp.mark(jsonb,text),pg_temp.record(jsonb,jsonb)
 to provena_migrator,provena_worker,provena_web,provena_release_operator;

-- Fixture through the real doors: one Company, one hiring manager sender
-- attached to Role A (four candidates) and Role B (two candidates).
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin330@example.test','Delivery CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.lid(21),'Company A','linkedin330-a','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.lid(31),pg_temp.lid(21),'Role A','active','UTC',pg_temp.lid(11)),(pg_temp.lid(32),pg_temp.lid(21),'Role B','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.lid(21),pg_temp.lid(41),'330','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-330/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'3301','Taylor Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(71),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(11)),(pg_temp.lid(72),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
(pg_temp.lid(81),pg_temp.lid(71),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('1',64)),(pg_temp.lid(82),pg_temp.lid(72),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('2',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
select version.id,1,0,'Hello','<p>Plain email copy</p>','[]'::jsonb from app.campaign_versions version where version.id in (pg_temp.lid(81),pg_temp.lid(82));
update app.campaigns set current_version_id=case id when pg_temp.lid(71) then pg_temp.lid(81) else pg_temp.lid(82) end where id in (pg_temp.lid(71),pg_temp.lid(72));
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub330-a',now(),repeat('1',64)),(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub330-b',now(),repeat('2',64));
create temporary table candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid);
grant select on candidates to provena_web,provena_worker,provena_migrator;
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id)
select slot,case when slot<=105 then pg_temp.lid(31) else pg_temp.lid(32) end,case when slot<=105 then pg_temp.lid(71) else pg_temp.lid(72) end,
  case when slot<=105 then pg_temp.lid(81) else pg_temp.lid(82) end,case when slot<=105 then pg_temp.lid(91) else pg_temp.lid(92) end,pg_temp.lid(1000+slot),pg_temp.lid(2000+slot)
from pg_catalog.generate_series(1,108) slot;
insert into app.people(id,full_name) select person_id,'Ada Example'||slot from candidates;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
select person_id,'linkedin_url','https://www.linkedin.com/in/ada-330-'||slot||'/','linkedin.com/in/ada-330-'||slot,true,now(),now() from candidates;
update candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'delivery330',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
-- Distinct enrichment times make the FIFO order within each Role explicit.
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),case when slot between 101 and 105 then now()-interval '2 days'+slot*interval '1 minute' else now()-interval '1 day'+slot*interval '1 minute' end,now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach330-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach330-b',pg_temp.lid(902)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy330-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy330-b',pg_temp.lid(902)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32)));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,2,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid);
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,2,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid);
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(pg_temp.r('copy-a')->>'versionId')::uuid,(pg_temp.r('state-a')#>>'{snapshot,sender,id}')::uuid,3,'activate330-a',pg_temp.lid(901))->>'outcome','activated','Role A activated');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(pg_temp.r('copy-b')->>'versionId')::uuid,(pg_temp.r('state-b')#>>'{snapshot,sender,id}')::uuid,3,'activate330-b',pg_temp.lid(902))->>'outcome','activated','Role B activated');
set local role provena_worker;
insert into results select 'admit-'||slot,private.admit_linkedin_candidate(membership_id,pg_temp.lid(901)) from candidates where slot not between 101 and 105 order by slot;
select is((select pg_catalog.count(*)::integer from results where name like 'admit-%' and result->>'outcome'='admitted'),103,'one hundred Role A and three Role B candidates admitted');
insert into results values('stage-a',private.request_linkedin_stage_for_enrollment((pg_temp.r('admit-1')->>'enrollmentId')::uuid,'invite',pg_temp.lid(901))),
('stage-b',private.request_linkedin_stage_for_enrollment((pg_temp.r('admit-106')->>'enrollmentId')::uuid,'invite',pg_temp.lid(902)));
set local role provena_migrator;
-- Calendar-verified preparation is out of scope here; the stage is settled prepared by its owner.
update app.linkedin_campaign_stages set provider_list_id=case role_id when pg_temp.lid(31) then '100' else '101' end,provider_campaign_id=case role_id when pg_temp.lid(31) then '200' else '201' end,
  status='prepared',claim_token=null,lease_expires_at=null where company_id=pg_temp.lid(21);
select is((select pg_catalog.count(*)::integer from app.linkedin_stage_participations where company_id=pg_temp.lid(21)),103,'every admitted enrollment is bound to its Role stage');
update app.linkedin_delivery_policy set invite_daily_cap=100,invite_weekly_cap=500;
-- Widen the window so the suite does not depend on the hour it runs.
update app.linkedin_delivery_policy set window_start_minute=0,window_end_minute=1440;

set local role provena_worker;
reset role;
reset role;
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'330',repeat('a',64),repeat('f',64),
  array['calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour'],now()+interval '60 days',pg_temp.lid(11),pg_temp.lid(701),pg_temp.lid(901))$op$)->>'outcome','recorded','evidence recorded');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('330',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import'],'{}'::uuid[],
  now()-interval '1 minute',now()+interval '30 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(710),pg_temp.lid(901))$op$)->>'outcome','authorized','invitations granted');
reset role;

-- The oldest Role A head is held by a control: it is skipped, never blocks its Role.
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='held' where kind='request' and sequence_enrollment_id=(pg_temp.r('admit-1')->>'enrollmentId')::uuid;
reset role;

create temporary table served(position integer primary key,role_id uuid,enrollment_id uuid,claim jsonb);
grant select,insert on served to provena_worker,provena_migrator;
create function pg_temp.claim_one(p_position integer) returns void language sql as $f$
 insert into served(position,role_id,enrollment_id,claim)
 select p_position,(claim->>'roleId')::uuid,(claim->>'enrollmentId')::uuid,claim
 from pg_catalog.jsonb_array_elements(private.claim_linkedin_delivery_slots(1,pg_catalog.gen_random_uuid(),300,repeat('a',64))->'claims') claim where claim->>'companyId'=pg_temp.lid(21)::text;
$f$;
grant execute on function pg_temp.claim_one(integer) to provena_worker;

-- 100 ready on Role A against 3 on Role B: turns alternate until B is empty.
set local role provena_worker;
select pg_temp.claim_one(position) from pg_catalog.generate_series(1,4) position;
reset role;
select is((select pg_catalog.array_agg(case role_id when pg_temp.lid(31) then 'A' else 'B' end order by position) from served),array['A','B','A','B'],
  'a Role with 100 ready candidates and a Role with 3 alternate');
select is((select enrollment_id from served where position=1),(pg_temp.r('admit-2')->>'enrollmentId')::uuid,'the held head is skipped for the next eligible candidate in FIFO order');
select is((select enrollment_id from served where position=3),(pg_temp.r('admit-3')->>'enrollmentId')::uuid,'Role A continues in strict FIFO order');

-- Steady inflow on Role A, each newcomer older in FIFO than everything queued,
-- never starves Role B.
set local role provena_worker;
insert into results values('late-101',private.admit_linkedin_candidate(pg_temp.lid(2101),pg_temp.lid(901)));
select private.request_linkedin_stage_for_enrollment((pg_temp.r('late-101')->>'enrollmentId')::uuid,'invite',pg_temp.lid(901));
select pg_temp.claim_one(5);
insert into results values('late-102',private.admit_linkedin_candidate(pg_temp.lid(2102),pg_temp.lid(901)));
select private.request_linkedin_stage_for_enrollment((pg_temp.r('late-102')->>'enrollmentId')::uuid,'invite',pg_temp.lid(901));
select pg_temp.claim_one(6);
insert into results values('late-103',private.admit_linkedin_candidate(pg_temp.lid(2103),pg_temp.lid(901)));
select private.request_linkedin_stage_for_enrollment((pg_temp.r('late-103')->>'enrollmentId')::uuid,'invite',pg_temp.lid(901));
select pg_temp.claim_one(7);
select pg_temp.claim_one(8);
reset role;
select is((select pg_catalog.array_agg(case role_id when pg_temp.lid(31) then 'A' else 'B' end order by position) from served where position between 5 and 8),array['A','B','A','A'],
  'Role B keeps its turn under steady Role A inflow and Role A continues once B is empty');
select is((select enrollment_id from served where position=5),(pg_temp.r('late-101')->>'enrollmentId')::uuid,'an older newcomer goes first within its own Role');
select is((select pg_catalog.count(distinct role_id)::integer from served where role_id=pg_temp.lid(32)),1,'every Role B candidate was served');
select is((select pg_catalog.count(*)::integer from served where role_id=pg_temp.lid(32)),3,'Role B was served all three of its candidates');
select is((select pg_catalog.count(*)::integer from served),8,'one slot was claimed per call');

-- A reservation carried over from an earlier budget day is refunded and
-- replaced by one on the current day at the mark.
savepoint carried_over;
set local role provena_worker;
select is(private.admit_linkedin_delivery_effect((claim->>'dispatchId')::uuid,(claim->>'claimToken')::uuid,(claim->>'claimGeneration')::bigint,(claim->>'subjectId')::uuid)->>'outcome',
  'admitted','the first served invitation is admitted') from served where position=1;
reset role;
set local role provena_migrator;
insert into app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind,cap,manual_reserve,consumed)
values(pg_temp.lid(51),private.linkedin_budget_day(clock_timestamp())-1,'invite',100,0,1);
alter table app.linkedin_action_admissions disable trigger linkedin_action_admissions_immutable;
update app.linkedin_action_admissions set budget_day=budget_day-1 where dispatch_id=(select (claim->>'dispatchId')::uuid from served where position=1);
alter table app.linkedin_action_admissions enable trigger linkedin_action_admissions_immutable;
reset role;
set local role provena_worker;
select is(private.mark_linkedin_delivery_dispatching((claim->>'dispatchId')::uuid,(claim->>'claimToken')::uuid,(claim->>'claimGeneration')::bigint,(claim->>'subjectId')::uuid,repeat('a',64)),
  '{"outcome":"dispatching"}'::jsonb,'the mark proceeds on a current-day reservation') from served where position=1;
reset role;
set local role provena_migrator;
select is((select pg_catalog.array_agg(pg_catalog.jsonb_build_object('day',admission.budget_day=private.linkedin_budget_day(clock_timestamp()),'refund',refund.reason) order by admission.reservation_number)
  from app.linkedin_action_admissions admission left join app.linkedin_action_refunds refund on refund.admission_id=admission.id
  where admission.dispatch_id=(select (claim->>'dispatchId')::uuid from served where position=1)),
  array['{"day":false,"refund":"carried_over"}'::jsonb,'{"day":true,"refund":null}'::jsonb],'yesterday''s reservation is refunded as carried over and today''s replaces it');
rollback to carried_over;
reset role;

-- A provider campaign left paused by Resume is never delivered into.
savepoint provider_paused;
set local role provena_migrator;
insert into app.linkedin_role_resumes(id,company_id,role_id,from_generation,to_generation,actor_member_id,idempotency_key,review_fingerprint,correlation_id)
values(pg_temp.lid(950),pg_temp.lid(21),pg_temp.lid(31),1,2,pg_temp.lid(11),'resume330',repeat('a',64),pg_temp.lid(951));
insert into app.linkedin_control_executions(operation,company_id,role_id,stage_id,provider_campaign_id,state,possible_dispatch_at,observed_at,observed_campaign_status,closed_by_resume_id)
select 'pause_campaign',stage.company_id,stage.role_id,stage.id,stage.provider_campaign_id,'observed_paused',clock_timestamp(),clock_timestamp(),'PAUSED',pg_temp.lid(950)
from app.linkedin_campaign_stages stage where stage.role_id=pg_temp.lid(31) and stage.stage='invite';
select is(private.linkedin_delivery_scope_refusal((select id from app.linkedin_campaign_stages where role_id=pg_temp.lid(31) and stage='invite'),null,'invite_import'),
  'provider_campaign_paused','a stage whose pause Resume closed refuses until a proven restart exists');
select is(private.linkedin_delivery_dispatch_refusal(dispatch),'provider_campaign_paused','an already claimed dispatch on that stage is refused at the mark')
from app.linkedin_delivery_dispatches dispatch where dispatch.id=(select (claim->>'dispatchId')::uuid from served where position=3);
insert into results values('budget-before-paused',(select pg_catalog.to_jsonb(budget.consumed) from app.linkedin_sender_action_budgets budget
  where budget.physical_sender_id=pg_temp.lid(51) and budget.action_kind='invite' and budget.budget_day=private.linkedin_budget_day(clock_timestamp())));
reset role;
set local role provena_worker;
select pg_temp.claim_one(9);
reset role;
select is((select pg_catalog.count(*)::integer from served where position=9),0,'no Role A invitation is claimed into the paused provider campaign');
set local role provena_migrator;
select is((select pg_catalog.to_jsonb(budget.consumed) from app.linkedin_sender_action_budgets budget
  where budget.physical_sender_id=pg_temp.lid(51) and budget.action_kind='invite' and budget.budget_day=private.linkedin_budget_day(clock_timestamp())),pg_temp.r('budget-before-paused'),
  'skipped heads reserve no budget');
reset role;
rollback to provider_paused;

-- A pause of a never-started draft makes no Pause request, and its Resume
-- leaves nothing paused at HeyReach.
savepoint draft_pause;
set local role provena_migrator;
insert into app.linkedin_control_executions(id,operation,company_id,role_id,stage_id,provider_campaign_id,state,claim_token,claim_generation,lease_expires_at)
select pg_temp.lid(960),'pause_campaign',stage.company_id,stage.role_id,stage.id,stage.provider_campaign_id,'claimed',pg_temp.lid(961),1,clock_timestamp()+interval '5 minutes'
from app.linkedin_campaign_stages stage where stage.role_id=pg_temp.lid(31) and stage.stage='invite';
reset role;
set local role provena_worker;
select is(private.record_linkedin_control_draft_inactive(pg_temp.lid(960),pg_temp.lid(962),1)->>'outcome','stale','another claim token cannot record the draft pause');
select is(private.record_linkedin_control_draft_inactive(pg_temp.lid(960),pg_temp.lid(961),1),'{"outcome":"recorded","state":"observed_inactive"}'::jsonb,
  'a pause of a draft no Start reached is observed inactive with no provider call');
select is(private.record_linkedin_control_draft_inactive(pg_temp.lid(960),pg_temp.lid(961),1)->>'outcome','stale','the claim is released');
reset role;
set local role provena_migrator;
select ok((select state='observed_inactive' and observed_campaign_status='DRAFT' and possible_dispatch_at is null and dispatch_generation is null and claim_token is null
  from app.linkedin_control_executions where id=pg_temp.lid(960)),'the execution keeps no possible dispatch');
select is((select pg_catalog.array_agg(kind||':'||campaign_status) from app.linkedin_control_observations where execution_id=pg_temp.lid(960)),array['readback:DRAFT'],
  'the DRAFT read is the evidence');
insert into app.linkedin_role_resumes(id,company_id,role_id,from_generation,to_generation,actor_member_id,idempotency_key,review_fingerprint,correlation_id)
values(pg_temp.lid(963),pg_temp.lid(21),pg_temp.lid(31),1,2,pg_temp.lid(11),'resume330-draft',repeat('b',64),pg_temp.lid(964));
update app.linkedin_control_executions set closed_by_resume_id=pg_temp.lid(963),revision=revision+1 where id=pg_temp.lid(960);
select is(private.linkedin_delivery_scope_refusal((select id from app.linkedin_campaign_stages where role_id=pg_temp.lid(31) and stage='invite'),null,'invite_import'),null,
  'after Resume, a stage whose pause never reached HeyReach takes imports again');
reset role;
rollback to draft_pause;

-- A paused Role's heads are skipped at the claim without reserving budget.
set local role provena_web;
select is(private.pause_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('companyId',pg_temp.lid(21),'roleId',pg_temp.lid(31),
  'expectedGeneration','1','idempotencyKey',pg_temp.lid(960),'correlationId',pg_temp.lid(961)))->>'outcome','paused','Role A paused');
set local role provena_migrator;
insert into results values('budget-before-pause',(select pg_catalog.to_jsonb(budget.consumed) from app.linkedin_sender_action_budgets budget
  where budget.physical_sender_id=pg_temp.lid(51) and budget.action_kind='invite' and budget.budget_day=private.linkedin_budget_day(clock_timestamp())));
set local role provena_worker;
select pg_temp.claim_one(10);
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from served where position=10),0,'a paused Role is not claimed');
select is((select pg_catalog.to_jsonb(budget.consumed) from app.linkedin_sender_action_budgets budget
  where budget.physical_sender_id=pg_temp.lid(51) and budget.action_kind='invite' and budget.budget_day=private.linkedin_budget_day(clock_timestamp())),pg_temp.r('budget-before-pause'),
  'paused heads reserve no budget');
reset role;

select * from finish();
rollback;
