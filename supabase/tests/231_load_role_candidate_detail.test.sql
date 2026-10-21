-- PRO-469: the Candidates tab slide-over reads one candidacy of a Role through
-- private.load_role_candidate_detail: the saved profile and the state history.
begin;

select plan(55);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261021165008'
    and revision.minimum_runtime_revision = '20261021042258'
    and revision.release_sha is null),
  'the candidate detail revision keeps the previous runtime floor');

select has_function('private', 'load_role_candidate_detail',
  array['uuid','uuid','uuid','uuid'],
  'the role candidate detail read door exists');
select ok((select function_row.prosecdef
    and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
    and function_row.proconfig = array['search_path=""']::text[]
    and function_row.provolatile = 's'
  from pg_catalog.pg_proc as function_row
  where function_row.oid = pg_catalog.to_regprocedure(
    'private.load_role_candidate_detail(uuid,uuid,uuid,uuid)')),
  'the door is a stable empty-path definer owned by the migrator');

select function_privs_are('private', 'load_role_candidate_detail',
  array['uuid','uuid','uuid','uuid'], 'provena_web',
  array['EXECUTE'], 'the web runtime can read a candidate''s detail');
select function_privs_are('private', 'load_role_candidate_detail',
  array['uuid','uuid','uuid','uuid'], 'provena_worker',
  array[]::text[], 'the worker runtime cannot read a candidate''s detail');
select function_privs_are('private', 'load_role_candidate_detail',
  array['uuid','uuid','uuid','uuid'], 'authenticated',
  array[]::text[], 'the browser role cannot read a candidate''s detail');
select function_privs_are('private', 'load_role_candidate_detail',
  array['uuid','uuid','uuid','uuid'], 'anon',
  array[]::text[], 'the anonymous role cannot read a candidate''s detail');
select function_privs_are('private', 'load_role_candidate_detail',
  array['uuid','uuid','uuid','uuid'], 'provena_backup',
  array[]::text[], 'the backup role cannot read a candidate''s detail');
select function_privs_are('private', 'load_role_candidate_detail',
  array['uuid','uuid','uuid','uuid'], 'service_role',
  array[]::text[], 'the service role cannot read a candidate''s detail');

\set member_id 00000000-0000-4000-8000-000000023111
\set auth_id 00000000-0000-4000-8000-000000023101
\set revoked_member_id 00000000-0000-4000-8000-000000023112
\set revoked_auth_id 00000000-0000-4000-8000-000000023102
\set second_member_id 00000000-0000-4000-8000-000000023113
\set second_auth_id 00000000-0000-4000-8000-000000023103
\set role_id 00000000-0000-4000-8000-000000023131
\set other_role_id 00000000-0000-4000-8000-000000023132
\set archived_role_id 00000000-0000-4000-8000-000000023133
\set archived_company_role_id 00000000-0000-4000-8000-000000023134
\set c51 00000000-0000-4000-8000-000000023151
\set c52 00000000-0000-4000-8000-000000023152
\set c53 00000000-0000-4000-8000-000000023153
\set c54 00000000-0000-4000-8000-000000023154
\set c55 00000000-0000-4000-8000-000000023155
\set c56 00000000-0000-4000-8000-000000023156
\set c57 00000000-0000-4000-8000-000000023157
\set c58 00000000-0000-4000-8000-000000023158
\set snapshot_a 00000000-0000-4000-8000-000000023161
\set snapshot_b 00000000-0000-4000-8000-000000023162
\set snapshot_c 00000000-0000-4000-8000-000000023163

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000023101'),
  ('00000000-0000-4000-8000-000000023102'),
  ('00000000-0000-4000-8000-000000023103');

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000023111', '00000000-0000-4000-8000-000000023101',
   'detail-231@example.test', 'Detail Member', 'active', null),
  ('00000000-0000-4000-8000-000000023112', '00000000-0000-4000-8000-000000023102',
   'detail-231-revoked@example.test', 'Revoked Member', 'revoked',
   '2026-08-01 00:00:00+00'),
  ('00000000-0000-4000-8000-000000023113', '00000000-0000-4000-8000-000000023103',
   'detail-231-second@example.test', 'Second Member', 'active', null);
