-- PRO-509: an Exa chunk resolves its suppression once, set-based, before any
-- row is stored. Proves the per-row suppression functions are no longer
-- called, and that every suppression case keeps the outcome the per-row
-- functions gave it: a person suppressed by id, by email or by a LinkedIn
-- identifier, a URL suppressed only after normalization, a person reached by
-- the provider's id under a new URL, and the cases that must not suppress (a
-- revoked suppression, another Company's suppression, a chunk before any
-- suppression exists).
begin;

select plan(18);
set local track_functions = 'all';

create function pg_temp.sid(n integer) returns uuid language sql immutable as $fn$
  select ('26500000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

create function pg_temp.exa_row(
  p_rank integer, p_person text, p_url text, p_name text
) returns jsonb language sql as $fn$
  select pg_catalog.jsonb_build_object(
    'providerRank', p_rank, 'providerPersonId', p_person, 'linkedinUrl', p_url,
    'firstName', null, 'lastName', null, 'fullName', p_name, 'headline', null,
    'currentTitle', null, 'currentCompanyName', null, 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 5, 'fullName', p_name),
    'contentChecksum', 'c' || pg_catalog.lpad(p_rank::text, 63, '0'),
    'matchRank', null, 'matchScore', 0,
    'signalScores', '{"schemaVersion":1,"criteria":[]}'::jsonb, 'band', 'hidden',
    'checklistEvidence', '{"schemaVersion":7,"closeness":0,"evaluatorVersion":2,"provider":"exa","profileSchemaVersion":5,"judgement":{"state":"none"},"requirements":[]}'::jsonb);
$fn$;

create function pg_temp.calls(p_signature regprocedure) returns bigint
language sql as $fn$
  select coalesce(pg_catalog.sum(usage.calls), 0)::bigint
  from pg_catalog.pg_stat_xact_user_functions as usage
  where usage.funcid = p_signature::pg_catalog.oid;
$fn$;

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261104210200'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the revision row keeps the previous runtime floor: the door keeps its signature and result'
);

select ok(
  (
    select proc_row.prosrc not like '%find_suppression_by_linkedin_url%'
    from pg_catalog.pg_proc as proc_row
    where proc_row.oid = pg_catalog.to_regprocedure(
      'private.persist_sourcing_run_chunk_bound(uuid, uuid, jsonb, uuid, boolean)')
  ),
  'the persist body no longer names the per-row URL suppression function'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('anon'),
      ('authenticated'), ('service_role')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.persist_sourcing_run_chunk_bound(uuid, uuid, jsonb, uuid, boolean)', 'execute')
  ),
  0,
  'the bound door stays unreachable by every runtime role'
);

insert into auth.users (id) values (pg_temp.sid(1));
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (pg_temp.sid(11), pg_temp.sid(1), 'persist-suppression@example.test', 'Persist Suppression');

insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.sid(21), 'Persist Suppression Co', 'persist-suppression-co', 'America/New_York', pg_temp.sid(11)),
  (pg_temp.sid(22), 'Other Suppression Co', 'other-suppression-co', 'America/New_York', pg_temp.sid(11));

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (pg_temp.sid(31), pg_temp.sid(21), 'Persist Role', 'active'::app.role_status,
  'America/New_York', pg_temp.sid(11));

insert into app.role_brains (id, role_id) values (pg_temp.sid(41), pg_temp.sid(31));
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values (pg_temp.sid(42), pg_temp.sid(41), 1, 'human_edit'::app.brain_version_source, 1,
  'persist-suppression-brain', '{}'::jsonb, pg_temp.sid(11));
update app.role_brains
set current_version_id = pg_temp.sid(42), latest_approved_version_id = pg_temp.sid(42)
where id = pg_temp.sid(41);

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (pg_temp.sid(51), pg_temp.sid(31), pg_temp.sid(61), pg_temp.sid(61));
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id,
  prompt_text, query_plan_json
) values (pg_temp.sid(61), pg_temp.sid(51), 1, 'human_edit'::app.strategy_version_source,
  pg_temp.sid(42),
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Synthetic persist fixture.',
  pg_temp.sid(11), 'Senior engineers who worked at Acme.',
  '{"schemaVersion":1,"variants":[{"query":"senior engineer formerly at Acme","numResults":100}]}'::jsonb);

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.sid(11), pg_temp.sid(1), pg_temp.sid(31), pg_temp.sid(61),
  0, 100, null, 'persist-suppression-run', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.sid(51), 'exa_search', null, 25
) \gset run_

