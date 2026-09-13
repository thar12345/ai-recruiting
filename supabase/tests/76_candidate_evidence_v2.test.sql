-- A5-17 Search projection V2, snapshot v2 records, criterion evidence
-- classification and derived tenure mirrors. Synthetic data only; no provider.
begin;

select no_plan();

create function pg_temp.a517_id(n integer)
returns uuid language sql immutable as $function$
  select ('76000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

create function pg_temp.a517_request(p_fields jsonb, p_limit integer)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'fields',p_fields,
    'filters','{"op":"and","conditions":[]}'::jsonb,
    'limit',p_limit,
    'sorts','[{"field":"crustdata_person_id","order":"asc"}]'::jsonb
  )
$function$;

create function pg_temp.a517_fields(p_version integer)
returns jsonb language sql immutable as $function$
  select '[
    "crustdata_person_id","basic_profile.name","basic_profile.headline",
    "basic_profile.current_title","basic_profile.location",
    "professional_network.profile_picture_permalink",
    "social_handles.professional_network_identifier.profile_url",
    "experience.employment_details.current",
    "experience.employment_details.past","education.schools"
  ]'::jsonb||case when p_version=2 then
    '["metadata.updated_at","profile_ranking","basic_profile.normalized_title"]'::jsonb
    else '[]'::jsonb end
$function$;

create function pg_temp.a517_fact(p_field text, p_value jsonb)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'availability',case when p_value is null then 'absent' else 'present' end,
    'sourceFieldId',p_field,'truncation',null,'value',p_value
  )
$function$;

create function pg_temp.a517_employment(
  p_scope text,
  p_ordinal integer,
  p_company text,
  p_start text,
  p_end text,
  p_version integer
)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'ordinal',p_ordinal,'scope',p_scope,
    'positionId',pg_temp.a517_fact(prefix||'.position_id',null),
    'companyProviderId',pg_temp.a517_fact(prefix||'.company_provider_id',null),
    'companyName',pg_temp.a517_fact(prefix||'.company_name',pg_catalog.to_jsonb(p_company)),
    'companyProfessionalNetworkId',
      pg_temp.a517_fact(prefix||'.company_professional_network_id',null),
    'companyWebsite',pg_temp.a517_fact(prefix||'.company_website',null),
    'companyLogoUrl',pg_temp.a517_fact(prefix||'.company_logo_url',null),
    'title',pg_temp.a517_fact(prefix||'.title','"Software Engineer"'),
    'description',pg_temp.a517_fact(prefix||'.description',null),
    'startDate',pg_temp.a517_fact(prefix||'.start_date',
      pg_catalog.jsonb_build_object('precision','month','value',p_start)),
    'endDate',pg_temp.a517_fact(prefix||'.end_date',case when p_end is null
      then 'null'::jsonb
      else pg_catalog.jsonb_build_object('precision','month','value',p_end) end),
    'isPrimary',pg_temp.a517_fact(prefix||'.is_primary',null),
    'industries',pg_temp.a517_fact(prefix||'.industries',null),
    'companyType',pg_temp.a517_fact(prefix||'.company_type',null),
    'companyHeadcount',pg_temp.a517_fact(prefix||'.company_headcount',null)
  )||case when p_version=2 then pg_catalog.jsonb_build_object(
    'seniorityLevel',pg_temp.a517_fact(prefix||'.seniority_level','"Senior"'),
    'functionCategory',pg_temp.a517_fact(prefix||'.function_category',null),
    'yearsAtCompanyRaw',pg_temp.a517_fact(prefix||'.years_at_company_raw','2'),
    'companyStatus',pg_temp.a517_fact(prefix||'.company_status','"active"'),
    'companyHeadcountRange',
      pg_temp.a517_fact(prefix||'.company_headcount_range',null),
    'employmentType',pg_temp.a517_fact(prefix||'.employment_type',null),
    'isDefault',pg_temp.a517_fact(prefix||'.is_default','true'),
    'location',pg_temp.a517_fact(prefix||'.location',null)
  ) else '{}'::jsonb end
  from (select 'employment.'||p_scope||'.'||p_ordinal::text as prefix) path
$function$;

