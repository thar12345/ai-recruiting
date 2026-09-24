-- CE-03/M4: synthetic upstream publication evidence and injected provider results.
-- No provider is called. All worker doors execute as provena_worker below.
begin;
select no_plan();
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.ce_id(n integer) returns uuid language sql immutable as $fn$
  select ('40000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
insert into auth.users(id) values(pg_temp.ce_id(1)),(pg_temp.ce_id(2));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.ce_id(11),pg_temp.ce_id(1),'enrichment-cpl@example.test','Enrichment CPL'),
  (pg_temp.ce_id(12),pg_temp.ce_id(2),'enrichment-other@example.test','Other CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.ce_id(20),'Enrichment synthetic Company','enrichment-ledger-test','UTC',pg_temp.ce_id(11));
create temporary table ce_cases(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,request_id uuid,member_id uuid,person_id uuid,work_id uuid) on commit drop;
create temporary table ce_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on ce_results to provena_worker,provena_web;
grant select on ce_cases to provena_worker,provena_web;
create function pg_temp.ce_fixture(p_slot integer,p_members integer default 1,p_intent boolean default true,p_person_override uuid default null) returns void language plpgsql as $fn$
declare rid uuid:=pg_temp.ce_id(p_slot*1000+1);cid uuid:=pg_temp.ce_id(p_slot*1000+2);vid uuid:=pg_temp.ce_id(p_slot*1000+3);
  bid uuid:=pg_temp.ce_id(p_slot*1000+4);oid uuid:=pg_temp.ce_id(p_slot*1000+5);pid uuid;mid uuid;candidacy uuid;ids uuid[]:='{}';n integer;
begin
  insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(rid,pg_temp.ce_id(20),'CE fixture '||p_slot,'active','UTC',pg_temp.ce_id(11));
  insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(cid,pg_temp.ce_id(20),rid,pg_temp.ce_id(11));
  insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
    values(vid,cid,pg_temp.ce_id(20),1,1,pg_temp.ce_id(11),'cpl_edited',pg_catalog.repeat('a',64));
  insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
    values(vid,1,0,'Synthetic subject','<p>Synthetic body.</p>','[]'),(vid,2,3,null,'<p>Synthetic follow-up.</p>','[]');
  update app.campaigns set current_version_id=vid where id=cid;
  for n in 1..p_members loop
    pid:=coalesce(p_person_override,pg_temp.ce_id(p_slot*1000+100+n));mid:=pg_temp.ce_id(p_slot*1000+200+n);
    insert into app.people(id,full_name) values(pid,'Synthetic CE person '||p_slot||'-'||n) on conflict(id) do nothing;
    if not exists(select 1 from app.person_identifiers where person_id=pid and kind='linkedin_url' and is_primary) then
      insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
        values(pid,'linkedin_url','https://www.linkedin.com/in/ce-'||p_slot||'-'||n,'linkedin.com/in/ce-'||p_slot||'-'||n,true,now(),now());
    end if;
    select created.candidacy_id into candidacy from private.open_candidacy(rid,pid,'system',null,null,null,null,'enrichment_fixture',null,now(),null,null) as created;
    perform * from private.transition_candidate(candidacy,'cpl_approved','member',pg_temp.ce_id(11),null,null,null,'review_action',null,null,null,now(),null,null,null);
    ids:=pg_catalog.array_append(ids,candidacy);
  end loop;
  insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
    values(bid,cid,vid,pg_temp.ce_id(11),'ce-fixture-'||p_slot,now(),private.campaign_publication_request_hash(ids));
  for n in 1..p_members loop
    pid:=coalesce(p_person_override,pg_temp.ce_id(p_slot*1000+100+n));mid:=pg_temp.ce_id(p_slot*1000+200+n);
    insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at)
      values(mid,cid,vid,bid,ids[n],rid,pid,'pending_enrichment',now());
    perform * from private.transition_candidate(ids[n],'published','member',pg_temp.ce_id(11),null,null,null,'campaign_membership',mid,null,null,now(),null,null,null);
  end loop;
  if p_intent then
    insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
      values(oid,'campaign_publication_batch',bid,'provena/publication.enrich.requested.v1',
        pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',oid,'companyId',pg_temp.ce_id(20),'roleId',rid,'recordId',bid,
          'candidacyId',null,'causationId',null,'correlationId',pg_temp.ce_id(30)),1,'publication.enrich.requested.v1:'||bid::text,pg_temp.ce_id(30));
  end if;
  insert into ce_cases values(p_slot,rid,cid,vid,bid,oid,pg_temp.ce_id(p_slot*1000+201),coalesce(p_person_override,pg_temp.ce_id(p_slot*1000+101)),null);
end
$fn$;
select pg_temp.ce_fixture(slot,case when slot=1 then 2 else 1 end,slot<>2) from generate_series(1,18) as slots(slot);
set constraints all immediate;
set constraints all deferred;
create function pg_temp.ce_proof() returns jsonb language sql volatile as $fn$
  select pg_catalog.jsonb_build_object('schemaVersion',1,'observedAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()-interval '1 second'),
    'expiresAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()+interval '14 minutes'),'endpointGranted',true,'personalEmailGranted',true,
    'personalEmailStatusGranted',true,'creditsRemaining',null,'effectiveRateLimitRpm',null,'tokenLimitRpm',null);
$fn$;
create function pg_temp.ce_connection_config(p_proof jsonb) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('contactEnrichmentAdmissionV1',p_proof,
    'contactEnrichmentObservationV1',pg_catalog.jsonb_build_object('schemaVersion',1,'observedAt',p_proof->'observedAt',
      'status','connected','errorCode',null,'admissionProof',p_proof,
      'observedAccess',pg_catalog.jsonb_build_object('personalEmailGranted',true,'personalEmailStatusGranted',true,
        'effectiveRateLimitRpm',p_proof->'effectiveRateLimitRpm','tokenLimitRpm',p_proof->'tokenLimitRpm'),
      'creditsRemaining',p_proof->'creditsRemaining','retryAfterMs',null,'billingEvidence',null));
$fn$;
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,config_json,capabilities_json)
  values(pg_temp.ce_id(40),'crust','global','global','Synthetic Crust','connected',now(),pg_temp.ce_connection_config(pg_temp.ce_proof()),'{}');
create function pg_temp.ce_success(p_email text,p_status text default 'deliverable') returns jsonb language sql immutable security definer as $fn$
  select pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'metadata',pg_catalog.jsonb_build_object('creditsUsed',1.25,'requestId','synthetic-request','retryAfterMs',null,'rateRemaining',9),
    'value',pg_catalog.jsonb_build_object('identityMatch','matched','discardedBusinessCount',0,'unrecognizedStatusCount',0,
      'personalObservations',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('emailAddress',p_email,'normalizedValue',private.normalize_email(p_email),
        'providerStatus',p_status,'verification',case p_status when 'deliverable' then 'verified' when 'catch_all' then 'risky' when 'invalid' then 'invalid' else 'unverified' end))));
$fn$;

grant execute on function pg_temp.ce_success(text,text) to provena_worker;

select ok(exists(select 1 from app.schema_revisions where revision='20260907053807' and minimum_runtime_revision='20260907053807'),'M4 owns the worker contract/runtime floor');
select is((select count(*)::integer from pg_catalog.pg_constraint where conname in ('enrichment_attempt_work_scope_fkey','enrichment_work_current_attempt_fkey') and connamespace='app'::regnamespace and condeferrable and condeferred),2,'both composite edges of the backup work/attempt cycle validate at transaction end');
select is((select count(*)::integer from app.enrichment_call_gate),0,'migration leaves exported gate empty for restore');
select ok(not pg_catalog.has_table_privilege('provena_worker','app.enrichment_work_items','SELECT') and not pg_catalog.has_table_privilege('provena_web','app.enrichment_attempts','UPDATE'),'runtime identities have no raw ledger access');
select ok(pg_catalog.has_table_privilege('provena_backup','app.enrichment_call_gate','SELECT') and pg_catalog.has_table_privilege('provena_backup','app.enrichment_work_items','SELECT'),'durable gate and work are exported');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.retry_enrichment_batch(uuid,uuid,uuid,bigint,text,uuid)','EXECUTE') and pg_catalog.has_function_privilege('provena_web','private.retry_enrichment_batch(uuid,uuid,uuid,bigint,text,uuid)','EXECUTE'),'Retry is Member-pair checked, not a worker command');
select ok(not exists(select 1 from pg_catalog.unnest(array['private.bind_enrichment_work(uuid,uuid,bigint,boolean)','private.settle_enrichment_attempt(uuid,bigint,uuid,jsonb,uuid,boolean)',
  'private.lock_enrichment_work(uuid)','private.release_enrichment_permit(uuid,uuid,bigint)']) as f(signature)
  cross join pg_catalog.unnest(array['provena_web','provena_worker','anon','authenticated']) as r(name)
  where pg_catalog.has_function_privilege(r.name,f.signature,'EXECUTE')),'internal lock, settlement and binding helpers have no runtime grants');
