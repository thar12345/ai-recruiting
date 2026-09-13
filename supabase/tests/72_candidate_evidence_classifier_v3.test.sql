-- PRO-185 criterion evidence classifier v3: the String AI criteria keep their
-- v2 classification, and structured phrasings v2 filed as prose resolve on
-- Search. Synthetic criteria only; no provider or network operation.
begin;

select no_plan();

create function pg_temp.p185c_id(n integer)
returns uuid language sql immutable as $function$
  select ('72300000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260912173300' and minimum_runtime_revision='20260908022000'
),'PRO-185 classifier revision preserves the runtime floor');

-- Parity vectors shared with packages/domain/test/strategy-criterion-evidence.test.ts.
create temporary table p185c_criteria(
  ordinal integer,criterion_key text,effect text,label text,description text,
  expected_v2 text[],expected_v3 text[]
) on commit drop;
insert into p185c_criteria values
  (0,'production_end_to_end_ownership','positive',
    'Production ownership and delivery',
    'Look for evidence of independently owning production software from problem investigation through implementation, release, operations, failure handling, and iteration based on customer usage.',
    array['prose'],array['prose']),
  (1,'backend_infrastructure_depth','positive',
    'Backend and infrastructure engineering depth',
    'Prioritize substantial backend engineering and infrastructure depth, including building software and reliable systems rather than narrow component-only work.',
    array['prose'],array['prose']),
  (2,'hands_on_ic_judgment','positive','Hands-on IC judgment and breadth',
    'Assess whether the person remains a hands-on individual contributor who makes sound technical decisions, works independently, and can contribute beyond a narrowly defined area.',
    array['prose','title'],array['prose','title']),
  (3,'senior_scope_and_collaboration','positive','Senior engineering scope',
    'Reward senior-level scope: effective problem solving, accountability, technical judgment, and support for surrounding engineers. Evaluate demonstrated scope rather than applying an arbitrary years-of-experience cutoff or requiring a Senior title.',
    array['prose','seniority','title'],array['prose','seniority','title']),
  (4,'reliable_systems_operations','positive',
    'Reliable systems and operational resilience',
    'Favor experience building resilient distributed or asynchronous systems, such as queues, concurrency controls, observability, retries, duplicate-work handling, partial-failure recovery, and unreliable-dependency handling.',
    array['prose'],array['prose']),
  (5,'web_data_collection_experience','positive','Web data collection experience',
    'Reward relevant web-data experience, including web crawling, browser automation, parsing, or data extraction.',
    array['prose'],array['prose']),
  (6,'adjacent_data_platform_background','positive',
    'Adjacent developer and data-platform background',
    'Favor transferable experience in developer tools, data infrastructure, search, integrations, workflow automation, or API products; direct scraping-company experience is not required.',
    array['prose','title'],array['prose','title']),
  (7,'applied_ai_systems','positive','Applied AI systems experience',
    'Reward applied AI work where the candidate built systems, measured quality, and handled model errors.',
    array['prose'],array['prose']),
  (8,'broad_small_team_ownership','positive',
    'Broad ownership in small-team settings',
    'Favor startup or small-team work demonstrating broad responsibility and progress despite limited specifications, while crediting large-company candidates who owned a new product or similarly broad small-team scope.',
    array['company_size','prose'],array['company_size','prose']),
  (9,'frontend_without_backend','penalty','Frontend-only background',
    'Penalize frontend-focused backgrounds that do not show meaningful backend engineering experience.',
    array['prose'],array['prose']),
  (10,'research_without_production_delivery','penalty',
    'Research-only without production delivery',
    'Penalize research-only backgrounds lacking evidence that the candidate has shipped and maintained production systems.',
    array['prose'],array['prose']),
  (11,'system_administration_only','penalty',
    'System administration without software building',
    'Penalize infrastructure backgrounds limited to system administration rather than building software.',
    array['prose'],array['prose']),
  (12,'nyc_office_participation','positive','New York City office participation',
    'Confirm ability to participate in the New York City office schedule and discuss the exact weekly cadence before advancing.',
    array['location'],array['location']),
  (13,'p_location','positive','New York City metro location',
    'Currently located in the New York City metro area: New York, New Jersey or Connecticut.',
    array['location'],array['location']),
  (14,'p_relocation','positive','New York City location or relocation',
    'Currently located in the New York City metro area, or willing to relocate to New York City.',
    array['location','relocation'],array['location','relocation']),
  (15,'p_seniority','positive','Senior individual contributor level',
    'Current seniority level is Senior, Staff or Principal individual contributor.',
    array['seniority','title'],array['seniority','title']),
  (16,'p_title','positive','Software engineer title',
    'Current job title is a software, backend, platform or data engineer title.',
    array['title'],array['title']),
  (17,'p_function','positive','Engineering job function',
    'Current job function is Engineering.',array['prose'],array['title']),
  (18,'p_function_area','positive','Engineering function',
    'Works in an engineering function.',array['prose'],array['title']),
  (19,'p_headcount','positive','Company headcount 11 to 500',
    'Current employer headcount is between 11 and 500 employees.',
    array['company_size'],array['company_size']),
  (20,'p_company_status','positive','Company status',
    'Current employer company status is active.',
    array['prose'],array['company_status']),
  (21,'p_operating_employer','positive','Operating employer',
    'Current employer company status is operating, not acquired or shut down.',
    array['company_status'],array['company_status']),
  (22,'p_role_time','positive','Time in current role',
    'At least 12 months in the current role.',array['prose'],array['tenure']),
  (23,'p_role_tenure','positive','Current role tenure',
    'Current-role tenure is at least 12 months.',array['tenure'],array['tenure']),
  (24,'p_company_tenure','positive','Company tenure',
    'Company tenure at the current employer is at least 24 months.',
    array['tenure'],array['tenure']),
  (25,'p_experience','positive','Professional experience',
    'At least 5 years of professional experience.',array['prose'],array['tenure']),
  (26,'p_industry','positive','Software industry',
    'Current employer industry is Software Development.',
    array['industry'],array['industry']),
  (27,'p_frontend_titles','penalty','Frontend-only titles',
    'Every job title is a frontend or UI engineer title with no backend engineer title.',
    array['title'],array['title']),
  (28,'p_management_title','penalty','People management title',
    'Current title is Engineering Manager, Director, VP or Head of Engineering.',
    array['title'],array['title']),
  (29,'p_technology_industry','positive','Internet industry',
    'Current employer industry is Technology, Information and Internet.',
    array['industry','prose'],array['industry','prose']),
  (30,'p_negated_experience','positive','Scope',
    'Avoid an arbitrary years-of-experience cutoff.',array['prose'],array['prose']);