select claim_token, page_id
from private.claim_sourcing_run_page_v2(:'run_job_id'::uuid, 1)
\gset page_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'run_job_id'::uuid, :'page_claim_token'::uuid, :'page_page_id'::uuid
) \gset dispatch_

select private.ensure_global_provider_connection_id('exa') as exa_connection_id
\gset

create function pg_temp.seed_person(
  p_person uuid, p_name text, p_provider_id text, p_url text
) returns void language sql as $fn$
  insert into app.people (id, full_name) values (p_person, p_name);
  insert into app.person_identifiers (
    person_id, kind, provider_connection_id, raw_value, normalized_value,
    is_primary, first_seen_at, last_seen_at
  ) values
    (p_person, 'provider_person_id', (select id from app.provider_connections
       where provider = 'exa' and scope_type = 'global'), p_provider_id, p_provider_id,
     true, pg_catalog.now(), pg_catalog.now()),
    (p_person, 'linkedin_url', null, p_url, p_url, true, pg_catalog.now(), pg_catalog.now());
$fn$;

-- A chunk before the Company has any suppression: the people it already
-- knows and the new ones persist.
select pg_temp.seed_person(pg_temp.sid(101), 'Known Early', 'exa-early',
  'https://www.linkedin.com/in/known-early');

select outcome, persisted_count, identity_conflict_count, run_duplicate_count,
  suppressed_before_storage_count
from private.persist_sourcing_run_chunk(
  :'run_job_id'::uuid, :'page_claim_token'::uuid,
  pg_catalog.jsonb_build_array(
    pg_temp.exa_row(20, 'exa-early', 'https://www.linkedin.com/in/known-early', 'Known Early'),
    pg_temp.exa_row(21, 'exa-early-new', 'https://www.linkedin.com/in/new-early', 'New Early')),
  :'exa_connection_id'::uuid
) \gset early_

select is(
  :'early_outcome'::text || ':' || :'early_persisted_count'::text || ':'
    || :'early_identity_conflict_count'::text || ':' || :'early_run_duplicate_count'::text
    || ':' || :'early_suppressed_before_storage_count'::text,
  'persisted:2:0:0:0',
  'a company without active suppressions persists every row of the chunk'
);

-- People the chunk already knows, and every kind of suppression.
select pg_temp.seed_person(pg_temp.sid(102), 'Known Suppressed', 'exa-s1',
  'https://www.linkedin.com/in/known-suppressed');
select pg_temp.seed_person(pg_temp.sid(103), 'Known Email', 'exa-s2',
  'https://www.linkedin.com/in/known-email');
select pg_temp.seed_person(pg_temp.sid(104), 'Known Two Urls', 'exa-s3',
  'https://www.linkedin.com/in/multi-one');
select pg_temp.seed_person(pg_temp.sid(105), 'Provider Only', 'exa-s4',
  'https://www.linkedin.com/in/s4-old');
select pg_temp.seed_person(pg_temp.sid(106), 'Known Clear', 'exa-k1',
  'https://www.linkedin.com/in/known-clear');

insert into app.person_identifiers (
  person_id, kind, provider_connection_id, raw_value, normalized_value,
  is_primary, first_seen_at, last_seen_at
) values (pg_temp.sid(104), 'linkedin_url', null, 'https://www.linkedin.com/in/Multi-Two/',
  'https://www.linkedin.com/in/multi-two', false, pg_catalog.now(), pg_catalog.now());

