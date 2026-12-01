-- PRO-765. Profile refresh: a stored profile is looked at again through one fenced Crustdata lookup by LinkedIn
-- URL, at most once in the policy's interval, and the answer is stored with the statements of the sourcing
-- persist door. The objects and grants, the five policy columns and limits, the table checks and both unique
-- indexes, the next-eligible rule held equal to the domain's by shared vectors, the request doors (every outcome
-- and refusal), the rate limit, the Ready pool queue, the claim, begin (the cap, the daily share, the pacing, the
-- re-checks, the fence), the history read, record (every answer, outcome and refusal), the parity of the
-- record door's writes with the persist door's, the Member read, and that a changed answer makes the career
-- facts claim name the person snapshot_changed. The suite makes no provider call and carries no real person.
--
-- The whole suite is one transaction, so every row it writes is undone with it. People that existed before the
-- suite are excluded from the facts claim, and every request is made for a person this suite creates.
begin;
select plan(396);

create temporary table pr_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into pr_objects (signature, runtime_role, volatility) values
  ('private.person_profile_observed_at(text, integer, jsonb, timestamp with time zone)', null, 'i'),
  ('private.person_profile_fresh_at(uuid)', null, 's'),
  ('private.person_profile_refresh_next_eligible_at(timestamp with time zone, timestamp with time zone, timestamp with time zone, integer, integer)', null, 'i'),
  ('private.person_profile_refresh_linkedin_url(uuid)', null, 's'),
  ('private.person_profile_refresh_refreshability(uuid)', null, 's'),
  ('private.person_profile_refresh_eligibility(uuid, integer, integer)', null, 's'),
  ('private.person_profile_refresh_blocker(uuid, integer, integer)', null, 's'),
  ('private.person_profile_refresh_role_company(uuid)', null, 's'),
  ('private.person_profile_refresh_json(app.person_profile_refreshes)', null, 'i'),
  ('private.person_profile_refresh_error_code_is_known(text)', null, 'i'),
  ('private.person_profile_refresh_json_text_or_null(jsonb, integer)', null, 'i'),
  ('private.person_profile_refresh_row_is_valid(jsonb)', null, 'i'),
  ('private.person_profile_refresh_moved_month_is_valid(text, timestamp with time zone)', null, 's'),
  ('private.person_profile_refresh_move_is_valid(jsonb)', null, 's'),
  ('private.queue_person_profile_refresh(uuid, text, uuid, uuid, text, uuid, boolean)', null, 'v'),
  ('private.interrupt_stale_person_profile_refreshes(timestamp with time zone)', null, 'v'),
  ('private.request_person_profile_refresh(uuid, uuid, uuid, uuid, text, uuid)', 'provena_web', 'v'),
  ('private.load_person_profile_refreshes(uuid, uuid, uuid)', 'provena_web', 's'),
  ('private.request_person_profile_refresh_for_pool_match(uuid, uuid, text, uuid)', 'provena_worker', 'v'),
  ('private.queue_ready_pool_profile_refreshes(integer, uuid)', 'provena_worker', 'v'),
  ('private.claim_person_profile_refreshes(integer, uuid[])', 'provena_worker', 'v'),
  ('private.begin_person_profile_refresh(uuid)', 'provena_worker', 'v'),
  ('private.read_profile_career_history(text, integer, jsonb)', 'provena_worker', 's'),
  ('private.record_person_profile_refresh(uuid, text, bigint, bigint, text, jsonb, jsonb)', 'provena_worker', 'v');
grant select on pr_objects to public;

create temporary table pr_pre_people (id uuid primary key) on commit drop;
insert into pr_pre_people (id) select person_row.id from app.people as person_row;
grant select on pr_pre_people to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130133902'
    and revision.minimum_runtime_revision = '20261130133859'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from pr_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null), 24,
  'the sixteen helpers and the eight doors exist');
select is((select pg_catalog.count(*)::integer from pr_objects as object_row
  join pg_catalog.pg_proc as proc_row on proc_row.oid = pg_catalog.to_regprocedure(object_row.signature)
  where proc_row.provolatile::text = object_row.volatility and proc_row.prosecdef
    and proc_row.proconfig = array['search_path=""']), 24,
  'each is security definer with an empty search path and the volatility it needs');
select is((select pg_catalog.count(*)::integer
  from pr_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name,
      pg_catalog.to_regprocedure(object_row.signature)::pg_catalog.oid, 'EXECUTE')
    is distinct from coalesce(runtime_role.role_name = object_row.runtime_role, false)), 0,
  'each door runs only for its runtime and no helper runs for any role');
select has_function('private', 'request_person_profile_refresh',
  array['uuid', 'uuid', 'uuid', 'uuid', 'text', 'uuid'], 'the Member request door exists');
select has_function('private', 'request_person_profile_refresh_for_pool_match',
  array['uuid', 'uuid', 'text', 'uuid'], 'the pool match door exists');
select has_function('private', 'queue_ready_pool_profile_refreshes', array['integer', 'uuid'],
  'the Ready pool queue door exists');
select has_function('private', 'claim_person_profile_refreshes', array['integer', 'uuid[]'],
  'the claim door exists');
select has_function('private', 'begin_person_profile_refresh', array['uuid'], 'the begin door exists');
select has_function('private', 'read_profile_career_history', array['text', 'integer', 'jsonb'],
  'the history door exists');
select has_function('private', 'record_person_profile_refresh',
  array['uuid', 'text', 'bigint', 'bigint', 'text', 'jsonb', 'jsonb'], 'the record door exists');
select has_function('private', 'load_person_profile_refreshes', array['uuid', 'uuid', 'uuid'],
  'the Member read door exists');
select function_privs_are('private', 'request_person_profile_refresh',
  array['uuid', 'uuid', 'uuid', 'uuid', 'text', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can request');
select function_privs_are('private', 'request_person_profile_refresh',
  array['uuid', 'uuid', 'uuid', 'uuid', 'text', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot use the Member door');
select function_privs_are('private', 'record_person_profile_refresh',
  array['uuid', 'text', 'bigint', 'bigint', 'text', 'jsonb', 'jsonb'], 'provena_worker', array['EXECUTE'],
  'the worker runtime can record');
select function_privs_are('private', 'record_person_profile_refresh',
  array['uuid', 'text', 'bigint', 'bigint', 'text', 'jsonb', 'jsonb'], 'provena_web', array[]::text[],
  'the web runtime cannot record');
select function_privs_are('private', 'begin_person_profile_refresh', array['uuid'],
  'provena_dataset_reader', array[]::text[], 'the dataset reader cannot begin');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-765.%'), 24,
  'twenty-four functions carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'talent_intelligence_policy_limits'
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-765 added%'),
  1, 'the replaced limit body says what this ticket added');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proname like '%person\_profile\_refresh%' or proc_row.proname = 'read_profile_career_history'
      or proc_row.proname like 'person\_profile\_fresh%' or proc_row.proname like 'person\_profile\_observed%')
    and (proc_row.prosrc like '%full\_name%' or proc_row.prosrc like '%headline%'
      or proc_row.prosrc like '%current\_title%') and proc_row.proname not in (
      'record_person_profile_refresh', 'person_profile_refresh_row_is_valid')), 0,
  'no door but the record door and its row check names a profile column');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000371' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.q(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.x(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
create function pg_temp.n(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
$function$;
-- One statement under the worker runtime, as the row it answers in json.
create function pg_temp.wj(p_sql text) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_worker;
  execute 'select pg_catalog.to_jsonb(answer) from (' || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
-- One statement under the web runtime, as the row it answers in json.
create function pg_temp.jj(p_sql text) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_web;
  execute 'select pg_catalog.to_jsonb(answer) from (' || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would have
-- succeeded, else the violated constraint or index, or the SQLSTATE.
create function pg_temp.trap(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text; violated text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      outcome := 'ok';
    when others then
      get stacked diagnostics violated = constraint_name;
      outcome := coalesce(nullif(violated, ''), sqlstate);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
create function pg_temp.pre() returns uuid[] language sql as $function$
  select coalesce(pg_catalog.array_agg(pre_row.id), '{}'::uuid[]) from pr_pre_people as pre_row
$function$;
create function pg_temp.mo() returns date language sql as $function$
  select pg_catalog.date_trunc('month', pg_catalog.transaction_timestamp() at time zone 'UTC')::date
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.q(text), pg_temp.x(text), pg_temp.n(text),
  pg_temp.wj(text), pg_temp.jj(text), pg_temp.trap(text), pg_temp.pre(), pg_temp.mo() to public;

-- The gate of the account's Crustdata pacing, opened: nothing waits and no cooldown holds.
create function pg_temp.gate() returns void language sql as $function$
  select pg_temp.x($q$insert into app.crust_token_rate_gate (singleton) values (true)
    on conflict (singleton) do nothing$q$);
  select pg_temp.x($q$update app.crust_token_rate_gate set next_allowed_at = '-infinity',
    cooldown_until = null where singleton$q$);
$function$;
-- Every open request ended, so a section's requests are counted by that section alone.
create function pg_temp.close_open() returns void language sql as $function$
  select pg_temp.x($q$update app.person_profile_refreshes set status = 'not_sent', result_code = 'expired',
    checked_at = pg_catalog.transaction_timestamp() where status = 'pending'$q$);
$function$;
-- A Crustdata profile of schema 4 whose current job is at an employer, dated to a month.
create function pg_temp.profile(p_name text, p_employer text, p_company integer, p_start text)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 4, 'fullName', p_name, 'headline', null, 'currentTitle', 'Engineer',
    'currentCompanyName', p_employer, 'location', null, 'photoUrl', null, 'linkedinUrl', null,
    'schools', '[]'::jsonb,
    'collectionEvidence', pg_catalog.jsonb_build_object('employmentTruncated', false,
      'currentEmployment', '{"omittedByLimitCount": 0, "receivedCount": 1, "invalidWithinLimitCount": 0}'::jsonb,
      'pastEmployment', '{"omittedByLimitCount": 0, "receivedCount": 0, "invalidWithinLimitCount": 0}'::jsonb,
      'schools', '{"omittedByLimitCount": 0, "receivedCount": 0, "invalidWithinLimitCount": 0}'::jsonb),
    'currentEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'companyId', p_company, 'employerName', p_employer, 'title', 'Engineer',
      'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', p_start), 'endDate', null)),
    'pastEmployment', '[]'::jsonb)
$function$;
grant execute on function pg_temp.gate(), pg_temp.close_open(), pg_temp.profile(text, text, integer, text)
  to public;
create function pg_temp.sha(p_n integer) returns text language sql immutable as $function$
  select pg_catalog.lpad(p_n::text, 64, '0')
$function$;
create function pg_temp.rid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000371' || pg_catalog.lpad((p_n + 5000)::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.sha(integer), pg_temp.rid(integer) to public;

-- ---------------------------------------------------------------------------
-- Fixtures: two Members, three Companies, five Roles, two market companies and the Crustdata connection
-- ---------------------------------------------------------------------------

insert into auth.users (id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.tid(1), 'pr-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.tid(2), 'pr-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.tid(3), 'pr-run@example.test', 'Run Member', 'active', null);
insert into app.companies (id, name, slug, time_zone, status, archived_at, created_by_member_id) values
  (pg_temp.rid(1), 'Refresh Co A', 'pr-co-a', 'America/Toronto', 'active', null, pg_temp.tid(11)),
  (pg_temp.rid(2), 'Refresh Co B', 'pr-co-b', 'America/Toronto', 'active', null, pg_temp.tid(11)),
  (pg_temp.rid(3), 'Refresh Co Gone', 'pr-co-gone', 'America/Toronto', 'archived', pg_catalog.now(),
   pg_temp.tid(11));

create function pg_temp.mk_role(p_n integer, p_company integer, p_status text) returns void
language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at,
    created_by_member_id)
  values (pg_temp.rid(p_n), pg_temp.rid(p_company), 'Role ' || p_n::text, p_status::app.role_status,
    'America/Toronto', pg_catalog.now(),
    case when p_status = 'archived' then pg_catalog.now() end, pg_temp.tid(11));
end
$function$;
-- RA and RB are active at the Companies A and B, RC is archived at B and RD is active at an archived Company.
select pg_temp.mk_role(11, 1, 'active');
select pg_temp.mk_role(12, 2, 'active');
select pg_temp.mk_role(13, 2, 'archived');
select pg_temp.mk_role(14, 3, 'active');

insert into app.market_companies (id, exa_company_id, name, domain, crust_company_id,
  crust_match_confidence, entry_reason) values
  (pg_temp.tid(9001), 'exa-pr-m', 'Mover Target', 'mover-target.example.test', '111', 0.9, 'role_target'),
  (pg_temp.tid(9002), 'exa-pr-n', 'Mover Origin', 'mover-origin.example.test', '222', 0.9, 'role_target');
insert into app.market_company_identifiers (market_company_id, kind, value, source) values
  (pg_temp.tid(9001), 'exa_id', 'exa-pr-m', 'market_row'),
  (pg_temp.tid(9001), 'crust_id', '111', 'market_row'),
  (pg_temp.tid(9001), 'domain', 'mover-target.example.test', 'market_row'),
  (pg_temp.tid(9002), 'exa_id', 'exa-pr-n', 'market_row'),
  (pg_temp.tid(9002), 'crust_id', '222', 'market_row'),
  (pg_temp.tid(9002), 'domain', 'mover-origin.example.test', 'market_row')
on conflict (kind, value) do nothing;

create temporary table pr_conn (id uuid not null) on commit drop;
insert into pr_conn (id) select private.ensure_global_provider_connection_id('crust');
grant select on pr_conn to public;
set local role provena_migrator;

-- A person with a current snapshot of the given provider and age and, when asked, a LinkedIn URL.
create function pg_temp.mkp(p_n integer, p_provider text, p_schema integer, p_profile jsonb,
  p_days numeric, p_url text) returns void language plpgsql as $function$
begin
  insert into app.people (id, full_name) values (pg_temp.tid(p_n), 'Person ' || p_n::text);
  insert into app.person_profile_snapshots (id, person_id, provider_connection_id, external_profile_id,
    profile_schema_version, provider, full_name, profile_json, content_checksum, observed_at)
  values (pg_temp.tid(1000 + p_n), pg_temp.tid(p_n),
    case when p_provider = 'crust' then (select conn_row.id from pr_conn as conn_row) end,
    case when p_provider = 'crust' then 'pid-' || p_n::text end,
    p_schema, p_provider, 'Person ' || p_n::text, p_profile, pg_temp.sha(p_n),
    pg_catalog.transaction_timestamp() - p_days * interval '1 day');
  update app.people set current_profile_snapshot_id = pg_temp.tid(1000 + p_n)
  where id = pg_temp.tid(p_n);
  if p_url is not null then
    insert into app.person_identifiers (person_id, kind, provider_connection_id, raw_value,
      normalized_value, is_primary, first_seen_at, last_seen_at)
    values (pg_temp.tid(p_n), 'linkedin_url', null, p_url, p_url, true,
      pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp());
  end if;
end
$function$;
-- A Crustdata person at an employer 130 days old, with a URL made from the number.
create function pg_temp.mkc(p_n integer, p_days numeric default 130, p_employer text default 'Mover Origin',
  p_company integer default 222) returns void language sql as $function$
  select pg_temp.mkp(p_n, 'crust', 4, pg_temp.profile('Person ' || p_n::text, p_employer, p_company, '2022-03'),
    p_days, 'https://www.linkedin.com/in/pr-person-' || p_n::text)
$function$;
-- An Exa schema 5 profile whose crawl date is p_crawl_days old, stored p_days ago.
create function pg_temp.mke(p_n integer, p_days numeric, p_crawl_days numeric) returns void language sql
as $function$
  select pg_temp.mkp(p_n, 'exa', 5, pg_catalog.jsonb_build_object('schemaVersion', 5,
    'fullName', 'Person ' || p_n::text, 'observedAt', pg_catalog.to_char(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp() - p_crawl_days * interval '1 day'),
      'YYYY-MM-DD"T"HH24:MI:SS".000Z"'),
    'currentEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'providerCompanyId', 'exa-company-1', 'employerName', 'Mover Origin', 'title', 'Engineer',
      'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2022-03'),
      'endDate', null)),
    'pastEmployment', '[]'::jsonb), p_days, 'https://www.linkedin.com/in/pr-person-' || p_n::text)
$function$;
-- A candidacy that reached cpl_approved, with the state events a real one has.
create function pg_temp.approve(p_n integer, p_person integer, p_role integer, p_company integer)
returns void language plpgsql as $function$
declare
  candidacy_id uuid := pg_temp.tid(2000 + p_n);
begin
  insert into app.candidacies (id, role_id, person_id, current_pipeline_state, current_state_event_id,
    surfaced_at)
  values (candidacy_id, pg_temp.rid(p_role), pg_temp.tid(p_person), 'cpl_approved',
    pg_temp.tid(2200 + p_n), pg_catalog.transaction_timestamp() - interval '2 days');
  insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id, company_id,
    from_state, to_state, actor_kind, source_type, reason, occurred_at)
  values
    (pg_temp.tid(2100 + p_n), candidacy_id, 1, pg_temp.rid(p_role), pg_temp.rid(p_company), null,
     'surfaced', 'system', 'pgtap-371', null, pg_catalog.transaction_timestamp() - interval '2 days'),
    (pg_temp.tid(2200 + p_n), candidacy_id, 2, pg_temp.rid(p_role), pg_temp.rid(p_company), 'surfaced',
     'cpl_approved', 'system', 'pgtap-371', null, pg_catalog.transaction_timestamp() - interval '1 day');