select is((select count(*)::integer from (values
  ('private.claim_enrichment_attempt_before_correctness(uuid,bigint,bigint,uuid,uuid)',true),
  ('private.settle_enrichment_attempt_before_correctness(uuid,bigint,uuid,jsonb,uuid,boolean)',false),
  ('private.invalidate_contact_method_for_bounce_before_correctness(uuid,uuid,timestamptz,uuid,uuid)',true),
  ('private.enrichment_retry_delay(uuid,integer,integer,bigint)',false)
) as expected(signature,security_definer)
join pg_catalog.pg_proc as procedure on procedure.oid=pg_catalog.to_regprocedure(expected.signature)
where pg_catalog.pg_get_userbyid(procedure.proowner)='provena_migrator'
  and procedure.prosecdef=expected.security_definer
  and procedure.proconfig=array['search_path=""']::text[]),4,
  'correctness helpers retain exact owner, security mode and empty search path');
select ok(not exists(select 1 from pg_catalog.unnest(array[
  'private.claim_enrichment_attempt_before_correctness(uuid,bigint,bigint,uuid,uuid)',
  'private.settle_enrichment_attempt_before_correctness(uuid,bigint,uuid,jsonb,uuid,boolean)',
  'private.invalidate_contact_method_for_bounce_before_correctness(uuid,uuid,timestamptz,uuid,uuid)',
  'private.enrichment_retry_delay(uuid,integer,integer,bigint)']) as f(signature)
  cross join pg_catalog.unnest(array['public','anon','authenticated','service_role','authenticator','supabase_auth_admin','provena_web','provena_worker','provena_backup']) as r(name)
  where pg_catalog.has_function_privilege(r.name,f.signature,'EXECUTE')),
  'correctness helpers remain private to migration-owned function composition');
select throws_ok($$update app.enrichment_policy set credit_price_minor=1,currency=null where singleton$$,'23514',null,'a known price without currency is rejected');
select throws_ok($$update app.enrichment_policy set credit_price_minor=null,currency='USD' where singleton$$,'23514',null,'a currency without known price is rejected');
select throws_ok($$update app.campaign_publication_batches set enrichment_halt_code=null,enrichment_halted_at=now() where id=pg_temp.ce_id(1004)$$,'23514',null,'a halt timestamp requires its closed reason');
select throws_ok($$update app.campaign_publication_batches set enrichment_generation=1,enrichment_request_outbox_id=pg_temp.ce_id(1005),enrichment_retry_idempotency_key=null where id=pg_temp.ce_id(1004)$$,'23514',null,'later generations require a canonical Retry key');
select throws_ok($$update app.campaign_publication_batches set confirmed_at=now()+interval '1 second' where id=pg_temp.ce_id(1004)$$,'55000',null,'operational batch columns do not permit rewriting publication history');
select ok(private.enrichment_result_valid(pg_temp.ce_success('safe@example.test'),true),'realistic accepted result validates');
select ok(not private.enrichment_result_valid(pg_temp.ce_success('safe@example.test')||'{"outcome":null}',true),'JSON null outcome is refused');
select ok(not private.enrichment_result_valid('{"outcome":null,"errorCode":"provider_unavailable","dispatched":false,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',false),'JSON null failure is refused');
select ok(not private.enrichment_result_valid(pg_temp.ce_success('safe@example.test')||'{"extra":"raw"}',true),'unknown raw result keys are refused');
select ok(private.enrichment_admission_proof(pg_temp.ce_proof(),clock_timestamp()) is not null,'full explicit proof admits unknown credits');
select is(private.enrichment_admission_proof(pg_temp.ce_proof()||'{"creditsRemaining":1.25}',clock_timestamp())->'creditsRemaining','1.25'::jsonb,'fractional known credits remain fractional');
select is(private.enrichment_admission_proof(pg_temp.ce_proof()||'{"effectiveRateLimitRpm":0}',clock_timestamp())->'rateLimitRpm','0'::jsonb,'zero RPM stays zero rather than unknown');
select ok(private.enrichment_admission_proof(pg_temp.ce_proof()||patch,clock_timestamp()) is null,'malformed/partial/future admission proof is unavailable: '||label)
  from (values('missing status grant','{"personalEmailStatusGranted":null}'::jsonb),('false endpoint','{"endpointGranted":false}'::jsonb),
    ('negative credits','{"creditsRemaining":-1}'::jsonb),('fractional RPM','{"tokenLimitRpm":0.5}'::jsonb),('unknown property','{"extra":true}'::jsonb),
    ('future proof',jsonb_build_object('observedAt',private.enrichment_timestamp(clock_timestamp()+interval '1 minute'))),
    ('expired proof',jsonb_build_object('expiresAt',private.enrichment_timestamp(clock_timestamp()-interval '1 second'))),
    ('overlong proof',jsonb_build_object('expiresAt',private.enrichment_timestamp(clock_timestamp()+interval '50 minutes')))) as invalid(label,patch);