insert into app.companies (id, name, slug, time_zone, status, created_by_member_id, archived_at) values
  ('00000000-0000-4000-8000-000000023121', 'Detail Company', 'detail-company-231', 'UTC',
   'active', '00000000-0000-4000-8000-000000023111', null),
  ('00000000-0000-4000-8000-000000023122', 'Detail Archived Company',
   'detail-archived-company-231', 'UTC', 'archived',
   '00000000-0000-4000-8000-000000023111', '2026-08-02 00:00:00+00');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id,
  archived_at, paused_at) values
  ('00000000-0000-4000-8000-000000023131', '00000000-0000-4000-8000-000000023121',
   'Detail Role', 'active', 'UTC', '00000000-0000-4000-8000-000000023111', null, null),
  ('00000000-0000-4000-8000-000000023132', '00000000-0000-4000-8000-000000023121',
   'Detail Other Role', 'active', 'UTC', '00000000-0000-4000-8000-000000023111', null, null),
  ('00000000-0000-4000-8000-000000023133', '00000000-0000-4000-8000-000000023121',
   'Detail Archived Role', 'archived', 'UTC', '00000000-0000-4000-8000-000000023111',
   '2026-08-03 00:00:00+00', null),
  ('00000000-0000-4000-8000-000000023134', '00000000-0000-4000-8000-000000023122',
   'Detail Role In Archived Company', 'active', 'UTC',
   '00000000-0000-4000-8000-000000023111', null, null);
insert into app.people (id, full_name, current_headline, current_title, current_company_name) values
  ('00000000-0000-4000-8000-000000023141', 'Ada Detail', 'Builds distributed systems',
   'Staff Engineer', 'Northwind'),
  ('00000000-0000-4000-8000-000000023142', 'Bea Detail', null, 'Designer', null),
  ('00000000-0000-4000-8000-000000023143', 'Cy Detail', null, null, 'Contoso'),
  ('00000000-0000-4000-8000-000000023144', 'Di Detail', null, null, null),
  ('00000000-0000-4000-8000-000000023145', 'Ed Detail', null, null, null),
  ('00000000-0000-4000-8000-000000023146', 'Flo Detail', null, null, null),
  ('00000000-0000-4000-8000-000000023147', 'Gus Other Role', null, null, null),
  ('00000000-0000-4000-8000-000000023148', 'Hal Archived Role', null, null, null);

-- Each candidacy is written as its event history, owner side, so the fixture
-- does not depend on the doors that normally produce it. The current state
-- began at p_base plus one hour per recorded state. p_member_step names the
-- one step a Member moved; every other step is the system's.
create function pg_temp.seed_candidacy(
  p_number integer, p_role uuid, p_company uuid, p_person uuid,
  p_states text[], p_base timestamptz, p_member_step integer default null)
returns void
language plpgsql
as $function$
declare
  candidacy_id uuid := ('00000000-0000-4000-8000-0000000231'
    || pg_catalog.lpad(p_number::text, 2, '0'))::uuid;
  step integer;
begin
  insert into app.candidacies (id, role_id, person_id, current_pipeline_state,
    current_state_event_id, surfaced_at)
  values (candidacy_id, p_role, p_person,
    p_states[pg_catalog.cardinality(p_states)]::app.candidate_pipeline_state,
    ('00000000-0000-4000-8000-00000231' || pg_catalog.lpad(p_number::text, 2, '0')
      || pg_catalog.lpad(pg_catalog.cardinality(p_states)::text, 2, '0'))::uuid,
    p_base);
  for step in 1..pg_catalog.cardinality(p_states) loop
    insert into app.candidate_state_events (id, candidacy_id, sequence_number,
      role_id, company_id, from_state, to_state, actor_kind, actor_member_id,
      source_type, reason, occurred_at)
    values (
      ('00000000-0000-4000-8000-00000231' || pg_catalog.lpad(p_number::text, 2, '0')
        || pg_catalog.lpad(step::text, 2, '0'))::uuid,
      candidacy_id, step, p_role, p_company,
      case when step = 1 then null
        else p_states[step - 1]::app.candidate_pipeline_state end,
      p_states[step]::app.candidate_pipeline_state,
      case when step = p_member_step then 'member' else 'system' end::app.actor_kind,
      case when step = p_member_step
        then '00000000-0000-4000-8000-000000023111'::uuid end,
      'pgtap-231',
      case when step = p_member_step then 'Synthetic member note' end,
      p_base + step * interval '1 hour');
  end loop;
