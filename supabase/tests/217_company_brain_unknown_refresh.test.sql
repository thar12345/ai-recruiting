begin;
grant provena_worker to postgres with inherit false, set true;
select plan(15);
set local role provena_migrator;
update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp() where capability='company_brain_generation' and activated_at is not null and retired_at is null;
update app.ai_prompt_versions set activated_at=pg_catalog.transaction_timestamp() where capability='company_brain_generation' and version_number=2;
insert into app.members (id, email, display_name, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000021711',
  'deep-research@example.test',
  'Company Brain Fixture',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (
  id, name, slug, primary_domain, status, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000021721',
  'Synthetic Research Company',
  'deep-research-company',
  'synthetic.example',
  'active',
  '00000000-0000-4000-8000-000000021711'
);

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000021731',
  '00000000-0000-4000-8000-000000021721'
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-000000021741',
  'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000021731', 'pending', 1,
  'company-brain.generate:00000000-0000-4000-8000-000000021721',
  '{"companyId":"00000000-0000-4000-8000-000000021721","companyBrainId":"00000000-0000-4000-8000-000000021731"}'::jsonb,
  '00000000-0000-4000-8000-000000021751'
);

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id
) values (
  '00000000-0000-4000-8000-000000021761',
  'company_brain',
  '00000000-0000-4000-8000-000000021731',
  'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000021751","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000021761","companyId":"00000000-0000-4000-8000-000000021721","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000021741"}'::jsonb,
  1,
  'company-brain.generate.requested.v1:00000000-0000-4000-8000-000000021721',
  '00000000-0000-4000-8000-000000021751'
);

create temporary table company_claimed_outbox on commit drop as
select * from private.claim_company_brain_outbox_events(
  50, 300, 'inngest:company-brain-test',
  '00000000-0000-4000-8000-000000021771'
);

select is(
  (select pg_catalog.count(*)::integer from company_claimed_outbox),
  1,
  'the A3 claimant takes the one Company event'
);

select is(
  (
    select outcome from private.register_company_brain_workflow_run(
      '00000000-0000-4000-8000-000000021741',
      '00000000-0000-4000-8000-000000021761',
      'run-company-brain-1'
    )
  ),
  'registered',
  'a delivered post-migration A1 job initializes metadata and binds its run'
);

select is(
  (
    select trigger_kind || ':' || workflow_outbox_event_id::text
    from app.job_runs
    where id = '00000000-0000-4000-8000-000000021741'
  ),
  'initial:00000000-0000-4000-8000-000000021761',
  'registration preserves A1 input while initializing exact A3 metadata'
);

select is(
  (
    select outcome from private.mark_company_brain_outbox_published(
      '00000000-0000-4000-8000-000000021761',
      '00000000-0000-4000-8000-000000021771',
      '00000000-0000-4000-8000-000000021761',
      pg_catalog.transaction_timestamp()
    )
  ),
  'finalized',
  'the singleton publisher finalizes only its own leased event'
);

create temporary table company_generation_claim on commit drop as
select * from private.claim_company_brain_generation(
  '00000000-0000-4000-8000-000000021741',
  '00000000-0000-4000-8000-000000021761',
  '00000000-0000-4000-8000-000000021781',
  120,
  'run-company-brain-1'
);
select is((select output_schema_version from company_generation_claim),3,'active richer prompt pins schema3');
select is((select reasoning_effort from company_generation_claim),'high','claim reads stored high reasoning');
select is((select pg_catalog.cardinality(requested_sections) from company_generation_claim),9,'initial run requests all nine sections');
select ok((select lease_expires_at from company_generation_claim) >= pg_catalog.transaction_timestamp() + interval '600 seconds', 'strong research lease covers the eight minute response budget');
select is((select outcome from private.heartbeat_company_brain_generation('00000000-0000-4000-8000-000000021741','00000000-0000-4000-8000-000000021781',120)), 'extended', 'heartbeat retains claim during long research');
create temporary table rich_draft on commit drop as
select pg_catalog.jsonb_build_object('canonicalContent','synthetic nine-section research','contentState','completed',
 'coverage',(select pg_catalog.jsonb_object_agg(section,'supported') from pg_catalog.unnest((select requested_sections from company_generation_claim)) as section),
 'sources',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('checksumInput','synthetic','publisher','example.test','title','Synthetic evidence','url','https://example.test/evidence')),
 'items',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('section',section,'ordinal',ordinal,'origin','web_researched','stableKey',section || ':' || ordinal::text,'text','Detailed synthetic evidence ' || ordinal::text,'sourceUrls',pg_catalog.jsonb_build_array('https://example.test/evidence'))) from pg_catalog.unnest((select requested_sections from company_generation_claim)) as section cross join pg_catalog.generate_series(0,9) as ordinal)) as value;