create function pg_temp.a517_snapshot(
  p_version integer,
  p_current jsonb,
  p_past jsonb
)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion',p_version,'apiVersion','2025-11-01',
    'evidenceScope','search',
    'providerPersonId',pg_temp.a517_fact('basic_profile.crustdata_person_id','7601'),
    'professionalNetworkProfileUrl',pg_temp.a517_fact(
      'social_handles.profile_url',
      '"https://www.linkedin.com/in/synthetic-a517"'
    ),
    'fullName',pg_temp.a517_fact('basic_profile.name','"Synthetic A5-17"'),
    'firstName',pg_temp.a517_fact('basic_profile.first_name',null),
    'lastName',pg_temp.a517_fact('basic_profile.last_name',null),
    'headline',pg_temp.a517_fact('basic_profile.headline','"Synthetic engineer"'),
    'profileSummary',pg_temp.a517_fact('basic_profile.summary',null),
    'photoUrl',pg_temp.a517_fact('professional_network.profile_picture_permalink',null),
    'location',pg_catalog.jsonb_build_object(
      'raw',pg_temp.a517_fact('basic_profile.location_raw','"New York, NY"'),
      'city',pg_temp.a517_fact('basic_profile.location_city','"New York"'),
      'region',pg_temp.a517_fact('basic_profile.location_region',null),
      'country',pg_temp.a517_fact('basic_profile.location_country',null)
    ),
    'currentEmployment',p_current,'pastEmployment',p_past,
    'education','[]'::jsonb,
    'collectionEvidence',pg_catalog.jsonb_build_object(
      'currentEmployment',pg_catalog.jsonb_build_object(
        'originalCount',pg_catalog.jsonb_array_length(p_current),
        'retainedCount',pg_catalog.jsonb_array_length(p_current),
        'truncated',false),
      'pastEmployment',pg_catalog.jsonb_build_object(
        'originalCount',pg_catalog.jsonb_array_length(p_past),
        'retainedCount',pg_catalog.jsonb_array_length(p_past),
        'truncated',false),
      'education',pg_catalog.jsonb_build_object(
        'originalCount',0,'retainedCount',0,'truncated',false)
    ),
    'skills',pg_temp.a517_fact('basic_profile.skills',null),
    'honors',pg_temp.a517_fact('basic_profile.honors',null),
    'certifications',pg_temp.a517_fact('basic_profile.certifications',null)
  )||case when p_version=2 then pg_catalog.jsonb_build_object(
    'profileUpdatedAt',pg_temp.a517_fact('basic_profile.profile_updated_at',
      '{"precision":"day","value":"2026-08-30"}'),
    'profileRanking',pg_temp.a517_fact('basic_profile.profile_ranking',null),
    'normalizedTitle',pg_temp.a517_fact('basic_profile.normalized_title',
      '"Software Engineer"')
  ) else '{}'::jsonb end
$function$;

create function pg_temp.a517_record(p_snapshot jsonb)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'contentChecksum',private.strategy_sha256(
      private.strategy_canonical_json(p_snapshot)
    ),
    'observedAt','2026-09-11T12:00:00.000Z','snapshot',p_snapshot
  )
$function$;

set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260911150000' and minimum_runtime_revision='20260908022000'
),'A5-17 projection revision preserves the runtime floor');

-- Search request projection versions.
select is(private.sourcing_request_profile_schema_version(
  pg_temp.a517_request(pg_temp.a517_fields(1),100)
),1,'the exact V1 projection produces snapshot schema 1');
select is(private.sourcing_request_profile_schema_version(
  pg_temp.a517_request(pg_temp.a517_fields(2),100)
),2,'the exact V2 projection produces snapshot schema 2');
select ok(private.sourcing_request_v2_is_valid(
  pg_temp.a517_request(pg_temp.a517_fields(2),500)
) and not private.sourcing_request_v1_is_valid(
  pg_temp.a517_request(pg_temp.a517_fields(2),500)
),'V2 is its own validator and V1 still refuses the additive fields');
select ok(not private.sourcing_request_v2_is_valid(
  pg_temp.a517_request(pg_temp.a517_fields(2),99)
) and not private.sourcing_request_v2_is_valid(
  pg_temp.a517_request(pg_temp.a517_fields(2),100)
    ||'{"cursor":"must-not-page"}'::jsonb
),'V2 inherits every other V1 request bound');
select ok(private.sourcing_request_v2_is_valid(
  pg_temp.a517_request(pg_temp.a517_fields(2),100)
    ||'{"sorts":[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]}'::jsonb
) and not private.sourcing_request_v2_is_valid(
  pg_temp.a517_request(pg_temp.a517_fields(2),100)
    ||'{"sorts":[{"field":"metadata.updated_at","order":"asc"},{"field":"crustdata_person_id","order":"asc"}]}'::jsonb
),'V2 accepts exactly the recency-first sort union the V1 validator accepts');
select is(private.sourcing_request_profile_schema_version(
  pg_temp.a517_request((
    select pg_catalog.jsonb_agg(field order by position desc)
    from pg_catalog.jsonb_array_elements(pg_temp.a517_fields(2))
      with ordinality entry(field,position)
  ),100)
),null::integer,'a reordered projection is not a known request');