end
$function$;
-- A settled request of another time, with the reservation a paid attempt holds in the ledger (given back, so
-- the day's spend is untouched). Not sent has none.
create function pg_temp.done(p_person integer, p_status text, p_outcome text, p_code text,
  p_checked_days numeric, p_key text) returns uuid language plpgsql as $function$
declare
  refresh_id uuid := pg_catalog.gen_random_uuid();
  reservation uuid;
  checked timestamptz := pg_catalog.transaction_timestamp() - p_checked_days * interval '1 day';
  paid boolean := p_status <> 'not_sent';
begin
  if paid then
    select reserve_row.reservation_id into reservation
    from private.reserve_talent_intelligence_spend('pr371-' || p_key, 'profile_refresh', 1000) as reserve_row;
    perform private.settle_talent_intelligence_spend(reservation, 'not_sent', 0, false);
  end if;
  insert into app.person_profile_refreshes
  select (pg_catalog.jsonb_populate_record(null::app.person_profile_refreshes, pg_catalog.jsonb_build_object(
    'id', refresh_id, 'person_id', pg_temp.tid(p_person), 'requested_for', 'member',
    'requested_by_member_id', pg_temp.tid(11), 'idempotency_key', 'fx:' || p_key,
    'correlation_id', pg_temp.tid(9), 'status', p_status, 'outcome', p_outcome, 'result_code', p_code,
    'attempts', case when paid then 1 else 0 end,
    'provider_connection_id', case when paid then (select conn_row.id from pr_conn as conn_row) end,
    'reservation_id', reservation, 'reserved_micro_usd', case when paid then 600000 end,
    'credit_price_micro_usd', case when paid then 300000 end,
    'credits_used_milli', case when paid then 1000 end,
    'cost_micro_usd', case when paid then 300000 end, 'cost_reported', case when paid then true end,
    'requested_at', checked - interval '1 hour',
    'dispatched_at', case when paid then checked end,
    'dispatched_on', case when paid then pg_catalog.date(pg_catalog.timezone('UTC', checked)) end,
    'checked_at', checked, 'updated_at', checked, 'lock_version', 0))).*;
  return refresh_id;
end
$function$;
grant execute on function pg_temp.mkp(integer, text, integer, jsonb, numeric, text),
  pg_temp.mkc(integer, numeric, text, integer), pg_temp.mke(integer, numeric, numeric),
  pg_temp.approve(integer, integer, integer, integer),
  pg_temp.done(integer, text, text, text, numeric, text) to public;

-- A request through the Member door, as json.
create function pg_temp.rq(p_person integer, p_role integer, p_key text) returns jsonb language sql
as $function$
  select pg_temp.jj(pg_catalog.format(
    'select * from private.request_person_profile_refresh(%L, %L, %L, %L, %L, %L)',
    pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(p_person), pg_temp.rid(p_role), p_key, pg_temp.tid(9)))
$function$;
create function pg_temp.rid_of(p_answer jsonb) returns uuid language sql as $function$
  select (p_answer -> 'refresh_json' ->> 'refreshId')::uuid
$function$;
-- The outcome and the reason of an answer as one text.
create function pg_temp.said(p_answer jsonb) returns text language sql as $function$
  select (p_answer ->> 'outcome') || ':' || coalesce(p_answer ->> 'reason', '-')
$function$;
-- The row of a request, as the columns a story needs in one text.
create function pg_temp.row_of(p_id uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select status || '/' || coalesce(outcome, '-') || '/'
    || coalesce(result_code, '-') || '/' || attempts || '/' || (reservation_id is not null)::text
    from app.person_profile_refreshes where id = %L$q$, p_id))
$function$;
grant execute on function pg_temp.rq(integer, integer, text), pg_temp.rid_of(jsonb), pg_temp.said(jsonb),
  pg_temp.row_of(uuid) to public;

-- ---------------------------------------------------------------------------
-- The five settings and their limits
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal || ':' || limit_row.setting_key || ':'
    || limit_row.minimum || ':' || limit_row.maximum, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 37 and 41$q$),
  '37:profile_refresh_stale_after_days:30:730,38:profile_refresh_min_interval_days:7:365,'
  || '39:profile_refresh_not_found_retry_days:30:365,40:profile_refresh_reserve_micro_usd:100000:5000000,'
  || '41:profile_refresh_daily_limit_micro_usd:0:500000000',
  'the five limits are rows 37 to 41, each equal to its column''s limit');
select is(pg_temp.n($q$select pg_catalog.count(*) from private.talent_intelligence_policy_limits()
  as limit_row where limit_row.ordinal <= 41$q$), 41, 'forty-one settings can be changed');
select is(pg_temp.q($q$select private.talent_intelligence_policy_settings(policy_row)::pg_catalog.jsonb
    ->> 'profile_refresh_stale_after_days'
    || ':' || (private.talent_intelligence_policy_settings(policy_row)::pg_catalog.jsonb
      ->> 'profile_refresh_min_interval_days')
    || ':' || (private.talent_intelligence_policy_settings(policy_row)::pg_catalog.jsonb
      ->> 'profile_refresh_not_found_retry_days')
    || ':' || (private.talent_intelligence_policy_settings(policy_row)::pg_catalog.jsonb
      ->> 'profile_refresh_reserve_micro_usd')
    || ':' || (private.talent_intelligence_policy_settings(policy_row)::pg_catalog.jsonb
      ->> 'profile_refresh_daily_limit_micro_usd')
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1$q$),
  '120:30:90:600000:10000000', 'version 1 reads 120, 30 and 90 days, a $0.60 reserve and a $10 daily share');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.talent_intelligence_policy_versions (version_number, origin, %I)
        values (%s, 'migration', %s)$q$, attempt.column_name, 900 + attempt.position, attempt.value)),
    ',' order by attempt.position)
  from (values
    (1, 'a_0', 'profile_refresh_stale_after_days', '0'),
    (2, 'a_1', 'profile_refresh_stale_after_days', '1'),
    (3, 'a_3650', 'profile_refresh_stale_after_days', '3650'),
    (4, 'a_3651', 'profile_refresh_stale_after_days', '3651'),
    (5, 'b_0', 'profile_refresh_min_interval_days', '0'),
    (6, 'b_3651', 'profile_refresh_min_interval_days', '3651'),
    (7, 'c_0', 'profile_refresh_not_found_retry_days', '0'),
    (8, 'c_3651', 'profile_refresh_not_found_retry_days', '3651'),
    (9, 'd_0', 'profile_refresh_reserve_micro_usd', '0'),
    (10, 'd_10000001', 'profile_refresh_reserve_micro_usd', '10000001'),
    (11, 'e_0', 'profile_refresh_daily_limit_micro_usd', '0'),
    (12, 'e_neg', 'profile_refresh_daily_limit_micro_usd', '-1'),
    (13, 'e_1e9', 'profile_refresh_daily_limit_micro_usd', '1000000000'),
    (14, 'e_over', 'profile_refresh_daily_limit_micro_usd', '1000000001')
  ) as attempt (position, label, column_name, value)),
  'a_0=talent_intelligence_policy_versions_refresh_stale_days_check,a_1=ok,a_3650=ok,'
  || 'a_3651=talent_intelligence_policy_versions_refresh_stale_days_check,'
  || 'b_0=talent_intelligence_policy_versions_refresh_interval_check,'
  || 'b_3651=talent_intelligence_policy_versions_refresh_interval_check,'
  || 'c_0=talent_intelligence_policy_versions_refresh_notfound_check,'
  || 'c_3651=talent_intelligence_policy_versions_refresh_notfound_check,'
  || 'd_0=talent_intelligence_policy_versions_refresh_reserve_check,'
  || 'd_10000001=talent_intelligence_policy_versions_refresh_reserve_check,e_0=ok,'
  || 'e_neg=talent_intelligence_policy_versions_refresh_daily_limit_check,e_1e9=ok,'
  || 'e_over=talent_intelligence_policy_versions_refresh_daily_limit_check',
  'each column is checked at both of its edges, wider than the Member''s limits');

-- ---------------------------------------------------------------------------
-- The tables: closed to every runtime, and every check
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.person_profile_refreshes'::pg_catalog.regclass,
      'app.person_moves'::pg_catalog.regclass,
      'app.person_profile_refresh_queue_cursor'::pg_catalog.regclass) and class_row.relrowsecurity), 3,
  'row-level security is enabled on all three tables');
select is((select pg_catalog.string_agg(policy_row.tablename || ':' || policy_row.policyname || ':'
    || policy_row.cmd, ',' order by policy_row.tablename)
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app' and policy_row.tablename in ('person_profile_refreshes', 'person_moves',
    'person_profile_refresh_queue_cursor')),
  'person_moves:backup_select:SELECT,person_profile_refresh_queue_cursor:backup_select:SELECT,'
  || 'person_profile_refreshes:backup_select:SELECT',
  'only the backup read policy exists on each');
select is((select pg_catalog.count(*)::integer
  from (values ('app.person_profile_refreshes'), ('app.person_moves'),
    ('app.person_profile_refresh_queue_cursor')) as table_row (name)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, table_row.name,
    'SELECT,INSERT,UPDATE,DELETE')), 0,
  'no runtime and not the dataset reader holds a table privilege');
select is((select pg_catalog.count(*)::integer
  from (values ('app.person_profile_refreshes'), ('app.person_moves'),
    ('app.person_profile_refresh_queue_cursor')) as table_row (name)
  where pg_catalog.has_table_privilege('provena_backup', table_row.name, 'SELECT')
    and not pg_catalog.has_table_privilege('provena_backup', table_row.name, 'INSERT,UPDATE,DELETE')), 3,
  'the backup role can read all three and write none');
select is((select pg_catalog.string_agg(index_row.indexname || '=' || (index_row.indexdef like 'CREATE UNIQUE%')::text,
    ',' order by index_row.indexname)
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'person_profile_refreshes'
    and index_row.indexname like 'person_profile_refreshes\_%' and index_row.indexname <> 'person_profile_refreshes_pkey'
    and index_row.indexname <> 'person_profile_refreshes_idempotency_key_key'),
  'person_profile_refreshes_claim_idx=false,person_profile_refreshes_dispatching_idx=false,'
  || 'person_profile_refreshes_due_idx=false,'
  || 'person_profile_refreshes_one_dispatch_a_day_key=true,person_profile_refreshes_one_open_key=true,'
  || 'person_profile_refreshes_person_idx=false',
  'the two fences are unique indexes and the others are plain');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname)
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'person_profile_refreshes'
    and index_row.indexdef like '%WHERE%'),
  'person_profile_refreshes_claim_idx,person_profile_refreshes_dispatching_idx,'
  || 'person_profile_refreshes_due_idx,person_profile_refreshes_one_dispatch_a_day_key,'
  || 'person_profile_refreshes_one_open_key',
  'five of them are partial');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.contype = 'f' and constraint_row.conrelid in (
      'app.person_profile_refreshes'::pg_catalog.regclass, 'app.person_moves'::pg_catalog.regclass)
    and constraint_row.confdeltype <> 'r'), 0,
  'every foreign key of both tables restricts a delete, so a person, Role, snapshot or company with a refresh is never removed from under it');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.contype = 'f' and constraint_row.conrelid in (
      'app.person_profile_refreshes'::pg_catalog.regclass, 'app.person_moves'::pg_catalog.regclass)), 11,
  'and there are eleven of them');
select is(pg_temp.n($q$select pg_catalog.count(*) from app.person_profile_refresh_queue_cursor
  where singleton and after_candidacy_id is null and window_size = 2000$q$), 1,
  'the queue cursor holds its one row, at the start, with a window of two thousand');
select is(pg_temp.trap('insert into app.person_profile_refresh_queue_cursor (singleton) values (false)'),
  'person_profile_refresh_queue_cursor_one_row_check', 'a second cursor row is refused');
select is(pg_temp.trap('update app.person_profile_refresh_queue_cursor set window_size = 0'),
  'person_profile_refresh_queue_cursor_window_check', 'a window of none is refused');
select is(pg_temp.trap('update app.person_profile_refresh_queue_cursor set window_size = 10001'),
  'person_profile_refresh_queue_cursor_window_check', 'and one over ten thousand');

-- A valid pending request of a Member for the person 90, with any column replaced.
create function pg_temp.ins(p_over jsonb default '{}'::jsonb) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.person_profile_refreshes
    select (pg_catalog.jsonb_populate_record(null::app.person_profile_refreshes, %L::jsonb)).*$q$,
    pg_catalog.jsonb_build_object(
      'id', pg_temp.tid(8000), 'person_id', pg_temp.tid(90), 'requested_for', 'member',
      'requested_by_member_id', pg_temp.tid(11), 'idempotency_key', 'trap', 'correlation_id', pg_temp.tid(9),
      'status', 'pending', 'attempts', 0, 'requested_at', pg_catalog.transaction_timestamp(),
      'updated_at', pg_catalog.transaction_timestamp(), 'lock_version', 0) || p_over)
$function$;
create function pg_temp.settled(p_status text, p_over jsonb default '{}'::jsonb) returns text language sql
as $function$
  select pg_temp.ins(pg_catalog.jsonb_build_object('status', p_status,
    'checked_at', pg_catalog.transaction_timestamp(), 'reservation_id', pg_temp.tid(8100),
    'dispatched_at', pg_catalog.transaction_timestamp(),
    'dispatched_on', pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())),
    'cost_micro_usd', 1, 'cost_reported', false) || p_over)
$function$;
grant execute on function pg_temp.ins(jsonb), pg_temp.settled(text, jsonb) to public;

select pg_temp.mkc(90);
select pg_temp.mkc(91);
select pg_temp.mkc(92);
select pg_temp.mkc(93);

select is(pg_temp.trap(pg_temp.ins()), 'ok', 'a well-formed pending request is accepted');
select is(pg_temp.trap(pg_temp.ins('{"requested_by_member_id": null}')),
  'person_profile_refreshes_requester_check', 'a Member request must name the Member');
select is(pg_temp.trap(pg_temp.ins(pg_catalog.jsonb_build_object('requested_for', 'ready_pool',
    'requested_by_member_id', pg_temp.tid(11), 'role_id', pg_temp.rid(11)))),
  'person_profile_refreshes_requester_check', 'a Ready pool request must not name a Member');
select is(pg_temp.trap(pg_temp.ins('{"requested_for": "pool_match", "requested_by_member_id": null}')),
  'person_profile_refreshes_role_scope_check', 'a pool match request must name the Role');
select is(pg_temp.trap(pg_temp.ins('{"idempotency_key": ""}')), 'person_profile_refreshes_key_check',
  'an empty key is refused');
select is(pg_temp.trap(pg_temp.ins('{"requested_for": "elsewhere"}')),
  'person_profile_refreshes_requested_for_check', 'an unknown origin is refused');
select is(pg_temp.trap(pg_temp.ins('{"outcome": "bogus"}')), 'person_profile_refreshes_outcome_check',
  'an unknown outcome is refused');
select is(pg_temp.trap(pg_temp.ins('{"result_code": "bogus"}')), 'person_profile_refreshes_result_code_check',
  'an unknown result code is refused');
select is(pg_temp.trap(pg_temp.ins('{"attempts": 4}')), 'person_profile_refreshes_attempts_check',
  'a fourth attempt is refused');
select is(pg_temp.trap(pg_temp.ins('{"outcome": "changed"}')), 'person_profile_refreshes_state_check',
  'a pending request holds no outcome');
select is(pg_temp.trap(pg_temp.ins(pg_catalog.jsonb_build_object('reservation_id', pg_temp.tid(8100)))),
  'person_profile_refreshes_state_check', 'a pending request holds no reservation');
select is(pg_temp.trap(pg_temp.ins('{"status": "dispatching"}')), 'person_profile_refreshes_state_check',
  'a dispatching row needs its reservation, connection, reserve, price and dispatch time');
select is(pg_temp.trap(pg_temp.settled('completed')), 'person_profile_refreshes_state_check',
  'a completed row needs its outcome');
select is(pg_temp.trap(pg_temp.settled('completed', '{"outcome": "changed", "result_code": "merged"}')),
  'person_profile_refreshes_state_check', 'a completed row holds a result code only for a redacted not found');
select is(pg_temp.trap(pg_temp.settled('completed', '{"outcome": "not_found", "result_code": "provider_redacted"}')),
  'person_profile_refreshes_reservation_fkey', 'a completed redacted not found passes every check and meets the ledger');
select is(pg_temp.trap(pg_temp.settled('failed', '{"outcome": "changed"}')),
  'person_profile_refreshes_state_check', 'a failed row holds no outcome and needs a result code');
select is(pg_temp.trap(pg_temp.settled('interrupted', '{"result_code": "lookup_interrupted"}')),
  'person_profile_refreshes_reservation_fkey', 'an interrupted row passes the checks and meets the ledger');
select is(pg_temp.trap(pg_temp.ins('{"status": "not_sent", "checked_at": "2026-12-01T00:00:00Z"}')),
  'person_profile_refreshes_state_check', 'a not sent row needs a result code');
select is(pg_temp.trap(pg_temp.ins(pg_catalog.jsonb_build_object('status', 'not_sent', 'result_code', 'expired',
    'checked_at', pg_catalog.transaction_timestamp(), 'reservation_id', pg_temp.tid(8100)))),
  'person_profile_refreshes_state_check', 'a not sent row holds no reservation');
select is(pg_temp.trap(pg_temp.ins('{"cost_micro_usd": 5, "cost_reported": false}')),
  'person_profile_refreshes_cost_state_check', 'a cost is set only on a settled attempt');
select is(pg_temp.trap(pg_temp.ins('{"credits_used_milli": 5}')), 'person_profile_refreshes_cost_state_check',
  'credits are set only when the cost was reported');
select is(pg_temp.trap(pg_temp.settled('completed', '{"outcome": "changed", "cost_reported": true}')),
  'person_profile_refreshes_cost_state_check', 'a reported cost carries its credits');
select is(pg_temp.trap(pg_temp.ins(pg_catalog.jsonb_build_object('result_snapshot_id', pg_temp.tid(1090)))),
  'person_profile_refreshes_result_snapshot_state_check', 'only a stored answer names a result snapshot');
select is(pg_temp.trap(pg_temp.ins('{"dispatched_on": "2026-01-01"}')),
  'person_profile_refreshes_dispatched_on_check', 'a dispatch day needs a dispatch time of that UTC day');
select is(pg_temp.trap(pg_temp.settled('failed', '{"result_code": "provider_failed", "dispatched_on": "2026-01-01"}')),
  'person_profile_refreshes_dispatched_on_check', 'and the day must be the day of the time');
select is(pg_temp.trap(pg_temp.ins('{"reserved_micro_usd": 0}')), 'person_profile_refreshes_reserve_check',
  'a reserve of zero is refused');