insert into app.contact_methods (
  person_id, classification, value, normalized_value, first_seen_at, last_seen_at
) values (pg_temp.sid(103), 'personal', 'Known.Email+tag@Example.test',
  'known.email+tag@example.test', pg_catalog.now(), pg_catalog.now());

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values
  (pg_temp.sid(201), pg_temp.sid(21), pg_temp.sid(102), 'client_dnc', 'cpl_manual', true, 'member', pg_temp.sid(11)),
  (pg_temp.sid(202), pg_temp.sid(21), null, 'client_dnc', 'cpl_manual', true, 'member', pg_temp.sid(11)),
  (pg_temp.sid(203), pg_temp.sid(21), null, 'client_dnc', 'cpl_manual', true, 'member', pg_temp.sid(11)),
  (pg_temp.sid(204), pg_temp.sid(21), null, 'client_dnc', 'cpl_manual', true, 'member', pg_temp.sid(11)),
  (pg_temp.sid(205), pg_temp.sid(21), pg_temp.sid(105), 'client_dnc', 'cpl_manual', true, 'member', pg_temp.sid(11)),
  (pg_temp.sid(206), pg_temp.sid(22), null, 'client_dnc', 'cpl_manual', true, 'member', pg_temp.sid(11));

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id, revoked_at, revoked_by_member_id
) values
  (pg_temp.sid(207), pg_temp.sid(21), pg_temp.sid(106), 'client_dnc', 'cpl_manual', false,
   'member', pg_temp.sid(11), pg_catalog.now(), pg_temp.sid(11)),
  (pg_temp.sid(208), pg_temp.sid(21), null, 'client_dnc', 'cpl_manual', false,
   'member', pg_temp.sid(11), pg_catalog.now(), pg_temp.sid(11));

insert into app.company_suppression_identifiers (
  suppression_id, company_id, kind, raw_value, normalized_value
) values
  (pg_temp.sid(202), pg_temp.sid(21), 'linkedin_url',
   'https://www.linkedin.com/in/only-equal-after-normalization',
   'linkedin.com/in/only-equal-after-normalization'),
  (pg_temp.sid(203), pg_temp.sid(21), 'email', 'known.email@example.test',
   private.normalize_email('known.email@example.test')),
  (pg_temp.sid(204), pg_temp.sid(21), 'linkedin_url',
   'https://www.linkedin.com/in/multi-two', 'linkedin.com/in/multi-two'),
  (pg_temp.sid(206), pg_temp.sid(22), 'linkedin_url',
   'https://www.linkedin.com/in/other-company-only', 'linkedin.com/in/other-company-only'),
  (pg_temp.sid(208), pg_temp.sid(21), 'linkedin_url',
   'https://www.linkedin.com/in/revoked-url', 'linkedin.com/in/revoked-url');

-- The second normalization the per-row URL function applied to a canonical URL
-- changes nothing, so matching the canonical form is the same match.
select ok(
  (select pg_catalog.bool_and(
      private.normalize_linkedin_url('https://www.' || private.normalize_linkedin_url(url_row.url))
        = private.normalize_linkedin_url(url_row.url))
    from (values
      ('HTTPS://WWW.LinkedIn.com/in/Only-Equal-After-Normalization/'),
      ('https://linkedin.com/in/only-equal-after-normalization?trk=x'),
      ('https://www.linkedin.com/in/KNOWN-EMAIL/'), ('https://www.linkedin.com/in/multi-one'),
      ('https://uk.linkedin.com/in/Caf%C3%A9/'), ('https://www.linkedin.com/in/Same-Twice/')
    ) as url_row(url)),
  'normalizing a canonical URL again returns it unchanged for the fixture URLs'
);

-- The answer the per-row functions give each row of the main chunk, taken
-- before the chunk persists: the new door must agree with it row for row.
create temporary table chunk_rows (
  provider_rank integer primary key, provider_id text, url text, full_name text
) on commit drop;

insert into chunk_rows (provider_rank, provider_id, url, full_name) values
  (1, 'exa-n1', 'https://www.linkedin.com/in/new-clear', 'New Clear'),
  (2, 'exa-n2', 'HTTPS://WWW.LinkedIn.com/in/Only-Equal-After-Normalization/', 'Normalized Suppressed'),
  (3, 'exa-n3', 'https://linkedin.com/in/only-equal-after-normalization?trk=x', 'Normalized Again'),
  (4, 'exa-s1', 'https://www.linkedin.com/in/known-suppressed', 'Known Suppressed'),
  (5, 'exa-s2', 'https://www.linkedin.com/in/KNOWN-EMAIL/', 'Known Email'),
  (6, 'exa-s3', 'https://www.linkedin.com/in/multi-one', 'Known Two Urls'),
  (7, 'exa-s4', 'https://www.linkedin.com/in/s4-new', 'Provider Only'),
  (8, 'exa-k1', 'https://www.linkedin.com/in/known-clear', 'Known Clear'),
  (9, 'exa-n4', 'https://www.linkedin.com/in/revoked-url', 'Revoked Url'),
  (10, 'exa-n5', 'https://www.linkedin.com/in/other-company-only', 'Other Company Only'),
  (11, 'exa-n6', 'https://www.linkedin.com/in/same-twice', 'Same Twice'),
  (12, 'exa-n7', 'https://www.linkedin.com/in/Same-Twice/', 'Same Twice Again');

