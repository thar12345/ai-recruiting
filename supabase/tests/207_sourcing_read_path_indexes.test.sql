-- PRO-433: supporting indexes for the Sourcing read paths that filter
-- app.person_identifiers by person and kind and app.review_actions by
-- candidacy. The indexes add no table, column or privilege.
begin;

select plan(9);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261014041423'
      and revision.minimum_runtime_revision = '20261013221715'
      and revision.release_sha is null
  ),
  'the read path indexes revision keeps the previous runtime floor'
);

select has_index(
  'app', 'person_identifiers', 'person_identifiers_person_kind_idx',
  'person identifiers have an index for lookups by person and kind'
);

select is(
  (
    select index_row.indexdef
    from pg_catalog.pg_indexes as index_row
    where index_row.schemaname = 'app'
      and index_row.indexname = 'person_identifiers_person_kind_idx'
  ),
  'CREATE INDEX person_identifiers_person_kind_idx ON app.person_identifiers USING btree (person_id, kind)',
  'the person identifier index is a plain btree on person and kind'
);

select ok(
  (
    select index_row.indisvalid and index_row.indisready and not index_row.indisunique
    from pg_catalog.pg_index as index_row
    where index_row.indexrelid = 'app.person_identifiers_person_kind_idx'::pg_catalog.regclass
  ),
  'the person identifier index is valid, ready and not unique'
);

select has_index(
  'app', 'review_actions', 'review_actions_candidacy_idx',
  'review actions have an index for lookups by candidacy'
);

select is(
  (
    select index_row.indexdef
    from pg_catalog.pg_indexes as index_row
    where index_row.schemaname = 'app'
      and index_row.indexname = 'review_actions_candidacy_idx'
  ),
  'CREATE INDEX review_actions_candidacy_idx ON app.review_actions USING btree (candidacy_id)',
  'the review action index is a plain btree on candidacy'
);

select ok(
  (
    select index_row.indisvalid and index_row.indisready and not index_row.indisunique
    from pg_catalog.pg_index as index_row
    where index_row.indexrelid = 'app.review_actions_candidacy_idx'::pg_catalog.regclass
  ),
  'the review action index is valid, ready and not unique'
);

select is(
  pg_catalog.obj_description('app.person_identifiers_person_kind_idx'::pg_catalog.regclass, 'pg_class') is not null
    and pg_catalog.obj_description('app.review_actions_candidacy_idx'::pg_catalog.regclass, 'pg_class') is not null,
  true,
  'both indexes carry a comment'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.schema_revisions
    where revision = '20261014041423'
  ),
  1,
  'the revision is recorded exactly once'
);

select * from finish();
rollback;