end
$function$;

select pg_temp.seed_candidacy(51, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000023121', '00000000-0000-4000-8000-000000023141',
  array['surfaced','cpl_approved','published','in_sequence'],
  '2026-09-01 09:00:00+00', 2);
select pg_temp.seed_candidacy(52, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000023121', '00000000-0000-4000-8000-000000023142',
  array['surfaced'], '2026-09-01 09:00:00+00');
select pg_temp.seed_candidacy(53, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000023121', '00000000-0000-4000-8000-000000023143',
  array['surfaced','cpl_approved'], '2026-09-02 09:00:00+00');
select pg_temp.seed_candidacy(54, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000023121', '00000000-0000-4000-8000-000000023144',
  array['surfaced','cpl_approved','published','in_sequence'], '2026-09-02 09:00:00+00');
select pg_temp.seed_candidacy(55, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000023121', '00000000-0000-4000-8000-000000023145',
  array['surfaced','cpl_approved','published'], '2026-09-03 09:00:00+00');
select pg_temp.seed_candidacy(56, :'role_id'::uuid,
  '00000000-0000-4000-8000-000000023121', '00000000-0000-4000-8000-000000023146',
  array['surfaced','cpl_approved','cpl_rejected'], '2026-08-30 09:00:00+00', 3);
select pg_temp.seed_candidacy(57, :'other_role_id'::uuid,
  '00000000-0000-4000-8000-000000023121', '00000000-0000-4000-8000-000000023147',
  array['surfaced'], '2026-09-04 09:00:00+00');
select pg_temp.seed_candidacy(58, :'archived_role_id'::uuid,
  '00000000-0000-4000-8000-000000023121', '00000000-0000-4000-8000-000000023148',
  array['surfaced','cpl_approved'], '2026-09-04 09:00:00+00');

update app.candidacies set current_tier = 1, current_score = 87.5 where id = :'c51'::uuid;

-- Ada has a snapshot pinned on her candidacy and a later one as her person's
-- current snapshot; Bea has only her person's; Cy's candidacy pins a redacted
-- one; Di has none.
insert into app.person_profile_snapshots (id, person_id, profile_schema_version,
  full_name, profile_json, content_checksum, observed_at) values
  (:'snapshot_a'::uuid, '00000000-0000-4000-8000-000000023141', 4, 'Ada Detail',
   '{"synthetic":"candidacy"}'::jsonb, 'pgtap-231-a', '2026-09-01 08:00:00+00'),
  (:'snapshot_b'::uuid, '00000000-0000-4000-8000-000000023142', 4, 'Bea Detail',
   '{"synthetic":"person"}'::jsonb, 'pgtap-231-b', '2026-09-01 08:00:00+00');
insert into app.person_profile_snapshots (id, person_id, profile_schema_version,
  full_name, profile_json, profile_redacted_at, content_checksum, observed_at) values
  (:'snapshot_c'::uuid, '00000000-0000-4000-8000-000000023143', 4, 'Cy Detail',
   '{"redacted":true}'::jsonb, '2026-09-20 00:00:00+00', 'pgtap-231-c',
   '2026-09-01 08:00:00+00');
update app.candidacies set current_profile_snapshot_id = :'snapshot_a'::uuid
  where id = :'c51'::uuid;
update app.candidacies set current_profile_snapshot_id = :'snapshot_c'::uuid
  where id = :'c53'::uuid;
