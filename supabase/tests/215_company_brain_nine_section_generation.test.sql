begin;
grant provena_web, provena_worker to postgres with inherit false, set true;
select plan(20);
set local role provena_migrator;
update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp() where capability='company_brain_generation' and activated_at is not null and retired_at is null;
update app.ai_prompt_versions set activated_at=pg_catalog.transaction_timestamp() where capability='company_brain_generation' and version_number=2;
insert into app.members (id, email, display_name, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000021511',
  'deep-research@example.test',
  'Company Brain Fixture',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (
  id, name, slug, primary_domain, status, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000021521',
  'Synthetic Research Company',
  'deep-research-company',
  'synthetic.example',
  'active',
  '00000000-0000-4000-8000-000000021511'
);

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000021531',
  '00000000-0000-4000-8000-000000021521'
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-000000021541',
  'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000021531', 'pending', 1,
  'company-brain.generate:00000000-0000-4000-8000-000000021521',
  '{"companyId":"00000000-0000-4000-8000-000000021521","companyBrainId":"00000000-0000-4000-8000-000000021531"}'::jsonb,
  '00000000-0000-4000-8000-000000021551'
);

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id
) values (
  '00000000-0000-4000-8000-000000021561',
  'company_brain',
  '00000000-0000-4000-8000-000000021531',
  'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000021551","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000021561","companyId":"00000000-0000-4000-8000-000000021521","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000021541"}'::jsonb,
  1,
  'company-brain.generate.requested.v1:00000000-0000-4000-8000-000000021521',
  '00000000-0000-4000-8000-000000021551'
);

create temporary table company_claimed_outbox on commit drop as
select * from private.claim_company_brain_outbox_events(
  50, 300, 'inngest:company-brain-test',
  '00000000-0000-4000-8000-000000021571'
);

select is(
  (select pg_catalog.count(*)::integer from company_claimed_outbox),
  1,
  'the A3 claimant takes the one Company event'
);

select is(
  (
    select outcome from private.register_company_brain_workflow_run(
      '00000000-0000-4000-8000-000000021541',
      '00000000-0000-4000-8000-000000021561',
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
    where id = '00000000-0000-4000-8000-000000021541'
  ),
  'initial:00000000-0000-4000-8000-000000021561',
  'registration preserves A1 input while initializing exact A3 metadata'
);

select is(
  (
    select outcome from private.mark_company_brain_outbox_published(
      '00000000-0000-4000-8000-000000021561',
      '00000000-0000-4000-8000-000000021571',
      '00000000-0000-4000-8000-000000021561',
      pg_catalog.transaction_timestamp()
    )
  ),
  'finalized',
  'the singleton publisher finalizes only its own leased event'
);

create temporary table company_generation_claim on commit drop as
select * from private.claim_company_brain_generation(
  '00000000-0000-4000-8000-000000021541',
  '00000000-0000-4000-8000-000000021561',
  '00000000-0000-4000-8000-000000021581',
  120,
  'run-company-brain-1'
);
select is((select output_schema_version from company_generation_claim),3,'active richer prompt pins schema3');
select is((select reasoning_effort from company_generation_claim),'high','claim reads stored high reasoning');
select is((select pg_catalog.cardinality(requested_sections) from company_generation_claim),9,'initial run requests all nine sections');
select ok((select lease_expires_at from company_generation_claim) >= pg_catalog.transaction_timestamp() + interval '600 seconds', 'strong research lease covers the eight minute response budget');
select is((select outcome from private.heartbeat_company_brain_generation('00000000-0000-4000-8000-000000021541','00000000-0000-4000-8000-000000021581',120)), 'extended', 'heartbeat retains claim during long research');
create temporary table rich_draft on commit drop as
select pg_catalog.jsonb_build_object('canonicalContent','synthetic nine-section research','contentState','completed',
 'coverage',(select pg_catalog.jsonb_object_agg(section,'supported') from pg_catalog.unnest((select requested_sections from company_generation_claim)) as section),
 'sources',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('checksumInput','synthetic','publisher','example.test','title','Synthetic evidence','url','https://example.test/evidence')),
 'items',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('section',section,'ordinal',ordinal,'origin','web_researched','stableKey',section || ':' || ordinal::text,'text','Detailed synthetic evidence ' || ordinal::text,'sourceUrls',pg_catalog.jsonb_build_array('https://example.test/evidence'))) from pg_catalog.unnest((select requested_sections from company_generation_claim)) as section cross join pg_catalog.generate_series(0,9) as ordinal)) as value;