set local role provena_worker;
select is(private.register_enrichment_work(batch_id,request_id,0)->>'outcome','registered','initial canonical registration '||slot) from ce_cases where slot not in(2,8) order by slot;
select is(private.register_enrichment_work(batch_id,request_id,0)->>'outcome','unavailable','missing intent creates no work') from ce_cases where slot=2;
select is(private.register_enrichment_work(batch_id,request_id,0)->>'outcome','replayed','initial registration is replayable') from ce_cases where slot=1;
select is(private.register_enrichment_work(batch_id,pg_temp.ce_id(3005),0)->>'outcome','unavailable','another batch intent cannot register this batch') from ce_cases where slot=2;
set local role provena_migrator;
update ce_cases as fixture set work_id=work.id from app.enrichment_work_items as work where work.campaign_membership_id=fixture.member_id and work.generation=0;
select is((select count(*)::integer from app.enrichment_work_items where publication_batch_id=pg_temp.ce_id(2004)),0,'fabricated initial intent leaves no work');
select throws_ok($$update app.enrichment_work_items set state='waiting',reason_code=null,next_eligible_at=now() where id=(select work_id from ce_cases where slot=1)$$,'23514',null,'waiting requires a known reason');
select throws_ok($$update app.enrichment_work_items set state='processing',claim_token=pg_temp.ce_id(99),lease_expires_at=now() where id=(select work_id from ce_cases where slot=1)$$,'23514',null,'processing cannot omit its admitted attempt');
select is((select count(*)::integer from app.enrichment_attempts where provider_connection_id=pg_temp.ce_id(40)),0,'registration and boundary refusals spend no attempts');
set local role provena_web;
select throws_ok($$select private.current_enrichment_policy()$$,'42501',null,'web cannot read worker policy directly');
select is(private.retry_enrichment_batch(pg_temp.ce_id(11),pg_temp.ce_id(2),pg_temp.ce_id(9004),0,'retry-pair',pg_temp.ce_id(30))->>'outcome','actor_forbidden','a forged active Member pair cannot retry');
set local role provena_worker;
insert into ce_results select 'enumeration',private.list_enrichment_work(batch_id,request_id,0,null,1) from ce_cases where slot=1;
select is(jsonb_array_length(value->'items'),1,'bounded enumeration returns one member') from ce_results where name='enumeration';
select ok(value->'nextWorkItemId'<>'null'::jsonb,'bounded enumeration truthfully preserves next cursor') from ce_results where name='enumeration';
set local role provena_migrator;
insert into ce_results select 'later-work',jsonb_build_object('id',id) from app.enrichment_work_items where campaign_membership_id=pg_temp.ce_id(1202);
set local role provena_worker;
select is(private.claim_enrichment_attempt((value->>'id')::uuid,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','publication_order','later same-Role member waits behind the earlier pending member') from ce_results where name='later-work';
select is(private.fail_unadmitted_enrichment_work(work_id,0,null,request_id,0,'dispatch_failed',pg_temp.ce_id(30))->>'outcome','failed','one sibling can fail without an admitted call') from ce_cases where slot=1;
set local role provena_web;
select is(private.retry_enrichment_batch(pg_temp.ce_id(11),pg_temp.ce_id(1),batch_id,0,'active-sibling',pg_temp.ce_id(30))->>'reasonCode','batch_in_progress','an unresolved sibling prevents Retry of only the failed sibling') from ce_cases where slot=1;
set local role provena_migrator;
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
  select pg_temp.ce_id(44),person_id,'email','personal','fresh@example.test','fresh@example.test','verified',now()-interval '1 day',now()-interval '1 day',now() from ce_cases where slot=4;
set local role provena_worker;
select is(private.register_enrichment_work(batch_id,request_id,0)->>'allContactsReusable','true','parent may bypass discovery for a fresh verified contact') from ce_cases where slot=4;
select is(private.register_enrichment_work(batch_id,request_id,0)->>'allContactsReusable','false','a member without a reusable contact still requires discovery') from ce_cases where slot=5;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,state}','completed','fresh verified reuse completes without provider admission') from ce_cases where slot=4;
insert into ce_results select 'paid',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30)) from ce_cases where slot=5;
select is(value->>'outcome','admitted','a verified current proof permits one durable admission') from ce_results where name='paid';
select is(private.claim_enrichment_attempt((value->>'workItemId')::uuid,0,0,(value#>>'{fence,claimToken}')::uuid,pg_temp.ce_id(30))->>'outcome','reconciliation_required','repeated claim is never another network admission') from ce_results where name='paid';
select is(private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,pg_temp.ce_id(99),pg_temp.ce_success('paid@example.test'),pg_temp.ce_id(30))->>'outcome','stale','a stale completion token writes nothing') from ce_results where name='paid';
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,pg_temp.ce_id(99),'{"outcome":"ambiguous","errorCode":"provider_unavailable","dispatched":true,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',pg_temp.ce_id(30))->>'outcome','stale','stale failure token cannot terminalize the currently owned attempt') from ce_results where name='paid';
select is(private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,(value#>>'{fence,claimToken}')::uuid,pg_temp.ce_success('paid@example.test'),pg_temp.ce_id(30))#>>'{workState,state}','completed','attempt, effect and verified personal selection settle together') from ce_results where name='paid';
select is(private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,(value#>>'{fence,claimToken}')::uuid,pg_temp.ce_success('paid@example.test'),pg_temp.ce_id(30))->>'outcome','replayed','successful settlement replay does not rewrite evidence') from ce_results where name='paid';
set local role provena_migrator;
select ok((select provider_credits_used=1.25 and provider_cost_minor is null and currency is null from app.enrichment_attempts where id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='paid')),'known credits retain unknown monetary price');
select ok((select status='completed' and response_json->>'resourceType'='enrichment_attempt' from app.idempotency_records where idempotency_key='v1|enrich_personal_email|'||(select value#>>'{fence,attemptId}' from ce_results where name='paid')),'generic effect completed only with business settlement');
select ok((select permit_id is null and next_allowed_at>=last_released_at+interval '6 seconds' from app.enrichment_call_gate where singleton),'settlement releases only owner permit and preserves spacing');
select is((select last_endpoint from app.crust_token_rate_gate where singleton),'contact','legacy B claim records its admission in the shared aggregate token gate');
select is((select count(*)::integer from app.audit_events where resource_type='enrichment_attempt' and resource_id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='paid')),1,'completion and replay append exactly one audit');
select ok((select actor_kind='system' and after_json->>'attemptNumber'='1' and not (after_json ? 'emailAddress') and not (after_json ? 'requestId') from app.audit_events
  where resource_type='enrichment_attempt' and resource_id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='paid')),'completion audit keeps IDs and controlled outcome without personal/provider metadata');
select throws_ok($$update app.enrichment_attempts set provider_credits_used=0 where id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='paid')$$,'55000',null,'terminal paid evidence is immutable');

-- Move only the synthetic gates' completed boundaries; no real clock wait or
-- attempt identity rewrite is needed to exercise another person's admission.
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
select pg_temp.ce_fixture(19,1,true,pg_temp.ce_id(6101));
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
  values(pg_temp.ce_id(46),pg_temp.ce_id(6101),'email','personal','protected@example.test','protected@example.test','verified',now()-interval '91 days',now()-interval '91 days',now()-interval '91 days');
update app.campaign_memberships set status='email_eligible',selected_contact_method_id=pg_temp.ce_id(46) where id=pg_temp.ce_id(19201);
set local role provena_worker;
insert into ce_results select 'protected',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30)) from ce_cases where slot=6;
select is(value->>'outcome','admitted','an old selected verification does not qualify for freshness reuse') from ce_results where name='protected';
select is(private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,(value#>>'{fence,claimToken}')::uuid,pg_temp.ce_success('protected@example.test','catch_all'),pg_temp.ce_id(30))#>>'{workState,reasonCode}','unverified','catch-all does not become a paid hit from protected stored status') from ce_results where name='protected';
set local role provena_migrator;
select ok((select verification_status='verified' and verified_at<now()-interval '90 days' from app.contact_methods where id=pg_temp.ce_id(46)),'selected verified contact retains its original verification evidence');
select is((select status::text from app.campaign_memberships where id=pg_temp.ce_id(6201)),'linkedin_only','true unverified result is a LinkedIn-only membership');

update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.provider_connections set config_json=pg_temp.ce_connection_config(pg_temp.ce_proof()||'{"effectiveRateLimitRpm":0}') where id=pg_temp.ce_id(40);
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','provider_cooldown','zero observed RPM closes admission without division by zero') from ce_cases where slot=11;
set local role provena_migrator;
select is((select count(*)::integer from app.enrichment_attempts where campaign_membership_id=pg_temp.ce_id(11201)),0,'zero-RPM wait creates no paid attempt');
update app.provider_connections set config_json='{}' where id=pg_temp.ce_id(40);
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','provider_unavailable','connected alone cannot replace explicit field-grant proof') from ce_cases where slot=3;
set local role provena_migrator;
update app.provider_connections set config_json=pg_temp.ce_connection_config(pg_temp.ce_proof()) where id=pg_temp.ce_id(40);
update app.roles set status='archived',archived_at=now() where id=pg_temp.ce_id(10001);
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','role_inactive','archived Role holds work before admission') from ce_cases where slot=10;
select is(private.halt_enrichment_batch(batch_id,0,'provider_discovery_billed',pg_temp.ce_id(30))->>'outcome','halted','billed discovery is an explicit batch halt') from ce_cases where slot=18;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','provider_discovery_billed','charged discovery is never mislabeled as an entitlement fault') from ce_cases where slot=18;

-- Zero-work recovery proves and binds the canonical business intent, then
-- reserves a new transport ordinal without inventing another outbox event.
set local role provena_migrator;
update app.campaign_publication_batches set enrichment_recovery_at=now()-interval '1 minute' where id=pg_temp.ce_id(8004);
insert into ce_results values('outbox-count',jsonb_build_object('count',(select count(*) from app.outbox_events)));
set local role provena_worker;
insert into ce_results values('zero-work-recovery',private.recover_enrichment_work(1,1,pg_temp.ce_id(30)));
select is(jsonb_array_length(value->'parentDeliveries'),1,'zero-work batch receives one bounded parent redrive') from ce_results where name='zero-work-recovery';
set local role provena_migrator;
select ok((select enrichment_registered_at is not null and enrichment_parent_claimed_at is null from app.campaign_publication_batches where id=pg_temp.ce_id(8004)),'recovery registration is not a parent processing claim');
select is((select count(*)::integer from app.enrichment_work_items where publication_batch_id=pg_temp.ce_id(8004)),1,'canonical zero-work recovery creates its exact pending subset');
select is((select count(*)::integer from app.outbox_events),(select (value->>'count')::integer from ce_results where name='outbox-count'),'recovery creates no business outbox intent');
set local role provena_worker;
select is(private.acknowledge_enrichment_delivery(value#>'{parentDeliveries,0,target}',(value#>>'{parentDeliveries,0,deliveryOrdinal}')::bigint,
  (value#>>'{parentDeliveries,0,correlationId}')::uuid)->>'outcome','acknowledged','parent transport acknowledgement is ordinal-fenced') from ce_results where name='zero-work-recovery';
set local role provena_migrator;
select ok((select enrichment_recovery_at is not null and enrichment_parent_claimed_at is null from app.campaign_publication_batches where id=pg_temp.ce_id(8004)),'acknowledgement alone retains the parent no-claim deadline');

-- Explicit Retry precreates generation one but cannot fake its parent claim.
set local role provena_worker;
select is(private.fail_unadmitted_enrichment_work(work_id,0,null,request_id,0,'dispatch_failed',pg_temp.ce_id(30))->>'outcome','failed','no-call failure closes only durable work') from ce_cases where slot=9;
set local role provena_web;
insert into ce_results select 'retry',private.retry_enrichment_batch(pg_temp.ce_id(11),pg_temp.ce_id(1),batch_id,0,'ce-retry',pg_temp.ce_id(30)) from ce_cases where slot=9;
select is(value->>'outcome','retried','Member Retry advances the exact failed pending subset') from ce_results where name='retry';
set local role provena_migrator;
select ok((select enrichment_generation=1 and enrichment_registered_at is not null and enrichment_parent_claimed_at is null from app.campaign_publication_batches where id=pg_temp.ce_id(9004)),'Retry precreation still needs real parent processing');
select is((select count(*)::integer from app.enrichment_work_items where publication_batch_id=pg_temp.ce_id(9004) and generation=1),1,'Retry creates one new work item, never expands to successes');
update app.campaign_publication_batches set enrichment_recovery_at=now()-interval '2 minutes' where id=pg_temp.ce_id(9004);
set local role provena_worker;
insert into ce_results values('retry-parent-recovery',private.recover_enrichment_work(1,1,pg_temp.ce_id(30)));
select is((value#>>'{parentDeliveries,0,target,generation}')::integer,1,'unclaimed Retry parent is independently redriven') from ce_results where name='retry-parent-recovery';
select is(private.halt_enrichment_batch(batch_id,1,'provider_not_entitled',pg_temp.ce_id(30))->>'outcome','halted','new generation may retain a later account halt') from ce_cases where slot=9;
select is(private.register_enrichment_work(batch_id,request_id,0)->>'outcome','stale_generation','late initial registration cannot alter Retry generation') from ce_cases where slot=9;
set local role provena_web;
select is(private.retry_enrichment_batch(pg_temp.ce_id(11),pg_temp.ce_id(1),batch_id,0,'ce-retry',pg_temp.ce_id(30))->>'outcome','replayed','canonical Retry replay is resolved before a newer halt') from ce_cases where slot=9;
set local role provena_migrator;
select is((select enrichment_halt_code from app.campaign_publication_batches where id=pg_temp.ce_id(9004)),'provider_not_entitled','old replay never clears a new halt');
select is((select count(*)::integer from app.enrichment_attempts where campaign_membership_id=pg_temp.ce_id(9201)),0,'dispatch failure, retry and parent redrive spend no paid attempts');
select is((select count(*)::integer from app.audit_events where action='enrichment.work_failed' and resource_id=(select work_id from ce_cases where slot=9)),1,'no-call failure appends exactly one work audit');
select ok((select not(after_json ? 'attemptNumber') and after_json->>'reasonCode'='dispatch_failed' from app.audit_events where action='enrichment.work_failed' and resource_id=(select work_id from ce_cases where slot=9)),'no-call failure audit invents no admitted attempt number');


-- An acknowledged child without a claim still has two bounded redrives.
set local role provena_worker;
insert into ce_results select 'child-reservation',private.reserve_enrichment_delivery(jsonb_build_object('kind','child','workItemId',work_id,'membershipId',member_id,'generation',0,'requestOutboxId',request_id),0,pg_temp.ce_id(30)) from ce_cases where slot=15;
select is(private.acknowledge_enrichment_delivery(value#>'{reservation,target}',0,pg_temp.ce_id(30))->>'outcome','acknowledged','child acknowledgement is not a processing claim') from ce_results where name='child-reservation';
set local role provena_migrator;
update app.enrichment_work_items set recovery_at=now()-interval '1 minute' where id=(select work_id from ce_cases where slot=15);
set local role provena_worker;
insert into ce_results values('child-first-redrive',private.recover_enrichment_work(1,100,pg_temp.ce_id(30)));
select is(private.acknowledge_enrichment_delivery(value#>'{reservation,target}',0,pg_temp.ce_id(30))->>'outcome','stale','old child acknowledgement cannot affect a new ordinal') from ce_results where name='child-reservation';
set local role provena_migrator;
select ok((select delivery_ordinal=1 and recovery_count=1 from app.enrichment_work_items where id=(select work_id from ce_cases where slot=15)),'first missing-claim redrive advances ordinal and count once');
update app.enrichment_work_items set recovery_at=now()-interval '1 minute' where id=(select work_id from ce_cases where slot=15);
set local role provena_worker;
select private.recover_enrichment_work(1,100,pg_temp.ce_id(30));
set local role provena_migrator;
update app.enrichment_work_items set recovery_at=now()-interval '1 minute' where id=(select work_id from ce_cases where slot=15);
set local role provena_worker;
select private.recover_enrichment_work(1,100,pg_temp.ce_id(30));
set local role provena_migrator;
select ok((select state='failed' and reason_code='dispatch_failed' and recovery_count=2 from app.enrichment_work_items where id=(select work_id from ce_cases where slot=15)),'lost-fanout recovery stops factually after two redrives');
select is((select count(*)::integer from app.enrichment_attempts where campaign_membership_id=pg_temp.ce_id(15201)),0,'lost dispatches are not paid attempts');

-- Missing identifier is an audited no-call failure, not an artificial attempt.
delete from app.person_identifiers where person_id=(select person_id from ce_cases where slot=13);
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','identifier_missing','missing profile identifier fails before admission') from ce_cases where slot=13;
select private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30)) from ce_cases where slot=13;
set local role provena_migrator;
select is((select count(*)::integer from app.audit_events where action='enrichment.work_failed' and resource_id=(select work_id from ce_cases where slot=13)),1,'missing identifier and replay append only one no-call audit');

-- A successful response may also contain unknown statuses; retain the safe tally.
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
insert into ce_results values('mixed-response',jsonb_set(jsonb_set(pg_temp.ce_success('mixed@example.test'),'{value,unrecognizedStatusCount}','1'),'{value,personalObservations}',
  (pg_temp.ce_success('mixed@example.test')#>'{value,personalObservations}')||jsonb_build_array(jsonb_build_object('emailAddress','unknown@example.test','normalizedValue','unknown@example.test','providerStatus','unrecognized','verification','unverified'))));
set local role provena_worker;
insert into ce_results select 'mixed',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30)) from ce_cases where slot=16;
select is(private.complete_enrichment_attempt((claim.value#>>'{fence,attemptId}')::uuid,0,(claim.value#>>'{fence,claimToken}')::uuid,response.value,pg_temp.ce_id(30))#>>'{workState,state}','completed','known deliverable is selected despite a separate unknown status') from ce_results as claim cross join ce_results as response where claim.name='mixed' and response.name='mixed-response';
set local role provena_migrator;
select is((select (after_json->>'unrecognizedStatusCount')::integer from app.audit_events where resource_type='enrichment_attempt' and resource_id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='mixed')),1,'safe unknown-status tally survives a deliverable summary status');

-- Historic admitted rows are injected explicitly; their protected identity is
-- never edited to fake clock passage. Every possible call remains in the budget.
create function pg_temp.ce_past_attempt(p_slot integer,p_n integer,p_active boolean default false,p_error text default 'provider_unavailable',p_work_generation bigint default null) returns uuid language plpgsql as $fn$
declare fixture ce_cases%rowtype; aid uuid:=pg_temp.ce_id(500000+p_slot*100+p_n);tok uuid:=pg_temp.ce_id(600000+p_slot*100+p_n);admitted timestamptz:=now()-interval '2 hours'+p_n*interval '1 minute';key text;
begin
  select * into fixture from ce_cases where slot=p_slot;key:='v1|enrich_personal_email|'||aid::text;
  insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,attempt_number,status,outcome,error_code,
    requested_at,completed_at,idempotency_key,work_item_id,work_generation,claim_token,call_admitted_at,call_permit_id,provider_dispatched)
    select aid,fixture.member_id,member.candidacy_id,fixture.person_id,pg_temp.ce_id(40),'crust',p_n,case when p_active then 'processing'::app.work_status else 'failed'::app.work_status end,
      case when p_active then null else 'error' end,case when p_active then null else p_error end,
      admitted,case when p_active then null else admitted+interval '1 second' end,key,fixture.work_id,coalesce(p_work_generation,(select generation from app.enrichment_work_items where id=fixture.work_id)),tok,admitted,pg_temp.ce_id(700000+p_slot*100+p_n),true
    from app.campaign_memberships as member where member.id=fixture.member_id;
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,completed_at,expires_at,response_json)
    values('provider_effect:crust',key,key,case when p_active then 'processing' else 'failed' end,admitted,
      case when p_active then null else admitted+interval '1 second' end,admitted+interval '30 days',case when p_active then null else jsonb_build_object('state','failed','errorCode',p_error) end);
  if p_active then
    update app.enrichment_work_items set state='processing',current_attempt_id=aid,claim_token=tok,lease_expires_at=admitted+interval '10 minutes',recovery_at=admitted+interval '10 minutes',
      last_claimed_delivery_ordinal=0,last_claimed_at=admitted where id=fixture.work_id;
  end if;
  return aid;
end
$fn$;
create function pg_temp.ce_invalid_attempt_scope() returns void language plpgsql as $fn$
begin
  perform pg_temp.ce_past_attempt(12,6,false,'provider_unavailable',99);
  set constraints all immediate;
end
$fn$;
select throws_ok('select pg_temp.ce_invalid_attempt_scope()','23503',null,'deferred restoration still refuses an invalid final work/generation/Member/Person scope');
select ok(not exists(select 1 from app.enrichment_attempts where id=pg_temp.ce_id(501206)),'failed final-scope validation rolls back the provisional attempt');
select pg_temp.ce_past_attempt(12,n) from generate_series(1,5) as attempts(n);
select pg_temp.ce_past_attempt(14,1,true);
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','retry_budget','five possible calls across the rolling window prevent admission') from ce_cases where slot=12;
insert into ce_results values('expired-owner',private.recover_enrichment_work(1,100,pg_temp.ce_id(30)));
set local role provena_migrator;
select ok((select status='failed' and error_code='ambiguous' and provider_credits_used is null from app.enrichment_attempts where id=pg_temp.ce_id(501401)),'expired abandoned attempt becomes fenced unknown-cost ambiguity');
select ok((select state='waiting' and ambiguity_replacements_used=1 and claim_token is null from app.enrichment_work_items where id=(select work_id from ce_cases where slot=14)),'one automatic ambiguity replacement allowance is recorded durably');
select ok((select status='processing' and response_json->>'state'='ambiguous' from app.idempotency_records where idempotency_key='v1|enrich_personal_email|'||pg_temp.ce_id(501401)::text),'historical effect uncertainty is preserved');
set local role provena_worker;
select is(private.complete_enrichment_attempt(pg_temp.ce_id(501401),0,pg_temp.ce_id(601401),pg_temp.ce_success('late@example.test'),pg_temp.ce_id(30))->>'outcome','replayed','late old completion cannot resurrect a terminal ambiguous attempt');
set local role provena_migrator;
select ok(not exists(select 1 from app.contact_methods where normalized_value='late@example.test'),'late discarded completion stores no contact address');
select is((select count(*)::integer from app.enrichment_attempts where campaign_membership_id=pg_temp.ce_id(12201)),5,'budget wait leaves five historic possible calls, never six');

-- A second uncertainty in the same generation stops automatic paid replacement.
-- Member Retry creates a new generation, retaining both possible paid calls.
select pg_temp.ce_past_attempt(7,1,false,'ambiguous');
update app.enrichment_work_items set ambiguity_replacements_used=1 where id=(select work_id from ce_cases where slot=7);
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'second-ambiguity',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30)) from ce_cases where slot=7;
select is(value->>'outcome','admitted','one replacement may be admitted after an earlier ambiguous attempt') from ce_results where name='second-ambiguity';
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,(value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"ambiguous","errorCode":"provider_unavailable","dispatched":true,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',pg_temp.ce_id(30))#>>'{workState,state}',
  'failed','second same-generation ambiguity requires explicit Member Retry') from ce_results where name='second-ambiguity';
set local role provena_web;
select is(private.retry_enrichment_batch(pg_temp.ce_id(11),pg_temp.ce_id(1),batch_id,0,'ambiguity-retry',pg_temp.ce_id(30))->>'outcome','retried','unknown historical effect does not prevent explicit generation Retry') from ce_cases where slot=7;
set local role provena_migrator;
select is((select count(*)::integer from app.enrichment_attempts where campaign_membership_id=pg_temp.ce_id(7201)),2,'generation Retry keeps every prior possible call in the rolling budget');
select ok((select state='queued' and ambiguity_replacements_used=0 from app.enrichment_work_items where campaign_membership_id=pg_temp.ce_id(7201) and generation=1),'new generation has its own one-replacement allowance');

-- The same rolling Membership budget spans old and new generations.
update ce_cases set work_id=(select id from app.enrichment_work_items where campaign_membership_id=pg_temp.ce_id(7201) and generation=1) where slot=7;
select pg_temp.ce_past_attempt(7,n) from generate_series(3,5) as attempts(n);
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,1,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','retry_budget','two old-generation and three new-generation possible calls refuse the sixth admission') from ce_cases where slot=7;
set local role provena_migrator;
select is((select count(*)::integer from app.enrichment_attempts where campaign_membership_id=pg_temp.ce_id(7201)),5,'cross-generation refusal preserves all five possible calls and creates none');
select is((select count(distinct work_generation)::integer from app.enrichment_attempts where campaign_membership_id=pg_temp.ce_id(7201)),2,'the rolling budget proof actually contains both generations');

-- A restored durable cooldown survives lazy initialization/cleanup; it is not
-- replaced by the migration-recreated policy's defaults.
update app.enrichment_call_gate set cooldown_until=now()+interval '10 minutes',next_allowed_at=now()+interval '5 minutes' where singleton;
insert into ce_results select 'restored-gate',jsonb_build_object('cooldown',cooldown_until,'next',next_allowed_at) from app.enrichment_call_gate where singleton;
select private.release_enrichment_permit(null,null,null);
select ok((select to_jsonb(cooldown_until)=value->'cooldown' and to_jsonb(next_allowed_at)=value->'next' from app.enrichment_call_gate cross join ce_results where singleton and name='restored-gate'),'restored gate boundaries are preserved by lazy initialization');
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;

-- An exception at the final audit boundary rolls back contact, membership,
-- attempt, provider effect and permit release together.
set local role provena_worker;
insert into ce_results select 'rollback',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30)) from ce_cases where slot=17;
set local role provena_migrator;
create function pg_temp.ce_reject_settlement_audit() returns trigger language plpgsql as $fn$
begin
  if new.action='enrichment.attempt_completed' and new.resource_id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='rollback') then
    raise exception using errcode='P0001',message='Synthetic final settlement failure';
  end if;
  return new;
end
$fn$;
create trigger ce_reject_settlement_audit before insert on app.audit_events for each row execute function pg_temp.ce_reject_settlement_audit();
set local role provena_worker;
select throws_ok($$select private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,(value#>>'{fence,claimToken}')::uuid,pg_temp.ce_success('rollback@example.test'),pg_temp.ce_id(30)) from ce_results where name='rollback'$$,
  'P0001','Synthetic final settlement failure','a final settlement failure is not swallowed');
set local role provena_migrator;
select ok(not exists(select 1 from app.contact_methods where normalized_value='rollback@example.test'),'failed settlement leaves no provisional contact');
select ok((select status='pending_enrichment' and selected_contact_method_id is null from app.campaign_memberships where id=pg_temp.ce_id(17201)),'failed settlement leaves membership pending');
select ok((select status='processing' and completed_at is null from app.enrichment_attempts where id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='rollback')),'failed settlement leaves original attempt owned');
select ok((select status='processing' and response_json is null from app.idempotency_records where idempotency_key='v1|enrich_personal_email|'||(select value#>>'{fence,attemptId}' from ce_results where name='rollback')),'failed settlement leaves generic effect unfinished');
select ok((select work_item_id=(select work_id from ce_cases where slot=17) and permit_id is not null from app.enrichment_call_gate where singleton),'failed settlement does not release its network permit');
drop trigger ce_reject_settlement_audit on app.audit_events;
set local role provena_worker;
select is(private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,(value#>>'{fence,claimToken}')::uuid,pg_temp.ce_success('rollback@example.test'),pg_temp.ce_id(30))->>'outcome','settled','same fenced completion can retry after transactional rollback') from ce_results where name='rollback';

-- Suppression committed after admission wins over late successful settlement,
-- while the paid observation and cost remain auditable.
set local role provena_migrator;
select pg_temp.ce_fixture(20);
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
select private.register_enrichment_work(batch_id,request_id,0) from ce_cases where slot=20;
set local role provena_migrator;
update ce_cases as fixture set work_id=work.id from app.enrichment_work_items as work where fixture.slot=20 and work.campaign_membership_id=fixture.member_id;
set local role provena_worker;
insert into ce_results select 'suppressed-inflight',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30)) from ce_cases where slot=20;
set local role provena_web;
select * from private.apply_company_suppression(pg_temp.ce_id(11),pg_temp.ce_id(1),pg_temp.ce_id(20),'Synthetic blocked Person','manual','manual',
  '[{"kind":"linkedin_url","rawValue":"https://www.linkedin.com/in/ce-20-1","normalizedValue":"linkedin.com/in/ce-20-1"}]',now(),pg_temp.ce_id(30));
set local role provena_worker;
select is(private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,(value#>>'{fence,claimToken}')::uuid,pg_temp.ce_success('suppressed-inflight@example.test'),pg_temp.ce_id(30))#>>'{workState,state}',
  'blocked','late paid result cannot reopen a suppressed membership') from ce_results where name='suppressed-inflight';
set local role provena_migrator;
select ok((select status='blocked' and blocked_reason='suppressed' and selected_contact_method_id is null from app.campaign_memberships where id=pg_temp.ce_id(20201)),'suppression remains selected-contact-free');
select ok((select status='succeeded' and provider_credits_used=1.25 from app.enrichment_attempts where id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='suppressed-inflight')),'suppression retains completed paid evidence');

-- A previously invalidated address is never resurrected by a deliverable result.
select pg_temp.ce_fixture(21);
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,invalidated_at,invalid_reason,first_seen_at,last_seen_at)
  values(pg_temp.ce_id(47),pg_temp.ce_id(21101),'email','personal','bounced@example.test','bounced@example.test','invalid',now()-interval '1 day','bounced',now()-interval '2 days',now()-interval '1 day');
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
select private.register_enrichment_work(batch_id,request_id,0) from ce_cases where slot=21;
set local role provena_migrator;
update ce_cases as fixture set work_id=work.id from app.enrichment_work_items as work where fixture.slot=21 and work.campaign_membership_id=fixture.member_id;
set local role provena_worker;
insert into ce_results select 'bounced',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30)) from ce_cases where slot=21;
select is(private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,(value#>>'{fence,claimToken}')::uuid,pg_temp.ce_success('bounced@example.test'),pg_temp.ce_id(30))#>>'{workState,state}',
  'miss','a previously bounced address is ineligible even when returned deliverable') from ce_results where name='bounced';
set local role provena_migrator;
select ok((select verification_status='invalid' and invalidated_at=now()-interval '1 day' and invalid_reason='bounced' from app.contact_methods where id=pg_temp.ce_id(47)),'first invalidation evidence is unchanged');


-- A real processing claim that enters a durable wait is not lost fanout.
-- Both acknowledged and unacknowledged transports receive a fresh reservation
-- when due, without consuming missing-claim or paid ambiguity allowances.
select pg_temp.ce_fixture(22);
select pg_temp.ce_fixture(23);
set local role provena_worker;
select private.register_enrichment_work(batch_id,request_id,0) from ce_cases where slot in(22,23) order by slot;
set local role provena_migrator;
update ce_cases as fixture set work_id=work.id from app.enrichment_work_items as work where fixture.slot in(22,23) and work.campaign_membership_id=fixture.member_id;
update app.provider_connections set config_json='{}' where id=pg_temp.ce_id(40);
set local role provena_worker;
insert into ce_results select 'claimed-wait-'||slot,private.reserve_enrichment_delivery(jsonb_build_object('kind','child','workItemId',work_id,'membershipId',member_id,'generation',0,'requestOutboxId',request_id),0,pg_temp.ce_id(30)) from ce_cases where slot in(22,23) order by slot;
select is(private.acknowledge_enrichment_delivery(value#>'{reservation,target}',0,pg_temp.ce_id(30))->>'outcome','acknowledged','first claimed-wait scenario has a transport acknowledgement') from ce_results where name='claimed-wait-22';
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','provider_unavailable','real claim enters a non-paid wait for scenario '||slot) from ce_cases where slot in(22,23) order by slot;
set local role provena_migrator;
select ok((select last_claimed_delivery_ordinal=0 and last_claimed_at is not null and dispatch_acknowledged_at is not null from app.enrichment_work_items where id=(select work_id from ce_cases where slot=22)),'acknowledged wait records a real processing claim');
select ok((select last_claimed_delivery_ordinal=0 and last_claimed_at is not null and dispatch_acknowledged_at is null from app.enrichment_work_items where id=(select work_id from ce_cases where slot=23)),'unacknowledged wait also records its real processing claim');
update app.enrichment_work_items set next_eligible_at=now()-interval '1 minute',recovery_at=now()-interval '1 minute' where id in(select work_id from ce_cases where slot in(22,23));
set local role provena_worker;
insert into ce_results values('claimed-waits-recovered',private.recover_enrichment_work(1,100,pg_temp.ce_id(31)));
select is((select count(*)::integer from ce_results as result cross join lateral jsonb_array_elements(result.value->'childDeliveries') as delivery(value)
  where result.name='claimed-waits-recovered' and delivery.value#>>'{target,workItemId}' in(select work_id::text from ce_cases where slot in(22,23))),2,'both due claimed waits emit a new bounded child reservation');
select is(private.acknowledge_enrichment_delivery(value#>'{reservation,target}',0,pg_temp.ce_id(30))->>'outcome','stale','old callback is stale after claimed-wait renewal: '||name) from ce_results where name in('claimed-wait-22','claimed-wait-23') order by name;
-- The completed recovery is the barrier between old acknowledgement and admission.
-- Repeating the successor correlation cannot substitute for its ordinal fence.
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(31))->>'outcome','stale','old child cannot claim the recovered successor even with its correlation: '||slot) from ce_cases where slot in(22,23) order by slot;
set local role provena_migrator;
select ok((select state='waiting' and delivery_ordinal=1 and delivery_correlation_id=pg_temp.ce_id(31) and dispatch_acknowledged_at is null and last_claimed_delivery_ordinal=0 and recovery_count=0 and ambiguity_replacements_used=0
  from app.enrichment_work_items where id=fixture.work_id),'claimed wait renews ordinal/correlation without lost-fanout or ambiguity debit: '||fixture.slot) from ce_cases as fixture where slot in(22,23) order by slot;
select is((select count(*)::integer from app.enrichment_attempts where campaign_membership_id in(select member_id from ce_cases where slot in(22,23))),0,'claimed-wait renewal creates no admitted attempt');
update app.provider_connections set config_json=pg_temp.ce_connection_config(pg_temp.ce_proof()) where id=pg_temp.ce_id(40);

-- The durable M5 billing latch dominates a contradictory healthy status/proof.
-- Its presence is sufficient; malformed historical evidence must never reopen it.
select pg_temp.ce_fixture(24);
set local role provena_worker;
select private.register_enrichment_work(batch_id,request_id,0) from ce_cases where slot=24;
set local role provena_migrator;
update ce_cases as fixture set work_id=work.id from app.enrichment_work_items as work where fixture.slot=24 and work.campaign_membership_id=fixture.member_id;
update app.provider_connections set status='connected',last_error_code=null,
  config_json=pg_temp.ce_connection_config(pg_temp.ce_proof())||jsonb_build_object('contactEnrichmentBillingV1',null) where id=pg_temp.ce_id(40);
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}','provider_discovery_billed','a present null billing latch prevents admission despite healthy status and full proof') from ce_cases where slot=24;
set local role provena_migrator;
select is((select count(*)::integer from app.enrichment_attempts where campaign_membership_id=(select member_id from ce_cases where slot=24)),0,'billing stop creates no attempt or paid debit');
select ok((select enrichment_halt_code='provider_discovery_billed' from app.campaign_publication_batches where id=(select batch_id from ce_cases where slot=24)),'billing stop is durable on the affected batch');

-- Corrected admission carries only the exact primary stored URL. A secondary
-- identifier cannot substitute for a missing primary.
update app.provider_connections set status='connected',last_error_code=null,
  config_json=pg_temp.ce_connection_config(pg_temp.ce_proof()) where id=pg_temp.ce_id(40);
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
select pg_temp.ce_fixture(25);
select pg_temp.ce_fixture(26);
select pg_temp.ce_fixture(31);
update app.person_identifiers set raw_value='HTTPS://www.linkedin.com/in/Exact-Primary/?trk=stored'
  where person_id=pg_temp.ce_id(25101) and kind='linkedin_url' and is_primary;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
  values(pg_temp.ce_id(25101),'linkedin_url','https://www.linkedin.com/in/secondary-25',
    'linkedin.com/in/secondary-25',false,now()-interval '1 day',now());
update app.person_identifiers set is_primary=false
  where person_id=pg_temp.ce_id(26101) and kind='linkedin_url';
update app.person_identifiers set raw_value='https://example.test/in/not-linkedin'
  where person_id=pg_temp.ce_id(31101) and kind='linkedin_url' and is_primary;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
  values(pg_temp.ce_id(31101),'linkedin_url','https://www.linkedin.com/in/secondary-31',
    'linkedin.com/in/secondary-31',false,now()-interval '1 day',now());
set local role provena_worker;
select private.register_enrichment_work(batch_id,request_id,0) from ce_cases where slot in(25,26,31) order by slot;
set local role provena_migrator;
update ce_cases as fixture set work_id=work.id from app.enrichment_work_items as work
  where fixture.slot in(25,26,31) and work.campaign_membership_id=fixture.member_id;
set local role provena_worker;
insert into ce_results select 'exact-primary',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=25;
select is((select value->>'profileUrl' from ce_results where name='exact-primary'),
  'HTTPS://www.linkedin.com/in/Exact-Primary/?trk=stored','admission carries the primary LinkedIn URL byte-for-byte as stored');
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}',
  'identifier_missing','a secondary LinkedIn identifier cannot substitute for the missing primary')
  from ce_cases where slot=26;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}',
  'identifier_missing','a malformed primary LinkedIn URL cannot be admitted through a valid secondary identifier')
  from ce_cases where slot=31;
set local role provena_migrator;
select is((select count(*)::integer from app.enrichment_attempts
  where campaign_membership_id in(pg_temp.ce_id(26201),pg_temp.ce_id(31201))),0,
  'missing or malformed primary identifiers create no admitted attempt');
set local role provena_worker;
select private.complete_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,pg_temp.ce_success('exact-primary@example.test'),pg_temp.ce_id(30))
  from ce_results where name='exact-primary';

-- No-call reuse remains behind the earlier pending publication.
set local role provena_migrator;
select pg_temp.ce_fixture(27,2);
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at)
values(pg_temp.ce_id(27044),pg_temp.ce_id(27102),'email','personal','reuse-27@example.test',
  'reuse-27@example.test','verified',now()-interval '1 day',now()-interval '1 day',now());
set local role provena_worker;
select private.register_enrichment_work(batch_id,request_id,0) from ce_cases where slot=27;
set local role provena_migrator;
update ce_cases set work_id=(select id from app.enrichment_work_items
  where campaign_membership_id=pg_temp.ce_id(27202)) where slot=27;
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}',
  'publication_order','fresh-contact reuse cannot overtake the earlier published member')
  from ce_cases where slot=27;
set local role provena_migrator;
select ok((select status='pending_enrichment' and selected_contact_method_id is null
  from app.campaign_memberships where id=pg_temp.ce_id(27202)),
  'ordered reuse leaves the later membership unresolved');

-- Safety suppression can block immediately, while its enrichment work remains
-- ordered behind the earlier publication.
select pg_temp.ce_fixture(28,2);
set local role provena_worker;
select private.register_enrichment_work(batch_id,request_id,0) from ce_cases where slot=28;
set local role provena_web;
select * from private.apply_company_suppression(pg_temp.ce_id(11),pg_temp.ce_id(1),pg_temp.ce_id(20),
  'Ordered suppressed Person','manual','manual',
  '[{"kind":"linkedin_url","rawValue":"https://www.linkedin.com/in/ce-28-2","normalizedValue":"linkedin.com/in/ce-28-2"}]',
  now(),pg_temp.ce_id(30));
set local role provena_migrator;
update ce_cases set work_id=(select id from app.enrichment_work_items
  where campaign_membership_id=pg_temp.ce_id(28202)) where slot=28;
set local role provena_worker;
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))#>>'{workState,reasonCode}',
  'publication_order','suppressed work cannot resolve ahead of the earlier published member')
  from ce_cases where slot=28;