select is(pg_temp.trap(pg_temp.ins('{"credit_price_micro_usd": 10000001}')),
  'person_profile_refreshes_price_check', 'a price above ten dollars is refused');
select is(pg_temp.trap(pg_temp.ins('{"lock_version": -1}')), 'person_profile_refreshes_lock_version_check',
  'a negative version is refused');
select is(pg_temp.trap(pg_temp.ins('{"person_id": "00000000-0000-4000-8000-0000037199ff"}')),
  'person_profile_refreshes_person_fkey', 'a person that does not exist is refused');
select is(pg_temp.trap(pg_temp.ins(pg_catalog.jsonb_build_object('requested_by_member_id', pg_temp.tid(99)))),
  'person_profile_refreshes_member_fkey', 'a Member that does not exist is refused');

-- The two fences.
select pg_temp.x(pg_temp.ins('{"id": "00000000-0000-4000-8000-000003718001", "idempotency_key": "open-1", "person_id": "00000000-0000-4000-8000-000003710091"}'));
select is(pg_temp.trap(pg_temp.ins('{"id": "00000000-0000-4000-8000-000003718002", "idempotency_key": "open-2", "person_id": "00000000-0000-4000-8000-000003710091"}')),
  'person_profile_refreshes_one_open_key', 'a second pending request for one person is refused');
select is(pg_temp.trap(pg_temp.ins('{"id": "00000000-0000-4000-8000-000003718001", "idempotency_key": "open-3"}')),
  'person_profile_refreshes_pkey', 'a repeated id is refused');
select is(pg_temp.trap(pg_temp.ins('{"idempotency_key": "open-1", "person_id": "00000000-0000-4000-8000-000003710092"}')),
  'person_profile_refreshes_idempotency_key_key', 'a repeated key is refused for all time');
select pg_temp.close_open();
select is(pg_temp.trap(pg_temp.ins('{"id": "00000000-0000-4000-8000-000003718003", "idempotency_key": "open-4", "person_id": "00000000-0000-4000-8000-000003710091"}')),
  'ok', 'a closed request no longer holds the person');
select pg_temp.done(92, 'failed', null, 'provider_failed', 0, 'fence-a');
select is(pg_temp.trap(pg_temp.settled('failed', pg_catalog.jsonb_build_object('result_code', 'provider_failed',
    'person_id', pg_temp.tid(92), 'idempotency_key', 'fence-b'))),
  'person_profile_refreshes_one_dispatch_a_day_key', 'a second paid attempt for a person in one UTC day is refused');
select pg_temp.done(92, 'failed', null, 'provider_failed', 1.5, 'fence-c');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*) from app.person_profile_refreshes
  where person_id = %L$q$, pg_temp.tid(92))), 2, 'a paid attempt on another day is allowed');

-- The move table.
select pg_temp.done(93, 'completed', 'moved', null, 3, 'move-base');
create function pg_temp.mv(p_over jsonb default '{}'::jsonb) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.person_moves
    select (pg_catalog.jsonb_populate_record(null::app.person_moves, %L::jsonb)).*$q$,
    pg_catalog.jsonb_build_object(
      'id', pg_temp.tid(8200), 'person_id', pg_temp.tid(93),
      'refresh_id', (select refresh_row.id from app.person_profile_refreshes as refresh_row
        where refresh_row.idempotency_key = 'fx:move-base'),
      'from_name', 'Mover Origin', 'to_name', 'Mover Target', 'detected_at', pg_catalog.transaction_timestamp())
      || p_over)
$function$;
grant execute on function pg_temp.mv(jsonb) to public;
select is(pg_temp.trap(pg_temp.mv()), 'ok', 'a well-formed move is accepted');
select is(pg_temp.trap(pg_temp.mv('{"to_name": null}')), 'person_moves_to_check',
  'a move needs the new employer by name or by company');
select is(pg_temp.trap(pg_temp.mv(pg_catalog.jsonb_build_object('to_name', null,
    'to_market_company_id', pg_temp.tid(9001)))), 'ok', 'a company alone names the new employer');
select is(pg_temp.trap(pg_temp.mv(pg_catalog.jsonb_build_object('from_market_company_id', pg_temp.tid(9001),
    'to_market_company_id', pg_temp.tid(9001)))), 'person_moves_distinct_company_check',
  'both employers cannot be one tracked company');
select is(pg_temp.trap(pg_temp.mv('{"moved_month": "2026-08-15"}')), 'person_moves_month_check',
  'a month is the first day of a month');
select is(pg_temp.trap(pg_temp.mv('{"moved_month": "1899-12-01"}')), 'person_moves_month_check',
  'and not before 1900');
select is(pg_temp.trap(pg_temp.mv('{"moved_month": "2026-08-01"}')), 'ok', 'a first of the month is accepted');
select is(pg_temp.trap(pg_temp.mv('{"from_name": " Mover Origin"}')), 'person_moves_from_name_check',
  'a name with a leading space is refused');
select is(pg_temp.trap(pg_temp.mv('{"to_name": ""}')), 'person_moves_to_name_check', 'an empty name is refused');
select pg_temp.x(pg_temp.mv());
select is(pg_temp.trap(pg_temp.mv('{"id": "00000000-0000-4000-8000-000003718201"}')), 'person_moves_refresh_key',
  'a refresh holds at most one move');
select pg_temp.x($q$delete from app.person_moves$q$);

-- ---------------------------------------------------------------------------
-- The next-eligible rule held equal to the domain's by shared vectors, and the profile's date
-- ---------------------------------------------------------------------------

create temporary table pr_vectors on commit drop as
select $vectors$
{
  "schemaVersion": 1,
  "nextEligibleAt": [
    {
      "name": "nothing holds the person back",
      "freshAt": null,
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": null,
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": null
    },
    {
      "name": "a profile that was never checked waits the interval from its date",
      "freshAt": "2026-01-01T00:00:00.000Z",
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": null,
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-01-31T00:00:00.000Z"
    },
    {
      "name": "a profile dated at noon is eligible at noon thirty days later",
      "freshAt": "2026-03-01T12:00:00.000Z",
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": null,
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-03-31T12:00:00.000Z"
    },
    {
      "name": "a profile dated one minute before midnight is eligible one minute before midnight thirty days later",
      "freshAt": "2026-06-01T23:59:00.000Z",
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": null,
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-07-01T23:59:00.000Z"
    },
    {
      "name": "the interval is whole days across a month end",
      "freshAt": "2026-01-31T00:00:00.000Z",
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": null,
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-03-02T00:00:00.000Z"
    },
    {
      "name": "a failed dispatch later than the profile holds the person for the interval from the dispatch",
      "freshAt": "2026-01-01T00:00:00.000Z",
      "lastFailedDispatchAt": "2026-02-10T08:30:00.000Z",
      "lastNotFoundAt": null,
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-03-12T08:30:00.000Z"
    },
    {
      "name": "a failed dispatch earlier than the profile is overtaken by the profile",
      "freshAt": "2026-03-01T00:00:00.000Z",
      "lastFailedDispatchAt": "2026-01-05T00:00:00.000Z",
      "lastNotFoundAt": null,
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-03-31T00:00:00.000Z"
    },
    {
      "name": "a failed dispatch alone",
      "freshAt": null,
      "lastFailedDispatchAt": "2026-04-15T10:00:00.000Z",
      "lastNotFoundAt": null,
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-05-15T10:00:00.000Z"
    },
    {
      "name": "a person not found waits ninety days from the check, not the interval",
      "freshAt": "2026-01-01T00:00:00.000Z",
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": "2026-02-01T00:00:00.000Z",
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-05-02T00:00:00.000Z"
    },
    {
      "name": "a not found with no profile date waits ninety days from the check",
      "freshAt": null,
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": "2026-03-01T00:00:00.000Z",
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-05-30T00:00:00.000Z"
    },
    {
      "name": "a not found older than the profile plus interval is overtaken by it",
      "freshAt": "2026-06-01T00:00:00.000Z",
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": "2026-01-01T00:00:00.000Z",
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-07-01T00:00:00.000Z"
    },
    {
      "name": "a not found newer than the profile governs for ninety days",
      "freshAt": "2026-01-01T00:00:00.000Z",
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": "2026-05-01T06:00:00.000Z",
      "minIntervalDays": 30,
      "notFoundRetryDays": 90,
      "expected": "2026-07-30T06:00:00.000Z"
    },
    {
      "name": "non default settings: a week, and a half year wait",
      "freshAt": "2026-01-01T00:00:00.000Z",
      "lastFailedDispatchAt": "2026-01-03T00:00:00.000Z",
      "lastNotFoundAt": "2026-01-02T00:00:00.000Z",
      "minIntervalDays": 7,
      "notFoundRetryDays": 180,
      "expected": "2026-07-01T00:00:00.000Z"
    },
    {
      "name": "non default settings: a year between checks",
      "freshAt": "2025-02-28T00:00:00.000Z",
      "lastFailedDispatchAt": null,
      "lastNotFoundAt": null,
      "minIntervalDays": 365,
      "notFoundRetryDays": 365,
      "expected": "2026-02-28T00:00:00.000Z"
    }
  ],
  "movedMonth": [
    {
      "name": "the current month",
      "month": "2026-08-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": true
    },
    {
      "name": "the month before",
      "month": "2026-07-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": true
    },
    {
      "name": "the next month",
      "month": "2026-09-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": true
    },
    {
      "name": "two months ahead",
      "month": "2026-10-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "a far future year",
      "month": "2099-01-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "the first month the range holds",
      "month": "1900-01-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": true
    },
    {
      "name": "the month before the range",
      "month": "1899-12-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "a year below the pattern",
      "month": "0999-01-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "a day that is not the first",
      "month": "2026-08-15",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "a month of zero",
      "month": "2026-00-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "a month of thirteen",
      "month": "2026-13-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "a month without its leading zero",
      "month": "2026-8-01",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "text that is not a date",
      "month": "soon",
      "now": "2026-08-15T10:00:00.000Z",
      "valid": false
    },
    {
      "name": "the next month across a year end",
      "month": "2027-01-01",
      "now": "2026-12-31T23:59:59.000Z",
      "valid": true
    },
    {
      "name": "two months across a year end",
      "month": "2027-02-01",
      "now": "2026-12-31T23:59:59.000Z",
      "valid": false
    },
    {
      "name": "a month end in UTC counts as that month",
      "month": "2026-08-01",
      "now": "2026-07-31T23:30:00.000Z",
      "valid": true
    },
    {
      "name": "and the month after it is out of range",
      "month": "2026-09-01",
      "now": "2026-07-31T23:30:00.000Z",
      "valid": false
    },
    {
      "name": "the first instant of a month",
      "month": "2026-09-01",
      "now": "2026-08-01T00:00:00.000Z",
      "valid": true
    }
  ]
}
$vectors$::jsonb as doc;
grant select on pr_vectors to public;

select is(pg_temp.q($q$select (pg_catalog.count(*) = 14
    and pg_catalog.count(*) filter (where private.person_profile_refresh_next_eligible_at(
      (case_row.value ->> 'freshAt')::timestamptz, (case_row.value ->> 'lastFailedDispatchAt')::timestamptz,
      (case_row.value ->> 'lastNotFoundAt')::timestamptz, (case_row.value ->> 'minIntervalDays')::integer,
      (case_row.value ->> 'notFoundRetryDays')::integer)
      is not distinct from (case_row.value ->> 'expected')::timestamptz) = pg_catalog.count(*))::text
  from pr_vectors, pg_catalog.jsonb_array_elements(pr_vectors.doc -> 'nextEligibleAt') as case_row (value)$q$),
  'true', 'every shared vector gives the same next eligible time in SQL as in TypeScript');
select is(pg_temp.q($q$select (pg_catalog.count(*) = 18
    and pg_catalog.count(*) filter (where private.person_profile_refresh_moved_month_is_valid(
      case_row.value ->> 'month', (case_row.value ->> 'now')::timestamptz)
      = (case_row.value ->> 'valid')::boolean) = pg_catalog.count(*))::text
  from pr_vectors, pg_catalog.jsonb_array_elements(pr_vectors.doc -> 'movedMonth') as case_row (value)$q$),
  'true', 'every shared vector accepts the same moved month in SQL as in TypeScript');
select is(pg_temp.q($q$select private.person_profile_refresh_move_is_valid(pg_catalog.jsonb_build_object(
    'fromName', 'A', 'fromProvider', 'crust', 'fromProviderCompanyId', null, 'fromDomain', null,
    'toName', 'B', 'toProviderCompanyId', null, 'toDomain', null,
    'movedMonth', pg_catalog.to_char(pg_catalog.date_trunc('month', pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp())) + interval '1 month', 'YYYY-MM-DD')))::text$q$), 'true',
  'a move whose month is the first of next month is valid now');
select is(pg_temp.q($q$select private.person_profile_refresh_move_is_valid(pg_catalog.jsonb_build_object(
    'fromName', 'A', 'fromProvider', 'crust', 'fromProviderCompanyId', null, 'fromDomain', null,
    'toName', 'B', 'toProviderCompanyId', null, 'toDomain', null,
    'movedMonth', pg_catalog.to_char(pg_catalog.date_trunc('month', pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp())) + interval '2 months', 'YYYY-MM-DD')))::text$q$), 'false',
  'and one a month later is refused');
select is(pg_temp.q($q$select private.person_profile_observed_at('exa', 5,
    '{"observedAt": "2026-03-01T00:00:00.000Z"}'::jsonb, '2026-05-01T00:00:00Z'::timestamptz)::text$q$),
  '2026-03-01 00:00:00+00', 'an Exa profile is as of its crawl date');
select is(pg_temp.q($q$select private.person_profile_observed_at('exa', 5,
    '{"observedAt": "2026-07-01T00:00:00.000Z"}'::jsonb, '2026-05-01T00:00:00Z'::timestamptz)::text$q$),
  '2026-05-01 00:00:00+00', 'a crawl date after the time it was stored is the time it was stored');
select is(pg_temp.q($q$select private.person_profile_observed_at('exa', 5,
    '{"observedAt": "2026-13-45T00:00:00.000Z"}'::jsonb, '2026-05-01T00:00:00Z'::timestamptz)::text$q$),
  '2026-05-01 00:00:00+00', 'a crawl date that is not a date is the time it was stored');
select is(pg_temp.q($q$select pg_catalog.concat_ws('|',
    private.person_profile_observed_at('exa', 5, '{"observedAt": "2026-03-01"}'::jsonb, '2026-05-01T00:00:00Z'::timestamptz),
    private.person_profile_observed_at('exa', 5, '{"observedAt": 5}'::jsonb, '2026-05-01T00:00:00Z'::timestamptz),
    private.person_profile_observed_at('exa', 5, '[]'::jsonb, '2026-05-01T00:00:00Z'::timestamptz),
    private.person_profile_observed_at('crust', 4, '{"observedAt": "2026-03-01T00:00:00.000Z"}'::jsonb,
      '2026-05-01T00:00:00Z'::timestamptz),
    private.person_profile_observed_at('exa', 4, '{"observedAt": "2026-03-01T00:00:00.000Z"}'::jsonb,
      '2026-05-01T00:00:00Z'::timestamptz))$q$),
  '2026-05-01 00:00:00+00|2026-05-01 00:00:00+00|2026-05-01 00:00:00+00|2026-05-01 00:00:00+00|2026-05-01 00:00:00+00',
  'a crawl date of another shape, another type, another provider or schema is ignored');

-- ---------------------------------------------------------------------------
-- The people of the request stories: 1 Crustdata, 2 Exa with an old crawl, 3 an import, 4 no URL,
-- 5 merged, 6 suppressed by Company A
-- ---------------------------------------------------------------------------

select pg_temp.mkc(1);
select pg_temp.mke(2, 10, 200);
select pg_temp.mkp(3, 'import', 1, '{"schemaVersion": 1, "fullName": "Person 3"}'::jsonb, 10,
  'https://www.linkedin.com/in/pr-person-3');
select pg_temp.mkp(4, 'crust', 4, pg_temp.profile('Person 4', 'Mover Origin', 222, '2022-03'), 130, null);
select pg_temp.mkc(5);
select pg_temp.mkc(6, 140);
select pg_temp.x(pg_catalog.format($q$update app.people set merged_into_person_id = %L where id = %L$q$,
  pg_temp.tid(1), pg_temp.tid(5)));
select pg_temp.x(pg_catalog.format($q$insert into app.company_suppressions (id, company_id, person_id, reason,
    source_type, is_active, created_by_actor_kind, created_by_member_id)
  values (%L, %L, %L, 'client_dnc', 'cpl_manual', true, 'member', %L)$q$,
  pg_temp.tid(3001), pg_temp.rid(1), pg_temp.tid(6), pg_temp.tid(11)));

select is(pg_temp.q(pg_catalog.format($q$select (private.person_profile_fresh_at(%L)
    between pg_catalog.transaction_timestamp() - interval '200 days 1 minute'
      and pg_catalog.transaction_timestamp() - interval '199 days 23 hours')::text$q$, pg_temp.tid(2))),
  'true', 'the Exa person is as old as the crawl, not the day it was stored');
select is(pg_temp.q(pg_catalog.format($q$select (private.person_profile_fresh_at(%L)
    between pg_catalog.transaction_timestamp() - interval '130 days 1 minute'
      and pg_catalog.transaction_timestamp() - interval '129 days 23 hours')::text$q$, pg_temp.tid(1))),
  'true', 'a Crustdata person is as old as the snapshot');
select is(pg_temp.q(pg_catalog.format($q$select coalesce(private.person_profile_fresh_at(%L)::text, 'none')
    from (select 1) as one$q$, '00000000-0000-4000-8000-0000037100fe')), 'none',
  'a person that does not exist has no date');

-- ---------------------------------------------------------------------------
-- The Member door
-- ---------------------------------------------------------------------------

select is(pg_temp.said(pg_temp.jj(pg_catalog.format(
  'select * from private.request_person_profile_refresh(%L, %L, %L, null, %L, %L)',
  pg_temp.tid(11), pg_temp.tid(2), pg_temp.tid(1), 'k-wrong', pg_temp.tid(9)))), 'actor_forbidden:-',
  'a Member id with another Member''s auth user is refused');
