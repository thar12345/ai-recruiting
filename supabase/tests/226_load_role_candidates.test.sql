-- PRO-468: the Candidates tab reads a Role's whole candidate pipeline through
-- private.load_role_candidates: a summary row with per-state counts, then one
-- page of candidacies.
begin;

select plan(61);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261021003621'
    and revision.minimum_runtime_revision = '20261019064524'
    and revision.release_sha is null),
  'the role candidates revision keeps the previous runtime floor');

select has_function('private', 'load_role_candidates',
  array['uuid','uuid','uuid','text','integer','integer'],
  'the role candidates read door exists');
select ok((select function_row.prosecdef
    and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
    and function_row.proconfig = array['search_path=""']::text[]
    and function_row.provolatile = 's'
  from pg_catalog.pg_proc as function_row
  where function_row.oid = pg_catalog.to_regprocedure(
    'private.load_role_candidates(uuid,uuid,uuid,text,integer,integer)')),
  'the door is a stable empty-path definer owned by the migrator');

select function_privs_are('private', 'load_role_candidates',
  array['uuid','uuid','uuid','text','integer','integer'], 'provena_web',
  array['EXECUTE'], 'the web runtime can read role candidates');
select function_privs_are('private', 'load_role_candidates',
  array['uuid','uuid','uuid','text','integer','integer'], 'provena_worker',
  array[]::text[], 'the worker runtime cannot read role candidates');
select function_privs_are('private', 'load_role_candidates',
  array['uuid','uuid','uuid','text','integer','integer'], 'authenticated',
  array[]::text[], 'the browser role cannot read role candidates');
select function_privs_are('private', 'load_role_candidates',
  array['uuid','uuid','uuid','text','integer','integer'], 'anon',
  array[]::text[], 'the anonymous role cannot read role candidates');
select function_privs_are('private', 'load_role_candidates',
  array['uuid','uuid','uuid','text','integer','integer'], 'provena_backup',
  array[]::text[], 'the backup role cannot read role candidates');

\set member_id 00000000-0000-4000-8000-000000022511
\set auth_id 00000000-0000-4000-8000-000000022501
\set revoked_member_id 00000000-0000-4000-8000-000000022512
\set revoked_auth_id 00000000-0000-4000-8000-000000022502
\set role_id 00000000-0000-4000-8000-000000022531
\set other_role_id 00000000-0000-4000-8000-000000022532
\set archived_role_id 00000000-0000-4000-8000-000000022533
\set archived_company_role_id 00000000-0000-4000-8000-000000022534
\set empty_role_id 00000000-0000-4000-8000-000000022535
\set c51 00000000-0000-4000-8000-000000022551
\set c52 00000000-0000-4000-8000-000000022552
\set c53 00000000-0000-4000-8000-000000022553
\set c54 00000000-0000-4000-8000-000000022554
\set c55 00000000-0000-4000-8000-000000022555
\set c56 00000000-0000-4000-8000-000000022556
\set c57 00000000-0000-4000-8000-000000022557
\set c58 00000000-0000-4000-8000-000000022558

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000022501'),
  ('00000000-0000-4000-8000-000000022502');

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000022511', '00000000-0000-4000-8000-000000022501',
   'candidates-225@example.test', 'Candidates Member', 'active', null),
  ('00000000-0000-4000-8000-000000022512', '00000000-0000-4000-8000-000000022502',
   'candidates-225-revoked@example.test', 'Revoked Member', 'revoked',
   '2026-08-01 00:00:00+00');