select is((
  select pg_catalog.array_agg(criterion.criterion_key order by criterion.ordinal)
  from p185c_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence_v3(
    criterion.label,criterion.description
  ) classified
  where classified.evidence_kinds is distinct from criterion.expected_v3
    or classified.resolvable_on_search
      is distinct from not ('prose'=any(criterion.expected_v3))
),null::text[],'every parity vector classifies exactly as the domain v3 classifier');
select is((
  select pg_catalog.array_agg(criterion.criterion_key order by criterion.ordinal)
  from p185c_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence_v2(
    criterion.label,criterion.description
  ) classified
  where classified.evidence_kinds is distinct from criterion.expected_v2
),null::text[],'the v2 SQL classifier is unchanged');
select is((
  select pg_catalog.count(*)::integer
  from p185c_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence_v3(
    criterion.label,criterion.description
  ) classified
  where criterion.ordinal<13 and classified.resolvable_on_search
),1,'String AI Strategy v3 still resolves only its location criterion on Search');
select is((
  select pg_catalog.array_agg(criterion.criterion_key order by criterion.ordinal)
  from p185c_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence_v3(
    criterion.label,criterion.description
  ) classified
  where criterion.ordinal between 13 and 28 and not classified.resolvable_on_search
),null::text[],'every recommended structured phrasing resolves on Search under v3');

select ok(private.strategy_criterion_evidence_kinds_valid(array['company_status','tenure','title']),
  'v3 kinds stay within the closed, ordered set');
select throws_ok($$insert into app.strategy_criterion_evidence_profiles(
    sourcing_run_id,strategy_version_id,strategy_criterion_id,criterion_key,
    classifier_version,evidence_kinds,resolvable_on_search
  ) values(pg_temp.p185c_id(61),pg_temp.p185c_id(50),pg_temp.p185c_id(100),
    'p_location','strategy-criterion-evidence-v5',array['location'],true)$$,
  '23514',null,'an unknown classifier version cannot be pinned');
select throws_ok($$insert into app.strategy_criterion_evidence_profiles(
    sourcing_run_id,strategy_version_id,strategy_criterion_id,criterion_key,
    classifier_version,evidence_kinds,resolvable_on_search
  ) values(pg_temp.p185c_id(61),pg_temp.p185c_id(50),pg_temp.p185c_id(100),
    'p_location','strategy-criterion-evidence-v3',array['prose'],true)$$,
  '23514',null,'a v3 pin must still derive resolvability from the prose kind');
select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'private.classify_strategy_criterion_evidence_v3(text,text)',
    'private.pin_strategy_criterion_evidence_profiles()'
  ]) signature(value)
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(
    caller.role_name,signature.value,'EXECUTE'
  )
),'the v3 classifier and pin functions remain ungranted');

-- A new Run pins the current classifier, v4 since PRO-204, which classifies
-- every one of these v3 vectors identically. Fixture parents are inserted with
-- triggers and foreign keys off; the pin trigger is forced on for the Run insert.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
)
select pg_temp.p185c_id(100+criterion.ordinal),pg_temp.p185c_id(50),
  criterion.criterion_key,criterion.label,criterion.description,
  criterion.effect,'high',3,criterion.ordinal
from p185c_criteria criterion
where criterion.ordinal<20;

alter table app.sourcing_runs
  enable always trigger sourcing_runs_pin_criterion_evidence;
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id
) values(
  pg_temp.p185c_id(60),pg_temp.p185c_id(30),1,'crust_search',
  pg_temp.p185c_id(50),pg_temp.p185c_id(52),pg_temp.p185c_id(54),100,
  'queued',pg_temp.p185c_id(10)
);
alter table app.sourcing_runs
  enable trigger sourcing_runs_pin_criterion_evidence;

select is((select pg_catalog.count(*)::integer
  from app.strategy_criterion_evidence_profiles
  where sourcing_run_id=pg_temp.p185c_id(60)
    and classifier_version='strategy-criterion-evidence-v4'),20,
  'a new Run pins every scoreable criterion with the current classifier and no hard exclusion');
select ok(not exists(
  select 1 from app.strategy_criterion_evidence_profiles profile_row
  join p185c_criteria criterion on criterion.criterion_key=profile_row.criterion_key
  where profile_row.sourcing_run_id=pg_temp.p185c_id(60)
    and (profile_row.evidence_kinds is distinct from criterion.expected_v3
      or profile_row.resolvable_on_search
        is distinct from not ('prose'=any(criterion.expected_v3)))
),'the pinned v3 rows carry the v3 classification, including the job function fix');

select * from finish();
rollback;