-- Snapshot records.
select ok(private.sourcing_search_profile_record_valid(pg_temp.a517_record(
  pg_temp.a517_snapshot(1,
    pg_catalog.jsonb_build_array(pg_temp.a517_employment('current',0,'Acme','2024-06',null,1)),
    '[]'::jsonb)
)),'a version-1 snapshot record remains valid');
select ok(private.sourcing_search_profile_record_valid(pg_temp.a517_record(
  pg_temp.a517_snapshot(2,
    pg_catalog.jsonb_build_array(pg_temp.a517_employment('current',0,'Acme','2024-06',null,2)),
    pg_catalog.jsonb_build_array(pg_temp.a517_employment('past',0,'Acme','2022-01','2024-04',2)))
)),'a version-2 snapshot record with every additive fact is valid');
select ok(not private.sourcing_search_profile_record_valid(pg_temp.a517_record(
  pg_temp.a517_snapshot(2,
    pg_catalog.jsonb_build_array(pg_temp.a517_employment('current',0,'Acme','2024-06',null,1)),
    '[]'::jsonb)
)),'a version-2 employment row without the additive facts is refused');
select ok(not private.sourcing_search_profile_record_valid(pg_temp.a517_record(
  pg_temp.a517_snapshot(2,'[]'::jsonb,'[]'::jsonb)-'profileRanking'
)),'a version-2 snapshot without its profile facts is refused');
select ok(not private.sourcing_search_profile_record_valid(pg_temp.a517_record(
  pg_catalog.jsonb_set(pg_temp.a517_snapshot(2,'[]'::jsonb,'[]'::jsonb),
    '{schemaVersion}','3')
)),'an unknown snapshot schema is refused');
select ok(not private.sourcing_search_profile_record_valid(pg_temp.a517_record(
  pg_temp.a517_snapshot(2,'[]'::jsonb,'[]'::jsonb)
    ||'{"contactEmail":"private@example.test"}'::jsonb
)),'contact data remains refused in version 2');

-- Patched command seams and relaxed Run pin.
select ok(pg_catalog.pg_get_functiondef(procedure_row.oid) like
    '%p_scoring_policy_version not in (1,2)%'
  and pg_catalog.pg_get_functiondef(procedure_row.oid) like
    '%sourcing_request_profile_schema_version(p_request_json) is null%'
  and pg_catalog.pg_get_functiondef(procedure_row.oid) like
    '%created_outbox_id,1,1,1,p_scoring_policy_version,1,1,p_as_of_date_utc,%'
  and pg_catalog.pg_get_functiondef(procedure_row.oid) like
    '%policy_row.profile_schema_version>=%',
  'Run requests pin the scoring version and a policy that reads the projection')
from pg_catalog.pg_proc procedure_row
join pg_catalog.pg_namespace namespace_row
  on namespace_row.oid=procedure_row.pronamespace
where namespace_row.nspname='private'
  and procedure_row.proname='request_sourcing_run';
select ok(pg_catalog.pg_get_functiondef(
  'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)'::regprocedure
) like '%sourcing_request_profile_schema_version(run_record.provider_query_json) is null%',
  'Search reservation accepts either exact projection');
select ok(pg_catalog.pg_get_functiondef(
  'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'::regprocedure
) like '%(snapshot_json->>''schemaVersion'')::integer%',
  'ingestion writes the snapshot schema version it stores');
select ok(pg_catalog.pg_get_functiondef(
  'private.load_sourcing_run_preparation(uuid,uuid,uuid)'::regprocedure
) like '%''profileSchemaVersion'',policy_row.profile_schema_version%',
  'Run preparation exposes the active policy snapshot schema');
select ok(pg_catalog.pg_get_constraintdef(constraint_row.oid) like
  '%scoring_policy_version = ANY (ARRAY[1, 2])%',
  'Run jobs accept scoring policy version 1 or 2')
