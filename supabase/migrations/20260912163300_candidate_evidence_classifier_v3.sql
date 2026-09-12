-- PRO-185: criterion evidence classifier v3. It keeps every v2 keyword and
-- kind and adds phrasings that snapshot v2 fields settle but v2 filed as
-- prose: company status, job function, time in a role and years of
-- professional experience. New Runs pin v3; pinned v1 and v2 rows keep their
-- classification. No kind is added, so scorer prompts v4 and v5 read v3 pins
-- unchanged. Nothing here contacts a provider or activates a row.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260912163300','20260908022000',null);

alter table app.strategy_criterion_evidence_profiles
  drop constraint strategy_criterion_evidence_profiles_classification_check,
  add constraint strategy_criterion_evidence_profiles_classification_check check (
    (
      (classifier_version = 'strategy-criterion-evidence-v1'
        and not ('relocation' = any(evidence_kinds)))
      or classifier_version in (
        'strategy-criterion-evidence-v2','strategy-criterion-evidence-v3'
      )
    )
    and private.strategy_criterion_evidence_kinds_valid(evidence_kinds)
    and resolvable_on_search = not ('prose' = any(evidence_kinds))
  );

-- Exact mirror of classifyStrategyCriterionEvidence(criterion, v3) in
-- packages/domain. Only the company_status, tenure and title rows differ from
-- private.classify_strategy_criterion_evidence_v2.
create function private.classify_strategy_criterion_evidence_v3(
  p_label text,
  p_description text
)
returns table(evidence_kinds text[], resolvable_on_search boolean)
language sql
immutable
parallel safe
set search_path = ''
as $function$
  with normalized as (
    select ' '||pg_catalog.btrim(pg_catalog.regexp_replace(
      pg_catalog.translate(
        p_label||' '||p_description,
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'
      ),
      '[^a-z0-9]+',' ','g'
    ))||' ' as text_value
  ), keyword_table(kind_rank,kind,keywords) as (values
    (1,'company_size',array[
      'big tech','company size','early stage','employees',
      'enterprise','headcount','large company','scale up','scaleup',
      'seed stage','series a','series b','small companies',
      'small company','start up','startup','startups'
    ]::text[]),
    (2,'company_status',array[
      'acquired','acquisition','bankrupt','bankruptcy','company status',
      'defunct','employer status','laid off','layoff','layoffs',
      'operating status','shut down','shutdown'
    ]::text[]),
    (3,'education',array[
      'bachelor','bachelors','bootcamp','college','degree','degrees',
      'doctorate','education','graduate','master','masters','phd',
      'school','university'
    ]::text[]),
    (4,'industry',array[
      'industries','industry','sector','vertical'
    ]::text[]),
    (5,'location',array[
      'based in','city','commute','country','hybrid','live in',
      'lives','located','location','metro','metropolitan','nyc',
      'on site','onsite','region','relocate','relocating',
      'relocation','remote','time zone','timezone'
    ]::text[]),
    (6,'prose',array[
      'agency','ai','ambiguity','autonomous','autonomy','aws',
      'azure','build','building','builds','built','code',
      'code review','coding','collaborate','collaborates',
      'collaboration','collaborative','communicates','communication',
      'consulting','customer','customers','decisions','deliver',
      'delivered','delivers','delivery','distributed systems',
      'end to end','experience with','expert','expertise','familiar',
      'familiarity','gcp','golang','hands on','impact','independent',
      'independently','infrastructure','java','javascript',
      'judgement','judgment','knowledge','kubernetes','launch',
      'launched','leadership','machine learning','mentor',
      'mentoring','mentors','mentorship','ml','own','owned','owner',
      'ownership','owning','owns','performance','problem solving',
      'product sense','production','proficiency','proficient',
      'python','quality','react','reliability','responsibilities',
      'responsibility','responsible','rust','scalable','scale',
      'scaling','ship','shipped','ships','skill','skills','sql',
      'stack','system design','systems design','technologies',
      'technology','typescript'
    ]::text[]),
    (7,'seniority',array[
      'entry level','junior','lead','mid level','principal','senior',
      'seniority','staff'
    ]::text[]),
    (8,'tenure',array[
      'job hopper','job hopping','months at','months in',
      'recently joined','recently left','recently started','stayed',
      'tenure','time at','years at','years experience','years in',
      'years of experience as','years of professional experience',
      'years of work experience'
    ]::text[]),
    (9,'title',array[
      'architect','ceo','cfo','chief','co founder','cofounder','coo',
      'cto','developer','developers','director','directors',
      'engineer','engineering function','engineering manager',
      'engineers','executive','founder','founders','function category',
      'functional area','head of','ic','individual contributor',
      'job function','job functions','job title','management',
      'manager','managers','title','titles','vice president','vp'
    ]::text[]),
    (10,'relocation',array[
      'relocate','relocating','relocation','remote','remotely',
      'willing to move'
    ]::text[])
  ), matched as (
    select coalesce(
      pg_catalog.array_agg(keyword_table.kind order by keyword_table.kind_rank),
      array[]::text[]
    ) as kinds
    from keyword_table
    cross join normalized
    where exists (
      select 1 from pg_catalog.unnest(keyword_table.keywords) keyword(value)
      where pg_catalog.strpos(normalized.text_value,' '||keyword.value||' ')>0
    )
  )
  select classified.kinds,not ('prose'=any(classified.kinds))
  from (
    select case when pg_catalog.cardinality(matched.kinds)=0
      then array['prose']::text[] else matched.kinds end as kinds
    from matched
  ) classified
$function$;

-- New Runs pin classifier v3 in their creating transaction. Earlier pinned
-- rows are immutable and keep v1 or v2.
create or replace function private.pin_strategy_criterion_evidence_profiles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into app.strategy_criterion_evidence_profiles(
    sourcing_run_id,strategy_version_id,strategy_criterion_id,criterion_key,
    classifier_version,evidence_kinds,resolvable_on_search
  )
  select new.id,criterion_row.strategy_version_id,criterion_row.id,
    criterion_row.criterion_key,'strategy-criterion-evidence-v3',
    classified.evidence_kinds,classified.resolvable_on_search
  from app.strategy_criteria criterion_row
  cross join lateral private.classify_strategy_criterion_evidence_v3(
    criterion_row.label,criterion_row.description
  ) classified
  where criterion_row.strategy_version_id=new.strategy_version_id
    and criterion_row.effect in ('positive','penalty');
  return null;
end
$function$;

revoke all privileges on function
  private.classify_strategy_criterion_evidence_v3(text,text),
  private.pin_strategy_criterion_evidence_profiles()
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

comment on function private.classify_strategy_criterion_evidence_v3(text,text) is
  'SQL mirror of the domain criterion evidence classifier strategy-criterion-evidence-v3.';
comment on function private.pin_strategy_criterion_evidence_profiles() is
  'Pins classifier strategy-criterion-evidence-v3 profiles for every scoreable criterion of a new Run.';

reset search_path;
reset role;
commit;