select is(pg_temp.said(pg_temp.jj(pg_catalog.format(
  'select * from private.request_person_profile_refresh(%L, %L, %L, null, %L, %L)',
  pg_temp.tid(12), pg_temp.tid(2), pg_temp.tid(1), 'k-revoked', pg_temp.tid(9)))), 'actor_forbidden:-',
  'a revoked Member is refused');
select is(pg_temp.said(pg_temp.jj(pg_catalog.format(
  'select * from private.request_person_profile_refresh(%L, %L, null, null, %L, %L)',
  pg_temp.tid(12), pg_temp.tid(2), 'k-order', pg_temp.tid(9)))), 'actor_forbidden:-',
  'the actor is checked before the shape');
select is(pg_temp.said(pg_temp.jj(pg_catalog.format(
  'select * from private.request_person_profile_refresh(%L, %L, null, null, %L, %L)',
  pg_temp.tid(11), pg_temp.tid(1), 'k-shape', pg_temp.tid(9)))), 'invalid_request:-', 'no person is refused');
select is(pg_temp.said(pg_temp.jj(pg_catalog.format(
  'select * from private.request_person_profile_refresh(%L, %L, %L, null, %L, null)',
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(1), 'k-shape'))), 'invalid_request:-',
  'no correlation id is refused');
select is(pg_temp.said(pg_temp.jj(pg_catalog.format(
  'select * from private.request_person_profile_refresh(%L, %L, %L, null, null, %L)',
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(1), pg_temp.tid(9)))), 'invalid_request:-', 'no key is refused');
select is(pg_temp.said(pg_temp.rq(1, null, '')), 'invalid_request:-', 'an empty key is refused');
select is(pg_temp.said(pg_temp.rq(1, null, pg_catalog.repeat('k', 129))), 'invalid_request:-',
  'a key of 129 characters is refused');
select is(pg_temp.n($q$select pg_catalog.count(*) from app.person_profile_refreshes
  where idempotency_key like 'member:%'$q$), 0, 'nothing was written by a refusal');

select is(pg_temp.said(pg_temp.rq(1, null, 'k-1')), 'requested:-', 'a Member''s request for a refreshable person is made');
select is(pg_temp.n($q$select pg_catalog.count(*) from app.person_profile_refreshes
  where idempotency_key = 'member:00000000-0000-4000-8000-000003710011:k-1'$q$), 1,
  'one row was written, its key namespaced by the Member, and the replay wrote none');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.status || '/' || refresh_row.requested_for || '/'
    || (refresh_row.role_id is null)::text || '/' || (refresh_row.requested_by_member_id = %L)::text
    || '/' || refresh_row.attempts from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = %L$q$, pg_temp.tid(11), pg_temp.tid(1))), 'pending/member/true/true/0',
  'it is pending, from a Member, with no Role and no attempt');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || (select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
      from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_row (key))
    || ':' || (event_row.payload_json ->> 'recordId' = refresh_row.id::text)::text
    || ':' || event_row.aggregate_type || ':' || event_row.event_type || ':' || event_row.payload_schema_version
    || ':' || (event_row.idempotency_key = 'person-profile-refresh.requested.v1:' || refresh_row.id::text)::text
  from app.outbox_events as event_row
  join app.person_profile_refreshes as refresh_row on refresh_row.id = event_row.aggregate_id
  where refresh_row.person_id = %L group by event_row.id, refresh_row.id$q$, pg_temp.tid(1))),
  '1:candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion:true:'
  || 'person_profile_refresh:provena/person-profile-refresh.requested.v1:1:true',
  'one event with exactly the envelope keys, naming the refresh and nothing else');
select is(pg_temp.q(pg_catalog.format($q$select (event_row.payload_json ->> 'companyId') is null
    and (event_row.payload_json ->> 'roleId') is null and (event_row.payload_json ->> 'candidacyId') is null
    and (event_row.payload_json ->> 'causationId') is null
  from app.outbox_events as event_row join app.person_profile_refreshes as refresh_row
    on refresh_row.id = event_row.aggregate_id where refresh_row.person_id = %L$q$, pg_temp.tid(1))),
  'true', 'the envelope names no company, Role, candidacy or person');
select is(pg_temp.rid_of(pg_temp.rq(1, null, 'k-1')) = pg_temp.rid_of(pg_temp.rq(1, null, 'k-1')), true,
  'the same key is the same request');
select is(pg_temp.said(pg_temp.rq(1, 11, 'k-1')), 'idempotency_conflict:-',
  'the same key for another Role is refused');
select is(pg_temp.said(pg_temp.rq(1, null, 'k-2')), 'already_requested:-', 'another key meets the open request');
select is(pg_temp.rid_of(pg_temp.rq(1, null, 'k-2')) = pg_temp.rid_of(pg_temp.rq(1, null, 'k-1')), true,
  'and names it');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.outbox_events
  where aggregate_type = 'person_profile_refresh' and aggregate_id in (select id from app.person_profile_refreshes
    where person_id = %L)$q$, pg_temp.tid(1))), '1', 'a refused or repeated request wrote no second event');
select is(pg_temp.said(pg_temp.rq(3, null, 'k-3')), 'not_refreshable:unsupported_source',
  'an imported profile cannot be refreshed');
select is(pg_temp.said(pg_temp.rq(4, null, 'k-4')), 'not_refreshable:no_linkedin_url',
  'a person with no LinkedIn URL cannot be refreshed');
select is(pg_temp.said(pg_temp.rq(5, null, 'k-5')), 'not_refreshable:merged', 'a merged person cannot be refreshed');
select is(pg_temp.rq(3, null, 'k-3') -> 'refresh_json', 'null'::jsonb, 'a refusal names no request');
select is(pg_temp.said(pg_temp.rq(6, 11, 'k-6a')), 'suppressed:-',
  'a Role whose client suppresses the person is refused');
select is(pg_temp.said(pg_temp.rq(6, 12, 'k-6b')), 'requested:-', 'the same person is requested for another client''s Role');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.role_id = %L from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = %L$q$, pg_temp.rid(12), pg_temp.tid(6))), 'true', 'and the request names that Role');
select is(pg_temp.said(pg_temp.rq(1, 13, 'k-7a')), 'role_not_found:-', 'an archived Role is refused');
select is(pg_temp.said(pg_temp.rq(1, 14, 'k-7b')), 'role_not_found:-', 'a Role of an archived Company is refused');
select is(pg_temp.said(pg_temp.rq(1, 77, 'k-7c')), 'role_not_found:-', 'a Role that does not exist is refused');
select is(pg_temp.said(pg_temp.rq(77, null, 'k-8')), 'person_not_found:-', 'a person that does not exist is refused');
select is(pg_temp.n($q$select pg_catalog.count(*) from app.person_profile_refreshes
  where idempotency_key like 'member:%'$q$), 2, 'only the two accepted requests are rows');

-- ---------------------------------------------------------------------------
-- The rate limit
-- ---------------------------------------------------------------------------

select pg_temp.close_open();
select pg_temp.mkc(10);
select pg_temp.done(10, 'completed', 'unchanged', null, 29, 'rl10');
select is(pg_temp.said(pg_temp.rq(10, null, 'rl-10')), 'recently_checked:-',
  'a person checked 29 days ago is not asked again');
select is(pg_temp.q(pg_catalog.format($q$select (%L::jsonb ->> 'next_eligible_at')::timestamptz
    = (select refresh_row.checked_at + interval '30 days' from app.person_profile_refreshes as refresh_row
      where refresh_row.idempotency_key = 'fx:rl10')$q$, pg_temp.rq(10, null, 'rl-10'))), 'true',
  'and may be asked 30 days after the check');
select pg_temp.mkc(11);
select pg_temp.done(11, 'completed', 'not_found', null, 89, 'rl11');
select is(pg_temp.said(pg_temp.rq(11, null, 'rl-11')), 'not_found_recently:-',
  'a person not found 89 days ago is not asked again');
select is(pg_temp.q(pg_catalog.format($q$select (%L::jsonb ->> 'next_eligible_at')::timestamptz
    = (select refresh_row.checked_at + interval '90 days' from app.person_profile_refreshes as refresh_row
      where refresh_row.idempotency_key = 'fx:rl11')$q$, pg_temp.rq(11, null, 'rl-11'))), 'true',
  'and may be asked 90 days after the check');
select pg_temp.mkc(15);
select pg_temp.done(15, 'completed', 'not_found', null, 91, 'rl15');
select is(pg_temp.said(pg_temp.rq(15, null, 'rl-15')), 'requested:-',
  'a person not found 91 days ago may be asked again, their profile being older than the interval');
select pg_temp.mkc(12, 5);
select is(pg_temp.said(pg_temp.rq(12, null, 'rl-12')), 'recently_checked:-',
  'a profile a search stored 5 days ago is not asked about again');
select is(pg_temp.q(pg_catalog.format($q$select (%L::jsonb ->> 'next_eligible_at')::timestamptz
    = (select snapshot_row.observed_at + interval '30 days' from app.person_profile_snapshots as snapshot_row
      where snapshot_row.id = %L)$q$, pg_temp.rq(12, null, 'rl-12'), pg_temp.tid(1012))), 'true',
  'the interval counts from the snapshot''s date');
select pg_temp.mkc(13);
select pg_temp.done(13, 'failed', null, 'provider_failed', 10, 'rl13');
select is(pg_temp.said(pg_temp.rq(13, null, 'rl-13')), 'recently_checked:-',
  'a charged failure holds the person for the interval');
select pg_temp.mkc(16);
select pg_temp.done(16, 'interrupted', null, 'lookup_interrupted', 10, 'rl16');
select is(pg_temp.said(pg_temp.rq(16, null, 'rl-16')), 'recently_checked:-',
  'an interrupted call holds the person for the interval');
select pg_temp.mkc(17);
select pg_temp.done(17, 'ambiguous', null, 'provider_timeout', 10, 'rl17');
select is(pg_temp.said(pg_temp.rq(17, null, 'rl-17')), 'recently_checked:-',
  'an ambiguous call holds the person for the interval');
select pg_temp.mkc(14);
select pg_temp.done(14, 'not_sent', null, 'expired', 1, 'rl14');
select is(pg_temp.said(pg_temp.rq(14, null, 'rl-14')), 'requested:-', 'a request that was never sent holds nobody');
select pg_temp.mkc(19);
select pg_temp.done(19, 'completed', 'changed', null, 40, 'rl19');
select is(pg_temp.said(pg_temp.rq(19, null, 'rl-19')), 'requested:-',
  'a check 40 days ago is past the interval');
select is(pg_temp.q(pg_catalog.format($q$select private.person_profile_fresh_at(%L) = (select refresh_row.checked_at
    from app.person_profile_refreshes as refresh_row where refresh_row.idempotency_key = 'fx:rl19')$q$,
  pg_temp.tid(19))), 'true', 'a completed check that found a profile is the profile''s date when it is later');

-- ---------------------------------------------------------------------------
-- The talent pool's door
-- ---------------------------------------------------------------------------

select pg_temp.close_open();
select pg_temp.mkc(30);
select pg_temp.mkc(31);
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, null, %L, %L)',
  pg_temp.tid(30), 'pm-0', pg_temp.tid(9)))), 'invalid_request:-', 'the pool needs a Role');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(30), pg_temp.rid(11), '', pg_temp.tid(9)))), 'invalid_request:-', 'and a key');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(6), pg_temp.rid(11), 'pm-s', pg_temp.tid(9)))), 'suppressed:-',
  'a person the Role''s client suppresses is refused');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(30), pg_temp.rid(13), 'pm-a', pg_temp.tid(9)))), 'role_not_found:-', 'an archived Role is refused');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(10), pg_temp.rid(11), 'pm-r', pg_temp.tid(9)))), 'recently_checked:-',
  'the rate limit holds for the pool as for a Member');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(3), pg_temp.rid(11), 'pm-i', pg_temp.tid(9)))), 'not_refreshable:unsupported_source',
  'an import is refused for the pool as for a Member');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(30), pg_temp.rid(11), 'pm-1', pg_temp.tid(9)))), 'requested:-', 'the pool''s request is made');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.requested_for || '/' || (refresh_row.role_id = %L)::text
    || '/' || (refresh_row.requested_by_member_id is null)::text || '/'
    || (refresh_row.idempotency_key = 'pool-match:pm-1')::text
  from app.person_profile_refreshes as refresh_row where refresh_row.person_id = %L$q$,
  pg_temp.rid(11), pg_temp.tid(30))), 'pool_match/true/true/true',
  'it names the Role, no Member, and a key namespaced for the pool');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*) from app.outbox_events as event_row
  join app.person_profile_refreshes as refresh_row on refresh_row.id = event_row.aggregate_id
  where refresh_row.person_id = %L$q$, pg_temp.tid(30))), 1, 'and wakes the worker with one event');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(30), pg_temp.rid(11), 'pm-1', pg_temp.tid(9)))), 'requested:-', 'the same key is the same request');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(30), pg_temp.rid(12), 'pm-1', pg_temp.tid(9)))), 'idempotency_conflict:-',
  'and for another Role is refused');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(30), pg_temp.rid(11), 'pm-2', pg_temp.tid(9)))), 'already_requested:-',
  'another key meets the open request');

-- ---------------------------------------------------------------------------
-- The Ready pool queue
-- ---------------------------------------------------------------------------

select pg_temp.close_open();
select pg_temp.mkc(20, 130);
select pg_temp.mkc(21, 140);
select pg_temp.mke(22, 5, 200);
select pg_temp.mkc(23, 20);
select pg_temp.mkc(24, 150);
select pg_temp.mkc(25, 130);
select pg_temp.mkc(26, 130);
select pg_temp.x(pg_catalog.format($q$update app.people set merged_into_person_id = %L where id = %L$q$,
  pg_temp.tid(24), pg_temp.tid(26)));
select pg_temp.x(pg_catalog.format($q$insert into app.company_suppressions (id, company_id, person_id, reason,
    source_type, is_active, created_by_actor_kind, created_by_member_id)
  values (%L, %L, %L, 'client_dnc', 'cpl_manual', true, 'member', %L)$q$,
  pg_temp.tid(3002), pg_temp.rid(1), pg_temp.tid(21), pg_temp.tid(11)));
select pg_temp.approve(1, 20, 11, 1);
select pg_temp.approve(2, 21, 11, 1);
select pg_temp.approve(3, 21, 12, 2);
select pg_temp.approve(4, 22, 11, 1);
select pg_temp.approve(5, 23, 11, 1);
select pg_temp.approve(6, 25, 13, 2);
select pg_temp.approve(7, 26, 11, 1);

select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(0, %L)',
  pg_temp.tid(9))), '{"outcome": "invalid_request", "queued_count": null}'::jsonb, 'a limit of 0 is refused');
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(201, %L)',
  pg_temp.tid(9))), '{"outcome": "invalid_request", "queued_count": null}'::jsonb, 'a limit of 201 is refused');
select is(pg_temp.wj('select * from private.queue_ready_pool_profile_refreshes(5, null)'),
  '{"outcome": "invalid_request", "queued_count": null}'::jsonb, 'no correlation id is refused');
select is(pg_temp.wj('select * from private.queue_ready_pool_profile_refreshes(null, null)'),
  '{"outcome": "invalid_request", "queued_count": null}'::jsonb, 'no limit is refused');
select is(pg_temp.n($q$select pg_catalog.count(*) from app.person_profile_refreshes
  where requested_for = 'ready_pool'$q$), 0, 'nothing was queued by a refusal');
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(1, %L)',
  pg_temp.tid(9))), '{"outcome": "queued", "queued_count": 1}'::jsonb, 'a limit of one queues one person');
select is(pg_temp.q(pg_catalog.format($q$select (refresh_row.person_id = %L)::text || ':'
    || (refresh_row.role_id = %L)::text from app.person_profile_refreshes as refresh_row
  where refresh_row.requested_for = 'ready_pool'$q$, pg_temp.tid(22), pg_temp.rid(11))), 'true:true',
  'the person with the oldest profile, the Exa crawl, comes first, for the Role they wait in');
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(1, %L)',
  pg_temp.tid(9))), '{"outcome": "empty", "queued_count": 0}'::jsonb,
  'a second call tops up only to the limit, so nothing more');
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(2, %L)',
  pg_temp.tid(9))), '{"outcome": "queued", "queued_count": 1}'::jsonb, 'a limit of two tops up by one');
select is(pg_temp.q(pg_catalog.format($q$select (refresh_row.role_id = %L)::text
  from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = %L$q$, pg_temp.rid(12), pg_temp.tid(21))), 'true',
  'a person the first client suppresses is queued for the Role of the other');
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(5, %L)',
  pg_temp.tid(9))), '{"outcome": "queued", "queued_count": 1}'::jsonb,
  'a limit of five queues the person that is left');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(refresh_row.person_id::text, ',' order by refresh_row.person_id)
  from app.person_profile_refreshes as refresh_row where refresh_row.requested_for = 'ready_pool'$q$)),
  pg_temp.tid(20)::text || ',' || pg_temp.tid(21)::text || ',' || pg_temp.tid(22)::text,
  'the fresh person, the one with no candidacy, the one only in an archived Role and the merged one are left');
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(5, %L)',
  pg_temp.tid(9))), '{"outcome": "empty", "queued_count": 0}'::jsonb, 'nothing is due after that');
select is(pg_temp.n($q$select pg_catalog.count(*) from app.outbox_events as event_row
  join app.person_profile_refreshes as refresh_row on refresh_row.id = event_row.aggregate_id
  where refresh_row.requested_for = 'ready_pool'$q$), 0, 'the queue writes no event, the hourly claim finds the rows');
select is(pg_temp.q($q$select pg_catalog.bool_and(refresh_row.idempotency_key =
    'ready-pool:' || refresh_row.person_id::text || ':'
    || pg_catalog.to_char(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()), 'YYYY-MM-DD')
    and refresh_row.requested_by_member_id is null and refresh_row.status = 'pending')::text
  from app.person_profile_refreshes as refresh_row where refresh_row.requested_for = 'ready_pool'$q$), 'true',
  'each is pending, from no Member, with a key of the person and the day');

