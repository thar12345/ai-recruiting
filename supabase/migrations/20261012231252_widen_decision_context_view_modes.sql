begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The Review step's Focus view (PRO-370) records its decisions as view
-- "focus", so the stored decision context accepts a third view. Version 2
-- validates through version 1 for everything but its own two keys, so this one
-- body serves both. A context already stored with "table" or "cards" stays
-- valid: the list only grows.
create or replace function private.review_decision_context_v1_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  company_value text;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object'
    or not (p_value ?& array['schemaVersion', 'band', 'review', 'tier', 'score',
      'company', 'view', 'page', 'pageSize', 'ordinalOnPage', 'dwellMs'])
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value)) <> 11
  then return false; end if;

  if pg_catalog.jsonb_typeof(p_value -> 'schemaVersion') <> 'number'
    or p_value ->> 'schemaVersion' <> '1'
    or pg_catalog.jsonb_typeof(p_value -> 'band') <> 'string'
    or p_value ->> 'band' not in ('all', 'match', 'near_miss')
    or pg_catalog.jsonb_typeof(p_value -> 'review') <> 'string'
    or p_value ->> 'review' not in ('all', 'undecided', 'approved', 'rejected')
    or pg_catalog.jsonb_typeof(p_value -> 'tier') <> 'string'
    or p_value ->> 'tier' not in ('all', '1', '2', '3', 'not_fully_scored')
    or pg_catalog.jsonb_typeof(p_value -> 'score') <> 'string'
    or p_value ->> 'score' not in ('all', '80_plus', '50_to_80', 'below_50')
    or pg_catalog.jsonb_typeof(p_value -> 'view') <> 'string'
    or p_value ->> 'view' not in ('table', 'cards', 'focus')
  then return false; end if;

  -- The company filter token, as private.load_sourcing_run_results_filtered_page
  -- accepts it: unknown, or name: and a trimmed name without control characters.
  if pg_catalog.jsonb_typeof(p_value -> 'company') = 'string' then
    company_value := p_value ->> 'company';
    if company_value <> 'unknown' and (
      pg_catalog.left(company_value, 5) <> 'name:'
      or pg_catalog.length(company_value) not between 6 and 305
      or pg_catalog.btrim(pg_catalog.substr(company_value, 6)) = ''
      or pg_catalog.btrim(pg_catalog.substr(company_value, 6)) <> pg_catalog.substr(company_value, 6)
      or company_value ~ '[[:cntrl:]]')
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'company') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'page') <> 'number'
    or p_value ->> 'page' !~ '^[1-9][0-9]{0,5}$'
    or (p_value ->> 'page')::integer > 100000
    or pg_catalog.jsonb_typeof(p_value -> 'pageSize') <> 'number'
    or p_value ->> 'pageSize' not in ('25', '50', '100')
    or pg_catalog.jsonb_typeof(p_value -> 'ordinalOnPage') <> 'number'
    or p_value ->> 'ordinalOnPage' !~ '^[1-9][0-9]{0,2}$'
    or (p_value ->> 'ordinalOnPage')::integer > (p_value ->> 'pageSize')::integer
  then return false; end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dwellMs') = 'number' then
    if p_value ->> 'dwellMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dwellMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dwellMs') <> 'null' then
    return false;
  end if;

  return true;
exception when data_exception then return false;
end
$function$;

revoke all privileges on function private.review_decision_context_v1_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

comment on function private.review_decision_context_v1_valid(jsonb) is
  'PRO-344, PRO-370. The closed shape of a version 1 decision context: band, review filter, tier, score, company token, view (table, cards or focus), page, page size, the row''s place on the page and a bounded dwell. Version 2 reuses it for everything but its two keys. The one validator behind app.review_actions.decision_context_json.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.review_decision_context_v1_valid(jsonb)') is null then
    raise exception 'PRO-370: the version 1 decision context validator is missing';
  end if;
  if not private.review_decision_context_v1_valid(
    '{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"focus","page":1,"pageSize":25,"ordinalOnPage":1,"dwellMs":null}'::pg_catalog.jsonb
  ) then
    raise exception 'PRO-370: the validator does not accept the focus view';
  end if;
  if private.review_decision_context_v1_valid(
    '{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"grid","page":1,"pageSize":25,"ordinalOnPage":1,"dwellMs":null}'::pg_catalog.jsonb
  ) then
    raise exception 'PRO-370: the validator accepts an unknown view';
  end if;
end
$check$;

-- A web-only dependency: only a build that sends view "focus" needs this
-- validator, and the replaced function keeps its signature and widens what it
-- accepts. The ledger floor stays where the previous head row put it, so an
-- older build keeps running, while the web runtime's own minimum moves here so
-- it fails readiness, not a click, against a database that lacks the view.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012231252', '20261012204221', null);

reset search_path;
reset role;

commit;