from pg_catalog.pg_constraint constraint_row
where constraint_row.conname='sourcing_run_jobs_contract_check';

-- Criterion evidence classifier mirror. Vectors match packages/domain and
-- packages/testkit exactly.
create temporary table a517_criteria(
  ordinal integer,criterion_key text,effect text,weight integer,label text,
  description text,expected_kinds text[],expected_resolvable boolean
) on commit drop;
insert into a517_criteria values
  (0,'nyc_area_or_relocation_fit','positive',3,'NYC area or relocation fit',
    'Lives in the New York City metro area or states willingness to relocate there.',
    array['location'],true),
  (1,'production_software_ownership','positive',3,'Production software ownership',
    'Owned production software used by customers.',array['prose'],false),
  (2,'end_to_end_delivery','positive',2,'End-to-end delivery',
    'Delivered features end-to-end from design through launch.',array['prose'],false),
  (3,'hands_on_ic_judgment','positive',3,'Hands-on independent IC judgment',
    'Makes hands-on technical decisions independently as an individual contributor.',
    array['prose','title'],false),
  (4,'broad_responsibility_environment','positive',2,'Broad responsibility environment',
    'Took broad responsibility in a small team environment.',array['prose'],false),
  (5,'senior_software_engineer_title','positive',2,'Senior software engineering title',
    'Holds or held a senior software engineer title.',array['seniority','title'],true),
  (6,'backend_typescript_expertise','positive',2,'Backend TypeScript expertise',
    'Builds backend services in TypeScript.',array['prose'],false),
  (7,'distributed_systems_depth','positive',2,'Distributed systems depth',
    'Designed and operated distributed systems at scale.',array['prose'],false),
  (8,'early_stage_startup_pace','positive',1,'Early-stage startup pace',
    'Thrives with ambiguity and fast iteration at early-stage startups.',
    array['company_size','prose'],false),
  (9,'product_collaboration','positive',1,'Product collaboration',
    'Collaborates closely with product and design partners.',array['prose'],false),
  (10,'peer_mentoring','positive',1,'Peer mentoring',
    'Mentors other engineers through code review.',array['prose','title'],false),
  (11,'founder_or_executive_title','penalty',3,'Founder or executive title',
    'Current title is founder, co-founder, CEO, CTO or another chief executive title.',
    array['title'],true),
  (12,'people_management_track','penalty',2,'People management track',
    'Current title is engineering manager, director, VP or head of engineering.',
    array['title'],true),
  (13,'no_recent_hands_on_coding','penalty',2,'No recent hands-on coding',
    'Has not written production code hands-on in recent roles.',array['prose'],false),
  (14,'consulting_only_background','penalty',1,'Consulting-only background',
    'Career consists only of agency or consulting engagements without product ownership.',
    array['prose'],false);

select is((
  select pg_catalog.array_agg(criterion.criterion_key order by criterion.ordinal)
  from a517_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence(
    criterion.label,criterion.description
  ) classified
  where classified.evidence_kinds is distinct from criterion.expected_kinds
    or classified.resolvable_on_search is distinct from criterion.expected_resolvable
),null::text[],'every String AI criterion classifies exactly as the domain classifier');
select is((
  select pg_catalog.count(*)::integer from a517_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence(
    criterion.label,criterion.description
  ) classified where classified.resolvable_on_search
),4,'four String AI criteria are resolvable on Search and eleven need prose');

select is((select evidence_kinds from private.classify_strategy_criterion_evidence(
  'End-To-End','Delivery.')),array['prose'],
  'normalization joins hyphenated keywords across case');
select is((select evidence_kinds from private.classify_strategy_criterion_evidence(
  'Known clowns','Visits vpn towns.')),array['prose'],
  'keywords never match inside other words and unknown text needs prose');
select is((select evidence_kinds from private.classify_strategy_criterion_evidence(
  'Senior engineer title at a startup','Holds a senior engineer title at a startup.')),
  array['company_size','seniority','title'],
  'resolvable kinds keep the classifier order');
select is((select evidence_kinds from private.classify_strategy_criterion_evidence(
  'İC Élan','Cafe')),array['prose'],
  'non-ASCII letters separate tokens instead of lowercasing into keywords');