-- The queue looks at one window of candidacies by id a run and keeps its place, so people who cannot be refreshed
-- never keep an eligible person out of a later window. The window is three here. The earlier runs saw fewer
-- candidacies than the window, so each wrapped the walk to the start.
select is(pg_temp.q($q$select coalesce(after_candidacy_id::text, 'start')
  from app.person_profile_refresh_queue_cursor$q$), 'start', 'the earlier runs left the walk at the start');
select pg_temp.x($q$update app.person_profile_refresh_queue_cursor set window_size = 3$q$);
-- Three candidacies of people who cannot be asked (an open request, a fresh profile) on an archived Role, then
-- one of a person who can, all after the candidacies the earlier tests made.
select pg_temp.approve(71, 21, 13, 2);
select pg_temp.approve(72, 22, 13, 2);
select pg_temp.approve(73, 23, 13, 2);
select pg_temp.approve(75, 25, 12, 2);
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refresh_queue_cursor set after_candidacy_id = %L$q$,
  pg_temp.tid(2007)));
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(3, %L)',
  pg_temp.tid(9))), '{"outcome": "empty", "queued_count": 0}'::jsonb,
  'a pool already full of open requests queues nothing');
select is(pg_temp.q($q$select (after_candidacy_id = '00000000-0000-4000-8000-000003712007')::text
  from app.person_profile_refresh_queue_cursor$q$), 'true', 'and does not move the walk');
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(10, %L)',
  pg_temp.tid(9))), '{"outcome": "empty", "queued_count": 0}'::jsonb,
  'a window of people who cannot be asked queues nobody');
select is(pg_temp.q($q$select (after_candidacy_id = '00000000-0000-4000-8000-000003712073')::text
  from app.person_profile_refresh_queue_cursor$q$), 'true', 'and the walk moves to the end of that window');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*) from app.person_profile_refreshes
  where person_id = %L and requested_for = 'ready_pool'$q$, pg_temp.tid(25))), 0,
  'the person who can be asked is not yet queued');
select is(pg_temp.wj(pg_catalog.format('select * from private.queue_ready_pool_profile_refreshes(10, %L)',
  pg_temp.tid(9))), '{"outcome": "queued", "queued_count": 1}'::jsonb,
  'the next window reaches the person the blocked ones were ahead of');
select is(pg_temp.q(pg_catalog.format($q$select (refresh_row.role_id = %L)::text
  from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = %L and refresh_row.requested_for = 'ready_pool'$q$, pg_temp.rid(12),
  pg_temp.tid(25))), 'true', 'for the Role they wait in');
select is(pg_temp.q($q$select coalesce(after_candidacy_id::text, 'start')
  from app.person_profile_refresh_queue_cursor$q$), 'start', 'and a short window wraps the walk to the start');
-- Put the pool back as the later tests expect it.
select pg_temp.x($q$update app.person_profile_refresh_queue_cursor set window_size = 2000$q$);
select pg_temp.x(pg_catalog.format($q$delete from app.person_profile_refreshes
  where person_id = %L and requested_for = 'ready_pool'$q$, pg_temp.tid(25)));
select pg_temp.x(pg_catalog.format($q$update app.candidacies set current_pipeline_state = 'surfaced',
  current_state_event_id = %L where id = %L$q$, pg_temp.tid(2171), pg_temp.tid(2071)));
select pg_temp.x(pg_catalog.format($q$update app.candidacies set current_pipeline_state = 'surfaced',
  current_state_event_id = %L where id = %L$q$, pg_temp.tid(2172), pg_temp.tid(2072)));
select pg_temp.x(pg_catalog.format($q$update app.candidacies set current_pipeline_state = 'surfaced',
  current_state_event_id = %L where id = %L$q$, pg_temp.tid(2173), pg_temp.tid(2073)));
select pg_temp.x(pg_catalog.format($q$update app.candidacies set current_pipeline_state = 'surfaced',
  current_state_event_id = %L where id = %L$q$, pg_temp.tid(2175), pg_temp.tid(2075)));

-- ---------------------------------------------------------------------------
-- The claim
-- ---------------------------------------------------------------------------

-- The latest request of a person.
create function pg_temp.rf(p_person integer) returns uuid language sql as $function$
  select refresh_row.id from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = pg_temp.tid(p_person)
  order by refresh_row.requested_at desc, refresh_row.id limit 1
$function$;
-- What a claim names, as person:origin in the order it gave them.
create function pg_temp.claimed(p_limit integer default 20, p_excluded text default '{}') returns text
language sql as $function$
  select coalesce(pg_catalog.string_agg(
      pg_catalog.right(refresh_row.person_id::text, 4)::integer::text || ':' || (element.value ->> 'requestedFor'),
      ',' order by element.position), '-')
  from pg_catalog.jsonb_array_elements(pg_temp.wj(pg_catalog.format(
    'select * from private.claim_person_profile_refreshes(%L::integer, %L::uuid[])', p_limit, p_excluded))
    -> 'refreshes_json') with ordinality as element (value, position)
  join app.person_profile_refreshes as refresh_row on refresh_row.id = (element.value ->> 'refreshId')::uuid
$function$;
-- The outcome of a claim call written out in full, for a refusal.
create function pg_temp.claim_outcome(p_args text) returns text language sql as $function$
  select pg_temp.wj('select * from private.claim_person_profile_refreshes(' || p_args || ')') ->> 'outcome'
$function$;
grant execute on function pg_temp.rf(integer), pg_temp.claimed(integer, text), pg_temp.claim_outcome(text)
  to public;

select pg_temp.mkc(40);
select pg_temp.mkc(41);
select is(pg_temp.said(pg_temp.rq(40, null, 'cl-40')), 'requested:-', 'a Member asks about the person 40');
select is(pg_temp.said(pg_temp.wj(pg_catalog.format(
  'select * from private.request_person_profile_refresh_for_pool_match(%L, %L, %L, %L)',
  pg_temp.tid(41), pg_temp.rid(12), 'cl-41', pg_temp.tid(9)))), 'requested:-', 'the pool asks about the person 41');
-- The requests wait in the order they were made: the Ready pool's oldest first.
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes as refresh_row set requested_at =
    pg_catalog.transaction_timestamp() - case refresh_row.person_id
      when %L then interval '3 hours' when %L then interval '2 hours' when %L then interval '1 hour'
      when %L then interval '30 minutes' else interval '20 minutes' end
  where refresh_row.status = 'pending'$q$,
  pg_temp.tid(22), pg_temp.tid(21), pg_temp.tid(20), pg_temp.tid(40)));

select is(pg_temp.claimed(20), '40:member,41:pool_match,22:ready_pool,21:ready_pool,20:ready_pool',
  'a Member''s request comes first, then the pool''s, then the Ready pool''s, each oldest first');
select is(pg_temp.claimed(2), '40:member,41:pool_match', 'a claim names at most the limit');
select is(pg_temp.claimed(20, pg_catalog.format('{%s,%s}', pg_temp.rf(40), pg_temp.rf(41))),
  '22:ready_pool,21:ready_pool,20:ready_pool', 'an excluded request is left out');
select is(pg_temp.claimed(20, (select pg_catalog.format('{%s}', pg_catalog.string_agg(refresh_row.id::text, ','))
  from app.person_profile_refreshes as refresh_row where refresh_row.status = 'pending')), '-',
  'nothing is claimed when every request is excluded');
select is(pg_temp.claim_outcome('20, ''{}''::uuid[]'), 'claimed', 'a claim of what is pending is claimed');
select is(pg_temp.claim_outcome(pg_catalog.format('20, %L::uuid[]', (select pg_catalog.format('{%s}',
  pg_catalog.string_agg(refresh_row.id::text, ',')) from app.person_profile_refreshes as refresh_row
  where refresh_row.status = 'pending'))), 'empty', 'and an empty one is empty');
select is(pg_temp.claim_outcome('0, ''{}''::uuid[]'), 'invalid_request', 'a limit of 0 is refused');
select is(pg_temp.claim_outcome('21, ''{}''::uuid[]'), 'invalid_request', 'a limit of 21 is refused');
select is(pg_temp.claim_outcome('null, ''{}''::uuid[]'), 'invalid_request', 'no limit is refused');
select is(pg_temp.claim_outcome('5, null'), 'invalid_request', 'no list to exclude is refused');
select is(pg_temp.claim_outcome('5, array[null]::uuid[]'), 'invalid_request', 'an excluded null is refused');
select is(pg_temp.claim_outcome('5, array(select pg_catalog.gen_random_uuid() from pg_catalog.generate_series(1, 501))'),
  'invalid_request', 'more than 500 excluded ids are refused');
select is(pg_temp.claim_outcome('5, array(select pg_catalog.gen_random_uuid() from pg_catalog.generate_series(1, 500))'),
  'claimed', 'exactly 500 are accepted');
select is(pg_temp.claim_outcome('5, array[array[pg_catalog.gen_random_uuid()], array[pg_catalog.gen_random_uuid()]]'),
  'invalid_request', 'a two-dimensional list is refused');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set not_before =
  pg_catalog.transaction_timestamp() + interval '1 hour' where id = %L$q$, pg_temp.rf(22)));
select is(pg_temp.claimed(20), '40:member,41:pool_match,21:ready_pool,20:ready_pool',
  'a request waiting on a refused provider is not named');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set not_before = null
  where id = %L$q$, pg_temp.rf(22)));
select pg_temp.mkc(42);
select pg_temp.mkc(43);
select pg_temp.x(pg_temp.ins(pg_catalog.jsonb_build_object('id', pg_temp.tid(8301), 'person_id', pg_temp.tid(42),
  'idempotency_key', 'old-15', 'requested_at', pg_catalog.transaction_timestamp() - interval '15 days')));
select pg_temp.x(pg_temp.ins(pg_catalog.jsonb_build_object('id', pg_temp.tid(8302), 'person_id', pg_temp.tid(43),
  'idempotency_key', 'old-13', 'requested_at', pg_catalog.transaction_timestamp() - interval '13 days')));
select is(pg_temp.wj('select * from private.claim_person_profile_refreshes(20, ''{}''::uuid[])') ->> 'outcome',
  'claimed', 'a claim also expires the old requests');
select is(pg_temp.row_of(pg_temp.tid(8301)), 'not_sent/-/expired/0/false', 'a request 15 days old is ended expired');
select is(pg_temp.row_of(pg_temp.tid(8302)), 'pending/-/-/0/false', 'one 13 days old is not');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*) from app.person_profile_refreshes
  where id = %L and checked_at is not null$q$, pg_temp.tid(8301))), 1, 'the expired request has its end time');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set status = 'not_sent', result_code = 'expired',
  checked_at = pg_catalog.transaction_timestamp() where id = %L$q$, pg_temp.tid(8302)));

-- ---------------------------------------------------------------------------
-- Begin
-- ---------------------------------------------------------------------------

create function pg_temp.bg(p_id uuid) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format('select * from private.begin_person_profile_refresh(%L)', p_id))
$function$;
create function pg_temp.brief(p_answer jsonb) returns text language sql as $function$
  select (p_answer ->> 'outcome') || ':' || coalesce(p_answer ->> 'result_code', '-')
$function$;
create temporary table pr_answers (label text primary key, answer jsonb) on commit drop;
grant select on pr_answers to public;
create function pg_temp.keep(p_label text, p_answer jsonb) returns jsonb language plpgsql as $function$
begin
  insert into pr_answers (label, answer) values (p_label, p_answer);
  return p_answer;
end
$function$;
-- A person with a Member's request open, begun after the gate was opened.
create function pg_temp.open_for(p_person integer, p_role integer default null) returns uuid language plpgsql
as $function$
begin
  perform pg_temp.mkc(p_person);
  perform pg_temp.rq(p_person, p_role, 'op-' || p_person::text);
  return pg_temp.rf(p_person);
end
$function$;
-- The reservations the refresh doors hold in the ledger.
create function pg_temp.held_keys() returns integer language sql as $function$
  select pg_temp.n($q$select pg_catalog.count(*) from app.talent_intelligence_spend_reservations
    where idempotency_key like 'person-profile-refresh:%'$q$)
$function$;
grant execute on function pg_temp.bg(uuid), pg_temp.brief(jsonb), pg_temp.keep(text, jsonb),
  pg_temp.open_for(integer, integer), pg_temp.held_keys() to public;
create temporary table pr_conn_state (status text, connected_at timestamptz) on commit drop;
grant select, insert on pr_conn_state to public;

select is(pg_temp.wj('select * from private.begin_person_profile_refresh(null)') ->> 'outcome', 'invalid_request',
  'no request is refused');
select is(pg_temp.wj(pg_catalog.format('select * from private.begin_person_profile_refresh(%L)', pg_temp.tid(9999)))
  ->> 'outcome', 'not_found', 'a request that does not exist is not found');

select pg_temp.gate();
select is(pg_temp.brief(pg_temp.keep('bg40', pg_temp.bg(pg_temp.rf(40)))), 'admitted:-',
  'a pending request is admitted');
select is((select answer ->> 'linkedin_url' from pr_answers where label = 'bg40'),
  'https://www.linkedin.com/in/pr-person-40', 'it names the canonical URL to ask for');
select is((select (answer ->> 'previous_snapshot_id')::uuid from pr_answers where label = 'bg40'), pg_temp.tid(1040),
  'and the snapshot the person holds');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
  from pr_answers as answer_row, pg_catalog.jsonb_object_keys(answer_row.answer -> 'previous_history') as key_row (key)
  where answer_row.label = 'bg40'),
  'currentEmployment,evidence,pastEmployment,provider,schemaVersion',
  'and its career history in the projection the career facts claim uses');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
  from pr_answers as answer_row,
    pg_catalog.jsonb_object_keys(answer_row.answer -> 'previous_history' -> 'currentEmployment' -> 0) as key_row (key)
  where answer_row.label = 'bg40'),
  'employerDomain,employerName,endDate,providerCompanyId,startDate,title', 'a job holds the six keys the reader knows');
select is((select (answer ->> 'result_code') is null and (answer ->> 'next_eligible_at') is null
  from pr_answers where label = 'bg40'), true, 'an admitted begin carries no code and no wait');
select is(pg_temp.wj(pg_catalog.format('select * from private.begin_person_profile_refresh(%L)', pg_temp.rf(40)))
  ->> 'outcome', 'not_eligible', 'a second begin of the same request is not eligible');
select is(pg_temp.q(pg_catalog.format($q$select reservation_row.purpose || '/' || reservation_row.reserved_micro_usd || '/'
    || reservation_row.status || '/'
    || (reservation_row.idempotency_key = 'person-profile-refresh:' || %L || ':1')::text
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.idempotency_key like 'person-profile-refresh:%%'$q$, pg_temp.rf(40)::text)),
  'profile_refresh/600000/reserved/true',
  'the reservation holds the reserve for the purpose, under the key of the request and the attempt');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.status || '/' || refresh_row.attempts || '/'
    || refresh_row.reserved_micro_usd || '/' || refresh_row.credit_price_micro_usd || '/'
    || (refresh_row.reservation_id = reservation_row.id)::text || '/'
    || (refresh_row.previous_snapshot_id = %L)::text || '/'
    || (refresh_row.dispatched_on = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))::text
    || '/' || (refresh_row.provider_connection_id = (select conn_row.id from pr_conn as conn_row))::text
    || '/' || (refresh_row.dispatched_at = pg_catalog.transaction_timestamp())::text
  from app.person_profile_refreshes as refresh_row
  join app.talent_intelligence_spend_reservations as reservation_row on reservation_row.id = refresh_row.reservation_id
  where refresh_row.id = %L$q$, pg_temp.tid(1040), pg_temp.rf(40))),
  'dispatching/1/600000/300000/true/true/true/true/true',
  'the row is dispatching with the reserve, the price, the reservation, the snapshot, the day and the connection');
select is(pg_temp.held_keys(), 1, 'one reservation was written');
select is(pg_temp.q($q$select day_row.held_micro_usd::text from app.talent_intelligence_spend_days as day_row
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  '600000', 'and the day holds it');

-- The account's Crustdata pacing.
select pg_temp.open_for(44);
select pg_temp.gate();
select pg_temp.x($q$update app.crust_token_rate_gate set cooldown_until = pg_catalog.clock_timestamp()
  + interval '10 minutes' where singleton$q$);
select is(pg_temp.brief(pg_temp.keep('wait44', pg_temp.bg(pg_temp.rf(44)))), 'waiting:-',
  'a call the account''s pacing holds back is told to wait');
select is((select pg_catalog.abs(pg_catalog.date_part('epoch', (
    (answer ->> 'next_eligible_at')::timestamptz - (select gate_row.cooldown_until
      from app.crust_token_rate_gate as gate_row where gate_row.singleton)))) < 0.01
  from pr_answers where label = 'wait44'), true, 'with the time the cooldown ends');
select is(pg_temp.row_of(pg_temp.rf(44)), 'pending/-/-/0/false', 'the request stays pending');
select is(pg_temp.held_keys(), 1, 'and nothing was reserved');

-- The cap and the daily share.
select pg_temp.gate();
select pg_temp.x($q$update app.talent_intelligence_spend_days as day_row set
  spent_micro_usd = day_row.daily_cap_micro_usd - day_row.held_micro_usd - 100000
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(44))), 'cap_reached:-', 'a day held to the cap admits nothing');
select is(pg_temp.row_of(pg_temp.rf(44)), 'pending/-/-/0/false', 'the request is still pending after the cap');
select is(pg_temp.held_keys(), 1, 'and nothing was reserved for it');
select pg_temp.x($q$update app.talent_intelligence_spend_days as day_row set spent_micro_usd = 0
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select pg_temp.x($q$insert into app.talent_intelligence_policy_versions (version_number, origin,
  profile_refresh_daily_limit_micro_usd) values (1001, 'migration', 1000000)$q$);
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(44))), 'daily_limit_reached:-',
  'what refreshes already hold today counts against their daily share');
