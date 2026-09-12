-- A5-07 canonical identity, exact recent-contact and protected surfacing seams.
-- Synthetic database evidence only; no provider call is made.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a507_id(n integer)
returns uuid language sql immutable as $function$
  select ('56000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.a507_id(1));
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260908235500'
    and minimum_runtime_revision='20260908022000'
),'A5-07 preserves the supported additive runtime floor');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class relation_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=relation_row.relnamespace
  where namespace_row.nspname='app'
    and relation_row.relname in (
      'person_identity_subjects','sourcing_evaluation_work_items',
      'sourcing_run_continuations'
    )
    and relation_row.relkind='r' and relation_row.relrowsecurity
),3,'all three A5-07 retained tables exist with RLS');

select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'person_identity_subjects','sourcing_evaluation_work_items',
    'sourcing_run_continuations'
  ]) table_name
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(
    caller.role_name,'app.'||table_name,'SELECT,INSERT,UPDATE,DELETE'
  )
),'runtime and platform roles have no direct A5-07 table access');

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'person_identity_subjects','sourcing_evaluation_work_items',
    'sourcing_run_continuations'
  ]) table_name
  where not pg_catalog.has_table_privilege(
      'provena_backup','app.'||table_name,'SELECT'
    ) or pg_catalog.has_table_privilege(
      'provena_backup','app.'||table_name,'INSERT,UPDATE,DELETE'
    )
),'backup can read but cannot mutate all retained A5-07 evidence');

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker',
    'private.surface_sourcing_run_results(uuid,bigint,integer,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker',
    'private.load_sourcing_evaluation_work_admission(uuid,bigint,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.surface_sourcing_run_results(uuid,bigint,integer,uuid)',
    'EXECUTE'
  ),
  'surface advancement and evaluation safety admission are worker-only'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_sourcing_surface_snapshot(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.confirm_recent_contact_override(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'authenticated',
    'private.load_sourcing_surface_snapshot(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'only the application database role receives the protected read and override'
);

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'private.lock_person_identity_subjects(uuid,text,text)',
    'private.find_recent_sourcing_contact(uuid,uuid,uuid,timestamptz)',
    'private.sourcing_surface_identifier_hashes(uuid)',
    'private.sourcing_surface_state_token(uuid,uuid)',
    'private.register_sourcing_evaluation_work(uuid,uuid,uuid)'
  ]) signature(value)
  cross join pg_catalog.unnest(array[
    'authenticated','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(
    caller.role_name,signature.value,'EXECUTE'
  )
),'identity, message and work composition helpers stay ungranted');

select ok(pg_catalog.pg_get_functiondef(
  'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'::regprocedure
  ) like '%perform private.lock_person_identity_subjects(%',
  'the live A5-06 Search ingester locks absent canonical identities first');

select ok(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.find_recent_sourcing_contact(uuid,uuid,uuid,timestamptz)'::regprocedure
  ),'message_row.sent_at>p_checked_at-pg_catalog.make_interval(days=>90)')>0,
  'recent contact uses the exclusive lower 90-day boundary');

select ok(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.find_recent_sourcing_contact(uuid,uuid,uuid,timestamptz)'::regprocedure
  ),'message_row.direction=''outbound''')>0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.find_recent_sourcing_contact(uuid,uuid,uuid,timestamptz)'::regprocedure
  ),'message_row.channel in (''email'',''linkedin'')')>0,
  'recent contact uses only outbound email and LinkedIn sent evidence');

select ok(pg_catalog.pg_get_functiondef(
  'private.surface_sourcing_run_results(uuid,bigint,integer,uuid)'::regprocedure
  ) like '%private.open_candidacy(%private.register_sourcing_evaluation_work(%',
  'eligible result composition uses the existing Candidacy door and one work intent');

select ok(pg_catalog.pg_get_functiondef(
  'private.confirm_recent_contact_override(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid)'::regprocedure
  ) like '%private.find_person_suppression(%private.find_recent_sourcing_contact(%',
  'override confirmation rechecks suppression before exact recent contact');