grant select on company_generation_claim, rich_draft to provena_worker;
set local role provena_worker;
select throws_ok($$select * from private.complete_company_brain_generation('00000000-0000-4000-8000-000000021541',(select ai_run_id from company_generation_claim),'00000000-0000-4000-8000-000000021581','{}'::jsonb,pg_catalog.jsonb_set((select value from rich_draft),'{sources}','[]'::jsonb),1000,1000,'reported','unsupported-source-response',17)$$,'22023','Company Brain completion input is invalid.','supported research cannot omit its cited source inventory');
select is((select outcome from private.complete_company_brain_generation('00000000-0000-4000-8000-000000021541',(select ai_run_id from company_generation_claim),'00000000-0000-4000-8000-000000021581','{}'::jsonb,(select value from rich_draft),1000,1000,'reported','synthetic-response',17)),'created','worker completes ninety grounded bullets with seventeen provider tool records');
reset role;
select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021531')),90,'existing Brain holds all research bullets');
select is((select schema_version from app.company_brain_versions where id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021531')),3,'existing Brain pointer publishes schema3 atomically');
select is((select after_json ->> 'schemaVersion' from app.audit_events where action='company_brain.generation_completed' and resource_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021531')),'3','generation audit names the actual stored research schema');
insert into auth.users (id) values ('00000000-0000-4000-8000-000000021501');
set local role provena_migrator;
insert into app.members (id,auth_user_id,email,status) values ('00000000-0000-4000-8000-000000021502','00000000-0000-4000-8000-000000021501','nine-editor@example.test','active');
create temporary table before_nine_edit on commit drop as select current_version_id,lock_version from app.company_brains where id='00000000-0000-4000-8000-000000021531';
create temporary table nine_edit_snapshot on commit drop as
select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('section',section.name,'coverage','supported','editReason',case when section.name='founders_and_team' then 'Corrected founder achievement' else null end,'items',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('itemId',item.id,'text',case when section.name='founders_and_team' and item.ordinal=0 then 'Founder built a verified prior product.' else item.display_text end) order by item.ordinal) from app.company_brain_items as item where item.company_brain_version_id=(select current_version_id from before_nine_edit) and item.section=section.name)) order by section.ordinal) as value from pg_catalog.unnest((select requested_sections from company_generation_claim)) with ordinality as section(name,ordinal);
grant select on nine_edit_snapshot,before_nine_edit to provena_web;
set local role provena_web;
select is((select outcome from private.edit_company_brain('00000000-0000-4000-8000-000000021502','00000000-0000-4000-8000-000000021501','00000000-0000-4000-8000-000000021521',(select lock_version from before_nine_edit),(select current_version_id from before_nine_edit),(select value from nine_edit_snapshot),'00000000-0000-4000-8000-000000021503','00000000-0000-4000-8000-000000021504')),'created','existing web edit door saves a nine-section edit');
reset role;
select is((select schema_version from app.company_brain_versions where id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021531')),3,'edited Brain retains nine-section schema');
select is((select count(*)::integer from app.company_brain_items as item where item.company_brain_version_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021531') and item.section='founders_and_team' and item.display_text='Founder built a verified prior product.' and item.origin_kind='human_authored'),1,'the changed founder bullet becomes human owned');
select is((select section_coverage_json - 'founders_and_team' from app.company_brain_versions where id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021531')),(select section_coverage_json - 'founders_and_team' from app.company_brain_versions where id=(select current_version_id from before_nine_edit)),'edit preserves the other eight coverage records exactly');
select is((select count(*)::integer from app.company_brain_items as current_item join app.company_brain_items as old_item on current_item.parent_item_id=old_item.id where current_item.company_brain_version_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021531') and current_item.section<>'founders_and_team' and current_item.display_text=old_item.display_text and current_item.stable_key=old_item.stable_key and current_item.origin_kind=old_item.origin_kind),80,'edit preserves all eighty bullets in the other eight sections');
select is((select count(*)::integer from app.company_brain_sources as current_source join app.company_brain_items as current_item on current_item.id=current_source.company_brain_item_id join app.company_brain_sources as old_source on old_source.company_brain_item_id=current_item.parent_item_id and old_source.url=current_source.url and old_source.title=current_source.title and old_source.content_checksum=current_source.content_checksum and old_source.retrieved_at=current_source.retrieved_at where current_item.company_brain_version_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021531') and current_item.section<>'founders_and_team'),80,'edit preserves source evidence for the other eight sections');
select * from finish();
rollback;