select is(pg_temp.held_keys(), 1, 'and the refused request reserved nothing');
select pg_temp.x($q$insert into app.talent_intelligence_policy_versions (version_number, origin,
  profile_refresh_daily_limit_micro_usd) values (1002, 'migration', 0)$q$);
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(44))), 'daily_limit_reached:-', 'a daily share of 0 pauses refreshes');
select pg_temp.x($q$insert into app.talent_intelligence_policy_versions (version_number, origin,
  profile_refresh_daily_limit_micro_usd) values (1003, 'migration', 100000000)$q$);
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(44))), 'admitted:-', 'the request is admitted once the share allows it');
select is(pg_temp.held_keys(), 2, 'with its own reservation');

-- A request that no longer holds ends before any money moves.
select pg_temp.open_for(46, 11);
select pg_temp.x(pg_catalog.format($q$insert into app.company_suppressions (id, company_id, person_id, reason,
    source_type, is_active, created_by_actor_kind, created_by_member_id)
  values (%L, %L, %L, 'client_dnc', 'cpl_manual', true, 'member', %L)$q$,
  pg_temp.tid(3003), pg_temp.rid(1), pg_temp.tid(46), pg_temp.tid(11)));
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(46))), 'ended:suppressed', 'a suppression added after the request ends it');
select is(pg_temp.row_of(pg_temp.rf(46)), 'not_sent/-/suppressed/0/false', 'not sent, with no reservation');
select pg_temp.open_for(47);
select pg_temp.x(pg_catalog.format($q$update app.people set merged_into_person_id = %L where id = %L$q$,
  pg_temp.tid(1), pg_temp.tid(47)));
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(47))), 'ended:merged', 'a person merged after the request ends it');
select pg_temp.open_for(48);
select pg_temp.x(pg_catalog.format($q$delete from app.person_identifiers where person_id = %L$q$, pg_temp.tid(48)));
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(48))), 'ended:no_linkedin_url',
  'a person who lost their LinkedIn URL ends the request');
select pg_temp.x($q$select pg_temp.mk_role(15, 2, 'active')$q$);
select pg_temp.open_for(49, 15);
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived', archived_at = pg_catalog.now()
  where id = %L$q$, pg_temp.rid(15)));
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(49))), 'ended:role_unavailable', 'a Role archived after the request ends it');
select pg_temp.open_for(50);
select pg_temp.x($q$insert into pr_conn_state select status::text, connected_at from app.provider_connections
  where id = (select conn_row.id from pr_conn as conn_row)$q$);
select pg_temp.x($q$update app.provider_connections set status = 'revoked', revoked_at = pg_catalog.now()
  where id = (select conn_row.id from pr_conn as conn_row)$q$);
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(50))), 'ended:connection_unavailable',
  'a revoked Crustdata connection ends the request');
select pg_temp.x($q$update app.provider_connections set status = (select state_row.status from pr_conn_state as state_row)::app.connection_status,
  revoked_at = null where id = (select conn_row.id from pr_conn as conn_row)$q$);
select pg_temp.open_for(51);
select pg_temp.done(51, 'completed', 'unchanged', null, 0.5, 'late');
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(51))), 'ended:no_longer_due',
  'a check that landed after the request ends it');
select pg_temp.x(pg_catalog.format($q$update app.candidacies set current_pipeline_state = 'surfaced',
  current_state_event_id = %L where id = %L$q$, pg_temp.tid(2101), pg_temp.tid(2001)));
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(20))), 'ended:no_longer_due',
  'a Ready pool request whose person left the pool ends it');
select is(pg_temp.n($q$select pg_catalog.count(*) from app.person_profile_refreshes
  where status = 'not_sent' and result_code in ('suppressed', 'merged', 'no_linkedin_url', 'role_unavailable',
    'connection_unavailable', 'no_longer_due') and reservation_id is null and checked_at is not null$q$), 7,
  'each ended request holds no reservation');
select is(pg_temp.held_keys(), 2, 'and no money moved for any of them');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set not_before =
  pg_catalog.transaction_timestamp() + interval '1 hour' where id = %L$q$, pg_temp.rf(41)));
select pg_temp.gate();
select is(pg_temp.wj(pg_catalog.format('select * from private.begin_person_profile_refresh(%L)', pg_temp.rf(41)))
  ->> 'outcome', 'not_eligible', 'a request waiting on a refused provider is not eligible yet');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set not_before = null where id = %L$q$,
  pg_temp.rf(41)));
-- A second paid attempt on one UTC day is stopped by the fence even when the person is eligible again.
select pg_temp.mkc(52);
select pg_temp.done(52, 'completed', 'unchanged', null, 40, 'ix');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set
  dispatched_at = pg_catalog.transaction_timestamp(),
  dispatched_on = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
  where person_id = %L$q$, pg_temp.tid(52)));
select is(pg_temp.said(pg_temp.rq(52, null, 'ix-52')), 'requested:-', 'the person is eligible again');
select pg_temp.gate();
select is(pg_temp.wj(pg_catalog.format('select * from private.begin_person_profile_refresh(%L)', pg_temp.rf(52)))
  ->> 'outcome', 'not_eligible', 'but a second paid attempt in the UTC day is not eligible');
select is(pg_temp.row_of(pg_temp.rf(52)), 'pending/-/-/0/false', 'the request stays pending');
select is(pg_temp.held_keys(), 2, 'and its reservation was rolled back with the attempt');
select is(pg_temp.q($q$select day_row.held_micro_usd::text from app.talent_intelligence_spend_days as day_row
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  '1200000', 'the day holds the two attempts that were admitted and nothing more');

-- A call a crash left behind is ended by the next claim, charged its reserve, and never sent again.
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set
  dispatched_at = pg_catalog.transaction_timestamp() - interval '14 minutes',
  dispatched_on = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp() - interval '14 minutes'))
  where id = %L$q$, pg_temp.rf(40)));
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set
  dispatched_at = pg_catalog.transaction_timestamp() - interval '16 minutes',
  dispatched_on = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp() - interval '16 minutes'))
  where id = %L$q$, pg_temp.rf(44)));
select is(pg_temp.wj('select * from private.claim_person_profile_refreshes(20, ''{}''::uuid[])') ->> 'interrupted_count',
  '1', 'a claim ends the attempt that has been dispatching for 16 minutes and not the one at 14');
select is(pg_temp.row_of(pg_temp.rf(44)), 'interrupted/-/lookup_interrupted/1/true', 'it is interrupted');
select is(pg_temp.row_of(pg_temp.rf(40)), 'dispatching/-/-/1/true', 'and the younger one is still dispatching');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.cost_micro_usd || '/' || refresh_row.cost_reported::text
    || '/' || (refresh_row.credits_used_milli is null)::text || '/' || reservation_row.status || '/'
    || reservation_row.settled_micro_usd || '/' || reservation_row.cost_reported::text
  from app.person_profile_refreshes as refresh_row
  join app.talent_intelligence_spend_reservations as reservation_row on reservation_row.id = refresh_row.reservation_id
  where refresh_row.id = %L$q$, pg_temp.rf(44))), '600000/false/true/settled/600000/false',
  'it is charged the reserve as an estimate and the ledger agrees');
select is(pg_temp.q($q$select day_row.held_micro_usd || '/' || day_row.spent_micro_usd
  from app.talent_intelligence_spend_days as day_row
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  '600000/600000', 'the hold became spend');
select is(pg_temp.wj('select * from private.claim_person_profile_refreshes(20, ''{}''::uuid[])') ->> 'interrupted_count',
  '0', 'a second claim finds nothing to end');
select is(pg_temp.wj(pg_catalog.format('select * from private.record_person_profile_refresh(%L, ''not_found'', null, null, null, null, null)',
  pg_temp.rf(44))) ->> 'outcome', 'unchanged', 'an answer that arrives for an interrupted call changes nothing and charges nothing');
select is(pg_temp.q($q$select day_row.spent_micro_usd::text from app.talent_intelligence_spend_days as day_row
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  '600000', 'the spend is the same');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set
  dispatched_at = pg_catalog.transaction_timestamp() - interval '16 minutes',
  dispatched_on = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp() - interval '16 minutes'))
  where id = %L$q$, pg_temp.rf(40)));
select pg_temp.wj('select * from private.claim_person_profile_refreshes(20, ''{}''::uuid[])');
select is(pg_temp.row_of(pg_temp.rf(40)), 'interrupted/-/lookup_interrupted/1/true', 'the second attempt is ended too once it is old enough');
select pg_temp.close_open();

-- ---------------------------------------------------------------------------
-- The history door
-- ---------------------------------------------------------------------------

create function pg_temp.hist(p_provider text, p_schema integer, p_profile jsonb) returns jsonb language sql
as $function$
  select pg_temp.wj(pg_catalog.format('select * from private.read_profile_career_history(%L, %L::integer, %L::jsonb)',
    p_provider, p_schema, p_profile))
$function$;
grant execute on function pg_temp.hist(text, integer, jsonb) to public;
select is(pg_temp.hist('crust', 4, pg_temp.profile('Person 1', 'Mover Origin', 222, '2022-03')) ->> 'outcome', 'read',
  'a Crustdata profile of schema 4 is read');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
  from pg_catalog.jsonb_object_keys(pg_temp.hist('crust', 4, pg_temp.profile('Person 1', 'Mover Origin', 222, '2022-03'))
    -> 'history') as key_row (key)),
  'currentEmployment,evidence,pastEmployment,provider,schemaVersion', 'in the exact projection the facts claim uses');
select is(pg_temp.hist('crust', 4, pg_temp.profile('Person 1', 'Mover Origin', 222, '2022-03'))
  #>> '{history,currentEmployment,0,providerCompanyId}', '222', 'with the company id as text');
select is(pg_temp.hist('exa', 5, '{"schemaVersion": 5, "currentEmployment": [], "pastEmployment": []}'::jsonb) ->> 'outcome',
  'read', 'an Exa profile of schema 5 is read');
select is(pg_temp.hist('crust', 3, '{"schemaVersion": 3}'::jsonb) ->> 'outcome', 'read', 'and a Crustdata profile of schema 3');
select is(pg_temp.hist('import', 1, '{}'::jsonb) ->> 'outcome', 'invalid_request', 'an import is refused');
select is(pg_temp.hist('crust', 2, '{}'::jsonb) ->> 'outcome', 'invalid_request', 'an old Crustdata schema is refused');
select is(pg_temp.hist('exa', 4, '{}'::jsonb) ->> 'outcome', 'invalid_request', 'an Exa profile of another schema is refused');
select is(pg_temp.hist('crust', 4, '[]'::jsonb) ->> 'outcome', 'invalid_request', 'a profile that is not an object is refused');
select is(pg_temp.wj('select * from private.read_profile_career_history(null, 4, ''{}''::jsonb)') ->> 'outcome',
  'invalid_request', 'no provider is refused');
select is(pg_temp.wj('select * from private.read_profile_career_history(''crust'', null, ''{}''::jsonb)') ->> 'outcome',
  'invalid_request', 'no schema is refused');

-- ---------------------------------------------------------------------------
-- Record
-- ---------------------------------------------------------------------------

-- A person with a Member's request admitted and a paid attempt dispatching.
create function pg_temp.go(p_person integer, p_role integer default null) returns uuid language plpgsql
as $function$
declare refresh_id uuid;
begin
  perform pg_temp.mkc(p_person);
  perform pg_temp.rq(p_person, p_role, 'go-' || p_person::text);
  refresh_id := pg_temp.rf(p_person);
  perform pg_temp.gate();
  if pg_temp.bg(refresh_id) ->> 'outcome' <> 'admitted' then
    raise exception 'the request of person % was not admitted', p_person;
  end if;
  return refresh_id;
end
$function$;
-- The normalised row of a Crustdata answer for the person n.
create function pg_temp.row_for(p_n integer, p_employer text, p_company integer, p_start text, p_sha integer,
  p_over jsonb default '{}'::jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'providerPersonId', 'pid-new-' || p_n::text,
    'linkedinUrl', 'https://www.linkedin.com/in/pr-person-' || p_n::text,
    'firstName', 'Person', 'lastName', p_n::text, 'fullName', 'Person ' || p_n::text,
    'headline', 'A new headline', 'currentTitle', 'Principal', 'currentCompanyName', p_employer,
    'photoUrl', 'https://example.test/photo.png',
    'profileJson', pg_temp.profile('Person ' || p_n::text, p_employer, p_company, p_start),
    'contentChecksum', pg_temp.sha(p_sha)) || p_over
$function$;
create function pg_temp.move_of(p_over jsonb default '{}'::jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('fromName', 'Mover Origin', 'fromProvider', 'crust',
    'fromProviderCompanyId', '222', 'fromDomain', null, 'toName', 'Mover Target',
    'toProviderCompanyId', '111', 'toDomain', null, 'movedMonth', '2026-08-01') || p_over
$function$;
create function pg_temp.rec(p_id uuid, p_answer text, p_credits bigint, p_retry bigint, p_code text,
  p_row jsonb, p_move jsonb) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    'select * from private.record_person_profile_refresh(%L, %L, %L::bigint, %L::bigint, %L, %L::jsonb, %L::jsonb)',
    p_id, p_answer, p_credits, p_retry, p_code, p_row, p_move))
$function$;
create function pg_temp.said_rec(p_answer jsonb) returns text language sql as $function$
  select (p_answer ->> 'outcome') || ':' || coalesce(p_answer ->> 'refresh_outcome', '-') || ':'
    || coalesce(p_answer ->> 'result_code', '-')
$function$;
-- Everything about a person's storage in one text: snapshots, current snapshot, identifier counts.
create function pg_temp.store_of(p_person integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.person_profile_snapshots
      where person_id = %1$L) || '/' || (select pg_catalog.count(*) from app.person_identifiers
      where person_id = %1$L) || '/' || (select person_row.current_profile_snapshot_id = %2$L
      from app.people as person_row where person_row.id = %1$L)::text$q$,
    pg_temp.tid(p_person), pg_temp.tid(1000 + p_person)))
$function$;
create function pg_temp.facts_for(p_person integer) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.person_career_facts
    select (pg_catalog.jsonb_populate_record(null::app.person_career_facts, %L::jsonb)).*$q$,
    pg_catalog.jsonb_build_object(
      'person_id', pg_temp.tid(p_person), 'profile_snapshot_id', pg_temp.tid(1000 + p_person), 'provider', 'crust',
      'profile_schema_version', 4, 'rule_version', 1, 'figures_as_of', pg_temp.mo(),
      'build_status', 'built', 'history_truncated', false, 'stint_count', 2, 'employer_count', 1,
      'current_stint_ordinal', 1, 'months_at_current_employer', 5, 'months_in_current_title', 5,
      'months_since_last_title_change', null, 'title_changes_at_current_employer', 0,
      'promotions_at_current_employer_heuristic', 0, 'promoted_into_current_title_heuristic', false,
      'built_at', pg_catalog.transaction_timestamp())))
$function$;
grant execute on function pg_temp.go(integer, integer), pg_temp.row_for(integer, text, integer, text, integer, jsonb),
  pg_temp.move_of(jsonb), pg_temp.rec(uuid, text, bigint, bigint, text, jsonb, jsonb), pg_temp.said_rec(jsonb),
  pg_temp.store_of(integer), pg_temp.facts_for(integer) to public;

-- A new profile and a move: the answer is stored and the person is moved.
select pg_temp.go(70);
select pg_temp.facts_for(70);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(70), 'matched', 1000, null, null,
  pg_temp.row_for(70, 'Mover Target', 111, '2026-08', 1001), pg_temp.move_of())), 'recorded:moved:-',
  'a new profile at another employer is recorded as a move');
select is(pg_temp.row_of(pg_temp.rf(70)), 'completed/moved/-/1/true', 'the request is completed, moved');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.cost_micro_usd || '/' || refresh_row.cost_reported::text
    || '/' || refresh_row.credits_used_milli || '/' || (refresh_row.result_snapshot_id = %L)::text || '/'
    || (refresh_row.previous_snapshot_id = %L)::text || '/' || (refresh_row.checked_at = pg_catalog.transaction_timestamp())::text
  from app.person_profile_refreshes as refresh_row where refresh_row.id = %L$q$,
  pg_temp.tid(1070), pg_temp.tid(1070), pg_temp.rf(70))), '300000/true/1000/false/true/true',
  'the credits Crustdata reported cost 300000 at the price fixed at the start, and the result is a new snapshot');
select is(pg_temp.q(pg_catalog.format($q$select reservation_row.status || '/' || reservation_row.settled_micro_usd || '/'
    || reservation_row.cost_reported::text from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.idempotency_key = 'person-profile-refresh:' || %L || ':1'$q$, pg_temp.rf(70)::text)),
  'settled/300000/true', 'the reservation is settled at that cost');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*) || '/' || pg_catalog.bool_and(snapshot_row.evidence_scope = 'search'
    and snapshot_row.provider = 'crust' and snapshot_row.profile_schema_version = 4
    and snapshot_row.provider_connection_id = (select conn_row.id from pr_conn as conn_row))::text
  from app.person_profile_snapshots as snapshot_row where snapshot_row.person_id = %L$q$, pg_temp.tid(70))),
  '2/true', 'one snapshot was added, stored as a Crustdata search stores one');
select is(pg_temp.q(pg_catalog.format($q$select snapshot_row.external_profile_id || '/' || snapshot_row.content_checksum
    || '/' || (snapshot_row.observed_at = pg_catalog.transaction_timestamp())::text
  from app.person_profile_snapshots as snapshot_row where snapshot_row.person_id = %L
    and snapshot_row.id <> %L$q$, pg_temp.tid(70), pg_temp.tid(1070))),
  'pid-new-70/' || pg_temp.sha(1001) || '/true', 'under the provider''s id, the checksum, and the time it was stored');
select is(pg_temp.q(pg_catalog.format($q$select identifier_row.kind || ':' || identifier_row.is_primary::text || ':'
    || identifier_row.normalized_value from app.person_identifiers as identifier_row
  where identifier_row.person_id = %L order by identifier_row.kind$q$, pg_temp.tid(70))),
  'linkedin_url:true:https://www.linkedin.com/in/pr-person-70', 'the URL the person already held is kept');