insert into app.companies (id, name, slug, time_zone, status, created_by_member_id, archived_at) values
  ('00000000-0000-4000-8000-000000022521', 'Candidates Company', 'candidates-company-225', 'UTC',
   'active', '00000000-0000-4000-8000-000000022511', null),
  ('00000000-0000-4000-8000-000000022522', 'Candidates Archived Company',
   'candidates-archived-company-225', 'UTC', 'archived',
   '00000000-0000-4000-8000-000000022511', '2026-08-02 00:00:00+00');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id,
  archived_at, paused_at) values
  ('00000000-0000-4000-8000-000000022531', '00000000-0000-4000-8000-000000022521',
   'Candidates Role', 'active', 'UTC', '00000000-0000-4000-8000-000000022511', null, null),
  ('00000000-0000-4000-8000-000000022532', '00000000-0000-4000-8000-000000022521',
   'Candidates Other Role', 'active', 'UTC', '00000000-0000-4000-8000-000000022511', null, null),
  ('00000000-0000-4000-8000-000000022533', '00000000-0000-4000-8000-000000022521',
   'Candidates Archived Role', 'archived', 'UTC', '00000000-0000-4000-8000-000000022511',
   '2026-08-03 00:00:00+00', null),
  ('00000000-0000-4000-8000-000000022534', '00000000-0000-4000-8000-000000022522',
   'Candidates Role In Archived Company', 'active', 'UTC',
   '00000000-0000-4000-8000-000000022511', null, null),
  ('00000000-0000-4000-8000-000000022535', '00000000-0000-4000-8000-000000022521',
   'Candidates Empty Role', 'active', 'UTC', '00000000-0000-4000-8000-000000022511', null, null);
insert into app.people (id, full_name, current_title, current_company_name) values
  ('00000000-0000-4000-8000-000000022541', 'Ada Pipeline', 'Staff Engineer', 'Northwind'),
  ('00000000-0000-4000-8000-000000022542', 'Bea Pipeline', 'Designer', null),
  ('00000000-0000-4000-8000-000000022543', 'Cy Pipeline', null, 'Contoso'),
  ('00000000-0000-4000-8000-000000022544', 'Di Pipeline', null, null),
  ('00000000-0000-4000-8000-000000022545', 'Ed Pipeline', null, null),
  ('00000000-0000-4000-8000-000000022546', 'Flo Pipeline', null, null),
  ('00000000-0000-4000-8000-000000022547', 'Gus Other Role', null, null),
  ('00000000-0000-4000-8000-000000022548', 'Hal Archived Role', null, null);

-- Each candidacy is written as its event history, owner side, so the fixture
-- does not depend on the doors that normally produce it. The current state
-- began at p_base plus one hour per recorded state.
create function pg_temp.seed_candidacy(
  p_number integer, p_role uuid, p_company uuid, p_person uuid,
  p_states text[], p_base timestamptz)
returns void
language plpgsql
as $function$
declare
  candidacy_id uuid := ('00000000-0000-4000-8000-0000000225'
    || pg_catalog.lpad(p_number::text, 2, '0'))::uuid;
  step integer;
begin
  insert into app.candidacies (id, role_id, person_id, current_pipeline_state,
    current_state_event_id, surfaced_at)
  values (candidacy_id, p_role, p_person,
    p_states[pg_catalog.cardinality(p_states)]::app.candidate_pipeline_state,
    ('00000000-0000-4000-8000-00000225' || pg_catalog.lpad(p_number::text, 2, '0')
      || pg_catalog.lpad(pg_catalog.cardinality(p_states)::text, 2, '0'))::uuid,
    p_base);
  for step in 1..pg_catalog.cardinality(p_states) loop
    insert into app.candidate_state_events (id, candidacy_id, sequence_number,
      role_id, company_id, from_state, to_state, actor_kind, source_type, reason, occurred_at)
    values (
      ('00000000-0000-4000-8000-00000225' || pg_catalog.lpad(p_number::text, 2, '0')
        || pg_catalog.lpad(step::text, 2, '0'))::uuid,
      candidacy_id, step, p_role, p_company,
      case when step = 1 then null
        else p_states[step - 1]::app.candidate_pipeline_state end,
      p_states[step]::app.candidate_pipeline_state,
      'system', 'pgtap-225',
      case when p_states[step] in ('cpl_rejected', 'client_passed')
        then 'Synthetic fixture reason' end,
      p_base + step * interval '1 hour');
  end loop;
