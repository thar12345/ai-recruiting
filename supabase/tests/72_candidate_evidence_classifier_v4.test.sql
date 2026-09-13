-- PRO-204 criterion evidence classifier v4: structured phrases whose words are
-- also prose keywords are masked before prose matching, so the String AI
-- Strategy v4 title criterion resolves on Search, and a new Run pins v4.
-- Synthetic criteria only; no provider or network operation.
begin;

select no_plan();

create function pg_temp.p204c_id(n integer)
returns uuid language sql immutable as $function$
  select ('72400000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260913140100' and minimum_runtime_revision='20260908022000'
),'PRO-204 classifier revision preserves the runtime floor');

-- Parity vectors shared with packages/domain/test/strategy-criterion-evidence.test.ts.
create temporary table p204c_criteria(
  ordinal integer,criterion_key text,effect text,label text,description text,
  expected_v3 text[],expected_v4 text[]
) on commit drop;
insert into p204c_criteria values
  (0,'title_fit','positive','Relevant current engineering title',
    'Current job title is a software, backend, platform, infrastructure, data or full stack engineer title.',
    array['prose','title'],array['title']),
  (1,'reliability_ml_title','positive','Reliability or ML engineer title',
    'Current job title is a site reliability or machine learning engineer title.',
    array['prose','title'],array['title']),
  (2,'production_quality_title','positive','Production or quality engineer title',
    'Current job title is a production or quality engineer title.',
    array['prose','title'],array['title']),
  (3,'internet_industry','positive','Internet industry',
    'Current employer industry is Technology, Information and Internet.',
    array['industry','prose'],array['industry']),
  (4,'services_industry','positive','Services industry',
    'Current employer industry is IT Services and IT Consulting.',
    array['industry','prose'],array['industry']),
  (5,'partner_seniority','positive','Partner-level seniority',
    'Current seniority level is Owner / Partner.',
    array['prose','seniority'],array['seniority']),
  (6,'infrastructure_builders','positive','Infrastructure builders',
    'Backend infrastructure engineers who build scalable systems.',
    array['prose','title'],array['prose','title']),
  (7,'python_developer','positive','Python developer',
    'Is an experienced Python developer.',
    array['prose','title'],array['prose','title']),
  (8,'infrastructure_depth','positive','Infrastructure depth',
    'Deep infrastructure and data platform work.',
    array['prose'],array['prose']),
  (9,'web_data_adjacent_domain','positive','Web-data or adjacent product experience',
    'Experience with web crawling, browser automation, parsing, data extraction, developer tools, data infrastructure, search, integrations, workflow automation, or API products.',
    array['prose','title'],array['prose','title']),
  (10,'hands_on_senior_behavior','penalty','Hands-on senior IC judgment',
    'Evidence of hands-on individual-contributor work, sound technical decision-making, independent execution, and constructive support for nearby engineers.',
    array['prose','seniority','title'],array['prose','seniority','title']),
  (11,'software_engineer_title','positive','Software engineer title',
    'Current job title is a software, backend, platform or data engineer title.',
    array['title'],array['title']);

select is((
  select pg_catalog.array_agg(criterion.criterion_key order by criterion.ordinal)
  from p204c_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence_v4(
    criterion.label,criterion.description
  ) classified
  where classified.evidence_kinds is distinct from criterion.expected_v4
    or classified.resolvable_on_search
      is distinct from not ('prose'=any(criterion.expected_v4))
),null::text[],'every parity vector classifies exactly as the domain v4 classifier');
select is((
  select pg_catalog.array_agg(criterion.criterion_key order by criterion.ordinal)
  from p204c_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence_v3(
    criterion.label,criterion.description
  ) classified
  where classified.evidence_kinds is distinct from criterion.expected_v3
),null::text[],'the v3 SQL classifier is unchanged');
select is(private.strategy_criterion_prose_text_v4(
  ' current job title is a software backend platform infrastructure data or full stack engineer title '),
  ' current job title is 0 0 0 0 0 0 0 0 0 engineer title ',
  'a title-family run is masked word for word up to its head');
select is(private.strategy_criterion_prose_text_v4('  '),'  ',
  'empty normalized text stays empty');

select throws_ok($$insert into app.strategy_criterion_evidence_profiles(
    sourcing_run_id,strategy_version_id,strategy_criterion_id,criterion_key,
    classifier_version,evidence_kinds,resolvable_on_search
  ) values(pg_temp.p204c_id(61),pg_temp.p204c_id(50),pg_temp.p204c_id(100),
    'title_fit','strategy-criterion-evidence-v5',array['title'],true)$$,
  '23514',null,'an unknown classifier version cannot be pinned');
select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'private.strategy_criterion_prose_text_v4(text)',
    'private.classify_strategy_criterion_evidence_v4(text,text)',
    'private.pin_strategy_criterion_evidence_profiles()'
  ]) signature(value)
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(
    caller.role_name,signature.value,'EXECUTE'
  )
),'the v4 classifier and pin functions remain ungranted');

-- A new Run pins classifier v4. Fixture parents are inserted with triggers and
-- foreign keys off; the pin trigger is forced on for the Run insert.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
)
select pg_temp.p204c_id(100+criterion.ordinal),pg_temp.p204c_id(50),
  criterion.criterion_key,criterion.label,criterion.description,
  criterion.effect,case when criterion.effect='penalty' then 'heavy' else 'high' end,
  3,criterion.ordinal
from p204c_criteria criterion;

alter table app.sourcing_runs
  enable always trigger sourcing_runs_pin_criterion_evidence;
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id
) values(
  pg_temp.p204c_id(60),pg_temp.p204c_id(30),1,'crust_search',
  pg_temp.p204c_id(50),pg_temp.p204c_id(52),pg_temp.p204c_id(54),100,
  'queued',pg_temp.p204c_id(10)
);
alter table app.sourcing_runs
  enable trigger sourcing_runs_pin_criterion_evidence;

select is((select pg_catalog.count(*)::integer
  from app.strategy_criterion_evidence_profiles
  where sourcing_run_id=pg_temp.p204c_id(60)
    and classifier_version='strategy-criterion-evidence-v4'),12,
  'a new Run pins every scoreable criterion with classifier v4');
select ok(not exists(
  select 1 from app.strategy_criterion_evidence_profiles profile_row
  join p204c_criteria criterion on criterion.criterion_key=profile_row.criterion_key
  where profile_row.sourcing_run_id=pg_temp.p204c_id(60)
    and (profile_row.evidence_kinds is distinct from criterion.expected_v4
      or profile_row.resolvable_on_search
        is distinct from not ('prose'=any(criterion.expected_v4)))
),'the pinned v4 rows carry the v4 classification, including the title-family fix');

select * from finish();
rollback;
