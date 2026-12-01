begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-757. The tracker gives each company one openness score, and a company can be a good place to hire
-- salespeople from while a bad place to hire engineers from. This answers the question the pipeline really
-- asks: how open is this company for a role on this team, and why. It is a read, never stored. The score
-- of the company, its state and every signal it holds are unchanged.
--
-- What the doors return. For each company asked, in the order asked, one of four states: untracked (no such
-- company), unscored (a dormant company, or one never scored), stale (scored too long ago to count, with its
-- day and nothing else) or current. A current company carries its stored score, the day it was scored, the
-- policy version that scored it and the live signals that count for the team asked: every live company-wide
-- signal and the live signals that name that team. No team, and the team `other`, count company-wide signals
-- only. The weights, the fades and the sentences are worked out by the TypeScript domain from those rows and
-- the rules in force of the version that scored the company; SQL only selects stored rows and never
-- evaluates a weight, a fade or a rule. The state is the one the tracker uses today
-- (private.market_signal_score_state), so the doors cannot disagree with the screens about what counts.
--
-- What leaves the database. A data signal's stored figures leave through these doors, for the worker and for
-- an active Member: they are company-level figures from public sources, headcounts, open jobs and funding
-- rounds, and they are what a sentence such as "Sales headcount fell from 84 to 69 in 6 months" is made of.
-- A news signal gives only its closed detail, its page and its publisher; the task, scope, schema version
-- and leader role of its evidence never leave. private.market_signal_json, which the existing screens read,
-- is unchanged and still returns no figure.
--
-- The person door answers for a person's current employer and the function of that job, from their career
-- facts. It returns no name, title, employer name, domain or month; the answer still names a person's
-- employer, so it is personal data and must not reach an event, a log or an error report.
--
-- Doors, none of which raises for a business refusal and none of which takes a lock or writes:
--   private.load_market_openness_for_function             worker  1 to 500 companies for one team
--   private.load_market_openness_for_function_for_member  web     the same, for an active Member
--   private.load_market_openness_for_person               worker  1 to 500 people, each for their own job
--
-- Lock order. None. Each door is one stable function, so every statement reads one snapshot and a
-- company's state, score and signals always agree with each other.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_function text;
begin
  if exists (
    select 1
    from (values
      ('market_companies', 'id'), ('market_companies', 'tracking_status'),
      ('market_companies', 'openness_score'), ('market_companies', 'openness_scored_on'),
      ('market_companies', 'openness_policy_version_id'),
      ('market_signals', 'id'), ('market_signals', 'market_company_id'), ('market_signals', 'kind'),
      ('market_signals', 'function_key'), ('market_signals', 'strength'), ('market_signals', 'origin'),
      ('market_signals', 'occurred_on'), ('market_signals', 'evidence_json'),
      ('market_signals', 'source_url'), ('market_signals', 'is_live'),
      ('autonomous_sourcing_policy_versions', 'id'),
      ('person_career_facts', 'person_id'), ('person_career_facts', 'build_status'),
      ('person_career_facts', 'current_stint_ordinal'),
      ('person_employment_stints', 'person_id'), ('person_employment_stints', 'ordinal'),
      ('person_employment_stints', 'market_company_id'),
      ('person_employment_stints', 'function_key'),
      ('members', 'id'), ('members', 'auth_user_id'), ('members', 'status')
    ) as required(table_name, column_name)
    where not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = pg_catalog.to_regclass('app.' || required.table_name)
        and attribute_row.attname = required.column_name
        and attribute_row.attnum > 0 and not attribute_row.attisdropped)
  ) then
    raise exception 'The role openness doors rely on a table or column that is missing.';
  end if;

  foreach required_function in array array[
    'private.market_signal_score_state(date,date)',
    'private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions)',
    'private.talent_role_function_is_known(text)'
  ] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The role openness doors rely on a missing function: %', required_function;
    end if;
  end loop;

  if exists (
    select 1
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'market_openness_company_json', 'market_openness_id_list_is_valid',
        'market_openness_rules_json', 'load_market_openness_for_function',
        'load_market_openness_for_function_for_member', 'load_market_openness_for_person')
  ) then
    raise exception 'A role openness function already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- One batch is 1 to 500 distinct ids in one dimension, none null. An empty array has no dimension and a