update app.people set current_profile_snapshot_id = :'snapshot_b'::uuid
  where id = '00000000-0000-4000-8000-000000023142';

-- A LinkedIn-only membership on one candidate and a pending one on another.
insert into app.campaigns (id, company_id, role_id, status, created_by_member_id)
values ('00000000-0000-4000-8000-000000023191', '00000000-0000-4000-8000-000000023121',
  :'role_id'::uuid, 'draft', '00000000-0000-4000-8000-000000023111');
insert into app.campaign_versions (id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash)
values ('00000000-0000-4000-8000-000000023192', '00000000-0000-4000-8000-000000023191',
  '00000000-0000-4000-8000-000000023121', 1, 1, '00000000-0000-4000-8000-000000023111',
  'cpl_edited', private.campaign_sequence_content_hash('[]'::jsonb));
insert into app.campaign_publication_batches (id, campaign_id, campaign_version_id,
  published_by_member_id, idempotency_key, confirmed_at, request_hash)
values ('00000000-0000-4000-8000-000000023193', '00000000-0000-4000-8000-000000023191',
  '00000000-0000-4000-8000-000000023192', '00000000-0000-4000-8000-000000023111',
  'candidate-detail-231-fixture', pg_catalog.now(),
  private.campaign_publication_request_hash(array[:'c51'::uuid, :'c54'::uuid]));
insert into app.campaign_memberships (id, campaign_id, campaign_version_id, publication_batch_id,
  candidacy_id, role_id, person_id, status, linkedin_only_at, published_at) values
  ('00000000-0000-4000-8000-000000023194', '00000000-0000-4000-8000-000000023191',
   '00000000-0000-4000-8000-000000023192', '00000000-0000-4000-8000-000000023193',
   :'c51'::uuid, :'role_id'::uuid, '00000000-0000-4000-8000-000000023141',
   'linkedin_only', '2026-09-01 14:00:00+00', pg_catalog.now()),
  ('00000000-0000-4000-8000-000000023195', '00000000-0000-4000-8000-000000023191',
   '00000000-0000-4000-8000-000000023192', '00000000-0000-4000-8000-000000023193',
   :'c54'::uuid, :'role_id'::uuid, '00000000-0000-4000-8000-000000023144',
   'pending_enrichment', null, pg_catalog.now());
reset role;

set local role provena_web;

-- Refusals are closed outcomes, one row, no payload.
select is((select pg_catalog.count(*)::integer from private.load_role_candidate_detail(
  :'member_id'::uuid, pg_catalog.gen_random_uuid(), :'role_id'::uuid, :'c51'::uuid)),
  1, 'a wrong auth user gets one row');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, pg_catalog.gen_random_uuid(), :'role_id'::uuid, :'c51'::uuid) as detail),
  'actor_forbidden', 'a wrong auth user cannot read a candidate''s detail');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'revoked_member_id'::uuid, :'revoked_auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  'actor_forbidden', 'a revoked Member cannot read a candidate''s detail');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'second_member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  'actor_forbidden', 'a Member id paired with another Member''s auth user is refused');
select is((select detail.detail_json is null from private.load_role_candidate_detail(
  :'revoked_member_id'::uuid, :'revoked_auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  true, 'a refusal carries no payload');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, pg_catalog.gen_random_uuid(), :'c51'::uuid) as detail),
  'role_not_found', 'an unknown Role reads as not found');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'archived_company_role_id'::uuid, :'c51'::uuid) as detail),
  'role_not_found', 'a Role in an archived Company reads as not found');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, null) as detail),
  'invalid_request', 'a missing candidacy id is refused');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, pg_catalog.gen_random_uuid()) as detail),
  'not_found', 'an unknown candidacy reads as not found');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c57'::uuid) as detail),
  'not_found', 'a candidacy of another Role of the Company reads as not found');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c58'::uuid) as detail),
  'not_found', 'a candidacy of an archived Role reads as not found through another Role');