-- Definite pre-dispatch timeout retries with deterministic bounded exponential
-- delay. Account failures update shared connection health at settlement.
set local role provena_migrator;
select pg_temp.ce_fixture(29);
select pg_temp.ce_fixture(30);
select pg_temp.ce_fixture(32);
select pg_temp.ce_fixture(33);
select pg_temp.ce_fixture(34);
select pg_temp.ce_fixture(35);
select pg_temp.ce_fixture(36);
select pg_temp.ce_fixture(37);
select pg_temp.ce_fixture(38);
update app.provider_connections set status='connected',last_error_code=null,
  config_json=pg_temp.ce_connection_config(pg_temp.ce_proof()) where id=pg_temp.ce_id(40);
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
select private.register_enrichment_work(batch_id,request_id,0)
  from ce_cases where slot in(29,30,32,33,34,35,36,37,38) order by slot;
set local role provena_migrator;
update ce_cases as fixture set work_id=work.id from app.enrichment_work_items as work
  where fixture.slot in(29,30,32,33,34,35,36,37,38) and work.campaign_membership_id=fixture.member_id;
set local role provena_worker;
insert into ce_results select 'timeout-retry',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=29;
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"failed","errorCode":"provider_timeout","dispatched":false,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',
  pg_temp.ce_id(30))#>>'{workState,state}','waiting','a definite pre-dispatch timeout remains automatic retry work')
