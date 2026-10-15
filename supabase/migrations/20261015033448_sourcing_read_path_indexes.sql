begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-433: indexes for two Sourcing read paths that filter on a column no
-- existing index leads with. Both are additive; no function, grant or row
-- shape changes, so only the head moves.
--
-- app.person_identifiers is indexed by (kind, normalized_value), by
-- (kind, provider_connection_id, normalized_value) and, for the primary row
-- only, by (person_id, kind). The results page lateral join and
-- private.person_contact_identifiers (inside every suppression lookup) both
-- filter by person_id and kind across non-primary rows, and no index leads with
-- person_id for them.
--
-- app.review_actions is indexed by its primary key and the terminal-decision
-- key on sourcing_run_result_id. The facets lateral also matches
-- candidacy_id, and the foreign key to app.candidacies needs the same index to
-- avoid a scan of review_actions when a candidacy is checked or removed.
--
-- The indexes are built without CONCURRENTLY because every migration runs in
-- one transaction; writes to each table wait while its index builds.
-- ---------------------------------------------------------------------------

create index person_identifiers_person_kind_idx
  on app.person_identifiers (person_id, kind);

comment on index app.person_identifiers_person_kind_idx is
  'Serves lookups of a person''s identifiers by kind, including non-primary rows, which person_identifiers_one_primary_idx does not cover.';

create index review_actions_candidacy_idx
  on app.review_actions (candidacy_id);

comment on index app.review_actions_candidacy_idx is
  'Serves lookups of a candidacy''s review actions and the candidacy foreign key.';

do $check$
begin
  if pg_catalog.to_regclass('app.person_identifiers_person_kind_idx') is null then
    raise exception 'person_identifiers_person_kind_idx is missing';
  end if;
  if pg_catalog.to_regclass('app.review_actions_candidacy_idx') is null then
    raise exception 'review_actions_candidacy_idx is missing';
  end if;
end;
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261015033448', '20261014222656', null);

reset search_path;
reset role;

commit;