select ok(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.confirm_recent_contact_override(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid)'::regprocedure
  ),'insert into app.sourcing_run_continuations(')>0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.confirm_recent_contact_override(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid)'::regprocedure
  ),'update app.strategy_expansion_proposals')>0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.confirm_recent_contact_override(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid)'::regprocedure
  ),'update app.strategy_feedback_reviews')>0,
  'completed-run continuation freezes old counts and invalidates pending decisions');

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a507_id(10),pg_temp.a507_id(1),
  'a507@example.test','A5-07 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values
  (pg_temp.a507_id(20),'A5-07 Company','a507-company','UTC',pg_temp.a507_id(10)),
  (pg_temp.a507_id(21),'A5-07 Other Company','a507-other-company','UTC',pg_temp.a507_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values
  (pg_temp.a507_id(30),pg_temp.a507_id(20),'Current Role','active','UTC',pg_temp.a507_id(10)),
  (pg_temp.a507_id(31),pg_temp.a507_id(20),'Other Role','active','UTC',pg_temp.a507_id(10)),
  (pg_temp.a507_id(32),pg_temp.a507_id(21),'Other Company Role','active','UTC',pg_temp.a507_id(10));
insert into app.provider_connections(
  id,provider,scope_type,scope_key,display_name,status,connected_at,
  config_json,capabilities_json
) values(
  pg_temp.a507_id(40),'instantly','global','global','A5-07 sending',
  'connected',now(),'{}','{}'
),(
  pg_temp.a507_id(41),'crust','global','global','A5-07 Search',
  'connected',now(),'{}','{}'
);
insert into app.people(id,full_name)
select pg_temp.a507_id(n),'A5-07 Person '||n
from pg_catalog.generate_series(50,54) series(n);

create temporary table a507_candidacies(
  person_id uuid not null,role_id uuid not null,candidacy_id uuid not null,
  primary key(person_id,role_id)
) on commit drop;
create function pg_temp.a507_open(p_person uuid,p_role uuid)
returns uuid language plpgsql as $function$
declare opened record;
begin
  select * into opened from private.open_candidacy(
    p_role,p_person,'system',null,null,null,null,'a507_fixture',null,
    now(),pg_temp.a507_id(99),null
  );
  return opened.candidacy_id;
end
$function$;

insert into a507_candidacies(person_id,role_id,candidacy_id)
select person_id,role_id,pg_temp.a507_open(person_id,role_id)
from (
  select pg_temp.a507_id(n) person_id,pg_temp.a507_id(31) role_id
  from pg_catalog.generate_series(50,53) series(n)
  union all
  select pg_temp.a507_id(54),pg_temp.a507_id(32)
) fixtures;

-- Use direct, unique conversation IDs for exact message cases.
insert into app.conversations(
  id,company_id,role_id,candidacy_id,channel,provider_connection_id,status
) select pg_temp.a507_id(150+(right(person_id::text,2))::integer),
    role_row.company_id,candidate.role_id,candidate.candidacy_id,
    case when candidate.person_id=pg_temp.a507_id(51)
      then 'linkedin'::app.message_channel
      when candidate.person_id=pg_temp.a507_id(52)
      then 'slack'::app.message_channel else 'email'::app.message_channel end,
    pg_temp.a507_id(40),'open'
  from a507_candidacies candidate
  join app.roles role_row on role_row.id=candidate.role_id;

insert into app.messages(
  id,conversation_id,company_id,role_id,candidacy_id,person_id,
  channel,direction,sender_actor_kind,sender_provider_connection_id,
  body_text,provider_connection_id,delivery_status,sent_at,occurred_at
)
select pg_temp.a507_id(200),pg_temp.a507_id(200),pg_temp.a507_id(20),
  pg_temp.a507_id(31),candidate.candidacy_id,pg_temp.a507_id(50),
  'email'::app.message_channel,'outbound'::app.message_direction,
  'provider'::app.actor_kind,pg_temp.a507_id(40),'Synthetic sent.',
  pg_temp.a507_id(40),'sent',timestamp with time zone '2026-09-08 12:00:00+00'
    -interval '89 days',
  timestamp with time zone '2026-09-08 12:00:00+00'-interval '89 days'
from a507_candidacies candidate
where candidate.person_id=pg_temp.a507_id(50)
union all
select pg_temp.a507_id(201),pg_temp.a507_id(201),pg_temp.a507_id(20),
  pg_temp.a507_id(31),candidate.candidacy_id,pg_temp.a507_id(51),
  'linkedin','outbound','provider',pg_temp.a507_id(40),'Boundary sent.',
  pg_temp.a507_id(40),'sent',timestamp with time zone '2026-09-08 12:00:00+00'
    -interval '90 days',
  timestamp with time zone '2026-09-08 12:00:00+00'-interval '90 days'
from a507_candidacies candidate
where candidate.person_id=pg_temp.a507_id(51)
union all
select pg_temp.a507_id(202),pg_temp.a507_id(202),pg_temp.a507_id(20),
  pg_temp.a507_id(31),candidate.candidacy_id,pg_temp.a507_id(52),
  'slack','outbound','provider',pg_temp.a507_id(40),'Slack is not contact.',
  pg_temp.a507_id(40),'sent',timestamp with time zone '2026-09-08 12:00:00+00'
    -interval '1 day',
  timestamp with time zone '2026-09-08 12:00:00+00'-interval '1 day'
from a507_candidacies candidate
where candidate.person_id=pg_temp.a507_id(52)
union all
select pg_temp.a507_id(203),pg_temp.a507_id(203),pg_temp.a507_id(20),
  pg_temp.a507_id(31),candidate.candidacy_id,pg_temp.a507_id(53),
  'email','inbound','provider',pg_temp.a507_id(40),'Inbound is not contact.',
  pg_temp.a507_id(40),'received',timestamp with time zone '2026-09-08 12:00:00+00'
    -interval '1 day',
  timestamp with time zone '2026-09-08 12:00:00+00'-interval '1 day'
from a507_candidacies candidate
where candidate.person_id=pg_temp.a507_id(53)
union all
select pg_temp.a507_id(204),pg_temp.a507_id(204),pg_temp.a507_id(21),
  pg_temp.a507_id(32),candidate.candidacy_id,pg_temp.a507_id(54),
  'email','outbound','provider',pg_temp.a507_id(40),'Other Company sent.',
  pg_temp.a507_id(40),'sent',timestamp with time zone '2026-09-08 12:00:00+00'
    -interval '1 day',
  timestamp with time zone '2026-09-08 12:00:00+00'-interval '1 day'
from a507_candidacies candidate
where candidate.person_id=pg_temp.a507_id(54);

select is(private.find_recent_sourcing_contact(
  pg_temp.a507_id(20),pg_temp.a507_id(50),pg_temp.a507_id(30),
  timestamp with time zone '2026-09-08 12:00:00+00'
),pg_temp.a507_id(200),'a successful other-Role send 89 days ago blocks');

select is(private.find_recent_sourcing_contact(
  pg_temp.a507_id(20),pg_temp.a507_id(51),pg_temp.a507_id(30),
  timestamp with time zone '2026-09-08 12:00:00+00'
),null::uuid,'a successful send exactly 90 days old does not block');

select is(private.find_recent_sourcing_contact(
  pg_temp.a507_id(20),pg_temp.a507_id(52),pg_temp.a507_id(30),
  timestamp with time zone '2026-09-08 12:00:00+00'
),null::uuid,'Slack activity is not sourcing contact evidence');

select is(private.find_recent_sourcing_contact(
  pg_temp.a507_id(20),pg_temp.a507_id(53),pg_temp.a507_id(30),
  timestamp with time zone '2026-09-08 12:00:00+00'
),null::uuid,'inbound email is not sourcing contact evidence');

select is(private.find_recent_sourcing_contact(
  pg_temp.a507_id(20),pg_temp.a507_id(54),pg_temp.a507_id(30),
  timestamp with time zone '2026-09-08 12:00:00+00'
),null::uuid,'another Company send is outside the Company-scoped rule');

select lives_ok(
  $$select private.lock_person_identity_subjects(
    pg_temp.a507_id(40),'provider-person-1',
    'linkedin.com/in/a507-person-1'
  )$$,
  'canonical identity helper creates and locks both sorted subjects'
);
select is((select pg_catalog.count(*)::integer
  from app.person_identity_subjects
  where normalized_value in (
    'provider-person-1','linkedin.com/in/a507-person-1'
  )),2,'provider-scoped and global identity subjects remain distinct evidence');

-- Exercise the protected composition and override doors with production
-- triggers enabled. Upstream A5-05/A5-06 intent is represented by a narrow
-- retained fixture inserted with foreign-key triggers disabled; every A5-07
-- row below is created by the protected functions themselves.
insert into app.people(id,full_name)
select pg_temp.a507_id(n),'A5-07 surfaced person '||n
from pg_catalog.generate_series(60,64) series(n);

create temporary table a507_surface_candidacies(
  person_id uuid not null,role_id uuid not null,candidacy_id uuid not null,
  primary key(person_id,role_id)
) on commit drop;
insert into a507_surface_candidacies(person_id,role_id,candidacy_id)
values
  (pg_temp.a507_id(61),pg_temp.a507_id(30),
    pg_temp.a507_open(pg_temp.a507_id(61),pg_temp.a507_id(30))),
  (pg_temp.a507_id(62),pg_temp.a507_id(31),
    pg_temp.a507_open(pg_temp.a507_id(62),pg_temp.a507_id(31))),
  (pg_temp.a507_id(63),pg_temp.a507_id(31),
    pg_temp.a507_open(pg_temp.a507_id(63),pg_temp.a507_id(31))),
  (pg_temp.a507_id(64),pg_temp.a507_id(31),
    pg_temp.a507_open(pg_temp.a507_id(64),pg_temp.a507_id(31)));

insert into app.conversations(
  id,company_id,role_id,candidacy_id,channel,provider_connection_id,status
)
select pg_temp.a507_id(200+n),pg_temp.a507_id(20),pg_temp.a507_id(31),
  candidate.candidacy_id,'email',pg_temp.a507_id(40),'open'
from pg_catalog.generate_series(62,64) series(n)
join a507_surface_candidacies candidate
  on candidate.person_id=pg_temp.a507_id(n)
  and candidate.role_id=pg_temp.a507_id(31);

insert into app.messages(
  id,conversation_id,company_id,role_id,candidacy_id,person_id,
  channel,direction,sender_actor_kind,sender_provider_connection_id,
  body_text,provider_connection_id,delivery_status,sent_at,occurred_at
)
select pg_temp.a507_id(300+n),pg_temp.a507_id(200+n),
  pg_temp.a507_id(20),pg_temp.a507_id(31),candidate.candidacy_id,
  pg_temp.a507_id(n),'email','outbound','provider',pg_temp.a507_id(40),
  'Synthetic prior contact.',pg_temp.a507_id(40),'sent',
  now()-interval '2 days',now()-interval '2 days'
from pg_catalog.generate_series(62,64) series(n)
join a507_surface_candidacies candidate
  on candidate.person_id=pg_temp.a507_id(n)
  and candidate.role_id=pg_temp.a507_id(31);

insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,current_headline,
  current_company_name,current_title,country_code,profile_json,
  content_checksum,observed_at,evidence_scope
)
select pg_temp.a507_id(400+n),pg_temp.a507_id(n),1,
  'A5-07 surfaced person '||n,'Synthetic headline','Synthetic company',
  'Synthetic title','CA',jsonb_build_object(
    'location',jsonb_build_object('value','Toronto, Canada')
  ),pg_catalog.repeat(pg_catalog.substr('abcdef',1+(n%6),1),64),
  now()-interval '3 days','search'