from ce_results where name='timeout-retry';
set local role provena_migrator;
select ok((select reason_code='provider_timeout' and
  next_eligible_at between updated_at+interval '48 seconds' and updated_at+interval '72 seconds'
  from app.enrichment_work_items where id=(select work_id from ce_cases where slot=29)),
  'first timeout retry is the sixty-second base with bounded +/-20 percent jitter');
select ok(private.enrichment_retry_delay(pg_temp.ce_id(29001),2,60,86400)
  between interval '96 seconds' and interval '144 seconds',
  'second retry doubles the base and remains inside the jitter bound');
select is(private.enrichment_retry_delay(pg_temp.ce_id(29001),2,60,86400),
  private.enrichment_retry_delay(pg_temp.ce_id(29001),2,60,86400),
  'retry jitter is deterministic for the attempt identity');
select ok(not exists(
  select 1 from app.audit_events
  where resource_id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='timeout-retry')
    and after_json->>'workState'<>'waiting'),
  'timeout settlement writes no audit evidence contradicting its durable waiting state');
select is((select after_json->>'workState' from app.audit_events
  where resource_id=(select (value#>>'{fence,attemptId}')::uuid from ce_results where name='timeout-retry')),
  'waiting','timeout settlement audit records the final retry state');

-- Every signed automatic retry class uses the same deterministic exponential
-- schedule. A provider reset is a lower bound, not a replacement for backoff.
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'rate-limit-retry',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=32;
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"failed","errorCode":"provider_rate_limited","dispatched":true,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":300000,"rateRemaining":0}}',
  pg_temp.ce_id(30))#>>'{workState,state}','waiting','rate limiting remains automatic retry work')
from ce_results where name='rate-limit-retry';
set local role provena_migrator;
select ok((select reason_code='provider_rate_limited'
  and next_eligible_at>=updated_at+interval '300 seconds'
  from app.enrichment_work_items where id=(select work_id from ce_cases where slot=32)),
  'Retry-After is a lower bound for rate-limit retry');
select ok((select gate.cooldown_until>=work.updated_at+interval '300 seconds'
  from app.crust_token_rate_gate as gate,app.enrichment_work_items as work
  where gate.singleton and work.id=(select work_id from ce_cases where slot=32)),
  'contact rate limiting also preserves the shared account cooldown');

update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'unavailable-retry',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=33;
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"failed","errorCode":"provider_unavailable","dispatched":false,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',
  pg_temp.ce_id(30))#>>'{workState,state}','waiting','known unavailable transport remains automatic retry work')
from ce_results where name='unavailable-retry';
set local role provena_migrator;
select ok((select reason_code='provider_unavailable' and
  next_eligible_at between updated_at+interval '48 seconds' and updated_at+interval '72 seconds'
  from app.enrichment_work_items where id=(select work_id from ce_cases where slot=33)),
  'unavailable retry uses first-attempt exponential jitter');

select pg_temp.ce_past_attempt(36,1);
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'second-unavailable-retry',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=36;
select is((value#>>'{fence,attemptId}')::uuid is not null,true,
  'a second unavailable attempt receives a new admission fence')
from ce_results where name='second-unavailable-retry';
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"failed","errorCode":"provider_unavailable","dispatched":false,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',
  pg_temp.ce_id(30))#>>'{workState,state}','waiting',
  'a repeated unavailable failure remains automatic retry work')