select is((select detail.detail_json is null from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c57'::uuid) as detail),
  true, 'a candidacy outside the Role leaks no payload');
select is((select pg_catalog.count(*)::integer from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c57'::uuid)),
  1, 'a not found read is one row');

-- The loaded candidacy.
select is((select pg_catalog.count(*)::integer from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid)),
  1, 'a candidacy reads as one row');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  'loaded', 'a candidacy of the Role is loaded');
select is((select pg_catalog.array_agg(key order by key)
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail,
    pg_catalog.jsonb_object_keys(detail.detail_json) as key),
  array['candidacyId','currentCompanyName','currentState','currentTitle','fullName',
    'headline','history','linkedinOnly','profile','score','stateSince','tier'],
  'the detail carries exactly the documented keys');
select is((select detail.detail_json - 'stateSince' - 'history' - 'profile'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  pg_catalog.jsonb_build_object(
    'candidacyId', :'c51', 'fullName', 'Ada Detail',
    'headline', 'Builds distributed systems',
    'currentTitle', 'Staff Engineer', 'currentCompanyName', 'Northwind',
    'currentState', 'in_sequence', 'tier', 1, 'score', '87.5000', 'linkedinOnly', true),
  'the scalar facts come from the person and the candidacy');
select is((select (detail.detail_json ->> 'stateSince')::timestamptz
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  '2026-09-01 13:00:00+00'::timestamptz, 'stateSince is when the current state began');
select is((select detail.detail_json -> 'profile'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  '{"profileSchemaVersion":4,"profile":{"synthetic":"candidacy"}}'::jsonb,
  'the candidacy''s own snapshot is the profile, with its schema version');
select is((select detail.detail_json -> 'headline'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c52'::uuid) as detail),
  'null'::jsonb, 'a missing headline stays null');
select is((select pg_catalog.jsonb_build_array(
    detail.detail_json -> 'tier', detail.detail_json -> 'score',
    detail.detail_json -> 'linkedinOnly')
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c52'::uuid) as detail),
  '[null,null,false]'::jsonb, 'an unscored candidacy with no membership has no tier or score');
select is((select (detail.detail_json ->> 'linkedinOnly')::boolean
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c54'::uuid) as detail),
  false, 'a membership in another status is not LinkedIn only');

-- Profile choice.
select is((select detail.detail_json -> 'profile'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c52'::uuid) as detail),
  '{"profileSchemaVersion":4,"profile":{"synthetic":"person"}}'::jsonb,
  'a candidacy with no pinned snapshot falls back to its person''s current one');
select is((select detail.detail_json -> 'profile'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c53'::uuid) as detail),
  'null'::jsonb, 'a redacted snapshot yields no profile');
select is((select detail.detail_json::text like '%redacted%'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c53'::uuid) as detail),
  false, 'the redaction marker never reaches the payload');
select is((select detail.detail_json -> 'profile'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c54'::uuid) as detail),
  'null'::jsonb, 'a candidacy and person with no snapshot have no profile');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c54'::uuid) as detail),
  'loaded', 'a candidacy with no profile still loads');

-- History.
select is((select pg_catalog.jsonb_array_length(detail.detail_json -> 'history')
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  4, 'the history lists every state event');
select is((select pg_catalog.jsonb_agg(event.value - 'occurredAt' order by event.ordinal)
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail,
    pg_catalog.jsonb_array_elements(detail.detail_json -> 'history')
      with ordinality as event(value, ordinal)),
  '[
    {"sequenceNumber":1,"fromState":null,"toState":"surfaced",
     "actorKind":"system","actorDisplayName":null},
    {"sequenceNumber":2,"fromState":"surfaced","toState":"cpl_approved",
     "actorKind":"member","actorDisplayName":"Detail Member"},
    {"sequenceNumber":3,"fromState":"cpl_approved","toState":"published",
     "actorKind":"system","actorDisplayName":null},
    {"sequenceNumber":4,"fromState":"published","toState":"in_sequence",
     "actorKind":"system","actorDisplayName":null}
  ]'::jsonb,
  'the history is in sequence order with the Member''s name on the Member''s event only');
select is((select pg_catalog.array_agg((event.value ->> 'occurredAt')::timestamptz
    order by event.ordinal)
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail,
    pg_catalog.jsonb_array_elements(detail.detail_json -> 'history')
      with ordinality as event(value, ordinal)),
  array['2026-09-01 10:00:00+00', '2026-09-01 11:00:00+00', '2026-09-01 12:00:00+00',
    '2026-09-01 13:00:00+00']::timestamptz[],
  'each history event carries when it happened');
select is((select pg_catalog.count(*)::integer
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail,
    pg_catalog.jsonb_array_elements(detail.detail_json -> 'history') as event
  where event ? 'reason'),
  0, 'no history event carries the state-change reason');
select is((select detail.detail_json::text like '%Synthetic member note%'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  false, 'the Member''s note never reaches the payload');
select is((select detail.detail_json::text like '%Synthetic member note%'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c56'::uuid) as detail),
  false, 'a required rejection reason never reaches the payload either');
select is((select pg_catalog.array_agg(key order by key)
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail,
    pg_catalog.jsonb_array_elements(detail.detail_json -> 'history') as event,
    pg_catalog.jsonb_object_keys(event) as key
  where (event ->> 'sequenceNumber') = '1'),
  array['actorDisplayName','actorKind','fromState','occurredAt','sequenceNumber',
    'toState'],
  'each history event carries exactly the documented keys');
select is((select pg_catalog.jsonb_array_length(detail.detail_json -> 'history')
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c52'::uuid) as detail),
  1, 'a newly surfaced candidacy has the one opening event');
select is((select detail.detail_json -> 'history' -> 0 -> 'fromState'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c52'::uuid) as detail),
  'null'::jsonb, 'the opening event has no from state');
select is((select pg_catalog.array_agg(event ->> 'toState' order by (event ->> 'sequenceNumber')::integer)
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c56'::uuid) as detail,
    pg_catalog.jsonb_array_elements(detail.detail_json -> 'history') as event),
  array['surfaced','cpl_approved','cpl_rejected'], 'an ended candidacy lists its ending');
select is((select event ->> 'actorDisplayName'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c56'::uuid) as detail,
    pg_catalog.jsonb_array_elements(detail.detail_json -> 'history') as event
  where event ->> 'toState' = 'cpl_rejected'),
  'Detail Member', 'a Member''s name is read for the event they made');
select is((select pg_catalog.count(*)::integer
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid, :'c55'::uuid) as detail,
    pg_catalog.jsonb_array_elements(detail.detail_json -> 'history') as event
  where event ->> 'actorDisplayName' is not null),
  0, 'system events carry no actor name');

-- Other Roles read through their own Role.
select is((select detail.detail_json ->> 'candidacyId'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'other_role_id'::uuid, :'c57'::uuid) as detail),
  :'c57', 'another Role of the Company reads its own candidacy');
select is((select detail.detail_json ->> 'fullName'
  from private.load_role_candidate_detail(
    :'member_id'::uuid, :'auth_id'::uuid, :'archived_role_id'::uuid, :'c58'::uuid) as detail),
  'Hal Archived Role', 'an archived Role in an active Company stays readable');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_role_id'::uuid, :'c51'::uuid) as detail),
  'not_found', 'a candidacy cannot be read through a different Role');
select is((select detail.outcome from private.load_role_candidate_detail(
  :'second_member_id'::uuid, :'second_auth_id'::uuid, :'role_id'::uuid, :'c51'::uuid) as detail),
  'loaded', 'any active Member can read a candidacy of a Role in an active Company');

-- The read changes nothing.
reset role;
select is((select pg_catalog.count(*)::integer from app.candidacies
  where role_id = :'role_id'::uuid), 6, 'the read left the Role''s candidacies as they were');
select is((select pg_catalog.count(*)::integer from app.candidate_state_events
  where source_type = 'pgtap-231'), 20, 'the read wrote no state event');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action like '%candidate_detail%'), 0, 'the read wrote no audit row');

select * from finish();
rollback;