select is(
  (
    select pg_catalog.array_agg(chunk.provider_rank order by chunk.provider_rank)
    from chunk_rows as chunk
    where private.find_suppression_by_linkedin_url(pg_temp.sid(21),
        'https://www.' || private.normalize_linkedin_url(chunk.url)) is not null
      or private.find_person_suppression(pg_temp.sid(21), (
        select coalesce(
          (select identifier_row.person_id from app.person_identifiers as identifier_row
            where identifier_row.kind = 'provider_person_id'
              and identifier_row.provider_connection_id = :'exa_connection_id'::uuid
              and identifier_row.normalized_value = chunk.provider_id),
          (select identifier_row.person_id from app.person_identifiers as identifier_row
            where identifier_row.kind = 'linkedin_url'
              and identifier_row.provider_connection_id is null
              and identifier_row.normalized_value
                = 'https://www.' || private.normalize_linkedin_url(chunk.url))))) is not null
  ),
  array[2, 3, 4, 5, 6, 7],
  'the per-row suppression functions suppress exactly the rows this chunk expects'
);

create temporary table baseline_calls on commit drop as
select pg_temp.calls('private.find_person_suppression(uuid, uuid)') as person_calls,
  pg_temp.calls('private.find_suppression_by_linkedin_url(uuid, text)') as url_calls;

select outcome, persisted_count, identity_conflict_count, run_duplicate_count,
  suppressed_before_storage_count
from private.persist_sourcing_run_chunk(
  :'run_job_id'::uuid, :'page_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(
    pg_temp.exa_row(chunk.provider_rank, chunk.provider_id, chunk.url, chunk.full_name)
    order by chunk.provider_rank) from chunk_rows as chunk),
  :'exa_connection_id'::uuid
) \gset main_

select is(
  :'main_outcome'::text || ':' || :'main_persisted_count'::text || ':'
    || :'main_identity_conflict_count'::text || ':' || :'main_run_duplicate_count'::text
    || ':' || :'main_suppressed_before_storage_count'::text,
  'persisted:5:0:1:6',
  'the chunk persists the unsuppressed rows, skips the run duplicate and counts the six suppressed rows'
);

select is(
  (select pg_temp.calls('private.find_person_suppression(uuid, uuid)') - baseline.person_calls
      + pg_temp.calls('private.find_suppression_by_linkedin_url(uuid, text)') - baseline.url_calls
    from baseline_calls as baseline),
  0::bigint,
  'persisting the chunk calls neither per-row suppression function'
);

select is(
  (select pg_catalog.array_agg(result_row.provider_rank order by result_row.provider_rank)
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'run_run_id'::uuid
      and result_row.provider_rank between 1 and 12),
  array[1, 8, 9, 10, 11],
  'only the unsuppressed rows have a result row'
);

select is(
  (select pg_catalog.count(*)::integer from app.people as person_row
    where person_row.full_name in ('Normalized Suppressed', 'Normalized Again', 'Same Twice Again'))
  + (select pg_catalog.count(*)::integer from app.person_profile_snapshots as snapshot_row
    where snapshot_row.person_id in (pg_temp.sid(102), pg_temp.sid(103), pg_temp.sid(104), pg_temp.sid(105)))
  + (select pg_catalog.count(*)::integer from app.person_identifiers as identifier_row
    where identifier_row.person_id in (pg_temp.sid(102), pg_temp.sid(103), pg_temp.sid(104), pg_temp.sid(105))
      and identifier_row.normalized_value in ('exa-n2', 'exa-n3', 'https://www.linkedin.com/in/s4-new')),
  0,
  'a suppressed row writes no person, snapshot or identifier, and a known suppressed person gains nothing'
);

