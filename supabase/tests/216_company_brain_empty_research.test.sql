begin;
grant provena_worker to postgres with inherit false, set true;
select plan(14);
set local role provena_migrator;
update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp() where capability='company_brain_generation' and activated_at is not null and retired_at is null;
update app.ai_prompt_versions set activated_at=pg_catalog.transaction_timestamp() where capability='company_brain_generation' and version_number=2;
insert into app.members (id, email, display_name, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000021611',
  'deep-research@example.test',
  'Company Brain Fixture',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (
  id, name, slug, primary_domain, status, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000021621',
  'Synthetic Research Company',
  'deep-research-company',
  'synthetic.example',
  'active',
  '00000000-0000-4000-8000-000000021611'
);

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000021631',
  '00000000-0000-4000-8000-000000021621'
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-000000021641',
  'generate-company-brain-v1', 'bulk', 'company_brain',
  '00000000-0000-4000-8000-000000021631', 'pending', 1,
  'company-brain.generate:00000000-0000-4000-8000-000000021621',
  '{"companyId":"00000000-0000-4000-8000-000000021621","companyBrainId":"00000000-0000-4000-8000-000000021631"}'::jsonb,
  '00000000-0000-4000-8000-000000021651'
);

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id
) values (
  '00000000-0000-4000-8000-000000021661',
  'company_brain',
  '00000000-0000-4000-8000-000000021631',
  'provena/company-brain.generate.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000021651","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000021661","companyId":"00000000-0000-4000-8000-000000021621","roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000021641"}'::jsonb,
  1,
  'company-brain.generate.requested.v1:00000000-0000-4000-8000-000000021621',
  '00000000-0000-4000-8000-000000021651'
);

create temporary table company_claimed_outbox on commit drop as
select * from private.claim_company_brain_outbox_events(
  50, 300, 'inngest:company-brain-test',
  '00000000-0000-4000-8000-000000021671'
);

select is(
  (select pg_catalog.count(*)::integer from company_claimed_outbox),
  1,
  'the A3 claimant takes the one Company event'
);

select is(
  (
    select outcome from private.register_company_brain_workflow_run(
      '00000000-0000-4000-8000-000000021641',
      '00000000-0000-4000-8000-000000021661',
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
    where id = '00000000-0000-4000-8000-000000021641'
  ),
  'initial:00000000-0000-4000-8000-000000021661',
  'registration preserves A1 input while initializing exact A3 metadata'
);

select is(
  (
    select outcome from private.mark_company_brain_outbox_published(
      '00000000-0000-4000-8000-000000021661',
      '00000000-0000-4000-8000-000000021671',
      '00000000-0000-4000-8000-000000021661',
      pg_catalog.transaction_timestamp()
    )
  ),
  'finalized',
  'the singleton publisher finalizes only its own leased event'
);

create temporary table company_generation_claim on commit drop as
select * from private.claim_company_brain_generation(
  '00000000-0000-4000-8000-000000021641',
  '00000000-0000-4000-8000-000000021661',
  '00000000-0000-4000-8000-000000021681',
  120,
  'run-company-brain-1'
);
select is((select output_schema_version from company_generation_claim),3,'active richer prompt pins schema3');
select is((select reasoning_effort from company_generation_claim),'high','claim reads stored high reasoning');
select is((select pg_catalog.cardinality(requested_sections) from company_generation_claim),9,'initial run requests all nine sections');
select ok((select lease_expires_at from company_generation_claim) >= pg_catalog.transaction_timestamp() + interval '600 seconds', 'strong research lease covers the eight minute response budget');
select is((select outcome from private.heartbeat_company_brain_generation('00000000-0000-4000-8000-000000021641','00000000-0000-4000-8000-000000021681',120)), 'extended', 'heartbeat retains claim during long research');
create temporary table rich_draft on commit drop as
select pg_catalog.jsonb_build_object('canonicalContent','synthetic nine-section research','contentState','empty',
 'coverage',(select pg_catalog.jsonb_object_agg(section,'unknown') from pg_catalog.unnest((select requested_sections from company_generation_claim)) as section),
 'sources','[]'::jsonb,'items','[]'::jsonb) as value;
grant select on company_generation_claim, rich_draft to provena_worker;
set local role provena_worker;
select is((select outcome from private.complete_company_brain_generation('00000000-0000-4000-8000-000000021641',(select ai_run_id from company_generation_claim),'00000000-0000-4000-8000-000000021681','{}'::jsonb,(select value from rich_draft),1000,1000,'reported','synthetic-response',17)),'created','worker saves a valid all-unknown research result without cited sources');
reset role;
select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021631')),0,'empty research does not invent bullets');
select is((select schema_version from app.company_brain_versions where id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021631')),3,'existing Brain pointer publishes schema3 atomically');
select is((select count(*)::integer from app.company_brain_sources where company_brain_version_id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021631')),0,'empty research stores no uncited provider observations');
select is((select count(*)::integer from app.company_brain_versions as version_row cross join lateral pg_catalog.jsonb_each(version_row.section_coverage_json) as section(name,details) where version_row.id=(select current_version_id from app.company_brains where id='00000000-0000-4000-8000-000000021631') and details ->> 'coverage' = 'unknown'),9,'all nine sections remain explicitly unknown');
select * from finish();
rollback;