from ce_results where name='second-unavailable-retry';
set local role provena_migrator;
select ok((select reason_code='provider_unavailable' and
  next_eligible_at between updated_at+interval '96 seconds' and updated_at+interval '144 seconds'
  from app.enrichment_work_items where id=(select work_id from ce_cases where slot=36)),
  'the second admitted retry doubles the exponential base with bounded jitter');

update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'ambiguity-retry',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=34;
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"ambiguous","errorCode":"provider_unavailable","dispatched":true,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',
  pg_temp.ce_id(30))#>>'{workState,state}','waiting','first ambiguity receives one automatic replacement')
from ce_results where name='ambiguity-retry';
set local role provena_migrator;
select ok((select state='waiting' and reason_code='provider_unavailable'
  and ambiguity_replacements_used=1
  and next_eligible_at between updated_at+interval '48 seconds' and updated_at+interval '72 seconds'
  from app.enrichment_work_items where id=(select work_id from ce_cases where slot=34)),
  'automatic ambiguity replacement is durable and exponentially delayed');

-- Four immutable historical calls plus the current call prove that settlement
-- terminalizes at five and no subsequent claim can insert a sixth attempt.
select pg_temp.ce_past_attempt(35,n) from generate_series(1,4) as attempts(n);
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'fifth-attempt',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=35;
select is((value#>>'{fence,attemptId}')::uuid is not null,true,
  'the fifth rolling-budget attempt is admitted') from ce_results where name='fifth-attempt';
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"failed","errorCode":"provider_unavailable","dispatched":false,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',
  pg_temp.ce_id(30))#>>'{workState,reasonCode}','retries_exhausted',
  'the fifth failed possible call exhausts the rolling budget')