from pg_catalog.generate_series(60,64) series(n);

create temporary table a507_conflict_profile on commit drop as
with normalized as (
  select pg_catalog.jsonb_build_object(
    'schemaVersion',1,'apiVersion','2025-11-01','evidenceScope','search',
    'providerPersonId',jsonb_build_object('value','conflicting-provider-id'),
    'professionalNetworkProfileUrl',jsonb_build_object(
      'value','linkedin.com/in/a507-conflict'
    ),
    'fullName',jsonb_build_object('value','Identity Conflict Person'),
    'firstName',null,'lastName',null,'headline',null,'profileSummary',null,
    'photoUrl',null,'location',null,'currentEmployment','[]'::jsonb,
    'pastEmployment','[]'::jsonb,'education','[]'::jsonb,
    'collectionEvidence','[]'::jsonb,'skills','[]'::jsonb,
    'honors','[]'::jsonb,'certifications','[]'::jsonb
  ) snapshot
)
select pg_catalog.jsonb_build_object(
  'contentChecksum',private.strategy_sha256(
    private.strategy_canonical_json(snapshot)
  ),'observedAt','2026-09-09T00:00:00.000Z','snapshot',snapshot
) profile_json,
private.strategy_sha256(private.strategy_canonical_json(snapshot))
  profile_checksum
