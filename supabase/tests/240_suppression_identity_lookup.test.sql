begin;
select no_plan();
set local track_functions = 'all';

create function pg_temp.sid(n integer) returns uuid language sql immutable as $fn$
  select ('24000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.sid(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name)
values (pg_temp.sid(10), pg_temp.sid(1), 'identity-lookup@example.test', 'Synthetic identity operator');
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.sid(20), 'Identity lookup fixture', 'identity-lookup-fixture', 'UTC', pg_temp.sid(10));
insert into app.people(id, full_name)
select pg_temp.sid(n), 'Synthetic identity ' || n from pg_catalog.generate_series(101, 104) n;

insert into app.person_identifiers(person_id, kind, raw_value, normalized_value, first_seen_at, last_seen_at)
values
  (pg_temp.sid(101), 'linkedin_url', 'https://www.linkedin.com/in/Caf%C3%A9/?trk=test', 'legacy-identity-one', now(), now()),
  (pg_temp.sid(102), 'linkedin_url', 'https://uk.linkedin.com/in/ＣＡＦÉ/details/experience/', 'legacy-identity-two', now(), now()),
  (pg_temp.sid(103), 'linkedin_url', 'https://www.linkedin.com/in/cafe/', 'legacy-identity-three', now(), now()),
  (pg_temp.sid(104), 'linkedin_url', 'not a LinkedIn URL', 'legacy-identity-invalid', now(), now());
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at)
values
  (pg_temp.sid(102), 'personal', 'Owner+first@Example.test', 'owner+first@example.test', now(), now()),
  (pg_temp.sid(103), 'personal', 'owner+second@example.test', 'owner+second@example.test', now(), now()),
  (pg_temp.sid(104), 'personal', 'other@example.test', 'other@example.test', now(), now());

select has_index('app', 'person_identifiers', 'person_identifiers_suppression_linkedin_idx',
  'canonical LinkedIn matching has an index');
select has_index('app', 'contact_methods', 'contact_methods_suppression_email_idx',
  'canonical email matching has an index');
select ok(not exists (
  select 1 from pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','anon','authenticated','service_role']) caller(name)
  where pg_catalog.has_function_privilege(caller.name, 'private.find_suppression_person_ids(uuid,uuid,jsonb)', 'EXECUTE')
), 'identity matching remains a private helper');

select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), pg_temp.sid(101), '[]')),
  array[pg_temp.sid(101)], 'an explicit person is retained without contact identifiers');
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(999), pg_temp.sid(101),
  '[{"kind":"email","normalizedValue":"owner@example.test"}]')),
  array[]::uuid[], 'a missing company cannot resolve people');
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), null, null)),
  array[]::uuid[], 'null identifiers and person resolve nobody');
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), null,
  '[{"kind":"linkedin_url","normalizedValue":"linkedin.com/in/café"}]')),
  array[pg_temp.sid(101),pg_temp.sid(102)],
  'canonical Unicode and percent-encoded LinkedIn forms match despite legacy normalized columns');
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), null,
  '[{"kind":"email","normalizedValue":"owner@example.test"}]')),
  array[pg_temp.sid(102),pg_temp.sid(103)],
  'plus-tag email forms match all people even without a candidacy in the company');
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), pg_temp.sid(101),
  '[{"kind":"linkedin_url","normalizedValue":"linkedin.com/in/café"},{"kind":"email","normalizedValue":"owner@example.test"},{"kind":"email","normalizedValue":"owner@example.test"}]')),
  array[pg_temp.sid(101),pg_temp.sid(102),pg_temp.sid(103)], 'overlapping identities and repeated inputs are sorted and deduplicated');
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), null,
  '[{"kind":"email","normalizedValue":null},{"kind":"linkedin_url","normalizedValue":null},{"kind":"other","normalizedValue":"owner@example.test"}]')),
  array[]::uuid[], 'invalid raw identities, null values and unknown kinds cannot match');

update app.person_identifiers set raw_value = 'https://www.linkedin.com/in/new-identity/'
where person_id = pg_temp.sid(102);
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), null,
  '[{"kind":"linkedin_url","normalizedValue":"linkedin.com/in/café"}]')),
  array[pg_temp.sid(101)], 'a changed raw identity immediately stops matching the old form');
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), null,
  '[{"kind":"linkedin_url","normalizedValue":"linkedin.com/in/new-identity"}]')),
  array[pg_temp.sid(102)], 'a changed raw identity immediately matches its new form');

-- A production-sized unrelated pool must not be normalized for one lookup.
insert into app.people(id, full_name)
select pg_temp.sid(1000 + n), 'Synthetic unrelated identity ' || n from pg_catalog.generate_series(1, 15000) n;
insert into app.person_identifiers(person_id, kind, raw_value, normalized_value, first_seen_at, last_seen_at)
select pg_temp.sid(1000 + n), 'linkedin_url', 'https://www.linkedin.com/in/unrelated-' || n || '/',
  'legacy-unrelated-' || n, now(), now() from pg_catalog.generate_series(1, 15000) n;
analyze app.person_identifiers;
analyze app.people;
create temporary table normalization_calls as
select coalesce(sum(calls), 0) as calls from pg_catalog.pg_stat_xact_user_functions
where funcid = 'private.normalize_linkedin_url(text)'::regprocedure;
select ok((select calls from normalization_calls) >= 15000,
  'the workload records normalization calls before measuring the lookup');
select is(array(select * from private.find_suppression_person_ids(pg_temp.sid(20), null,
  '[{"kind":"linkedin_url","normalizedValue":"linkedin.com/in/new-identity"}]')),
  array[pg_temp.sid(102)], 'matching stays exact with a large unrelated pool');
select ok((select coalesce(sum(calls), 0) from pg_catalog.pg_stat_xact_user_functions
  where funcid = 'private.normalize_linkedin_url(text)'::regprocedure)
  - (select calls from normalization_calls) < 10,
  'a targeted lookup does not normalize the unrelated people pool');

select * from finish();
rollback;