select ok(private.strategy_criterion_evidence_kinds_valid(array['location','title'])
  and not private.strategy_criterion_evidence_kinds_valid(array['title','location'])
  and not private.strategy_criterion_evidence_kinds_valid(array['title','title'])
  and not private.strategy_criterion_evidence_kinds_valid(array[]::text[])
  and not private.strategy_criterion_evidence_kinds_valid(array['skills'])
  and not private.strategy_criterion_evidence_kinds_valid(array['title',null]),
  'evidence kinds must be a sorted unique subset of the closed set');

-- Pinning at Run creation. Fixture parents are inserted with triggers off;
-- the pin trigger is forced on so the Run insert exercises it directly.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
)
select pg_temp.a517_id(100+criterion.ordinal),pg_temp.a517_id(50),
  criterion.criterion_key,criterion.label,criterion.description,
  criterion.effect,
  case criterion.weight when 1 then 'low' when 2 then 'medium' else 'high' end,
  criterion.weight,criterion.ordinal
from a517_criteria criterion;
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
) values(
  pg_temp.a517_id(115),pg_temp.a517_id(50),'hard_location','Hard location',
  'Lives in the New York City metro area.','hard_exclude','low',0,15
);

alter table app.sourcing_runs
  enable always trigger sourcing_runs_pin_criterion_evidence;
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id
) values(
  pg_temp.a517_id(60),pg_temp.a517_id(30),1,'crust_search',pg_temp.a517_id(50),
  pg_temp.a517_id(52),pg_temp.a517_id(54),100,'queued',pg_temp.a517_id(10)
);

select is((select pg_catalog.count(*)::integer
  from app.strategy_criterion_evidence_profiles
  where sourcing_run_id=pg_temp.a517_id(60)),15,
  'a new Run pins every scoreable criterion and no hard exclusion');
select is((select pg_catalog.count(*)::integer
  from app.strategy_criterion_evidence_profiles
  where sourcing_run_id=pg_temp.a517_id(60) and resolvable_on_search),4,
  'the pinned Run records four Search-resolvable criteria');
select ok(not exists(
  select 1 from app.strategy_criterion_evidence_profiles profile_row
  join a517_criteria criterion on criterion.criterion_key=profile_row.criterion_key
  where profile_row.sourcing_run_id=pg_temp.a517_id(60)
    -- New Runs pin classifier v3 (PRO-185), which keeps v2's separate
    -- relocation kind and classifies these criteria exactly as v2 does.
    and (profile_row.evidence_kinds is distinct from case
        when criterion.criterion_key='nyc_area_or_relocation_fit'
          then array['location','relocation']
        else criterion.expected_kinds end
      or profile_row.classifier_version<>'strategy-criterion-evidence-v3'
      or profile_row.strategy_version_id<>pg_temp.a517_id(50))
),'pinned rows carry the exact classification, version and Strategy');

reset role;
set local session_replication_role=origin;
set local role provena_migrator;

select throws_ok($$update app.strategy_criterion_evidence_profiles
  set resolvable_on_search=true where sourcing_run_id=pg_temp.a517_id(60)$$,
  '55000','immutable product history rows cannot be updated or deleted',
  'pinned evidence profiles are immutable');
select throws_ok($$insert into app.strategy_criterion_evidence_profiles(
    sourcing_run_id,strategy_version_id,strategy_criterion_id,criterion_key,
    classifier_version,evidence_kinds,resolvable_on_search
  ) values(pg_temp.a517_id(61),pg_temp.a517_id(50),pg_temp.a517_id(100),
    'nyc_area_or_relocation_fit','strategy-criterion-evidence-v1',
    array['prose'],true)$$,'23514',null,
  'resolvability must agree with the pinned evidence kinds');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class relation_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=relation_row.relnamespace
  where namespace_row.nspname='app'
    and relation_row.relname='strategy_criterion_evidence_profiles'
    and relation_row.relrowsecurity
),1,'evidence profiles are row-level secured');
select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(
    caller.role_name,'app.strategy_criterion_evidence_profiles',
    'SELECT,INSERT,UPDATE,DELETE'
  )
) and pg_catalog.has_table_privilege(
  'provena_backup','app.strategy_criterion_evidence_profiles','SELECT'
),'only the backup role can read evidence profiles directly');
select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'private.sourcing_request_v2_is_valid(jsonb)',
    'private.sourcing_request_profile_schema_version(jsonb)',
    'private.classify_strategy_criterion_evidence(text,text)',
    'private.strategy_criterion_evidence_kinds_valid(text[])',
    'private.sourcing_partial_date_bounds(jsonb)',
    'private.sourcing_partial_date_month_span(jsonb,date)',
    'private.sourcing_derived_tenure_evidence(jsonb,date)',
    'private.sourcing_scoring_criterion_evidence_json(uuid)',
    'private.sourcing_scoring_criteria_v2_json(uuid)'
  ]) signature(value)
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(
    caller.role_name,signature.value,'EXECUTE'
  )
),'projection, classification and derived-evidence helpers remain ungranted');