grant select on company_generation_claim, rich_draft to provena_worker;
set local role provena_worker;
select is((select outcome from private.complete_company_brain_generation('00000000-0000-4000-8000-000000021741',(select ai_run_id from company_generation_claim),'00000000-0000-4000-8000-000000021781','{}'::jsonb,(select value from rich_draft),1000,1000,'reported','synthetic-response',17)),'created','worker completes ninety grounded bullets with seventeen provider tool records');
reset role;
select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021731')),90,'existing Brain holds all research bullets');
select is((select schema_version from app.company_brain_versions where id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021731')),3,'existing Brain pointer publishes schema3 atomically');
set local role provena_migrator;
create temporary table refresh_base on commit drop as select current_version_id,lock_version from app.company_brains where id='00000000-0000-4000-8000-000000021731';
insert into app.job_runs (id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id,claim_token,lease_expires_at,execution_attempt_count,trigger_kind,base_company_brain_version_id,base_company_brain_lock_version,refresh_bucket)
select '00000000-0000-4000-8000-000000021791','generate-company-brain-v1','bulk','company_brain','00000000-0000-4000-8000-000000021731','processing',1,'unknown-refresh-fixture','{}'::jsonb,'00000000-0000-4000-8000-000000021792','00000000-0000-4000-8000-000000021793',pg_catalog.transaction_timestamp()+interval '600 seconds',1,'manual_refresh',current_version_id,lock_version,pg_catalog.date_trunc('month',pg_catalog.transaction_timestamp())::date from refresh_base;
insert into app.ai_runs (id,capability,prompt_version_id,provider,model,status,idempotency_key,input_manifest_json,output_schema_version,job_run_id,execution_attempt_number,usage_measurement_status,cost_calculation_status,started_at)
values ('00000000-0000-4000-8000-000000021794','company_brain_generation','a3000000-0000-4000-8000-000000000002','openai','gpt-6-astra','processing','unknown-refresh-run','{}'::jsonb,3,'00000000-0000-4000-8000-000000021791',1,'unknown','unknown',pg_catalog.transaction_timestamp());
create temporary table unknown_refresh_draft on commit drop as select pg_catalog.jsonb_build_object('canonicalContent','all unknown research','contentState','empty','coverage',(select pg_catalog.jsonb_object_agg(section,'unknown') from pg_catalog.unnest((select requested_sections from company_generation_claim)) as section),'items','[]'::jsonb,'sources','[]'::jsonb) as value;
grant select on unknown_refresh_draft to provena_worker;
set local role provena_worker;
select is((select outcome from private.complete_company_brain_generation('00000000-0000-4000-8000-000000021791','00000000-0000-4000-8000-000000021794','00000000-0000-4000-8000-000000021793','{}'::jsonb,(select value from unknown_refresh_draft),100,100,'reported','unknown-refresh-response',0)),'no_change','unknown refresh without sources preserves existing research');
reset role;
select is((select current_version_id::text from app.company_brains where id='00000000-0000-4000-8000-000000021731'),(select current_version_id::text from refresh_base),'unknown refresh keeps the exact current version');
select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021731')),90,'unknown refresh retains all previous bullets');
select * from finish();
rollback;