from ce_results where name='fifth-attempt';
select is(private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))->>'outcome',
  'resolved','terminal exhaustion refuses another admission') from ce_cases where slot=35;
set local role provena_migrator;
select ok((select state='failed' and reason_code='retries_exhausted'
  and next_eligible_at is not null from app.enrichment_work_items
  where id=(select work_id from ce_cases where slot=35)),
  'exhaustion stores the next rolling-budget eligibility time');
select is((select count(*)::integer from app.enrichment_attempts
  where campaign_membership_id=pg_temp.ce_id(35201)),5,
  'exhaustion preserves exactly five immutable attempts and creates no sixth');
select ok(private.enrichment_retry_delay(pg_temp.ce_id(35000+n),n,60,86400)
  between pg_catalog.make_interval(secs=>60*pg_catalog.power(2,n-1)*0.8)
    and pg_catalog.make_interval(secs=>60*pg_catalog.power(2,n-1)*1.2),
  'attempt '||n||' exponential delay stays inside deterministic +/-20 percent jitter')
from generate_series(1,5) as attempts(n);

-- A terminal provider result keeps its exact reason even when it is the fifth
-- admitted call. The rolling budget rewrites only retryable outcomes.
select pg_temp.ce_past_attempt(37,n) from generate_series(1,4) as attempts(n);
select pg_temp.ce_past_attempt(38,n) from generate_series(1,4) as attempts(n);
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'fifth-invalid-request',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=37;
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"failed","errorCode":"provider_invalid_request","dispatched":false,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',
  pg_temp.ce_id(30))#>>'{workState,reasonCode}','provider_invalid_request',
  'a fifth terminal invalid request preserves its exact reason')