select is(pg_temp.q(pg_catalog.format($q$select identifier_row.is_primary::text || ':' || identifier_row.normalized_value
    || ':' || (identifier_row.provider_connection_id = (select conn_row.id from pr_conn as conn_row))::text
  from app.person_identifiers as identifier_row where identifier_row.person_id = %L
    and identifier_row.kind = 'provider_person_id'$q$, pg_temp.tid(70))),
  'true:pid-new-70:true', 'and the provider''s id was attached, primary because they had none');
select is(pg_temp.q(pg_catalog.format($q$select person_row.current_company_name || '/' || person_row.current_title || '/'
    || person_row.current_headline || '/' || (person_row.current_profile_snapshot_id <> %L)::text
  from app.people as person_row where person_row.id = %L$q$, pg_temp.tid(1070), pg_temp.tid(70))),
  'Mover Target/Principal/A new headline/true', 'the person''s current profile is the new snapshot');
select is(pg_temp.q(pg_catalog.format($q$select move_row.from_name || '/' || move_row.to_name || '/'
    || (move_row.from_market_company_id = %L)::text || '/' || (move_row.to_market_company_id = %L)::text || '/'
    || move_row.moved_month || '/' || (move_row.refresh_id = %L)::text
  from app.person_moves as move_row where move_row.person_id = %L$q$, pg_temp.tid(9002), pg_temp.tid(9001),
  pg_temp.rf(70), pg_temp.tid(70))), 'Mover Origin/Mover Target/true/true/2026-08-01/true',
  'one move names both employers, both tracked companies, the month, and the refresh');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*) from app.person_moves where person_id = %L$q$,
  pg_temp.tid(70))), '1', 'and only one');
select is((select element.value ->> 'reason' || '/' || (element.value ->> 'action')
  from pg_catalog.jsonb_array_elements(pg_temp.wj(pg_catalog.format(
    'select * from private.claim_people_for_career_facts(200, 10000, 1, %L::date, null)', pg_temp.mo()))
    -> 'people') as element (value)
  where element.value ->> 'personId' = pg_temp.tid(70)::text), 'snapshot_changed/build',
  'the career facts claim now names the person as snapshot_changed, so facts are rebuilt');
select is(pg_temp.q(pg_catalog.format($q$select private.person_profile_fresh_at(%L) = (
    select snapshot_row.observed_at from app.person_profile_snapshots as snapshot_row
    where snapshot_row.id = (select person_row.current_profile_snapshot_id from app.people as person_row
      where person_row.id = %L))$q$, pg_temp.tid(70), pg_temp.tid(70))), 'true',
  'the profile is now as new as the answer');
select is(pg_temp.said(pg_temp.rq(70, null, 'again-70')), 'recently_checked:-',
  'and the person is not asked about again for the interval');

-- An identical profile stores nothing and only records the check.
select pg_temp.go(71);
select pg_temp.x(pg_catalog.format($q$update app.people set updated_at = '2026-01-01T00:00:00Z' where id = %L$q$,
  pg_temp.tid(71)));
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(71), 'matched', null, null, null,
  pg_temp.row_for(71, 'Mover Origin', 222, '2022-03', 71, pg_catalog.jsonb_build_object(
    'providerPersonId', 'pid-71', 'firstName', null, 'lastName', null, 'fullName', 'Person 71', 'headline', null,
    'currentTitle', null, 'currentCompanyName', null, 'photoUrl', null)), pg_temp.move_of())),
  'recorded:unchanged:-', 'an identical profile is recorded as unchanged, a move sent with it being ignored');
select is(pg_temp.row_of(pg_temp.rf(71)), 'completed/unchanged/-/1/true', 'the request is completed, unchanged');
select is(pg_temp.store_of(71), '1/2/true', 'no snapshot was added and the current one is the same');
select is(pg_temp.q(pg_catalog.format($q$select (person_row.updated_at = '2026-01-01T00:00:00Z')::text
  from app.people as person_row where person_row.id = %L$q$, pg_temp.tid(71))), 'true', 'the person row was not written');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.cost_micro_usd || '/' || refresh_row.cost_reported::text || '/'
    || (refresh_row.credits_used_milli is null)::text || '/'
    || (refresh_row.result_snapshot_id = refresh_row.previous_snapshot_id)::text
  from app.person_profile_refreshes as refresh_row where refresh_row.id = %L$q$, pg_temp.rf(71))),
  '600000/false/true/true', 'with no credits reported it is charged the reserve as an estimate');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*) from app.person_moves where person_id = %L$q$,
  pg_temp.tid(71))), '0', 'no move was stored');
select is(pg_temp.q(pg_catalog.format($q$select private.person_profile_fresh_at(%L) = refresh_row.checked_at
  from app.person_profile_refreshes as refresh_row where refresh_row.id = %L$q$, pg_temp.tid(71), pg_temp.rf(71))),
  'true', 'the last check is the profile''s date');

-- A new profile at the same employer, an employer that both link to one tracked company, and one with no name.
select pg_temp.go(72);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(72), 'matched', 1000, null, null,
  pg_temp.row_for(72, 'Mover Origin', 222, '2022-03', 1072), null)), 'recorded:changed:-',
  'a profile that differs is changed, and no move is stored when none was found');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*) from app.person_moves where person_id = %L$q$,
  pg_temp.tid(72))), '0', 'none is');
select pg_temp.go(73);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(73), 'matched', 1000, null, null,
  pg_temp.row_for(73, 'Mover Origin Holdings', 222, '2026-08', 1073),
  pg_temp.move_of('{"fromProvider": "exa", "fromProviderCompanyId": "exa-pr-n", "toProviderCompanyId": "222"}'))),
  'recorded:changed:-', 'two employers that link to one tracked company are not a move');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*) from app.person_moves where person_id = %L$q$,
  pg_temp.tid(73))), '0', 'so none is stored');
select pg_temp.go(74);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(74), 'matched', 1000, null, null,
  pg_temp.row_for(74, 'Nowhere', 999, '2026-08', 1074),
  pg_temp.move_of('{"toName": null, "toProviderCompanyId": "999"}'))), 'recorded:changed:-',
  'a move that names no new employer and links to none is not stored, and the door does not fail after storing');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*) from app.person_moves where person_id = %L$q$,
  pg_temp.tid(74))), '0', 'none is stored');
select pg_temp.go(75);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(75), 'matched', 1000, null, null,
  pg_temp.row_for(75, 'Mover Target', 111, '2026-08', 1075),
  pg_temp.move_of('{"fromName": null, "fromProviderCompanyId": null, "toName": "Mover Target", "movedMonth": null}'))),
  'recorded:moved:-', 'a move without the previous name or the month is stored with what it has');
select is(pg_temp.q(pg_catalog.format($q$select (move_row.from_name is null)::text || '/' || (move_row.moved_month is null)::text
    || '/' || (move_row.from_market_company_id is null)::text || '/' || (move_row.to_market_company_id = %L)::text
  from app.person_moves as move_row where move_row.person_id = %L$q$, pg_temp.tid(9001), pg_temp.tid(75))),
  'true/true/true/true', 'its missing parts are null');

-- Nobody found.
select pg_temp.go(76);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(76), 'not_found', null, null, null, null, null)),
  'recorded:not_found:-', 'a person Crustdata does not return is not found');
select is(pg_temp.row_of(pg_temp.rf(76)), 'completed/not_found/-/1/true', 'the request is completed, not found');
select is(pg_temp.store_of(76), '1/1/true', 'the profile and the person are as they were');
select is(pg_temp.said(pg_temp.rq(76, null, 'nf-76')), 'not_found_recently:-', 'and the person waits 90 days');
select is(pg_temp.q(pg_catalog.format($q$select (private.person_profile_fresh_at(%L) < pg_catalog.transaction_timestamp() - interval '129 days')::text
    $q$, pg_temp.tid(76))), 'true', 'a not found check does not make the profile fresher');
select pg_temp.go(77);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(77), 'redacted', null, null, null, null, null)),
  'recorded:not_found:provider_redacted', 'a profile Crustdata redacted is not found, with its own code');
select is(pg_temp.row_of(pg_temp.rf(77)), 'completed/not_found/provider_redacted/1/true', 'and so is the row');
select is(pg_temp.said(pg_temp.rq(77, null, 'nf-77')), 'not_found_recently:-', 'and waits 90 days too');

-- Another person's identity, suppression and a merge that happen between the start and the answer.
select pg_temp.go(78);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(78), 'matched', 1000, null, null,
  pg_temp.row_for(78, 'Mover Target', 111, '2026-08', 1078, '{"providerPersonId": "pid-new-70"}'), null)),
  'recorded:-:identity_conflict', 'an id another person holds is an identity conflict');
select is(pg_temp.store_of(78), '1/1/true', 'and nothing was stored');
select is(pg_temp.row_of(pg_temp.rf(78)), 'failed/-/identity_conflict/1/true', 'the request failed');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.cost_micro_usd || '/' || reservation_row.status
  from app.person_profile_refreshes as refresh_row join app.talent_intelligence_spend_reservations as reservation_row
    on reservation_row.id = refresh_row.reservation_id where refresh_row.id = %L$q$, pg_temp.rf(78))),
  '300000/settled', 'but the call is paid for and settled');
select pg_temp.go(79);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(79), 'matched', 1000, null, null,
  pg_temp.row_for(79, 'Mover Target', 111, '2026-08', 1079,
    '{"linkedinUrl": "https://www.linkedin.com/in/pr-person-1", "providerPersonId": null}'), null)),
  'recorded:-:identity_conflict', 'a URL another person holds is an identity conflict');
select is(pg_temp.store_of(79), '1/1/true', 'and nothing was stored for either');
select pg_temp.go(80, 11);
select pg_temp.x(pg_catalog.format($q$insert into app.company_suppressions (id, company_id, person_id, reason,
    source_type, is_active, created_by_actor_kind, created_by_member_id)
  values (%L, %L, %L, 'client_dnc', 'cpl_manual', true, 'member', %L)$q$,
  pg_temp.tid(3004), pg_temp.rid(1), pg_temp.tid(80), pg_temp.tid(11)));
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(80), 'matched', 1000, null, null,
  pg_temp.row_for(80, 'Mover Target', 111, '2026-08', 1080), pg_temp.move_of())), 'recorded:-:suppressed',
  'a suppression added while the call was out stores nothing');
select is(pg_temp.store_of(80), '1/1/true', 'no snapshot and no identifier');
select is(pg_temp.row_of(pg_temp.rf(80)), 'failed/-/suppressed/1/true', 'the request failed, charged');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*) from app.person_moves where person_id = %L$q$,
  pg_temp.tid(80))), '0', 'and no move was stored');
select pg_temp.go(81);
select pg_temp.x(pg_catalog.format($q$update app.people set merged_into_person_id = %L where id = %L$q$,
  pg_temp.tid(1), pg_temp.tid(81)));
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(81), 'matched', 1000, null, null,
  pg_temp.row_for(81, 'Mover Target', 111, '2026-08', 1081), null)), 'recorded:-:merged',
  'a person merged while the call was out stores nothing');
select is(pg_temp.store_of(81), '1/1/true', 'no snapshot and no identifier');
select pg_temp.go(82);
select pg_temp.x(pg_catalog.format($q$insert into app.person_profile_snapshots (id, person_id, provider_connection_id,
    external_profile_id, profile_schema_version, provider, full_name, profile_json, content_checksum, observed_at)
  values (%L, %L, (select conn_row.id from pr_conn as conn_row), 'pid-new-82', 4, 'crust', 'Person 82',
    '{"schemaVersion": 4}'::jsonb, %L, pg_catalog.transaction_timestamp() - interval '200 days')$q$,
  pg_temp.tid(3082), pg_temp.tid(82), pg_temp.sha(1082)));
select pg_temp.x(pg_catalog.format($q$update app.person_profile_snapshots set profile_json = '{"redacted": true}'::jsonb,
  profile_redacted_at = pg_catalog.transaction_timestamp() where id = %L$q$, pg_temp.tid(3082)));
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(82), 'matched', 1000, null, null,
  pg_temp.row_for(82, 'Mover Target', 111, '2026-08', 1082), null)), 'recorded:-:snapshot_redacted',
  'a profile identical to a snapshot that was redacted is refused');
select is(pg_temp.store_of(82), '2/1/true', 'and the person, their identifiers and their current snapshot are as they were');

-- An Exa person's first refresh stores a Crustdata snapshot beside the Exa one.
select pg_temp.mke(83, 10, 200);
select pg_temp.rq(83, null, 'exa-83');
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(83))), 'admitted:-', 'an Exa person is asked of Crustdata');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(83), 'matched', 1000, null, null,
  pg_temp.row_for(83, 'Mover Origin', 222, '2022-03', 1083), null)), 'recorded:changed:-',
  'and the first answer is a new snapshot, whatever it holds');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(snapshot_row.provider || ':' || snapshot_row.profile_schema_version,
    ',' order by snapshot_row.provider) from app.person_profile_snapshots as snapshot_row
  where snapshot_row.person_id = %L$q$, pg_temp.tid(83))), 'crust:4,exa:5', 'the Exa snapshot is kept beside it');

-- A provider that refuses before any charge: the request goes back to pending, three times at most.
select pg_temp.go(84);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(84), 'refused', null, 5000, 'provider_rate_limited', null, null)),
  'released:-:-', 'a refusal before any charge releases the request');
select is(pg_temp.row_of(pg_temp.rf(84)), 'pending/-/-/1/false', 'it is pending again, its attempt counted, with no reservation');
select is(pg_temp.q(pg_catalog.format($q$select (refresh_row.not_before = pg_catalog.transaction_timestamp() + interval '15 minutes')::text
    || '/' || (refresh_row.dispatched_on is null)::text || '/' || (refresh_row.previous_snapshot_id is null)::text
    || '/' || (refresh_row.provider_connection_id is null)::text
  from app.person_profile_refreshes as refresh_row where refresh_row.id = %L$q$, pg_temp.rf(84))),
  'true/true/true/true', 'it waits at least 15 minutes and the attempt''s fields are cleared');
select is(pg_temp.q(pg_catalog.format($q$select reservation_row.status || '/' || reservation_row.settled_micro_usd
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.idempotency_key = 'person-profile-refresh:' || %L || ':1'$q$, pg_temp.rf(84)::text)),
  'not_sent/0', 'the reservation was given back');
select is(pg_temp.q($q$select (gate_row.cooldown_until > pg_catalog.clock_timestamp())::text
  from app.crust_token_rate_gate as gate_row where gate_row.singleton$q$), 'true',
  'and the account''s pacing cooldown was set from the retry-after');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set not_before = null where id = %L$q$, pg_temp.rf(84)));
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(84))), 'admitted:-', 'it is admitted again');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.attempts || '/' || (refresh_row.reservation_id = reservation_row.id)::text
  from app.person_profile_refreshes as refresh_row join app.talent_intelligence_spend_reservations as reservation_row
    on reservation_row.idempotency_key = 'person-profile-refresh:' || refresh_row.id::text || ':2'
  where refresh_row.id = %L$q$, pg_temp.rf(84))), '2/true', 'under a new key for the second attempt');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(84), 'refused', null, null, 'provider_unavailable', null, null)),
  'released:-:-', 'a second refusal releases it again');
select pg_temp.x(pg_catalog.format($q$update app.person_profile_refreshes set not_before = null where id = %L$q$, pg_temp.rf(84)));
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(84))), 'admitted:-', 'and admitted a third time');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(84), 'refused', null, null, 'provider_unavailable', null, null)),
  'recorded:-:retries_exhausted', 'the third refusal ends it');
select is(pg_temp.row_of(pg_temp.rf(84)), 'not_sent/-/retries_exhausted/3/false', 'not sent, with its three attempts');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*) || '/' || pg_catalog.bool_and(reservation_row.status = 'not_sent')::text
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.idempotency_key like 'person-profile-refresh:' || %L || ':%%'$q$, pg_temp.rf(84)::text)),
  '3/true', 'and none of its three reservations cost anything');
select is(pg_temp.said(pg_temp.rq(84, null, 'after-84')), 'requested:-', 'a request that was never answered holds nobody');

-- Calls that may have been paid for and whose answer is not a profile.
select pg_temp.go(85);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(85), 'ambiguous', null, null, 'provider_timeout', null, null)),
  'recorded:-:provider_timeout', 'a call that timed out is ambiguous');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.status || '/' || refresh_row.cost_micro_usd || '/'
    || refresh_row.cost_reported::text from app.person_profile_refreshes as refresh_row where refresh_row.id = %L$q$,
  pg_temp.rf(85))), 'ambiguous/600000/false', 'it is charged the reserve as an estimate');
select pg_temp.go(86);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(86), 'failed', 1000, null, 'payload_refused', null, null)),
  'recorded:-:payload_refused', 'a profile the normaliser refused is failed with its own code');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.status || '/' || refresh_row.cost_micro_usd || '/'
    || refresh_row.cost_reported::text from app.person_profile_refreshes as refresh_row where refresh_row.id = %L$q$,
  pg_temp.rf(86))), 'failed/300000/true', 'it is charged what Crustdata reported');
select pg_temp.go(87);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(87), 'failed', null, null, 'provider_identity_ambiguous', null, null)),
  'recorded:-:identity_ambiguous', 'several matches are an ambiguous identity');
select pg_temp.go(88);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(88), 'failed', 0, null, 'provider_response_malformed', null, null)),
  'recorded:-:provider_failed', 'any other error is a failed lookup');
select is(pg_temp.q(pg_catalog.format($q$select refresh_row.cost_micro_usd || '/' || refresh_row.cost_reported::text
  from app.person_profile_refreshes as refresh_row where refresh_row.id = %L$q$, pg_temp.rf(88))), '0/true',
  'that Crustdata said cost nothing costs nothing');