-- Partial-date arithmetic and derived tenure mirror the domain vectors.
select is((select pg_catalog.array_agg(value order by value) from (
  select bounds.earliest as value
  from private.sourcing_partial_date_bounds('{"precision":"month","value":"2024-02"}') bounds
  union all
  select bounds.latest
  from private.sourcing_partial_date_bounds('{"precision":"month","value":"2024-02"}') bounds
) days),array[date '2024-02-01',date '2024-02-29'],
  'a month spans its first through last day');
select is((select pg_catalog.count(*)::integer from private.sourcing_partial_date_bounds(
  '{"precision":"day","value":"2023-02-29"}')),0,'an impossible day has no bounds');
select is((select pg_catalog.count(*)::integer from private.sourcing_partial_date_bounds(
  '{"precision":"year","value":"0999"}')),0,'a year below 1000 has no bounds');
select is(private.sourcing_partial_date_month_span(
  '{"precision":"year","value":"2020"}',date '2026-09-11'),
  '{"maximumMonths":80,"minimumMonths":68}'::jsonb,
  'a year start widens the month span');
select is(private.sourcing_partial_date_month_span(
  '{"precision":"month","value":"2022-03"}',date '2026-09-11'),
  '{"maximumMonths":54,"minimumMonths":53}'::jsonb,
  'a month start widens the month span');
select is(private.sourcing_partial_date_month_span(
  '{"precision":"month","value":"2026-09"}',date '2026-09-11'),
  '{"maximumMonths":0,"minimumMonths":0}'::jsonb,
  'an overlapping start clamps to zero');
select is(private.sourcing_partial_date_month_span(
  '{"precision":"day","value":"2026-10-01"}',date '2026-09-11'),
  null::jsonb,'a start after the as-of date has no span');

select is((
  select pg_catalog.jsonb_object_agg(derived.field_id,derived.field_value)
  from private.sourcing_derived_tenure_evidence(
    pg_temp.a517_snapshot(1,
      pg_catalog.jsonb_build_array(
        pg_temp.a517_employment('current',0,'Acme','2024-06',null,1)),
      pg_catalog.jsonb_build_array(
        pg_temp.a517_employment('past',0,'Acme','2022-01','2024-04',1),
        pg_temp.a517_employment('past',1,'Other','2019-01','2021-12',1),
        pg_temp.a517_employment('past',2,'Acme','2015-01','2016-01',1))),
    date '2026-09-11'
  ) derived
),'{
  "basic_profile.derived_company_tenure_months":{"maximumMonths":56,"minimumMonths":55},
  "basic_profile.derived_current_tenure_months":{"maximumMonths":27,"minimumMonths":26}
}'::jsonb,'company tenure joins a same-company role ending within three months');
select is((
  select pg_catalog.jsonb_object_agg(derived.field_id,derived.field_value)
  from private.sourcing_derived_tenure_evidence(
    pg_temp.a517_snapshot(1,
      pg_catalog.jsonb_build_array(
        pg_temp.a517_employment('current',0,'Acme','2024-06',null,1)),
      pg_catalog.jsonb_build_array(
        pg_temp.a517_employment('past',0,'Acme','2022-01','2023-12',1))),
    date '2026-09-11'
  ) derived
),'{
  "basic_profile.derived_company_tenure_months":{"maximumMonths":27,"minimumMonths":26},
  "basic_profile.derived_current_tenure_months":{"maximumMonths":27,"minimumMonths":26}
}'::jsonb,'a gap longer than three months stops the company chain');
select is((
  select pg_catalog.array_agg(derived.availability order by derived.field_id)
  from private.sourcing_derived_tenure_evidence(
    pg_temp.a517_snapshot(1,'[]'::jsonb,'[]'::jsonb),date '2026-09-11'
  ) derived
),array['absent','absent'],'no dated current employment leaves both spans absent');

select * from finish();
rollback;