from ce_results where name='fifth-invalid-request';
set local role provena_migrator;
update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'fifth-malformed-response',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=38;
select is(private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"failed","errorCode":"provider_response_malformed","dispatched":true,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',
  pg_temp.ce_id(30))#>>'{workState,reasonCode}','provider_response_malformed',
  'a fifth terminal malformed response preserves its exact reason')
from ce_results where name='fifth-malformed-response';
set local role provena_migrator;
select is((select count(*)::integer from app.enrichment_attempts
  where campaign_membership_id in(pg_temp.ce_id(37201),pg_temp.ce_id(38201))),10,
  'terminal fifth-attempt settlements retain all ten immutable attempts');
select ok((select state='failed' and reason_code='provider_invalid_request' and next_eligible_at is null
  from app.enrichment_work_items where id=(select work_id from ce_cases where slot=37)),
  'terminal invalid request stores no rolling-budget eligibility time');
select ok((select state='failed' and reason_code='provider_response_malformed' and next_eligible_at is null
  from app.enrichment_work_items where id=(select work_id from ce_cases where slot=38)),
  'terminal malformed response stores no rolling-budget eligibility time');

update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',
  next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
update app.crust_token_rate_gate set next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton;
set local role provena_worker;
insert into ce_results select 'account-health',private.claim_enrichment_attempt(work_id,0,0,null,pg_temp.ce_id(30))
  from ce_cases where slot=30;
select private.fail_enrichment_attempt((value#>>'{fence,attemptId}')::uuid,0,
  (value#>>'{fence,claimToken}')::uuid,
  '{"outcome":"failed","errorCode":"provider_authentication_failed","dispatched":true,"metadata":{"creditsUsed":null,"requestId":null,"retryAfterMs":null,"rateRemaining":null}}',
  pg_temp.ce_id(30)) from ce_results where name='account-health';
set local role provena_migrator;
select ok((select status='disconnected' and last_error_code='provider_authentication_failed'
  and last_health_check_at is not null and not(config_json ? 'contactEnrichmentAdmissionV1')
  from app.provider_connections where id=pg_temp.ce_id(40)),
  'an observed account authentication failure immediately updates shared connection health');

set constraints all immediate;
select * from finish();
rollback;