select ok(
  (select private.find_suppression_by_linkedin_url(pg_temp.sid(21),
      'https://www.linkedin.com/in/known-suppressed') is not null)
    and pg_temp.calls('private.find_suppression_by_linkedin_url(uuid, text)') > 0,
  'a direct call is counted, so the counter can see a per-row call'
);

-- A person the pass never evaluated: another transaction commits a new URL for
-- a suppressed person after the pass, here a trigger that fires while the first
-- row is stored. The second row then resolves to that person through the new
-- identifier, which must still be dropped, and only that rare path may call
-- find_person_suppression.
select pg_temp.seed_person(pg_temp.sid(107), 'Late Identifier', 'exa-late',
  'https://www.linkedin.com/in/late-old');
insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values (pg_temp.sid(209), pg_temp.sid(21), pg_temp.sid(107), 'client_dnc', 'cpl_manual',
  true, 'member', pg_temp.sid(11));

create function pg_temp.late_identifier() returns trigger language plpgsql as $fn$
begin
  if new.kind = 'linkedin_url'
    and new.normalized_value = 'https://www.linkedin.com/in/trigger-url' then
    insert into app.person_identifiers (
      person_id, kind, provider_connection_id, raw_value, normalized_value,
      is_primary, first_seen_at, last_seen_at
    ) values (pg_temp.sid(107), 'linkedin_url', null,
      'https://www.linkedin.com/in/late-new', 'https://www.linkedin.com/in/late-new',
      false, pg_catalog.now(), pg_catalog.now());
  end if;
  return new;
end
$fn$;
create trigger late_identifier after insert on app.person_identifiers
  for each row execute function pg_temp.late_identifier();

create temporary table late_baseline on commit drop as
select pg_temp.calls('private.find_person_suppression(uuid, uuid)') as person_calls;

select persisted_count, run_duplicate_count, suppressed_before_storage_count
from private.persist_sourcing_run_chunk(
  :'run_job_id'::uuid, :'page_claim_token'::uuid,
  pg_catalog.jsonb_build_array(
    pg_temp.exa_row(400, 'exa-trigger', 'https://www.linkedin.com/in/trigger-url', 'Trigger Row'),
    pg_temp.exa_row(401, 'exa-late-second', 'https://www.linkedin.com/in/late-new', 'Late Second')),
  :'exa_connection_id'::uuid
) \gset late_

drop trigger late_identifier on app.person_identifiers;

select is(
  :'late_persisted_count'::text || ':' || :'late_run_duplicate_count'::text || ':'
    || :'late_suppressed_before_storage_count'::text,
  '1:0:1',
  'a person reached through an identifier committed after the pass is evaluated inline and dropped'
);

select is(
  (select pg_catalog.count(*)::text from app.person_identifiers as identifier_row
    where identifier_row.person_id = pg_temp.sid(107))
  || ':' || (select pg_catalog.count(*)::text from app.person_profile_snapshots as snapshot_row
    where snapshot_row.person_id = pg_temp.sid(107))
  || ':' || (select pg_catalog.count(*)::text from app.sourcing_run_results as result_row
    where result_row.person_id = pg_temp.sid(107)),
  '3:0:0',
  'the person reached late gains no snapshot and no result row'
);

select is(
  (select pg_temp.calls('private.find_person_suppression(uuid, uuid)') - baseline.person_calls
    from late_baseline as baseline),
  1::bigint,
  'only the one person the pass had not evaluated is asked inline'
);

-- A URL owned by a person who is not suppressed is answered through that
-- person only: a Company URL identifier equal to the row's URL does not apply
-- when the person's own stored value normalizes to something else.
select pg_temp.seed_person(pg_temp.sid(108), 'Owned Url', 'exa-owned',
  'https://www.linkedin.com/in/owned-url');
update app.person_identifiers
set raw_value = 'https://www.linkedin.com/in/some-other-slug'
where person_id = pg_temp.sid(108) and kind = 'linkedin_url';
insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values (pg_temp.sid(210), pg_temp.sid(21), null, 'client_dnc', 'cpl_manual', true,
  'member', pg_temp.sid(11));
insert into app.company_suppression_identifiers (
  suppression_id, company_id, kind, raw_value, normalized_value
) values (pg_temp.sid(210), pg_temp.sid(21), 'linkedin_url',
  'https://www.linkedin.com/in/owned-url', 'linkedin.com/in/owned-url');