from normalized;

reset role;
set local session_replication_role=replica;
set local role provena_migrator;
insert into app.job_runs(
  id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
  idempotency_key,input_json,correlation_id
) values (
  pg_temp.a507_id(501),'a507-surface-fixture','bulk','sourcing_run',
  pg_temp.a507_id(500),'pending',1,'a507-surface-fixture','{}',
  pg_temp.a507_id(599)
);
insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json
) values (
  pg_temp.a507_id(518),'a507-fixture',pg_temp.a507_id(519),
  'test','test','pending','a507-fixture','{}'
);
insert into app.role_brain_versions(
  id,role_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values (
  pg_temp.a507_id(514),pg_temp.a507_id(513),1,'human_edit',1,
  repeat('c',64),'{}',pg_temp.a507_id(10)
);
insert into app.company_brain_versions(
  id,company_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values (
  pg_temp.a507_id(516),pg_temp.a507_id(515),1,'human_edit',1,
  repeat('d',64),'{}',pg_temp.a507_id(10)
);
insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,
  company_brain_version_id,filters_json,filters_display_text,
  criteria_display_text,change_reason,created_by_member_id,schema_version
) values (
  pg_temp.a507_id(511),pg_temp.a507_id(510),1,'human_edit',
  pg_temp.a507_id(514),pg_temp.a507_id(516),'{}','Synthetic filters',
  'Synthetic criteria','Synthetic retained fixture',pg_temp.a507_id(10),1
);
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,
  role_brain_version_id,company_brain_version_id,requested_batch_size,
  status,returned_count,requested_by_member_id,started_at
) values (
  pg_temp.a507_id(500),pg_temp.a507_id(30),1,'crust_search',
  pg_temp.a507_id(511),pg_temp.a507_id(514),pg_temp.a507_id(516),100,
  'evaluating',5,pg_temp.a507_id(10),now()-interval '1 hour'
);
insert into app.sourcing_run_jobs(
  job_run_id,sourcing_run_id,role_id,company_id,strategy_id,
  strategy_version_id,strategy_approval_id,strategy_content_checksum,
  strategy_grounding_checksum,strategy_root_lock_version,role_brain_id,
  role_brain_version_id,role_brain_content_checksum,role_brain_lock_version,
  company_brain_id,company_brain_version_id,company_brain_content_checksum,
  company_brain_lock_version,requester_member_id,initial_outbox_event_id,
  request_schema_version,sourcing_contract_version,run_policy_version,
  scoring_policy_version,thresholds_version,search_cost_policy_version,
  as_of_date_utc,api_version,compiler_id,filters_schema_version,
  criteria_schema_version,mapping_contract_id,filter_hash,request_hash,
  projection_hash,exclusion_hash,exclusion_count,
  provider_exclusion_maximum,serialized_request_bytes,
  capability_context_schema_version,capability_context_json,
  capability_context_checksum,search_admission_proof_json,
  search_admission_proof_checksum,indexed_value_checks_json,
  indexed_value_checks_checksum,scoring_cost_policy_id,
  scoring_maximum_milli_credits,initial_search_credit_ceiling_milli,
  authorized_search_credit_ceiling_milli,automatic_replacement_requests,
  member_replacement_requests_maximum,work_generation,
  authorized_scoring_ceiling_milli_usd,reserved_scoring_ceiling_milli_usd
) values (
  pg_temp.a507_id(501),pg_temp.a507_id(500),pg_temp.a507_id(30),
  pg_temp.a507_id(20),pg_temp.a507_id(510),pg_temp.a507_id(511),
  pg_temp.a507_id(512),repeat('a',64),repeat('b',64),0,
  pg_temp.a507_id(513),pg_temp.a507_id(514),repeat('c',64),0,
  pg_temp.a507_id(515),pg_temp.a507_id(516),repeat('d',64),0,
  pg_temp.a507_id(10),pg_temp.a507_id(517),1,1,1,1,1,1,current_date,
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-09-v1',17600,1000,1000,0,1,1,17600,0
);
insert into app.sourcing_search_receipts(
  id,sourcing_run_id,job_run_id,provider_attempt_id,
  provider_connection_id,generation,schema_version,api_version,request_hash,
  response_checksum,response_bytes,returned_count,provider_total_count,
  normalized_response_json,selected_for_ingestion,ingestion_state,
  next_ordinal,ingested_count,quarantined_count,observed_at
) values (
  pg_temp.a507_id(570),pg_temp.a507_id(500),pg_temp.a507_id(501),
  pg_temp.a507_id(571),pg_temp.a507_id(41),1,1,'2025-11-01',
  repeat('f',64),repeat('e',64),100,7,7,'{}',true,'pending',0,0,0,now()
);
insert into app.sourcing_search_receipt_rows(
  id,receipt_id,sourcing_run_id,job_run_id,generation,ordinal,
  provider_ordinal,profile_json,profile_checksum,state,quarantine_reason,
  shape_evidence_json,provider_person_id,professional_network_url,processed_at
)
select pg_temp.a507_id(666),pg_temp.a507_id(570),pg_temp.a507_id(500),
  pg_temp.a507_id(501),1,0,5,profile_json,profile_checksum,'quarantined',
  'identity_conflict','{"schemaVersion":1,"reason":"identity_conflict"}',
  'conflicting-provider-id','linkedin.com/in/a507-conflict',now()