end
$function$;

select pg_temp.seed_candidacy(51, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000022521', '00000000-0000-4000-8000-000000022541',
  array['surfaced'], '2026-09-01 09:00:00+00');
select pg_temp.seed_candidacy(52, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000022521', '00000000-0000-4000-8000-000000022542',
  array['surfaced','cpl_approved'], '2026-09-01 09:00:00+00');
select pg_temp.seed_candidacy(53, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000022521', '00000000-0000-4000-8000-000000022543',
  array['surfaced','cpl_approved','published','in_sequence'], '2026-09-02 09:00:00+00');
select pg_temp.seed_candidacy(54, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000022521', '00000000-0000-4000-8000-000000022544',
  array['surfaced','cpl_approved','published','in_sequence'], '2026-09-02 09:00:00+00');
select pg_temp.seed_candidacy(55, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000022521', '00000000-0000-4000-8000-000000022545',
  array['surfaced','cpl_approved','published','replied','submitted','client_approved',
    'introduced','hired'], '2026-09-03 09:00:00+00');
select pg_temp.seed_candidacy(56, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000022521', '00000000-0000-4000-8000-000000022546',
  array['surfaced','cpl_approved','cpl_rejected'], '2026-08-30 09:00:00+00');
select pg_temp.seed_candidacy(57, :'other_role_id'::uuid,
  '00000000-0000-4000-8000-000000022521', '00000000-0000-4000-8000-000000022547',
  array['surfaced'], '2026-09-04 09:00:00+00');
select pg_temp.seed_candidacy(58, :'archived_role_id'::uuid,
  '00000000-0000-4000-8000-000000022521', '00000000-0000-4000-8000-000000022548',
  array['surfaced','cpl_approved'], '2026-09-04 09:00:00+00');

update app.candidacies set current_tier = 1, current_score = 87.5 where id = :'c52'::uuid;
update app.candidacies set current_tier = 3, current_score = 12.3456 where id = :'c55'::uuid;

-- A LinkedIn-only membership on one candidate and a pending one on another.
insert into app.campaigns (id, company_id, role_id, status, created_by_member_id)
values ('00000000-0000-4000-8000-000000022591', '00000000-0000-4000-8000-000000022521',
  :'role_id'::uuid, 'draft', '00000000-0000-4000-8000-000000022511');
insert into app.campaign_versions (id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash)
values ('00000000-0000-4000-8000-000000022592', '00000000-0000-4000-8000-000000022591',
  '00000000-0000-4000-8000-000000022521', 1, 1, '00000000-0000-4000-8000-000000022511',
  'cpl_edited', private.campaign_sequence_content_hash('[]'::jsonb));
insert into app.campaign_publication_batches (id, campaign_id, campaign_version_id,
  published_by_member_id, idempotency_key, confirmed_at, request_hash)
values ('00000000-0000-4000-8000-000000022593', '00000000-0000-4000-8000-000000022591',
  '00000000-0000-4000-8000-000000022592', '00000000-0000-4000-8000-000000022511',
  'candidates-225-fixture', pg_catalog.now(),
  private.campaign_publication_request_hash(array[:'c53'::uuid, :'c54'::uuid]));
insert into app.campaign_memberships (id, campaign_id, campaign_version_id, publication_batch_id,
  candidacy_id, role_id, person_id, status, linkedin_only_at, published_at) values
  ('00000000-0000-4000-8000-000000022594', '00000000-0000-4000-8000-000000022591',
   '00000000-0000-4000-8000-000000022592', '00000000-0000-4000-8000-000000022593',
   :'c53'::uuid, :'role_id'::uuid, '00000000-0000-4000-8000-000000022543',
   'linkedin_only', '2026-09-02 14:00:00+00', pg_catalog.now()),
  ('00000000-0000-4000-8000-000000022595', '00000000-0000-4000-8000-000000022591',
   '00000000-0000-4000-8000-000000022592', '00000000-0000-4000-8000-000000022593',
   :'c54'::uuid, :'role_id'::uuid, '00000000-0000-4000-8000-000000022544',
   'pending_enrichment', null, pg_catalog.now());
