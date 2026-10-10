-- Source: supabase/migrations/20261009000000_sourcing_review_facets.sql (header)
-- and supabase/migrations/20261010000000_retire_candidate_review_skip.sql (footer).
-- The checked contract is in scripts/database/migration-transaction.ts: one
-- balanced outer begin/commit and no other transaction control statement.
-- The timeouts, role and search_path lines are the repository convention.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- Migration body. Schema-qualify every identifier, including pg_catalog.*.

-- Every migration records a revision row. Copy the floor rules from
-- floor-rules.md before choosing the second value.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('<this migration timestamp>', '<floor>', null);

reset search_path;
reset role;

commit;