from a507_conflict_profile;
insert into app.sourcing_search_quarantines(
  id,receipt_id,sourcing_run_id,generation,provider_ordinal,reason,
  shape_evidence_json
) values (
  pg_temp.a507_id(667),pg_temp.a507_id(570),pg_temp.a507_id(500),1,6,
  'identity_conflict','{"schemaVersion":1,"reason":"identity_conflict"}'
);
insert into app.sourcing_search_profile_references(
  id,sourcing_run_id,receipt_id,receipt_row_id,provider_rank,person_id,
  profile_snapshot_id
)
select pg_temp.a507_id(500+n),pg_temp.a507_id(500),pg_temp.a507_id(570),
  pg_temp.a507_id(600+n),n-59,pg_temp.a507_id(n),pg_temp.a507_id(400+n)
from pg_catalog.generate_series(60,64) series(n);
insert into app.strategy_expansion_proposals(
  id,role_id,triggering_run_id,base_strategy_version_id,ai_run_id,
  proposed_diff_json,explanation,status
) values (
  pg_temp.a507_id(580),pg_temp.a507_id(30),pg_temp.a507_id(500),
  pg_temp.a507_id(511),pg_temp.a507_id(518),'{}','Synthetic pending','pending'
);
insert into app.strategy_feedback_reviews(
  id,role_id,after_sourcing_run_id,base_strategy_version_id,
  feedback_cutoff_at,status
) values (
  pg_temp.a507_id(581),pg_temp.a507_id(30),pg_temp.a507_id(500),
  pg_temp.a507_id(511),now(),'pending'
);
reset role;
set local session_replication_role=origin;
set local role provena_migrator;