-- repeated id would be answered twice, so both are refused with the rest.
create function private.market_openness_id_list_is_valid(p_ids uuid[])
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.array_ndims(p_ids) = 1
    and pg_catalog.cardinality(p_ids) between 1 and 500
    and not exists (
      select 1 from pg_catalog.unnest(p_ids) as asked(id) where asked.id is null)
    and (
      select pg_catalog.count(distinct asked.id)
      from pg_catalog.unnest(p_ids) as asked(id)) = pg_catalog.cardinality(p_ids),
    false);
$function$;

-- One company as the domain reads it. A dormant company holds no live signal and is scored zero by the
-- tracker, so its state is unscored whatever day it was scored. A signal is selected when it is live and is
-- company-wide, or names the team asked for: no team and `other` select company-wide signals only. The
-- evidence of a data signal is returned whole for the domain to read, and for a news signal only the closed
-- detail and the publisher it holds, with the page it came from.
create function private.market_openness_company_json(
  p_market_company_id uuid,
  p_function_key text,
  p_as_of date
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    (
      select case
        when company_row.tracking_status = 'dormant' then pg_catalog.jsonb_build_object(
          'marketCompanyId', company_row.id, 'state', 'unscored')
        else case private.market_signal_score_state(company_row.openness_scored_on, p_as_of)
          when 'unscored' then pg_catalog.jsonb_build_object(
            'marketCompanyId', company_row.id, 'state', 'unscored')
          when 'stale' then pg_catalog.jsonb_build_object(
            'marketCompanyId', company_row.id, 'state', 'stale',
            'scoredOn', pg_catalog.to_char(company_row.openness_scored_on, 'YYYY-MM-DD'))
          else pg_catalog.jsonb_build_object(
            'marketCompanyId', company_row.id,
            'state', 'current',
            'scoredOn', pg_catalog.to_char(company_row.openness_scored_on, 'YYYY-MM-DD'),
            'companyScore', company_row.openness_score,
            'policyVersionId', company_row.openness_policy_version_id,
            'signals', coalesce((
              select pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                  'signalId', signal_row.id,
                  'kind', signal_row.kind,
                  'functionKey', signal_row.function_key,
                  'strength', signal_row.strength,
                  'origin', signal_row.origin,
                  'occurredOn', pg_catalog.to_char(signal_row.occurred_on, 'YYYY-MM-DD'),
                  'evidence', case when signal_row.origin = 'data_rule'
                    then signal_row.evidence_json end,
                  'detail', case when signal_row.origin = 'news_research'
                    then signal_row.evidence_json ->> 'detail' end,
                  'sourceUrl', case when signal_row.origin = 'news_research'
                    then signal_row.source_url end,
                  'publisher', case when signal_row.origin = 'news_research'
                    then signal_row.evidence_json ->> 'publisher' end)
                order by signal_row.id)
              from app.market_signals as signal_row
              where signal_row.market_company_id = company_row.id
                and signal_row.is_live
                and (signal_row.function_key is null
                  or (p_function_key is not null
                    and p_function_key <> 'other'
                    and signal_row.function_key = p_function_key))), '[]'::jsonb))
        end
      end
      from app.market_companies as company_row
      where company_row.id = p_market_company_id
    ),
    pg_catalog.jsonb_build_object('marketCompanyId', p_market_company_id, 'state', 'untracked'));
$function$;

-- The rules in force of each policy version a batch's scores used, by version id. Weights and the curve of
-- an acquisition come only from the version's own document, so the weights worked out from them on the day
-- a company was scored are the ones its stored score used.
create function private.market_openness_rules_json(p_policy_version_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.jsonb_object_agg(
      policy_row.id::pg_catalog.text, private.market_signal_rules_in_force(policy_row)),
    '{}'::jsonb)
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = any (coalesce(p_policy_version_ids, '{}'::uuid[]));
$function$;

-- ---------------------------------------------------------------------------
-- 2. Worker door by team
-- ---------------------------------------------------------------------------

