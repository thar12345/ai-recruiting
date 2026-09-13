-- PRO-204: criterion evidence classifier v4. It keeps every v3 keyword and
-- kind and, before prose keywords are matched, masks structured phrases whose
-- words are also prose keywords: the title-family modifiers immediately before
-- an engineer or developer head, and exact Crust industry and seniority labels.
-- A structured fact stated in the Search vocabulary ("infrastructure, data or
-- full stack engineer title") then resolves on Search. New Runs pin v4; pinned
-- v1, v2 and v3 rows keep their classification. No kind is added, so scorer
-- prompts v4 and v5 read v4 pins unchanged. Nothing here contacts a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260913140100','20260908022000',null);

alter table app.strategy_criterion_evidence_profiles
  drop constraint strategy_criterion_evidence_profiles_classification_check,
  add constraint strategy_criterion_evidence_profiles_classification_check check (
    (
      (classifier_version = 'strategy-criterion-evidence-v1'
        and not ('relocation' = any(evidence_kinds)))
      or classifier_version in (
        'strategy-criterion-evidence-v2','strategy-criterion-evidence-v3',
        'strategy-criterion-evidence-v4'
      )
    )
    and private.strategy_criterion_evidence_kinds_valid(evidence_kinds)
    and resolvable_on_search = not ('prose' = any(evidence_kinds))
  );

-- Exact mirror of proseMatchingTextV4 in packages/domain: the padded
-- normalized text with each title-family run and structured label replaced by
-- `0` tokens, one per masked word.
create function private.strategy_criterion_prose_text_v4(p_text text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $function$
declare
  heads constant text[]:=array['developer','developers','engineer','engineers'];
  modifiers constant text[]:=array[
    'a','ai','an','and','api','application','applications','backend','cloud',
    'data','devops','distributed','frontend','full','fullstack',
    'infrastructure','learning','machine','ml','mobile','or','performance',
    'platform','product','production','quality','reliability','security',
    'site','software','stack','systems','web'
  ];
  phrases constant text[]:=array[
    'it services and it consulting','owner partner',
    'technology information and internet'
  ];
  tokens text[]:=pg_catalog.string_to_array(pg_catalog.btrim(p_text),' ');
  masked text[];
  token_index integer;
  prior integer;
  phrase text;
  result_text text;
begin
  masked:=tokens;
  for token_index in 1..coalesce(pg_catalog.cardinality(tokens),0) loop
    if tokens[token_index]=any(heads) then
      prior:=token_index-1;
      while prior>=1 and tokens[prior]=any(modifiers) loop
        masked[prior]:='0';
        prior:=prior-1;
      end loop;
    end if;
  end loop;
  result_text:=' '||pg_catalog.array_to_string(masked,' ')||' ';
  foreach phrase in array phrases loop
    result_text:=pg_catalog.replace(
      result_text,' '||phrase||' ',
      ' '||pg_catalog.regexp_replace(phrase,'[a-z0-9]+','0','g')||' '
    );
  end loop;
  return result_text;
end
$function$;

-- Exact mirror of classifyStrategyCriterionEvidence(criterion, v4). Keyword
-- tables are the v3 tables; only the prose row reads the masked text.
create function private.classify_strategy_criterion_evidence_v4(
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
  ), padded as (
    select normalized.text_value,
      private.strategy_criterion_prose_text_v4(normalized.text_value)
        as prose_text_value
    from normalized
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
    cross join padded
    where exists (
      select 1 from pg_catalog.unnest(keyword_table.keywords) keyword(value)
      where pg_catalog.strpos(
        case when keyword_table.kind='prose' then padded.prose_text_value
          else padded.text_value end,
        ' '||keyword.value||' '
      )>0
    )
  )
  select classified.kinds,not ('prose'=any(classified.kinds))
  from (
    select case when pg_catalog.cardinality(matched.kinds)=0
      then array['prose']::text[] else matched.kinds end as kinds
    from matched
  ) classified
$function$;

-- New Runs pin classifier v4 in their creating transaction. Earlier pinned
-- rows are immutable and keep v1, v2 or v3.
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
    criterion_row.criterion_key,'strategy-criterion-evidence-v4',
    classified.evidence_kinds,classified.resolvable_on_search
  from app.strategy_criteria criterion_row
  cross join lateral private.classify_strategy_criterion_evidence_v4(
    criterion_row.label,criterion_row.description
  ) classified
  where criterion_row.strategy_version_id=new.strategy_version_id
    and criterion_row.effect in ('positive','penalty');
  return null;
end
$function$;

revoke all privileges on function
  private.strategy_criterion_prose_text_v4(text),
  private.classify_strategy_criterion_evidence_v4(text,text),
  private.pin_strategy_criterion_evidence_profiles()
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

comment on function private.strategy_criterion_prose_text_v4(text) is
  'SQL mirror of the domain v4 structured-phrase masking applied before prose keywords are matched.';
comment on function private.classify_strategy_criterion_evidence_v4(text,text) is
  'SQL mirror of the domain criterion evidence classifier strategy-criterion-evidence-v4.';
comment on function private.pin_strategy_criterion_evidence_profiles() is
  'Pins classifier strategy-criterion-evidence-v4 profiles for every scoreable criterion of a new Run.';

reset search_path;
reset role;
commit;
