-- The presentation itself is exercised against persisted submissions in
-- 172_slack_delivery_recovery.test.sql; this file covers the revision row and
-- the employer identity predicate that the presentation relies on.
begin;

select plan(34);

-- The predicate is private and ungranted, so the owner role calls it.
set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261102070056'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the Slack card logo revision keeps the previous runtime floor'
);

select has_function(
  'private', 'is_employer_identity_domain', array['text'],
  'the employer identity predicate exists'
);

select ok(
  not pg_catalog.has_function_privilege(
    runtime.role_name, 'private.is_employer_identity_domain(text)', 'EXECUTE'),
  runtime.role_name || ' cannot call the employer identity predicate'
)
from pg_catalog.unnest(array[
  'provena_web', 'provena_worker', 'provena_backup', 'anon', 'authenticated'
]) as runtime(role_name);

select is(
  (select proc.provolatile::text
   from pg_catalog.pg_proc as proc
   where proc.oid = 'private.is_employer_identity_domain(text)'::pg_catalog.regprocedure),
  'i',
  'the predicate is immutable'
);

select is(
  (select proc.proconfig
   from pg_catalog.pg_proc as proc
   where proc.oid = 'private.is_employer_identity_domain(text)'::pg_catalog.regprocedure),
  array['search_path=""'],
  'the predicate pins an empty search path'
);

select ok(
  not private.is_employer_identity_domain(domain.value),
  domain.value || ' is a shortener or job board'
)
from pg_catalog.unnest(array[
  'goo.gle', 'bit.ly', 'linktr.ee', 'gtnr.it', 'r-7.co', 'careers.linkedin.com',
  't.co', 'tinyurl.com', 'lnkd.in', 'ow.ly', 'buff.ly', 'rebrand.ly',
  'go.bit.ly', 'app.goo.gle', 'CAREERS.LINKEDIN.COM', 'Bit.Ly'
]) as domain(value);

select ok(
  private.is_employer_identity_domain(domain.value),
  domain.value || ' can stand for an employer'
)
from pg_catalog.unnest(array[
  'ramp.com', 'linkedin.com', 'google.com', 'jobs.linkedin.com',
  'bit.ly.example', 'orbit.ly', 'not-t.co', 'initech.example'
]) as domain(value);

select is(
  private.is_employer_identity_domain(null), null,
  'an absent domain is unknown rather than a shortener'
);

select * from finish();
rollback;