reset role;

set local role provena_web;

-- Refusals are closed outcomes, one row, nothing else.
select is((select pg_catalog.count(*)::integer from private.load_role_candidates(
  :'member_id'::uuid, pg_catalog.gen_random_uuid(), :'role_id'::uuid, null, 0, 50)),
  1, 'a wrong auth user gets one row');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, pg_catalog.gen_random_uuid(), :'role_id'::uuid, null, 0, 50) as candidates),
  'actor_forbidden', 'a wrong auth user cannot read role candidates');
select is((select candidates.outcome from private.load_role_candidates(
  :'revoked_member_id'::uuid, :'revoked_auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates),
  'actor_forbidden', 'a revoked Member cannot read role candidates');
select is((select candidates.row_json is null and candidates.summary_json is null
  from private.load_role_candidates(
    :'revoked_member_id'::uuid, :'revoked_auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates),
  true, 'a refusal carries no payload');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, pg_catalog.gen_random_uuid(), null, 0, 50) as candidates),
  'role_not_found', 'an unknown Role reads as not found');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'archived_company_role_id'::uuid, null, 0, 50) as candidates),
  'role_not_found', 'a Role in an archived Company reads as not found');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, 'not_a_state', 0, 50) as candidates),
  'invalid_request', 'an unknown state is refused');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, '', 0, 50) as candidates),
  'invalid_request', 'an empty state is refused');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, -1, 50) as candidates),
  'invalid_request', 'a negative offset is refused');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, null, 50) as candidates),
  'invalid_request', 'a missing offset is refused');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 0) as candidates),
  'invalid_request', 'a zero limit is refused');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 101) as candidates),
  'invalid_request', 'a limit over one hundred is refused');
select is((select candidates.outcome from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, null) as candidates),
  'invalid_request', 'a missing limit is refused');
select is((select pg_catalog.count(*)::integer from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, 'not_a_state', 0, 50)),
  1, 'an invalid request gets one row');

-- A Role with no candidacies: one loaded summary row, all sixteen counts zero.
select is((select pg_catalog.count(*)::integer from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'empty_role_id'::uuid, null, 0, 50)),
  1, 'an empty Role reads as a single summary row');
select is((select candidates.outcome || ':' || coalesce(candidates.row_json::text, 'null')
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'empty_role_id'::uuid, null, 0, 50) as candidates),
  'loaded:null', 'the empty summary row is loaded with no candidacy');
select is((select candidates.summary_json - 'stateCounts' from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'empty_role_id'::uuid, null, 0, 50) as candidates),
  pg_catalog.jsonb_build_object('roleId', :'empty_role_id', 'total', 0, 'filteredTotal', 0,
    'offset', 0, 'limit', 50, 'pageCount', 0),
  'the empty summary has no total and no pages');
select is((select pg_catalog.count(*)::integer
    from private.load_role_candidates(
      :'member_id'::uuid, :'auth_id'::uuid, :'empty_role_id'::uuid, null, 0, 50) as candidates,
      pg_catalog.jsonb_each_text(candidates.summary_json -> 'stateCounts') as state_count
    where state_count.value = '0'),
  16, 'the empty summary counts all sixteen states as zero');

-- The seeded Role: summary first, then one row per candidacy.
select is((select pg_catalog.count(*)::integer from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50)),
  7, 'the Role reads as a summary row and six candidacies');
select is((select candidates.row_json is null
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50)
    with ordinality as candidates(outcome, row_json, summary_json, ordinal)
  where candidates.ordinal = 1),
  true, 'the summary row comes first');
select is((select pg_catalog.array_agg(distinct candidates.outcome)
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates),
  array['loaded'], 'every row is loaded');