create temporary table a507_early_surface_response on commit drop as
select private.surface_sourcing_run_results(
  pg_temp.a507_id(500),1,50,pg_temp.a507_id(599)
) response;
select ok(
  (select response->>'outcome'='inactive'
    from a507_early_surface_response)
  and not exists(select 1 from app.sourcing_run_results result_row
    where result_row.sourcing_run_id=pg_temp.a507_id(500)),
  'surface refuses partial ingestion without composing any result'
);
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_search_receipts
set ingestion_state='completed',next_ordinal=7,ingested_count=5,
  quarantined_count=2,completed_at=now()
where id=pg_temp.a507_id(570);
reset role;
set local session_replication_role=origin;
set local role provena_migrator;

create temporary table a507_surface_response on commit drop as
select private.surface_sourcing_run_results(
  pg_temp.a507_id(500),1,50,pg_temp.a507_id(599)
) response;
create temporary table a507_surface_results on commit drop as
select result_row.person_id,result_row.id result_id,
  result_row.contact_safety_check_id check_id,
  safety.recent_contact_message_id message_id,
  private.sourcing_surface_state_token(
    result_row.id,result_row.contact_safety_check_id
  ) state_token
from app.sourcing_run_results result_row
join app.contact_safety_checks safety
  on safety.id=result_row.contact_safety_check_id
where result_row.sourcing_run_id=pg_temp.a507_id(500);

select ok(
  (select response->>'outcome'='completed'
    and (response->>'advancedCount')::integer=5
    and (response->>'eligibleCount')::integer=1
    and (response->>'excludedCount')::integer=4
    and (response->>'evaluationWorkCount')::integer=1
  from a507_surface_response)
  and (select pg_catalog.count(*)=1
    from app.sourcing_run_results result_row
    join app.candidacies candidacy_row on candidacy_row.id=result_row.candidacy_id
    join app.candidate_state_events event_row
      on event_row.id=candidacy_row.current_state_event_id
      and event_row.source_type='sourcing_run_result'
      and event_row.source_id=result_row.id
    join app.contact_safety_checks check_row
      on check_row.id=result_row.contact_safety_check_id
      and check_row.outcome='allowed'
    join app.sourcing_evaluation_work_items work_row
      on work_row.sourcing_run_result_id=result_row.id
      and work_row.contact_safety_check_id=check_row.id
    where result_row.sourcing_run_id=pg_temp.a507_id(500)
      and result_row.person_id=pg_temp.a507_id(60)
      and result_row.eligibility='eligible'),
  'surface atomically creates the eligible result, Candidacy, event, proof and work intent'
);