select persisted_count, suppressed_before_storage_count
from private.persist_sourcing_run_chunk(
  :'run_job_id'::uuid, :'page_claim_token'::uuid,
  pg_catalog.jsonb_build_array(
    pg_temp.exa_row(410, 'exa-owned', 'https://www.linkedin.com/in/owned-url', 'Owned Url')),
  :'exa_connection_id'::uuid
) \gset owned_

select is(
  :'owned_persisted_count'::text || ':' || :'owned_suppressed_before_storage_count'::text || ':'
    || (private.find_suppression_by_linkedin_url(pg_temp.sid(21),
        'https://www.linkedin.com/in/owned-url') is null)::text,
  '1:0:true',
  'a URL owned by an unsuppressed person is not suppressed by a Company URL identifier, as the per-row function answers'
);

-- A chunk whose rows are all suppressed by URL stores nothing, so the only
-- normalization left is the one per distinct spelling.
insert into app.company_suppression_identifiers (
  suppression_id, company_id, kind, raw_value, normalized_value
) select pg_temp.sid(202), pg_temp.sid(21), 'linkedin_url',
  'https://www.linkedin.com/in/all-suppressed-' || n, 'linkedin.com/in/all-suppressed-' || n
from pg_catalog.generate_series(1, 10) as series(n);

create temporary table normalization_baseline on commit drop as
select pg_temp.calls('private.normalize_linkedin_url(text)') as normalize_calls;

select persisted_count, suppressed_before_storage_count
from private.persist_sourcing_run_chunk(
  :'run_job_id'::uuid, :'page_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_temp.exa_row(30 + n, 'exa-all-' || n,
    'https://www.linkedin.com/in/all-suppressed-' || n, 'All Suppressed ' || n) order by n)
   from pg_catalog.generate_series(1, 10) as series(n)),
  :'exa_connection_id'::uuid
) \gset all_

select is(
  :'all_persisted_count'::text || ':' || :'all_suppressed_before_storage_count'::text || ':'
    || (select (pg_temp.calls('private.normalize_linkedin_url(text)') - baseline.normalize_calls <= 10)::text
        from normalization_baseline as baseline),
  '0:10:true',
  'a chunk of ten suppressed URLs normalizes each spelling once'
);

-- A bulk chunk: one hundred rows against a long suppression list.
insert into app.company_suppression_identifiers (
  suppression_id, company_id, kind, raw_value, normalized_value
) select pg_temp.sid(202), pg_temp.sid(21), 'linkedin_url',
  'https://www.linkedin.com/in/bulk-' || n, 'linkedin.com/in/bulk-' || n
from pg_catalog.generate_series(1, 100, 2) as series(n);

select persisted_count, suppressed_before_storage_count
from private.persist_sourcing_run_chunk(
  :'run_job_id'::uuid, :'page_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_temp.exa_row(100 + n, 'exa-bulk-' || n,
    'https://www.linkedin.com/in/Bulk-' || n || '/', 'Bulk ' || n) order by n)
   from pg_catalog.generate_series(1, 100) as series(n)),
  :'exa_connection_id'::uuid
) \gset bulk_

select is(
  :'bulk_persisted_count'::text || ':' || :'bulk_suppressed_before_storage_count'::text,
  '50:50',
  'a hundred-row chunk suppresses exactly the rows on the Company list'
);

-- An unreadable URL still refuses the whole chunk, even beside a suppressed row.
select throws_ok(
  pg_catalog.format($sql$select * from private.persist_sourcing_run_chunk(
    %L::uuid, %L::uuid, %L::jsonb, %L::uuid)$sql$,
    :'run_job_id', :'page_claim_token',
    pg_catalog.jsonb_build_array(
      pg_temp.exa_row(300, 'exa-x1', 'https://www.linkedin.com/in/bulk-1', 'Suppressed Beside'),
      pg_temp.exa_row(301, 'exa-x2', 'https://www.linkedin.com/pub/some-person/1/2/3', 'Unreadable'))::text,
    :'exa_connection_id'),
  '22023', null, 'an unreadable URL refuses the chunk even beside a suppressed row'
);

select * from finish();
rollback;