select is((select pg_catalog.array_agg(key order by key)
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates,
    pg_catalog.jsonb_object_keys(candidates.summary_json) as key
  where candidates.summary_json is not null),
  array['filteredTotal','limit','offset','pageCount','roleId','stateCounts','total'],
  'the summary carries exactly the documented keys');
select is((select candidates.summary_json - 'stateCounts' from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.summary_json is not null),
  pg_catalog.jsonb_build_object('roleId', :'role_id', 'total', 6, 'filteredTotal', 6,
    'offset', 0, 'limit', 50, 'pageCount', 1),
  'the summary totals the Role and counts one page');
select is((select candidates.summary_json -> 'stateCounts' from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.summary_json is not null),
  '{"surfaced":1,"cpl_approved":1,"cpl_rejected":1,"published":0,"in_sequence":2,
    "replied":0,"submitted":0,"client_approved":0,"client_passed":0,"introduced":0,
    "scheduled":0,"interviewing":0,"offer":0,"hired":1,"offer_declined":0,
    "rejected_by_client":0}'::jsonb,
  'the state counts match the Role''s candidacies and name all sixteen states');
select is((select pg_catalog.array_agg(candidates.row_json ->> 'candidacyId'
    order by candidates.ordinal)
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50)
    with ordinality as candidates(outcome, row_json, summary_json, ordinal)
  where candidates.row_json is not null),
  array[:'c55', :'c53', :'c54', :'c52', :'c51', :'c56'],
  'candidacies come newest state change first, then by candidacy id');
select is((select pg_catalog.array_agg(key order by key)
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates,
    pg_catalog.jsonb_object_keys(candidates.row_json) as key
  where candidates.row_json ->> 'candidacyId' = :'c51'),
  array['candidacyId','currentCompanyName','currentState','currentTitle','fullName',
    'linkedinOnly','lockVersion','personId','score','stateSince','tier'],
  'each row carries exactly the documented keys');