create function private.load_market_openness_for_function(
  p_market_company_ids uuid[],
  p_function_key text
)
returns table (outcome text, as_of date, companies_json jsonb, rules_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  day_of date := (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::pg_catalog.date;
  answers jsonb;
begin
  if not private.market_openness_id_list_is_valid(p_market_company_ids)
    or (p_function_key is not null
      and not private.talent_role_function_is_known(p_function_key))
  then
    return query select 'invalid_request'::text, null::date, null::jsonb, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_agg(
    private.market_openness_company_json(asked.company_id, p_function_key, day_of)
    order by asked.position)
  into answers
  from pg_catalog.unnest(p_market_company_ids) with ordinality as asked(company_id, position);

  return query select 'loaded'::text, day_of, answers,
    private.market_openness_rules_json((
      select pg_catalog.array_agg(distinct (entry ->> 'policyVersionId')::pg_catalog.uuid)
      from pg_catalog.jsonb_array_elements(answers) as entry
      where entry ->> 'state' = 'current'));
end
$function$;

-- ---------------------------------------------------------------------------
-- 3. Web door by team
-- ---------------------------------------------------------------------------

-- Market data is global, so an active Member needs no Company or Role scope, as for the other market doors.
create function private.load_market_openness_for_function_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_market_company_ids uuid[],
  p_function_key text
)
returns table (outcome text, as_of date, companies_json jsonb, rules_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::date, null::jsonb, null::jsonb;
    return;
  end if;

  return query
  select door.outcome, door.as_of, door.companies_json, door.rules_json
  from private.load_market_openness_for_function(p_market_company_ids, p_function_key) as door;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. Worker door by person
-- ---------------------------------------------------------------------------

-- A person has an answer only from built career facts. The current job is the stint the facts name; its
-- employer is a tracked company only when the stint was linked to one. Nothing else about the person is read.
create function private.load_market_openness_for_person(p_person_ids uuid[])
returns table (outcome text, as_of date, people_json jsonb, rules_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  day_of date := (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::pg_catalog.date;
  answers jsonb;
begin
  if not private.market_openness_id_list_is_valid(p_person_ids) then
    return query select 'invalid_request'::text, null::date, null::jsonb, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_agg(ranked.person_entry order by ranked.position)
  into answers
  from (
    select asked.position as position,
      case
        when facts_row.person_id is null then pg_catalog.jsonb_build_object(
          'personId', asked.person_id, 'employment', 'no_facts')
        when facts_row.current_stint_ordinal is null then pg_catalog.jsonb_build_object(
          'personId', asked.person_id, 'employment', 'no_current_employer')
        when stint_row.market_company_id is null then pg_catalog.jsonb_build_object(
          'personId', asked.person_id, 'employment', 'untracked')
        else pg_catalog.jsonb_build_object(
          'personId', asked.person_id,
          'employment', 'tracked',
          'marketCompanyId', stint_row.market_company_id,
          'functionKey', stint_row.function_key,
          'company', private.market_openness_company_json(
            stint_row.market_company_id, stint_row.function_key, day_of))
      end as person_entry
    from pg_catalog.unnest(p_person_ids) with ordinality as asked(person_id, position)
    left join app.person_career_facts as facts_row
      on facts_row.person_id = asked.person_id and facts_row.build_status = 'built'
    left join app.person_employment_stints as stint_row
      on stint_row.person_id = facts_row.person_id
        and stint_row.ordinal = facts_row.current_stint_ordinal
  ) as ranked;

  return query select 'loaded'::text, day_of, answers,
    private.market_openness_rules_json((
      select pg_catalog.array_agg(distinct (entry -> 'company' ->> 'policyVersionId')::pg_catalog.uuid)
      from pg_catalog.jsonb_array_elements(answers) as entry
      where entry ->> 'employment' = 'tracked'
        and entry -> 'company' ->> 'state' = 'current'));
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Comments, revokes, grants
-- ---------------------------------------------------------------------------

comment on function private.market_openness_id_list_is_valid(uuid[]) is
  'PRO-757. Whether a batch is one dimension of 1 to 500 distinct ids with none null. Helper, granted to no runtime.';
comment on function private.market_openness_company_json(uuid, text, date) is
  'PRO-757. One market company as the domain scores it for a team: untracked when there is no such company, unscored for a dormant company or one never scored, stale with its day when the score no longer counts (the tracker''s own rule, private.market_signal_score_state), and current with its stored score, day, policy version and the live signals that are company-wide or name the team (company-wide only for no team and for other), by id. A data signal carries its stored evidence; a news signal its closed detail, publisher and page, and nothing else of its evidence. Reads rows; evaluates no weight, fade or rule. Helper, granted to no runtime.';
comment on function private.market_openness_rules_json(uuid[]) is
  'PRO-757. The rules in force of each given policy version, by version id, for the domain to weigh signals with; an object with no key when none is given. Helper, granted to no runtime.';
comment on function private.load_market_openness_for_function(uuid[], text) is
  'PRO-757. Worker only. Openness for a role on one team of 1 to 500 distinct market companies, one answer per company in the order asked (current with the score and reasons inputs, stale, unscored or untracked), the UTC day of the call and the rules in force of every policy version a current answer used. The team is null or one of the closed role functions; null and other count company-wide signals only. Reads one snapshot, takes no lock, writes nothing. Closed outcomes: loaded, invalid_request.';
comment on function private.load_market_openness_for_function_for_member(uuid, uuid, uuid[], text) is
  'PRO-757. Web only. The same answer as private.load_market_openness_for_function for an active Member, whose (member, auth user) pair is checked before anything else. Market data is global, so no Company or Role scope applies. Takes no lock, writes nothing. Closed outcomes: loaded, invalid_request, actor_forbidden.';
comment on function private.load_market_openness_for_person(uuid[]) is
  'PRO-757. Worker only. Openness for 1 to 500 distinct people, in the order asked: for each, why there is no answer (no_facts when built career facts are missing, no_current_employer, untracked when the current employer is not a tracked company) or the market company of their current job and its openness for the function of that job. Returns no name, title, employer name, domain or month. The answer names a person''s employer, so it is personal data and must not reach an event, a log or an error report. Reads one snapshot, takes no lock, writes nothing. Closed outcomes: loaded, invalid_request.';

revoke all privileges on function
  private.market_openness_id_list_is_valid(uuid[]),
  private.market_openness_company_json(uuid, text, date),
  private.market_openness_rules_json(uuid[]),
  private.load_market_openness_for_function(uuid[], text),
  private.load_market_openness_for_function_for_member(uuid, uuid, uuid[], text),
  private.load_market_openness_for_person(uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;

grant execute on function
  private.load_market_openness_for_function(uuid[], text),
  private.load_market_openness_for_person(uuid[])
to provena_worker;

grant execute on function
  private.load_market_openness_for_function_for_member(uuid, uuid, uuid[], text)
to provena_web;

-- ---------------------------------------------------------------------------
-- 6. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature record;
  role_name text;
begin
  for function_signature in
    select proc_row.oid as function_oid,
      proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'market_openness_company_json', 'market_openness_id_list_is_valid',
        'market_openness_rules_json', 'load_market_openness_for_function',
        'load_market_openness_for_function_for_member', 'load_market_openness_for_person')
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'provena_dataset_reader', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.function_oid, 'EXECUTE') <> (
        (role_name = 'provena_worker' and function_signature.function_name in (
          'load_market_openness_for_function', 'load_market_openness_for_person'))
        or (role_name = 'provena_web'
          and function_signature.function_name = 'load_market_openness_for_function_for_member'))
      then
        raise exception 'A role openness function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = function_signature.function_oid
        and proc_row.prosecdef
        and proc_row.proconfig = array['search_path=""']
        and proc_row.provolatile = case
          when function_signature.function_name = 'market_openness_id_list_is_valid' then 'i'
          else 's' end
    ) then
      raise exception 'A role openness function is not a stable security definer: %',
        function_signature.signature;
    end if;
    if exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = function_signature.function_oid
        and (proc_row.prosrc like '%insert into%'
          or proc_row.prosrc like '%update app.%'
          or proc_row.prosrc like '%delete from%'
          or proc_row.prosrc like '% for update%'
          or proc_row.prosrc like '% for share%')
    ) then
      raise exception 'A role openness function writes or locks: %', function_signature.signature;
    end if;
    if pg_catalog.char_length(function_signature.function_name) >= 63 then
      raise exception 'A role openness identifier is too long: %', function_signature.function_name;
    end if;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'market_openness_company_json', 'market_openness_id_list_is_valid',
          'market_openness_rules_json', 'load_market_openness_for_function',
          'load_market_openness_for_function_for_member', 'load_market_openness_for_person')) <> 6
  then
    raise exception 'A role openness function is missing.';
  end if;
end
$check$;

-- Additive: three read doors and three helpers, no table, column or policy setting. The web build of this
-- release calls the member door from the Beta company page, so only the web minimum moves; no worker code
-- calls the worker doors yet, so the worker minimum stays where the previous head left it; the ledger floor
-- stays, because an older build never calls a door that exists only here.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133904', '20261130133859', null);

reset search_path;
reset role;

commit;