-- What the door refuses without writing: the request is still dispatching afterwards.
select pg_temp.go(89);
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089, '{"extra": 1}'), null)), 'invalid_request:-:-',
  'an extra key in the row is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089,
    pg_catalog.jsonb_build_object('profileJson', '{"schemaVersion": 5}'::jsonb)), null)), 'invalid_request:-:-',
  'a profile of schema 5 is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089, '{"contentChecksum": "ABC"}'), null)), 'invalid_request:-:-',
  'a checksum that is not 64 hex characters is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089, '{"linkedinUrl": "http://linkedin.com/in/pr-person-89"}'), null)),
  'invalid_request:-:-', 'a URL that is not canonical is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089, '{"providerPersonId": null, "linkedinUrl": null}'), null)),
  'invalid_request:-:-', 'a row with neither identity is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089, '{"fullName": "  "}'), null)), 'invalid_request:-:-',
  'a blank name is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null, null, null)), 'invalid_request:-:-',
  'a matched answer without its row is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'not_found', null, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089), null)), 'invalid_request:-:-',
  'a row with an answer that has none is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089), pg_temp.move_of('{"movedMonth": "2026-08-15"}'))),
  'invalid_request:-:-', 'a move month that is not a month start is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089), pg_temp.move_of('{"extra": 1}'))), 'invalid_request:-:-',
  'a move with an extra key is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089), pg_temp.move_of('{"fromProvider": "import"}'))),
  'invalid_request:-:-', 'a move from a provider the facts do not read is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'not_found', null, null, null, null, pg_temp.move_of())),
  'invalid_request:-:-', 'a move with an answer that found nobody is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000001, null, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089), null)), 'invalid_request:-:-', 'more than 1000 credits is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, 5, null,
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089), null)), 'invalid_request:-:-',
  'a retry-after with an answer that was not refused is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'refused', null, 86400001, 'provider_rate_limited', null, null)),
  'invalid_request:-:-', 'a retry-after above a day is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'refused', 5, null, 'provider_rate_limited', null, null)),
  'invalid_request:-:-', 'credits with a refusal are refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'failed', null, null, 'bogus', null, null)), 'invalid_request:-:-',
  'an error code the adapter does not report is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'failed', null, null, null, null, null)), 'invalid_request:-:-',
  'a failure without its code is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'ambiguous', null, null, 'provider_rate_limited', null, null)),
  'invalid_request:-:-', 'an ambiguous call is a timeout or unavailable');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'matched', 1000, null, 'payload_refused',
  pg_temp.row_for(89, 'Mover Target', 111, '2026-08', 1089), null)), 'invalid_request:-:-',
  'a matched answer carries no error code');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(89), 'bogus', null, null, null, null, null)), 'invalid_request:-:-',
  'an answer outside the list is refused');
select is(pg_temp.said_rec(pg_temp.rec(null, 'not_found', null, null, null, null, null)), 'invalid_request:-:-',
  'no request is refused');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.tid(9999), 'not_found', null, null, null, null, null)), 'not_found:-:-',
  'a request that does not exist is not found');
select is(pg_temp.row_of(pg_temp.rf(89)), 'dispatching/-/-/1/true', 'the refused calls changed the request not at all');
select is(pg_temp.store_of(89), '1/1/true', 'and stored nothing');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(70), 'not_found', null, null, null, null, null)), 'unchanged:-:-',
  'an answer for a request that was already settled changes nothing');
select is(pg_temp.row_of(pg_temp.rf(70)), 'completed/moved/-/1/true', 'the settled request is as it was');

-- ---------------------------------------------------------------------------
-- Parity with the persist door: the same row stored through a sourcing run for a new person and recorded
-- through a refresh for a twin gives the same identifiers, snapshot and person
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$insert into app.companies (id, name, slug, time_zone, created_by_member_id)
  values (%L, 'Parity Co', 'pr-co-parity', 'America/Toronto', %L)$q$, pg_temp.rid(4), pg_temp.tid(13)));
select pg_temp.x($q$select pg_temp.mk_role(21, 4, 'active')$q$);
set local role provena_migrator;
insert into app.role_brains (id, role_id) values (pg_temp.tid(7001), pg_temp.rid(21));
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id)
values (pg_temp.tid(7002), pg_temp.tid(7001), 1, 'human_edit'::app.brain_version_source, 1,
  'parity-checksum', '{}'::jsonb, pg_temp.tid(13));
update app.role_brains set current_version_id = pg_temp.tid(7002), latest_approved_version_id = pg_temp.tid(7002)
where id = pg_temp.tid(7001);
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (pg_temp.tid(7003), pg_temp.rid(21), pg_temp.tid(7004), pg_temp.tid(7004));
insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
values (pg_temp.tid(7004), pg_temp.tid(7003), 1, 'human_edit'::app.strategy_version_source, pg_temp.tid(7002),
  '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  'Current title includes Engineer', 'No ranking criteria yet', 'Parity fixture', pg_temp.tid(13));
set local role provena_web;

select outcome from private.request_sourcing_run(pg_temp.tid(13), pg_temp.tid(3), pg_temp.rid(21), pg_temp.tid(7004),
  0, 300, null, 'r-parity', pg_catalog.gen_random_uuid()) \gset parity_request_
set local role provena_migrator;
select job_run_id from app.sourcing_runs where role_id = pg_temp.rid(21) \gset parity_run_
set local role provena_worker;
select claim_token from private.claim_sourcing_run(:'parity_run_job_run_id'::uuid) \gset parity_claim_

-- One answer, written for a person X by the persist door and for a twin Y by the refresh.
create function pg_temp.parity_row(p_id text, p_url text) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('providerRank', 1, 'providerPersonId', p_id, 'linkedinUrl', p_url,
    'firstName', 'Parity', 'lastName', 'Person', 'fullName', 'Parity Person', 'headline', 'A new headline',
    'currentTitle', 'Principal', 'currentCompanyName', 'Mover Target', 'photoUrl', 'https://example.test/photo.png',
    'profileJson', pg_temp.profile('Parity Person', 'Mover Target', 111, '2026-08'),
    'contentChecksum', pg_temp.sha(5000), 'matchRank', 1, 'matchScore', null,
    'signalScores', '{"schemaVersion": 1, "criteria": [], "judgementPending": 0, "facts": {"tenure": {"averageMonths": null, "currentMonths": null, "employers": 0}, "trajectory": {"label": "unknown", "promotions": 0, "spanMonths": null}}}'::jsonb)
$function$;
grant execute on function pg_temp.parity_row(text, text) to public;
select persisted_count from private.persist_sourcing_run_chunk(:'parity_run_job_run_id'::uuid,
  :'parity_claim_claim_token'::uuid, pg_catalog.jsonb_build_array(
    pg_temp.parity_row('par-x', 'https://www.linkedin.com/in/par-x'))) \gset parity_chunk_
set local role provena_migrator;
select is(:'parity_chunk_persisted_count'::integer, 1, 'the persist door stored the row for a new person');

insert into app.people (id, full_name) values (pg_temp.tid(95), 'Parity Person');
insert into app.person_profile_snapshots (id, person_id, provider_connection_id, external_profile_id,
  profile_schema_version, provider, full_name, profile_json, content_checksum, observed_at)
values (pg_temp.tid(1095), pg_temp.tid(95), (select conn_row.id from pr_conn as conn_row), 'par-y-old', 4, 'crust',
  'Parity Person', pg_temp.profile('Parity Person', 'Mover Origin', 222, '2022-03'), pg_temp.sha(95),
  pg_catalog.transaction_timestamp() - interval '130 days');
update app.people set current_profile_snapshot_id = pg_temp.tid(1095) where id = pg_temp.tid(95);
insert into app.person_identifiers (person_id, kind, provider_connection_id, raw_value, normalized_value, is_primary,
  first_seen_at, last_seen_at)
values (pg_temp.tid(95), 'linkedin_url', null, 'https://www.linkedin.com/in/par-y', 'https://www.linkedin.com/in/par-y',
  true, pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp());
select pg_temp.rq(95, null, 'par-y');
select pg_temp.gate();
select is(pg_temp.brief(pg_temp.bg(pg_temp.rf(95))), 'admitted:-', 'the twin''s request is admitted');
select is(pg_temp.said_rec(pg_temp.rec(pg_temp.rf(95), 'matched', 1000, null, null,
  pg_temp.parity_row('par-y', 'https://www.linkedin.com/in/par-y') - 'providerRank' - 'matchRank' - 'matchScore'
    - 'signalScores', null)), 'recorded:changed:-', 'the record door stored the same row for the twin');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(identifier_row.kind || ':' || identifier_row.is_primary::text
    || ':' || (identifier_row.raw_value = identifier_row.normalized_value)::text || ':'
    || (identifier_row.provider_connection_id is null)::text || ':'
    || pg_catalog.regexp_replace(identifier_row.normalized_value, 'par-[xy]', 'par-N'), ',' order by identifier_row.kind)
  from app.person_identifiers as identifier_row where identifier_row.person_id = (
    select identifier_row2.person_id from app.person_identifiers as identifier_row2
    where identifier_row2.normalized_value = %L)$q$, 'par-x')),
  pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(identifier_row.kind || ':' || identifier_row.is_primary::text
    || ':' || (identifier_row.raw_value = identifier_row.normalized_value)::text || ':'
    || (identifier_row.provider_connection_id is null)::text || ':'
    || pg_catalog.regexp_replace(identifier_row.normalized_value, 'par-[xy]', 'par-N'), ',' order by identifier_row.kind)
  from app.person_identifiers as identifier_row where identifier_row.person_id = %L$q$, pg_temp.tid(95))),
  'the identifiers are the same: kind, primary, raw, connection and normalised value');
select is(pg_temp.q($q$select (to_jsonb(snapshot_row) - 'id' - 'person_id' - 'external_profile_id' - 'created_at'
    - 'observed_at')::text from app.person_profile_snapshots as snapshot_row
  where snapshot_row.external_profile_id = 'par-x'$q$),
  pg_temp.q($q$select (to_jsonb(snapshot_row) - 'id' - 'person_id' - 'external_profile_id' - 'created_at'
    - 'observed_at')::text from app.person_profile_snapshots as snapshot_row
  where snapshot_row.external_profile_id = 'par-y'$q$),
  'the snapshots are the same in every column but their ids, person and time');
select is(pg_temp.q($q$select (snapshot_row.observed_at = pg_catalog.transaction_timestamp())::text
  from app.person_profile_snapshots as snapshot_row where snapshot_row.external_profile_id = 'par-x'$q$),
  pg_temp.q($q$select (snapshot_row.observed_at = pg_catalog.transaction_timestamp())::text
  from app.person_profile_snapshots as snapshot_row where snapshot_row.external_profile_id = 'par-y'$q$),
  'and both are dated to the transaction that stored them');
select is(pg_temp.q($q$select (to_jsonb(person_row) - 'id' - 'created_at' - 'updated_at' - 'current_profile_snapshot_id')::text
  from app.people as person_row where person_row.id = (select identifier_row.person_id
    from app.person_identifiers as identifier_row where identifier_row.normalized_value = 'par-x')$q$),
  pg_temp.q(pg_catalog.format($q$select (to_jsonb(person_row) - 'id' - 'created_at' - 'updated_at' - 'current_profile_snapshot_id')::text
  from app.people as person_row where person_row.id = %L$q$, pg_temp.tid(95))),
  'the people are the same in every column but their ids and times');
select is(pg_temp.q(pg_catalog.format($q$select (person_row.current_profile_snapshot_id =
    (select snapshot_row.id from app.person_profile_snapshots as snapshot_row
      where snapshot_row.external_profile_id = 'par-y'))::text
  from app.people as person_row where person_row.id = %L$q$, pg_temp.tid(95))), 'true',
  'and the twin''s current snapshot is the new one');

-- ---------------------------------------------------------------------------
-- What a Member sees
-- ---------------------------------------------------------------------------

create function pg_temp.ld(p_person integer) returns jsonb language sql as $function$
  select pg_temp.jj(pg_catalog.format('select * from private.load_person_profile_refreshes(%L, %L, %L)',
    pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(p_person)))
$function$;
grant execute on function pg_temp.ld(integer) to public;
select is(pg_temp.jj(pg_catalog.format('select * from private.load_person_profile_refreshes(%L, %L, %L)',
  pg_temp.tid(11), pg_temp.tid(2), pg_temp.tid(70))) ->> 'outcome', 'actor_forbidden',
  'a wrong pair is refused first');
select is(pg_temp.jj(pg_catalog.format('select * from private.load_person_profile_refreshes(%L, %L, %L)',
  pg_temp.tid(12), pg_temp.tid(2), pg_temp.tid(9999))) ->> 'outcome', 'actor_forbidden',
  'and before the person is looked for');
select is(pg_temp.ld(9999) ->> 'outcome', 'person_not_found', 'a person that does not exist is not found');
select is(pg_temp.jj(pg_catalog.format('select * from private.load_person_profile_refreshes(%L, %L, null)',
  pg_temp.tid(11), pg_temp.tid(1))) ->> 'outcome', 'person_not_found', 'no person is not found');
select is(pg_temp.ld(70) ->> 'outcome', 'loaded', 'a person is loaded');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
  from pg_catalog.jsonb_object_keys(pg_temp.ld(70) -> 'refresh_json') as key_row (key)),
  'lastCheckedAt,lastOutcome,moves,nextEligibleAt,openRefresh,personId,profileObservedAt,refreshable,refreshes,stale',
  'the document has exactly these keys');
select is(pg_temp.ld(70) #>> '{refresh_json,lastOutcome}', 'moved', 'the last outcome is the move');
select is(pg_temp.ld(70) #>> '{refresh_json,stale}', 'false', 'the profile is not stale');
select is(pg_temp.ld(70) #>> '{refresh_json,refreshable}', 'true', 'the person can be refreshed');
select is(pg_temp.ld(70) #>> '{refresh_json,openRefresh}', null, 'no request is open');
select is(pg_temp.q(pg_catalog.format($q$select (%L::jsonb #>> '{refresh_json,nextEligibleAt}')::timestamptz
    = (select refresh_row.checked_at + interval '30 days' from app.person_profile_refreshes as refresh_row
      where refresh_row.id = %L)$q$, pg_temp.ld(70), pg_temp.rf(70))), 'true',
  'a new request may be made 30 days after the check');
select is(pg_temp.q(pg_catalog.format($q$select (%L::jsonb #>> '{refresh_json,lastCheckedAt}')::timestamptz
    = (select refresh_row.checked_at from app.person_profile_refreshes as refresh_row where refresh_row.id = %L)
    and (%L::jsonb #>> '{refresh_json,profileObservedAt}')::timestamptz = pg_catalog.transaction_timestamp()$q$,
  pg_temp.ld(70), pg_temp.rf(70), pg_temp.ld(70))), 'true', 'the last check and the profile''s date are the answer''s');
select is(pg_temp.ld(70) #>> '{refresh_json,moves,0,fromName}', 'Mover Origin', 'the move names the previous employer');
select is(pg_temp.ld(70) #>> '{refresh_json,moves,0,toName}', 'Mover Target', 'and the new one');
select is(pg_temp.ld(70) #>> '{refresh_json,moves,0,movedMonth}', '2026-08-01', 'and the month');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
  from pg_catalog.jsonb_object_keys(pg_temp.ld(70) #> '{refresh_json,moves,0}') as key_row (key)),
  'detectedAt,fromMarketCompanyId,fromName,movedMonth,toMarketCompanyId,toName', 'a move has exactly these keys');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
  from pg_catalog.jsonb_object_keys(pg_temp.ld(70) #> '{refresh_json,refreshes,0}') as key_row (key)),
  'checkedAt,outcome,refreshId,requestedAt,requestedFor,resultCode,roleId,status', 'a refresh has exactly these keys');
select is(pg_catalog.jsonb_array_length(pg_temp.ld(70) #> '{refresh_json,refreshes}'), 1,
  'the one request of the person is listed');
select is(pg_temp.ld(70) #>> '{refresh_json,refreshes,0,status}', 'completed', 'with its status');
select is(pg_temp.ld(70)::text ~* '(cost|reserv|idempotency|credit|snapshot|memberid|connection)', false,
  'the document names no cost, reservation, key, credit, snapshot, Member id or connection');
select pg_temp.mkc(96);
select is(pg_temp.ld(96) #>> '{refresh_json,stale}', 'true', 'a profile 130 days old is stale');
select is(pg_temp.ld(96) #>> '{refresh_json,lastOutcome}', null, 'a person never checked has no last outcome');
select is(pg_temp.ld(96) #>> '{refresh_json,nextEligibleAt}', null, 'and may be asked now');
select is(pg_temp.ld(96) #> '{refresh_json,refreshes}', '[]'::jsonb, 'with no refresh');
select is(pg_temp.ld(96) #> '{refresh_json,moves}', '[]'::jsonb, 'and no move');
select pg_temp.rq(96, null, 'ld-96');
select is(pg_temp.ld(96) #>> '{refresh_json,openRefresh,status}', 'pending', 'an open request is shown');
select is(pg_temp.ld(3) #>> '{refresh_json,refreshable}', 'false', 'an imported profile is shown as not refreshable');
select is(pg_temp.ld(76) #>> '{refresh_json,lastOutcome}', 'not_found', 'a not found check is shown');
-- The latest ten refreshes and the latest five moves.
select pg_temp.mkc(97);
select pg_temp.done(97, 'failed', null, 'provider_failed', 40 + n, 'ten-f-' || n::text)
  from pg_catalog.generate_series(1, 6) as series (n);
select pg_temp.done(97, 'completed', 'moved', null, 50 + n, 'ten-m-' || n::text)
  from pg_catalog.generate_series(1, 6) as series (n);
select pg_temp.x(pg_catalog.format($q$insert into app.person_moves (person_id, refresh_id, from_name, to_name, detected_at)
  select %L, refresh_row.id, 'Old ' || refresh_row.idempotency_key, 'New ' || refresh_row.idempotency_key,
    refresh_row.checked_at from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = %L and refresh_row.status = 'completed'$q$, pg_temp.tid(97), pg_temp.tid(97)));
select is(pg_catalog.jsonb_array_length(pg_temp.ld(97) #> '{refresh_json,refreshes}'), 10,
  'a person with twelve refreshes shows the latest ten');
select is(pg_catalog.jsonb_array_length(pg_temp.ld(97) #> '{refresh_json,moves}'), 5,
  'and the latest five of six moves');
select is(pg_temp.ld(97) #>> '{refresh_json,moves,0,toName}', 'New fx:ten-m-1', 'the newest move comes first');
select is(pg_temp.ld(97) #>> '{refresh_json,refreshes,0,status}', 'failed',
  'the newest refresh comes first');

select * from finish();
rollback;