select is((select candidates.row_json - 'stateSince' from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c51'),
  pg_catalog.jsonb_build_object(
    'candidacyId', :'c51', 'personId', '00000000-0000-4000-8000-000000022541',
    'fullName', 'Ada Pipeline', 'currentTitle', 'Staff Engineer',
    'currentCompanyName', 'Northwind', 'currentState', 'surfaced', 'tier', null,
    'score', null, 'lockVersion', '0', 'linkedinOnly', false),
  'an unscored candidacy passes its name, title, company and null tier and score through');
select is((select (candidates.row_json ->> 'stateSince')::timestamptz
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c51'),
  '2026-09-01 10:00:00+00'::timestamptz, 'stateSince is when the current state began');
select is((select candidates.row_json ->> 'stateSince' is not null
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c56'),
  true, 'a candidacy that moved on carries the time of its latest state');
select is((select (candidates.row_json ->> 'stateSince')::timestamptz
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c56'),
  '2026-08-30 12:00:00+00'::timestamptz, 'stateSince follows the current state event, not the first');
select is((select pg_catalog.jsonb_build_array(candidates.row_json -> 'tier', candidates.row_json -> 'score')
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c52'),
  '[1,"87.5000"]'::jsonb, 'a scored candidacy returns its tier and its score as text');
select is((select candidates.row_json -> 'score'
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c55'),
  '"12.3456"'::jsonb, 'the score keeps its four decimals');
select is((select candidates.row_json -> 'currentTitle'
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c53'),
  'null'::jsonb, 'a missing title stays null');
select is((select candidates.row_json ->> 'currentCompanyName'
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c53'),
  'Contoso', 'a missing title does not hide the company');
select is((select (candidates.row_json ->> 'linkedinOnly')::boolean
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c53'),
  true, 'a LinkedIn-only membership flags its candidacy');
select is((select (candidates.row_json ->> 'linkedinOnly')::boolean
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c54'),
  false, 'a membership in another status does not');
select is((select (candidates.row_json ->> 'linkedinOnly')::boolean
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' = :'c52'),
  false, 'a candidacy with no membership is not LinkedIn only');
select is((select pg_catalog.count(*)::integer
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json ->> 'candidacyId' in (:'c57', :'c58')),
  0, 'candidacies of another Role never appear');

-- State filter: the rows narrow, the counts do not.
select is((select pg_catalog.array_agg(candidates.row_json ->> 'candidacyId'
    order by candidates.ordinal)
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, 'in_sequence', 0, 50)
    with ordinality as candidates(outcome, row_json, summary_json, ordinal)
  where candidates.row_json is not null),
  array[:'c53', :'c54'], 'a state filter lists only candidacies in that state');
select is((select candidates.summary_json - 'stateCounts' from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, 'in_sequence', 0, 50) as candidates
  where candidates.summary_json is not null),
  pg_catalog.jsonb_build_object('roleId', :'role_id', 'total', 6, 'filteredTotal', 2,
    'offset', 0, 'limit', 50, 'pageCount', 1),
  'a state filter keeps the Role total and reports the filtered total');
select is((select candidates.summary_json -> 'stateCounts' ->> 'surfaced'
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, 'in_sequence', 0, 50) as candidates
  where candidates.summary_json is not null),
  '1', 'a state filter does not change the other states'' counts');
select is((select pg_catalog.count(*)::integer from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, 'offer', 0, 50)),
  1, 'a state with no candidacies reads as the summary row alone');
select is((select candidates.summary_json ->> 'filteredTotal' || '/' || (candidates.summary_json ->> 'pageCount')
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, 'offer', 0, 50) as candidates),
  '0/0', 'a state with no candidacies has no pages');
select is((select pg_catalog.array_agg(candidates.row_json ->> 'candidacyId')
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, 'hired', 0, 50) as candidates
  where candidates.row_json is not null),
  array[:'c55'], 'a final outcome filters like any other state');

-- Pagination.
select is((select pg_catalog.array_agg(candidates.row_json ->> 'candidacyId'
    order by candidates.ordinal)
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 2, 2)
    with ordinality as candidates(outcome, row_json, summary_json, ordinal)
  where candidates.row_json is not null),
  array[:'c54', :'c52'], 'offset and limit select a page of the ordered list');
select is((select candidates.summary_json - 'stateCounts' from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 2, 2) as candidates
  where candidates.summary_json is not null),
  pg_catalog.jsonb_build_object('roleId', :'role_id', 'total', 6, 'filteredTotal', 6,
    'offset', 2, 'limit', 2, 'pageCount', 3),
  'the summary reports the offset, the limit and the page count');
select is((select pg_catalog.count(*)::integer from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 6, 2)),
  1, 'a page past the end reads as the summary row alone');
select is((select pg_catalog.count(*)::integer from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null, 0, 1)),
  2, 'a limit of one returns one candidacy after the summary');

-- Other Roles.
select is((select candidates.summary_json ->> 'total' from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_role_id'::uuid, null, 0, 50) as candidates
  where candidates.summary_json is not null),
  '1', 'another Role of the Company counts only its own candidacies');
select is((select candidates.row_json ->> 'candidacyId' from private.load_role_candidates(
  :'member_id'::uuid, :'auth_id'::uuid, :'archived_role_id'::uuid, null, 0, 50) as candidates
  where candidates.row_json is not null),
  :'c58', 'an archived Role in an active Company stays readable');
select is((select candidates.summary_json -> 'stateCounts' ->> 'cpl_approved'
  from private.load_role_candidates(
    :'member_id'::uuid, :'auth_id'::uuid, :'archived_role_id'::uuid, null, 0, 50) as candidates
  where candidates.summary_json is not null),
  '1', 'an archived Role counts its candidacies');

-- The read changes nothing.
reset role;
select is((select pg_catalog.count(*)::integer from app.candidacies
  where role_id = :'role_id'::uuid), 6, 'the read left the Role''s candidacies as they were');
select is((select pg_catalog.count(*)::integer from app.candidate_state_events
  where source_type = 'pgtap-225'), 25, 'the read wrote no state event');

select * from finish();
rollback;