select ok(
  (select result_row.eligibility='duplicate'
      and result_row.candidacy_id is null
    from app.sourcing_run_results result_row
    where result_row.sourcing_run_id=pg_temp.a507_id(500)
      and result_row.person_id=pg_temp.a507_id(61))
  and (select pg_catalog.count(*)=1 from app.candidacies candidacy_row
    where candidacy_row.role_id=pg_temp.a507_id(30)
      and candidacy_row.person_id=pg_temp.a507_id(61))
  and (select pg_catalog.count(*)=0
    from app.candidate_state_events event_row
    where event_row.role_id=pg_temp.a507_id(30)
      and event_row.source_type='sourcing_run_result'
      and event_row.source_id=(select result_id from a507_surface_results
        where person_id=pg_temp.a507_id(61))),
  'same-Role duplicate remains excluded and does not mutate its Candidacy history'
);

select ok(
  (select result_row.eligibility='recent_contact'
      and result_row.exclusion_reason='recent_contact_other_role'
      and result_row.candidacy_id is null
    from app.sourcing_run_results result_row
    where result_row.sourcing_run_id=pg_temp.a507_id(500)
      and result_row.person_id=pg_temp.a507_id(62))
  and (select check_row.outcome='blocked'
      and check_row.recent_contact_message_id=pg_temp.a507_id(362)
    from app.contact_safety_checks check_row
    where check_row.id=(select check_id from a507_surface_results
      where person_id=pg_temp.a507_id(62)))
  and not exists(select 1 from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_result_id=(select result_id
      from a507_surface_results where person_id=pg_temp.a507_id(62))),
  'recent other-Role contact is excluded with immutable blocked evidence and no work'
);

select is(
  private.load_sourcing_evaluation_work_admission(
    (select work_row.id from app.sourcing_evaluation_work_items work_row
      where work_row.person_id=pg_temp.a507_id(60)),
    1,pg_temp.a507_id(598)
  )->>'outcome',
  'stale',
  'evaluation admission rejects a mismatched correlation fence'
);

create temporary table a507_snapshot_response on commit drop as
select private.load_sourcing_surface_snapshot(
  pg_temp.a507_id(10),pg_temp.a507_id(1),pg_temp.a507_id(30),
  pg_temp.a507_id(500)
) response;
select ok(
  (select response->>'outcome'='ready'
      and pg_catalog.jsonb_array_length(response->'identityConflicts')=2
      and response#>>'{identityConflicts,0,id}'=pg_temp.a507_id(666)::text
      and (response#>>'{identityConflicts,0,providerOrdinal}')::integer=5
      and response#>>'{identityConflicts,0,displayName}'=
        'Identity Conflict Person'
      and response#>>'{identityConflicts,1,id}'=pg_temp.a507_id(667)::text
      and (response#>>'{identityConflicts,1,providerOrdinal}')::integer=6
      and response#>'{identityConflicts,1,displayName}'='null'::jsonb
    from a507_snapshot_response)
  and not exists(select 1 from app.people person_row
    where person_row.full_name='Identity Conflict Person')
  and not exists(select 1 from app.person_profile_snapshots snapshot
    where snapshot.full_name='Identity Conflict Person')
  and (select pg_catalog.count(*)=5 from app.sourcing_run_results result_row
    where result_row.sourcing_run_id=pg_temp.a507_id(500)),
  'protected snapshot exposes ordered identity conflicts without choosing a Person or result'
);

update app.sourcing_runs
set status='completed',completed_at=now()
where id=pg_temp.a507_id(500);
insert into app.company_suppressions(
  id,company_id,person_id,reason,source_type,created_by_actor_kind,
  created_by_member_id
) values (
  pg_temp.a507_id(630),pg_temp.a507_id(20),pg_temp.a507_id(63),
  'manual','a507_fixture','member',pg_temp.a507_id(10)
);
insert into app.messages(
  id,conversation_id,company_id,role_id,candidacy_id,person_id,
  channel,direction,sender_actor_kind,sender_provider_connection_id,
  body_text,provider_connection_id,delivery_status,sent_at,occurred_at
)
select pg_temp.a507_id(365),pg_temp.a507_id(264),pg_temp.a507_id(20),
  pg_temp.a507_id(31),candidate.candidacy_id,pg_temp.a507_id(64),
  'email','outbound','provider',pg_temp.a507_id(40),'Newer contact.',
  pg_temp.a507_id(40),'sent',now()-interval '1 hour',now()-interval '1 hour'
from a507_surface_candidacies candidate
where candidate.person_id=pg_temp.a507_id(64)
  and candidate.role_id=pg_temp.a507_id(31);

create temporary table a507_suppressed_override on commit drop as
select private.confirm_recent_contact_override(
  pg_temp.a507_id(10),pg_temp.a507_id(1),pg_temp.a507_id(30),
  pg_temp.a507_id(20),pg_temp.a507_id(500),result_id,
  pg_temp.a507_id(63),check_id,message_id,state_token,
  'Synthetic suppression refusal',pg_temp.a507_id(603),pg_temp.a507_id(604)
) response from a507_surface_results where person_id=pg_temp.a507_id(63);
create temporary table a507_stale_override on commit drop as
select private.confirm_recent_contact_override(
  pg_temp.a507_id(10),pg_temp.a507_id(1),pg_temp.a507_id(30),
  pg_temp.a507_id(20),pg_temp.a507_id(500),result_id,
  pg_temp.a507_id(64),check_id,message_id,state_token,
  'Synthetic stale refusal',pg_temp.a507_id(605),pg_temp.a507_id(606)
) response from a507_surface_results where person_id=pg_temp.a507_id(64);

select ok(
  (select response->>'outcome'='suppressed' from a507_suppressed_override)
  and (select response->>'outcome'='stale' from a507_stale_override)
  and not exists(select 1 from app.candidacies candidacy_row
    where candidacy_row.role_id=pg_temp.a507_id(30)
      and candidacy_row.person_id in (pg_temp.a507_id(63),pg_temp.a507_id(64)))
  and not exists(select 1 from app.sourcing_evaluation_work_items work_row
    where work_row.person_id in (pg_temp.a507_id(63),pg_temp.a507_id(64))),
  'override rechecks refuse a new suppression and a newer successful contact without mutation'
);

create temporary table a507_confirmed_override on commit drop as
select private.confirm_recent_contact_override(
  pg_temp.a507_id(10),pg_temp.a507_id(1),pg_temp.a507_id(30),
  pg_temp.a507_id(20),pg_temp.a507_id(500),result_id,
  pg_temp.a507_id(62),check_id,message_id,state_token,
  'Synthetic explicit confirmation',pg_temp.a507_id(600),
  pg_temp.a507_id(601)
) response from a507_surface_results where person_id=pg_temp.a507_id(62);
create temporary table a507_replayed_override on commit drop as
select private.confirm_recent_contact_override(
  pg_temp.a507_id(10),pg_temp.a507_id(1),pg_temp.a507_id(30),
  pg_temp.a507_id(20),pg_temp.a507_id(500),result_id,
  pg_temp.a507_id(62),check_id,message_id,state_token,
  'Synthetic explicit confirmation',pg_temp.a507_id(600),
  pg_temp.a507_id(601)
) response from a507_surface_results where person_id=pg_temp.a507_id(62);

select ok(
  (select response->>'outcome'='confirmed'
      and (response->>'continued')::boolean
    from a507_confirmed_override)
  and (select response->>'outcome'='replayed'
      and response->>'candidacyId'=(select response->>'candidacyId'
        from a507_confirmed_override)
      and response->>'contactSafetyCheckId'=(
        select response->>'contactSafetyCheckId'
        from a507_confirmed_override)
    from a507_replayed_override)
  and (select pg_catalog.count(*)=1
    from app.contact_safety_checks check_row
    where check_row.overridden_check_id=(select check_id
      from a507_surface_results where person_id=pg_temp.a507_id(62))
      and check_row.outcome='overridden'
      and check_row.override_by_member_id=pg_temp.a507_id(10))
  and (select pg_catalog.count(*)=1
    from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_result_id=(select result_id
      from a507_surface_results where person_id=pg_temp.a507_id(62))),
  'proof-bound override opens once, records new proof and work, and replays exactly'
);

select ok(
  (select run_row.status='evaluating' and run_row.completed_at is null
      and run_row.completion_revision=2 and run_row.net_new_count=2
    from app.sourcing_runs run_row where run_row.id=pg_temp.a507_id(500))
  and (select continuation.previous_completion_revision=1
      and continuation.next_completion_revision=2
      and continuation.previous_returned_count=5
      and continuation.previous_net_new_count=1
    from app.sourcing_run_continuations continuation
    where continuation.sourcing_run_id=pg_temp.a507_id(500))
  and (select proposal.basis_invalidation_reason='sourcing_run_continued'
      and proposal.basis_invalidated_at is not null
    from app.strategy_expansion_proposals proposal
    where proposal.id=pg_temp.a507_id(580))
  and (select review_row.basis_invalidation_reason='sourcing_run_continued'
      and review_row.basis_invalidated_at is not null
    from app.strategy_feedback_reviews review_row
    where review_row.id=pg_temp.a507_id(581)),
  'latest completed Run continues one revision with frozen counts and invalidated decisions'
);

select * from finish();
rollback;
