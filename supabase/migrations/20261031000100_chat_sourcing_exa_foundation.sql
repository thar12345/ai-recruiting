begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- PRO-481: foundation for chat sourcing on Exa. Additive: every door the
-- deployed build calls keeps its signature and result shape, as a wrapper
-- over the new implementation or as a patched body that answers the same
-- shape, so the ledger floor stays at the previous head row's.
--
-- Doors redefined to treat exa_search like crust_search (each patched from the
-- definition the database holds, with an occurrence count, so a drifted body
-- fails the migration): request_sourcing_run, request_sourcing_run_unchecked
-- (14-argument forms become wrappers over new 17-argument forms),
-- load_sourcing_workspace, load_sourcing_status, stop_sourcing_run,
-- archive_sourcing_chat_thread, save_sourcing_checklist_tuning,
-- set_sourcing_strategy_approval, request_sourcing_run_rescore,
-- request_sourcing_checklist_rescore, approve_reviewed_candidate_unchecked,
-- reject_reviewed_candidate, load_sourcing_run_results_filtered_page,
-- load_sourcing_run_results_page, load_sourcing_run_results_for_run_page,
-- load_sourcing_run_review_facets, load_unfinished_candidate_review_runs,
-- load_sourcing_label_queue, load_sourcing_run_sources. stop_sourcing_run and
-- dead_letter_sourcing_scan also settle an exa page's effect under
-- provider_effect:exa.
--
-- Doors re-signed with the old signature kept as a wrapper:
-- persist_sourcing_run_chunk, settle_sourcing_run_page,
-- record_stopped_scan_page_spend, complete_sourcing_chat_turn,
-- load_company_facts, reserve_company_fact_fetches, record_company_history.
-- Doors patched in place: record_company_fact_snapshots,
-- slack_submission_presentation, review_decision_context_valid,
-- sourcing_run_result_evaluation_complete, the settle/finalize body that
-- accepted evidence versions 3 to 6, claim_linkedin_import_row,
-- claim_sourcing_chat_turn and load_sourcing_workspace (system turns stay out
-- of the shapes the deployed build decodes).
--
-- exa_search is used only by plpgsql bodies and by comparisons on source::text:
-- a value added by ALTER TYPE cannot be used until the transaction that added
-- it commits (55P04), so no predicate, check or language sql body below names
-- the enum label.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261031000100', '20261030202059', null);

-- ---------------------------------------------------------------------------
-- 1. The Exa run source and the one-active-search rule.
-- ---------------------------------------------------------------------------

alter type app.run_source add value 'exa_search';

create function private.is_search_run_source(p_source app.run_source)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_source::pg_catalog.text in ('crust_search', 'exa_search');
$function$;

comment on function private.is_search_run_source(app.run_source) is
  'PRO-481: true for a run that scans a provider for people (crust_search, exa_search). Compares the label as text because a value added to the enum in this transaction cannot be named before the transaction commits.';

revoke all privileges on function private.is_search_run_source(app.run_source)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

drop index app.sourcing_runs_one_active_crust_idx;

create unique index sourcing_runs_one_active_search_idx
  on app.sourcing_runs (role_id)
  where private.is_search_run_source(source)
    and status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    );

comment on index app.sourcing_runs_one_active_search_idx is
  'PRO-481: one active search run per Role across providers; replaces sourcing_runs_one_active_crust_idx.';

alter table app.sourcing_runs
  drop constraint sourcing_runs_source_import_check,
  add constraint sourcing_runs_source_import_check check (
    (source::pg_catalog.text in ('crust_search', 'exa_search')
      and source_import_id is null)
    or (source in ('candidate_csv'::app.run_source, 'linkedin_url_import'::app.run_source)
      and source_import_id is not null)
  ),
  drop constraint sourcing_runs_batch_size_check,
  add constraint sourcing_runs_batch_size_check check (
    source::pg_catalog.text not in ('crust_search', 'exa_search')
    or (requested_batch_size >= 100 and requested_batch_size <= 500)
  );

-- ---------------------------------------------------------------------------
-- 2. The Exa provider connection, URL-keyed suppression and the persist door.
-- ---------------------------------------------------------------------------

alter table app.provider_connections
  drop constraint provider_connections_provider_check,
  add constraint provider_connections_provider_check check (
    provider in ('slack', 'crust', 'instantly', 'heyreach', 'clay', 'openai', 'granola', 'exa')
  );

-- The global Exa connection row is created by the worker's first use, through
-- private.ensure_global_provider_connection_id, exactly as the Crust row is: a
-- migration-seeded row in an exported table would collide with the restored
-- backup, which is loaded into a freshly migrated database.

-- The active suppression that covers a LinkedIn profile URL: a known person is
-- answered through the person's own identifiers, an unknown profile through the
-- Company's suppressed URL identifiers. The import claim and the Exa persist
-- door share it, so a suppressed profile reads the same on both paths.
create function private.find_suppression_by_linkedin_url(
  p_company_id uuid,
  p_linkedin_url text
)
returns uuid
language sql
stable
set search_path = ''
as $function$
  select case
    when known.person_id is not null
      then private.find_person_suppression(p_company_id, known.person_id)
    else (
      select suppression_row.id
      from app.company_suppression_identifiers as identifier_row
      join app.company_suppressions as suppression_row
        on suppression_row.id = identifier_row.suppression_id
        and suppression_row.company_id = identifier_row.company_id
      where identifier_row.company_id = p_company_id
        and identifier_row.kind = 'linkedin_url'
        and identifier_row.normalized_value
          = private.normalize_linkedin_url(p_linkedin_url)
        and suppression_row.is_active
      order by suppression_row.created_at, suppression_row.id
      limit 1
    )
  end
  from (
    select (
      select identifier_row.person_id
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
        and identifier_row.normalized_value = p_linkedin_url
      limit 1
    ) as person_id
  ) as known;
$function$;

comment on function private.find_suppression_by_linkedin_url(uuid, text) is
  'PRO-481: the active Company suppression covering a LinkedIn profile URL, or null. Extracted from claim_linkedin_import_row.';

revoke all privileges on function private.find_suppression_by_linkedin_url(uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

do $patch_import_claim$
declare
  definition text;
  marker text := $marker$  if known_person_id is not null then
    suppression_id_value := private.find_person_suppression(
      company_record.id, known_person_id);
  else
    select suppression_row.id into suppression_id_value
    from app.company_suppression_identifiers as identifier_row
    join app.company_suppressions as suppression_row
      on suppression_row.id = identifier_row.suppression_id
      and suppression_row.company_id = identifier_row.company_id
    where identifier_row.company_id = company_record.id
      and identifier_row.kind = 'linkedin_url'
      and identifier_row.normalized_value
        = private.normalize_linkedin_url(row_record.normalized_json ->> 'linkedinUrl')
      and suppression_row.is_active
    order by suppression_row.created_at, suppression_row.id
    limit 1;
  end if;
$marker$;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.claim_linkedin_import_row(uuid, integer)'::pg_catalog.regprocedure
  ) into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'Unexpected definition of claim_linkedin_import_row: found % occurrences of the suppression block.',
      occurrences;
  end if;
  execute pg_catalog.replace(definition, marker, $replacement$  suppression_id_value := private.find_suppression_by_linkedin_url(
    company_record.id, row_record.normalized_json ->> 'linkedinUrl');
$replacement$);
end
$patch_import_claim$;

-- The persist door binds the connection it is given. A chunk of Exa rows
-- checks the Company's suppression by profile URL before it stores anything and
-- counts the rows it drops; the old three-argument form keeps binding the global
-- Crust connection.
create function private.persist_sourcing_run_chunk_bound(
  p_job_id uuid,
  p_claim_token uuid,
  p_rows jsonb,
  p_provider_connection_id uuid,
  p_allow_revoked boolean
)
returns table(
  outcome text,
  persisted_count integer,
  identity_conflict_count integer,
  run_duplicate_count integer,
  suppressed_before_storage_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  connection_id_value uuid;
  row_value jsonb;
  provider_rank_value integer;
  provider_person_id_value text;
  linkedin_normalized_value text;
  first_name_value text;
  last_name_value text;
  full_name_value text;
  headline_value text;
  title_value text;
  company_name_value text;
  photo_url_value text;
  profile_json_value jsonb;
  profile_schema_version_value integer;
  checksum_value text;
  match_rank_value integer;
  match_score_value numeric(8, 4);
  signal_scores_value jsonb;
  band_value text;
  checklist_evidence_value jsonb;
  external_profile_id_value text;
  already_persisted boolean;
  already_on_run boolean;
  provider_identifier app.person_identifiers%rowtype;
  network_identifier app.person_identifiers%rowtype;
  person_id_value uuid;
  candidacy_id_value uuid;
  eligibility_value text;
  exclusion_reason_value text;
  review_disposition_value text;
  result_id_value uuid;
  snapshot_id_value uuid;
  new_checklist_evaluation_id uuid;
  observed_at_value timestamptz;
  judgement_criteria_exist boolean;
  persisted_delta integer := 0;
  identity_conflict_delta integer := 0;
  run_duplicate_delta integer := 0;
  suppressed_delta integer := 0;
  connection_record app.provider_connections%rowtype;
  company_id_value uuid;
  evidence_scope_value text;
  canonical_url_value text;
begin
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array'
    or pg_catalog.jsonb_array_length(p_rows) = 0
    or pg_catalog.jsonb_array_length(p_rows) > 100
  then
    raise exception using errcode = '22023',
      message = 'Sourcing run chunk must carry between one and one hundred rows.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.status <> 'processing'::app.work_status
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status
  then
    return query select 'stale'::text, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  select connection_row.* into connection_record
  from app.provider_connections as connection_row
  where connection_row.id = p_provider_connection_id
    and connection_row.scope_type = 'global'
    and (p_allow_revoked
      or connection_row.status <> 'revoked'::app.connection_status)
    and connection_row.provider in ('crust', 'exa');

  -- A run only accepts rows from the provider that searched for it, so a
  -- chunk bound to the other provider's connection cannot skip the
  -- suppression check an Exa row gets before storage.
  if connection_record.id is null
    or (run_record.source::pg_catalog.text = 'exa_search')
      is distinct from (connection_record.provider = 'exa')
  then
    return query select 'connection_unavailable'::text, null::integer,
      null::integer, null::integer, null::integer;
    return;
  end if;

  connection_id_value := connection_record.id;
  evidence_scope_value := case connection_record.provider
    when 'exa' then 'exa_search' else 'search' end;

  select role_row.company_id into company_id_value
  from app.roles as role_row
  where role_row.id = run_record.role_id;

  update app.job_runs as job_row
  set heartbeat_at = pg_catalog.transaction_timestamp(),
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
  where job_row.id = job_record.id;

  observed_at_value := pg_catalog.transaction_timestamp();

  select exists (
    select 1 from private.sourcing_version_judgement_criteria(run_record.strategy_version_id)
  ) into judgement_criteria_exist;

  for row_value in select value from pg_catalog.jsonb_array_elements(p_rows)
  loop
    provider_rank_value := (row_value ->> 'providerRank')::integer;
    provider_person_id_value := row_value ->> 'providerPersonId';
    linkedin_normalized_value := row_value ->> 'linkedinUrl';
    first_name_value := row_value ->> 'firstName';
    last_name_value := row_value ->> 'lastName';
    full_name_value := row_value ->> 'fullName';
    headline_value := row_value ->> 'headline';
    title_value := row_value ->> 'currentTitle';
    company_name_value := row_value ->> 'currentCompanyName';
    photo_url_value := row_value ->> 'photoUrl';
    profile_json_value := row_value -> 'profileJson';
    checksum_value := row_value ->> 'contentChecksum';
    match_rank_value := (row_value ->> 'matchRank')::integer;
    match_score_value := (row_value ->> 'matchScore')::numeric(8, 4);
    signal_scores_value := row_value -> 'signalScores';
    band_value := row_value ->> 'band';
    checklist_evidence_value := case
      when (row_value -> 'checklistEvidence') = 'null'::jsonb then null
      else row_value -> 'checklistEvidence'
    end;
    profile_schema_version_value := coalesce(
      (profile_json_value ->> 'schemaVersion')::integer, 1
    );

    if provider_rank_value is null or provider_rank_value <= 0
      or full_name_value is null or pg_catalog.btrim(full_name_value) = ''
      or profile_json_value is null or checksum_value is null
      or (provider_person_id_value is null and linkedin_normalized_value is null)
      or signal_scores_value is null
      or (
        match_score_value is not null
        and (match_score_value < 0 or match_score_value > 100)
      )
      or (band_value is not null and band_value not in ('match', 'near_miss', 'hidden'))
      or (
        band_value is null
        and (match_rank_value is null or match_rank_value <= 0
          or checklist_evidence_value is not null)
      )
      or (
        band_value = 'hidden'
        and (match_rank_value is not null
          or checklist_evidence_value is null
          or pg_catalog.jsonb_typeof(checklist_evidence_value) <> 'object')
      )
      or (
        band_value in ('match', 'near_miss')
        and (match_rank_value is null or match_rank_value <= 0
          or checklist_evidence_value is null
          or pg_catalog.jsonb_typeof(checklist_evidence_value) <> 'object')
      )
    then
      raise exception using errcode = '22023',
        message = 'Sourcing run chunk row is missing a required field.';
    end if;

    -- A suppressed profile is identified by its LinkedIn URL before anything is
    -- stored, so an Exa row is admitted only with a URL the shared normaliser
    -- can read, and that URL is used in its canonical https://www.linkedin.com/in/
    -- form for the suppression lookup, the known-person lookup and storage. A
    -- differently cased or slash-suffixed spelling therefore meets the same
    -- person and the same suppression, and an unreadable one (a /pub/ path, a
    -- foreign host) is refused rather than stored unchecked.
    if connection_record.provider = 'exa' then
      canonical_url_value := private.normalize_linkedin_url(linkedin_normalized_value);
      if canonical_url_value is null then
        raise exception using errcode = '22023',
          message = 'Exa sourcing run chunk row requires a readable LinkedIn URL.';
      end if;
      linkedin_normalized_value := 'https://www.' || canonical_url_value;
    end if;

    select exists (
      select 1 from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_record.id
        and result_row.provider_rank = provider_rank_value
    ) into already_persisted;

    if already_persisted then
      continue;
    end if;

    -- Fails closed on suppression: a suppressed profile never becomes a person,
    -- a snapshot or a result row, so there is nothing to purge later.
    if connection_record.provider = 'exa'
      and private.find_suppression_by_linkedin_url(
        company_id_value, linkedin_normalized_value) is not null
    then
      suppressed_delta := suppressed_delta + 1;
      continue;
    end if;

    provider_identifier := null;
    if provider_person_id_value is not null then
      select identifier_row.* into provider_identifier
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'provider_person_id'
        and identifier_row.provider_connection_id = connection_id_value
        and identifier_row.normalized_value = provider_person_id_value
      for update;
    end if;

    network_identifier := null;
    if linkedin_normalized_value is not null then
      select identifier_row.* into network_identifier
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
        and identifier_row.normalized_value = linkedin_normalized_value
      for update;
    end if;

    if provider_identifier.id is not null and network_identifier.id is not null
      and provider_identifier.person_id <> network_identifier.person_id
    then
      identity_conflict_delta := identity_conflict_delta + 1;
      continue;
    end if;

    person_id_value := coalesce(provider_identifier.person_id, network_identifier.person_id);

    -- A person already stored under the other spelling of the URL, or matched
    -- only by the provider's id, is not found by the URL lookup above when the
    -- Company suppressed them by person, so the suppression is asked of the
    -- person before anything is written for the new spelling.
    if connection_record.provider = 'exa' and person_id_value is not null
      and private.find_person_suppression(company_id_value, person_id_value) is not null
    then
      suppressed_delta := suppressed_delta + 1;
      continue;
    end if;

    -- S2 (PRO-301): a checklist scan's pages share one run, so the same
    -- person returned on an earlier page (a provider reordering its own
    -- index mid-scan, or two adjacent pages briefly overlapping) is skipped
    -- and counted here rather than raising
    -- sourcing_run_results_run_person_key's 23505 -- checked only for an
    -- already-known person; a freshly created one below cannot collide.
    if person_id_value is not null then
      select exists (
        select 1 from app.sourcing_run_results as result_row
        where result_row.sourcing_run_id = run_record.id
          and result_row.person_id = person_id_value
      ) into already_on_run;
      if already_on_run then
        run_duplicate_delta := run_duplicate_delta + 1;
        continue;
      end if;
    end if;

    if person_id_value is null then
      person_id_value := pg_catalog.gen_random_uuid();
      insert into app.people (
        id, first_name, last_name, full_name, current_headline,
        current_company_name, current_title, photo_url
      ) values (
        person_id_value, first_name_value, last_name_value, full_name_value,
        headline_value, company_name_value, title_value, photo_url_value
      );
    else
      perform 1 from app.people where id = person_id_value for update;
    end if;

    -- person_identifiers_one_primary_idx allows one primary identifier of a
    -- kind per person whatever its provider, so an identifier a known person
    -- gains from another provider, or a changed spelling of their URL, is
    -- stored beside the existing primary instead of replacing it.
    if provider_person_id_value is not null and provider_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'provider_person_id', connection_id_value,
        provider_person_id_value, provider_person_id_value,
        not exists (
          select 1 from app.person_identifiers as primary_row
          where primary_row.person_id = person_id_value
            and primary_row.kind = 'provider_person_id' and primary_row.is_primary
        ),
        observed_at_value, observed_at_value
      );
    end if;

    if linkedin_normalized_value is not null and network_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'linkedin_url', null, linkedin_normalized_value,
        linkedin_normalized_value,
        not exists (
          select 1 from app.person_identifiers as primary_row
          where primary_row.person_id = person_id_value
            and primary_row.kind = 'linkedin_url' and primary_row.is_primary
        ),
        observed_at_value, observed_at_value
      );
    end if;

    external_profile_id_value := coalesce(
      provider_person_id_value,
      'linkedin:' || pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(coalesce(linkedin_normalized_value, ''), 'UTF8'),
          'sha256'
        ), 'hex'
      )
    );

    insert into app.person_profile_snapshots (
      person_id, provider_connection_id, external_profile_id,
      profile_schema_version, first_name, last_name, full_name,
      current_headline, current_company_name, current_title, country_code,
      photo_url, evidence_scope, profile_json, content_checksum, observed_at,
      provider
    ) values (
      person_id_value, connection_id_value, external_profile_id_value,
      profile_schema_version_value,
      first_name_value, last_name_value, full_name_value, headline_value,
      company_name_value, title_value, null, photo_url_value, evidence_scope_value,
      profile_json_value, checksum_value, observed_at_value,
      connection_record.provider
    )
    on conflict (provider_connection_id, external_profile_id, content_checksum)
    do nothing;

    select snapshot_row.id into snapshot_id_value
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.provider_connection_id = connection_id_value
      and snapshot_row.external_profile_id = external_profile_id_value
      and snapshot_row.content_checksum = checksum_value;

    update app.people as person_row
    set (first_name,last_name) = (
      select names.first_name,names.last_name from private.resolve_candidate_names(
        full_name_value,person_row.first_name,person_row.last_name) names),
      full_name = full_name_value,
      current_headline = coalesce(headline_value, person_row.current_headline),
      current_company_name = coalesce(company_name_value, person_row.current_company_name),
      current_title = coalesce(title_value, person_row.current_title),
      photo_url = coalesce(photo_url_value, person_row.photo_url),
      current_profile_snapshot_id = snapshot_id_value,
      updated_at = observed_at_value
    where person_row.id = person_id_value
      and (
        person_row.current_profile_snapshot_id is null
        or exists (
          select 1 from app.person_profile_snapshots as current_snapshot
          where current_snapshot.id = person_row.current_profile_snapshot_id
            and current_snapshot.observed_at <= observed_at_value
        )
      );

    if band_value = 'hidden' then
      result_id_value := pg_catalog.gen_random_uuid();
      insert into app.sourcing_run_results (
        id, sourcing_run_id, role_id, strategy_version_id, person_id,
        candidacy_id, profile_snapshot_id, provider_rank, match_rank,
        match_score, signal_scores_json, band, is_net_new,
        eligibility, exclusion_reason, review_disposition, created_at
      ) values (
        result_id_value, run_record.id,
        run_record.role_id, run_record.strategy_version_id, person_id_value,
        null, snapshot_id_value, provider_rank_value, null, match_score_value,
        signal_scores_value, 'hidden', false,
        'filtered', 'checklist_hidden', 'not_reviewable', observed_at_value
      );
      persisted_delta := persisted_delta + 1;
      continue;
    end if;

    result_id_value := pg_catalog.gen_random_uuid();

    select admitted.eligibility, admitted.exclusion_reason,
      admitted.review_disposition, admitted.candidacy_id
    into eligibility_value, exclusion_reason_value, review_disposition_value,
      candidacy_id_value
    from private.admit_checklist_survivor(
      run_record.role_id, person_id_value, result_id_value, run_record.id,
      run_record.correlation_id, observed_at_value,
      null, null, null,
      band_value is not null and judgement_criteria_exist
    ) as admitted;

    insert into app.sourcing_run_results (
      id, sourcing_run_id, role_id, strategy_version_id, person_id,
      candidacy_id, profile_snapshot_id, provider_rank, match_rank,
      match_score, signal_scores_json, band, is_net_new,
      eligibility, exclusion_reason, review_disposition, created_at,
      code_checklist_evidence_json
    ) values (
      result_id_value, run_record.id,
      run_record.role_id, run_record.strategy_version_id, person_id_value,
      candidacy_id_value, snapshot_id_value,
      provider_rank_value, match_rank_value, match_score_value,
      signal_scores_value, band_value, eligibility_value = 'eligible',
      eligibility_value, exclusion_reason_value, review_disposition_value,
      observed_at_value,
      case when eligibility_value = 'awaiting_judgement'
        then checklist_evidence_value else null end
    );

    if band_value is not null and eligibility_value = 'eligible' then
      new_checklist_evaluation_id := pg_catalog.gen_random_uuid();
      insert into app.candidate_evaluations (
        id, sourcing_run_result_id, role_id, person_id, candidacy_id,
        strategy_version_id, profile_snapshot_id, ai_run_id, score, tier,
        ranking_reason, thresholds_version, evaluation_kind,
        checklist_evidence_json
      ) values (
        new_checklist_evaluation_id, result_id_value, run_record.role_id,
        person_id_value, candidacy_id_value, run_record.strategy_version_id,
        snapshot_id_value, null, match_score_value,
        case band_value when 'match' then 1 else 2 end,
        case band_value when 'match' then 'checklist_match' else 'checklist_near_miss' end,
        1, 'checklist', checklist_evidence_value
      );

      update app.candidacies cand set
        current_tier = case band_value when 'match' then 1 else 2 end,
        current_score = match_score_value,
        current_ranking_reason =
          case band_value when 'match' then 'checklist_match' else 'checklist_near_miss' end,
        latest_evaluation_id = new_checklist_evaluation_id,
        lock_version = cand.lock_version + 1,
        updated_at = observed_at_value
      where cand.id = candidacy_id_value
        and cand.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
        and (cand.current_profile_snapshot_id is null
          or cand.current_profile_snapshot_id = snapshot_id_value)
        and not exists (
          select 1 from app.candidate_evaluations prior
          join app.sourcing_run_results prior_result
            on prior_result.id = prior.sourcing_run_result_id
          join app.sourcing_runs prior_run on prior_run.id = prior_result.sourcing_run_id
          where prior.id = cand.latest_evaluation_id
            and prior_run.run_number > run_record.run_number
        );
    end if;

    persisted_delta := persisted_delta + 1;
  end loop;

  return query select 'persisted'::text, persisted_delta, identity_conflict_delta,
    run_duplicate_delta, suppressed_delta;
end
$function$;

comment on function private.persist_sourcing_run_chunk_bound(uuid, uuid, jsonb, uuid, boolean) is
  'PRO-481: the persist body. p_allow_revoked lets the three-argument wrapper keep binding the Crust row whatever its status, as the deployed door always did.';

revoke all privileges on function private.persist_sourcing_run_chunk_bound(uuid, uuid, jsonb, uuid, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create function private.persist_sourcing_run_chunk(
  p_job_id uuid,
  p_claim_token uuid,
  p_rows jsonb,
  p_provider_connection_id uuid
)
returns table(
  outcome text,
  persisted_count integer,
  identity_conflict_count integer,
  run_duplicate_count integer,
  suppressed_before_storage_count integer
)
language sql
security definer
set search_path = ''
as $function$
  select chunk.*
  from private.persist_sourcing_run_chunk_bound(
    p_job_id, p_claim_token, p_rows, p_provider_connection_id, false
  ) as chunk;
$function$;

comment on function private.persist_sourcing_run_chunk(uuid, uuid, jsonb, uuid) is
  'PRO-481: persists one chunk of a scan page against the given global provider connection. outcome connection_unavailable when the connection is missing, revoked, not global or not the provider that searched for the run. Exa rows are keyed by the canonical LinkedIn URL (an unreadable one is refused), and those whose URL is suppressed are dropped before any person, snapshot or result row is written and counted in suppressed_before_storage_count.';

revoke all privileges on function private.persist_sourcing_run_chunk(uuid, uuid, jsonb, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.persist_sourcing_run_chunk(uuid, uuid, jsonb, uuid)
to provena_worker;

create or replace function private.persist_sourcing_run_chunk(
  p_job_id uuid,
  p_claim_token uuid,
  p_rows jsonb
)
returns table(
  outcome text,
  persisted_count integer,
  identity_conflict_count integer,
  run_duplicate_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  connection_id_value uuid;
begin
  insert into app.provider_connections (
    provider, scope_type, scope_key, display_name, status, config_json,
    capabilities_json
  ) values (
    'crust', 'global', 'global', 'Crust Data', 'pending'::app.connection_status,
    '{}'::jsonb, '{}'::jsonb
  )
  on conflict (provider, scope_type, scope_key) do nothing;

  select connection_row.id into connection_id_value
  from app.provider_connections as connection_row
  where connection_row.provider = 'crust'
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global';

  return query
  select chunk.outcome, chunk.persisted_count, chunk.identity_conflict_count,
    chunk.run_duplicate_count
  from private.persist_sourcing_run_chunk_bound(
    p_job_id, p_claim_token, p_rows, connection_id_value, true
  ) as chunk;
end
$function$;

-- The worker names the connection it persists against. It asks for the id of
-- the provider's global row, which is created on first use like the Crust row.
create function private.ensure_global_provider_connection_id(p_provider text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  connection_id_value uuid;
begin
  if p_provider is null or p_provider not in ('crust', 'exa') then
    return null;
  end if;

  insert into app.provider_connections (
    provider, scope_type, scope_key, display_name, status, config_json,
    capabilities_json
  ) values (
    p_provider, 'global', 'global',
    case p_provider when 'exa' then 'Exa' else 'Crust Data' end,
    'pending'::app.connection_status, '{}'::jsonb, '{}'::jsonb
  )
  on conflict (provider, scope_type, scope_key) do nothing;

  select connection_row.id into connection_id_value
  from app.provider_connections as connection_row
  where connection_row.provider = p_provider
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global'
    and connection_row.status <> 'revoked'::app.connection_status;

  return connection_id_value;
end
$function$;

comment on function private.ensure_global_provider_connection_id(text) is
  'PRO-481: the id of the crust or exa global provider connection, created pending on first use, or null when it is revoked or the provider is neither. Worker-only.';

revoke all privileges on function private.ensure_global_provider_connection_id(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.ensure_global_provider_connection_id(text)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 3. Strategy versions: the prompt text and the Exa query plan.
-- ---------------------------------------------------------------------------

create function private.sourcing_query_plan_is_valid(p_plan jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  variant_value jsonb;
begin
  if p_plan is null or pg_catalog.jsonb_typeof(p_plan) <> 'object'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_plan)) <> 2
    or not (p_plan ?& array['schemaVersion', 'variants'])
    or pg_catalog.jsonb_typeof(p_plan -> 'schemaVersion') <> 'number'
    or p_plan ->> 'schemaVersion' <> '1'
    or pg_catalog.jsonb_typeof(p_plan -> 'variants') <> 'array'
    or pg_catalog.jsonb_array_length(p_plan -> 'variants') not between 1 and 25
  then
    return false;
  end if;

  for variant_value in
    select element.value from pg_catalog.jsonb_array_elements(p_plan -> 'variants') as element(value)
  loop
    if pg_catalog.jsonb_typeof(variant_value) <> 'object'
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(variant_value)) <> 2
      or not (variant_value ?& array['query', 'numResults'])
      or pg_catalog.jsonb_typeof(variant_value -> 'query') <> 'string'
      or pg_catalog.length(variant_value ->> 'query') not between 1 and 500
      or pg_catalog.jsonb_typeof(variant_value -> 'numResults') <> 'number'
      or variant_value ->> 'numResults' !~ '^[1-9][0-9]{0,2}$'
      or (variant_value ->> 'numResults')::integer > 100
    then
      return false;
    end if;
  end loop;

  return true;
end
$function$;

comment on function private.sourcing_query_plan_is_valid(jsonb) is
  'PRO-481: the closed shape of a stored Exa query plan: schemaVersion 1 and 1 to 25 variants, each a query of 1 to 500 characters and numResults of 1 to 100.';

revoke all privileges on function private.sourcing_query_plan_is_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

alter table app.strategy_versions
  add column prompt_text text,
  add column query_plan_json jsonb,
  add constraint strategy_versions_prompt_text_check check (
    prompt_text is null
    or (pg_catalog.btrim(prompt_text) <> '' and pg_catalog.length(prompt_text) <= 50000)
  ),
  add constraint strategy_versions_query_plan_check check (
    query_plan_json is null or private.sourcing_query_plan_is_valid(query_plan_json)
  );

comment on column app.strategy_versions.prompt_text is
  'PRO-481: the prompt the chat agent rendered for the version. Free text; classified gate for the training dataset.';
comment on column app.strategy_versions.query_plan_json is
  'PRO-481: a copy of spec.queryPlan written by complete_sourcing_chat_turn. The spec is the single place the plan is authored; this copy lets the run door and the SQL bounds check read it without parsing the spec.';

-- ---------------------------------------------------------------------------
-- 4. Chat turns: the envelope, the intent, the components and the cost.
-- ---------------------------------------------------------------------------

create function private.sourcing_chat_components_are_valid(p_components jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  component_value jsonb;
begin
  if p_components is null or pg_catalog.jsonb_typeof(p_components) <> 'array'
    or pg_catalog.octet_length(pg_catalog.convert_to(p_components::pg_catalog.text, 'UTF8')) > 65536
  then
    return false;
  end if;
  for component_value in
    select element.value from pg_catalog.jsonb_array_elements(p_components) as element(value)
  loop
    if pg_catalog.jsonb_typeof(component_value) <> 'object'
      or pg_catalog.jsonb_typeof(component_value -> 'kind') is distinct from 'string'
    then
      return false;
    end if;
  end loop;
  return true;
end
$function$;

comment on function private.sourcing_chat_components_are_valid(jsonb) is
  'PRO-481: the shape of a chat turn''s components_json: an array of objects each carrying a string kind, at most 64 KiB. The closed set of kinds is validated in code.';

revoke all privileges on function private.sourcing_chat_components_are_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

alter table app.sourcing_chat_turns
  add column envelope_version integer,
  add column turn_intent text,
  add column components_json jsonb,
  add column cost_micro_usd bigint not null default 0,
  add column system_run_id uuid,
  add column system_entry_digest text,
  alter column member_message drop not null,
  alter column ai_run_id drop not null,
  alter column job_run_id drop not null,
  add constraint sourcing_chat_turns_envelope_version_check check (
    envelope_version is null or envelope_version > 0
  ),
  add constraint sourcing_chat_turns_turn_intent_check check (
    turn_intent is null
    or turn_intent in ('answer', 'clarify', 'proposal', 'acknowledge', 'system')
  ),
  add constraint sourcing_chat_turns_components_check check (
    components_json is null
    or private.sourcing_chat_components_are_valid(components_json)
  ),
  add constraint sourcing_chat_turns_cost_micro_usd_check check (cost_micro_usd >= 0),
  add constraint sourcing_chat_turns_system_message_check check (
    member_message is not null or turn_intent is not distinct from 'system'
  ),
  add constraint sourcing_chat_turns_system_identity_check check (
    (turn_intent is not distinct from 'system'
      and ai_run_id is null and job_run_id is null)
    or (turn_intent is distinct from 'system'
      and ai_run_id is not null and job_run_id is not null)
  ),
  add constraint sourcing_chat_turns_system_run_fkey
    foreign key (system_run_id) references app.sourcing_runs (id) on delete restrict,
  add constraint sourcing_chat_turns_system_entry_check check (
    (turn_intent is not distinct from 'system'
      and system_run_id is not null and system_entry_digest is not null)
    or (turn_intent is distinct from 'system'
      and system_run_id is null and system_entry_digest is null)
  ),
  add constraint sourcing_chat_turns_system_components_check check (
    turn_intent is distinct from 'system'
    or (components_json is not null and status = 'succeeded')
  );

comment on column app.sourcing_chat_turns.envelope_version is
  'PRO-481: the version of the agent envelope the turn was written in; null for turns written before the envelope existed.';
comment on column app.sourcing_chat_turns.turn_intent is
  'PRO-481: answer, clarify, proposal or acknowledge for an agent turn; system for a run lifecycle entry written by record_sourcing_system_turn.';
comment on column app.sourcing_chat_turns.components_json is
  'PRO-481: the structured components the turn renders, an array of objects each with a string kind.';
comment on column app.sourcing_chat_turns.cost_micro_usd is
  'PRO-481: dollar cost of the turn in micro-dollars.';
comment on column app.sourcing_chat_turns.system_run_id is
  'PRO-481: the run a system turn reports on; null for every other turn.';
comment on column app.sourcing_chat_turns.system_entry_digest is
  'PRO-481: the SHA-256 of the system turn''s components. With system_run_id it is unique, so a replayed lifecycle entry records once however many replays race.';

create unique index sourcing_chat_turns_system_entry_key
  on app.sourcing_chat_turns (system_run_id, system_entry_digest)
  where system_run_id is not null;

-- ---------------------------------------------------------------------------
-- 5. Snapshots: the provider that produced the profile.
-- ---------------------------------------------------------------------------

alter table app.person_profile_snapshots
  add column provider text,
  add constraint person_profile_snapshots_provider_check check (
    provider is null or provider in ('crust', 'exa', 'import')
  ),
  drop constraint person_profile_snapshots_evidence_scope_check,
  add constraint person_profile_snapshots_evidence_scope_check check (
    evidence_scope in ('search', 'profile_enrich', 'import', 'exa_search')
  );

comment on column app.person_profile_snapshots.provider is
  'PRO-481: crust, exa or import. Backfilled from evidence_scope for rows written before the column existed.';

-- The immutability guard refuses any change to a redacted snapshot, and the
-- backfill has to reach those rows too, so the guard is off for this one
-- statement. The transaction makes that invisible to every other session.
alter table app.person_profile_snapshots
  disable trigger person_profile_snapshots_immutable;

update app.person_profile_snapshots
set provider = case evidence_scope when 'import' then 'import' else 'crust' end
where provider is null;

alter table app.person_profile_snapshots
  enable trigger person_profile_snapshots_immutable;

-- provider is provenance for the training data, so it is as immutable as the
-- other columns the guard holds fixed. The function is the definition from
-- 20260925120000 with provider added to the compared columns, and the backfill
-- above has already set it. Redaction still moves only profile_json and
-- profile_redacted_at.
create or replace function private.protect_person_profile_snapshot()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Person profile snapshots are immutable.';
  end if;

  if old.profile_redacted_at is not null then
    raise exception using errcode = '55000',
      message = 'A redacted person profile snapshot cannot be changed again.';
  end if;

  if (old.id, old.person_id, old.provider_connection_id, old.external_profile_id,
      old.profile_schema_version, old.first_name, old.last_name, old.full_name,
      old.current_headline, old.current_company_name, old.current_title,
      old.country_code, old.content_checksum, old.observed_at, old.created_at,
      old.source_import_row_id, old.provider)
     is distinct from
     (new.id, new.person_id, new.provider_connection_id, new.external_profile_id,
      new.profile_schema_version, new.first_name, new.last_name, new.full_name,
      new.current_headline, new.current_company_name, new.current_title,
      new.country_code, new.content_checksum, new.observed_at, new.created_at,
      new.source_import_row_id, new.provider) then
    raise exception using errcode = '55000',
      message = 'Person profile snapshot content is immutable.';
  end if;

  if new.profile_redacted_at is null then
    if new.profile_json is distinct from old.profile_json then
      raise exception using errcode = '55000',
        message = 'Person profile snapshot content is immutable.';
    end if;
    return new;
  end if;

  if new.profile_json is distinct from '{"redacted":true}'::jsonb then
    raise exception using errcode = '55000',
      message = 'A redacted snapshot''s profile_json must be the content-free marker.';
  end if;

  return new;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Runs and pages: dollar cost and the query-variant budget.
-- ---------------------------------------------------------------------------

alter table app.sourcing_runs
  add column cost_micro_usd bigint not null default 0,
  add column cost_cap_micro_usd bigint,
  add column query_variant_cap integer,
  add constraint sourcing_runs_cost_micro_usd_check check (cost_micro_usd >= 0),
  add constraint sourcing_runs_cost_cap_check check (
    cost_cap_micro_usd is null
    or cost_cap_micro_usd between 100000 and 10000000
  ),
  add constraint sourcing_runs_query_variant_cap_check check (
    query_variant_cap is null or query_variant_cap between 1 and 25
  ),
  add constraint sourcing_runs_exa_budget_check check (
    source::pg_catalog.text <> 'exa_search'
    or (cost_cap_micro_usd is not null and query_variant_cap is not null)
  );

comment on column app.sourcing_runs.cost_micro_usd is
  'PRO-481: provider dollar cost recorded so far, in micro-dollars. Zero for a Crust run, whose spend is credits_used_milli.';
comment on column app.sourcing_runs.cost_cap_micro_usd is
  'PRO-481: the cost ceiling of an exa_search run in micro-dollars, 100000 to 10000000; null for other sources.';
comment on column app.sourcing_runs.query_variant_cap is
  'PRO-481: the most query variants an exa_search run may issue, 1 to 25; null for other sources.';

alter table app.sourcing_run_pages
  add column cost_micro_usd bigint,
  add column suppressed_before_storage_count integer not null default 0,
  add constraint sourcing_run_pages_cost_micro_usd_check check (
    cost_micro_usd is null or cost_micro_usd >= 0
  ),
  add constraint sourcing_run_pages_suppressed_count_check check (
    suppressed_before_storage_count >= 0
  );

comment on column app.sourcing_run_pages.cost_micro_usd is
  'PRO-481: dollar cost of the page in micro-dollars; null until the page settles or when the provider reported none.';
comment on column app.sourcing_run_pages.suppressed_before_storage_count is
  'PRO-481: rows of the page dropped because the Company suppresses their LinkedIn URL, before any person, snapshot or result row was written.';

-- ---------------------------------------------------------------------------
-- 7. Company facts keyed by provider and a text company id.
--    Exa company ids are not integers, so the key becomes (provider, text id).
--    The doors the deployed worker calls keep their bigint signatures as
--    wrappers that read and write the crust rows only.
-- ---------------------------------------------------------------------------

alter table app.company_headcount_history
  drop constraint company_headcount_history_provider_company_id_fkey,
  drop constraint company_headcount_history_pkey;
alter table app.company_funding_rounds
  drop constraint company_funding_rounds_provider_company_id_fkey,
  drop constraint company_funding_rounds_pkey;
alter table app.company_facts
  drop constraint company_facts_pkey,
  drop constraint company_facts_id_check;

alter table app.company_facts
  add column provider text not null default 'crust',
  alter column provider_company_id type text
    using provider_company_id::pg_catalog.text,
  add constraint company_facts_provider_check check (provider in ('crust', 'exa')),
  add constraint company_facts_key_check check (
    (provider = 'crust'
      and provider_company_id ~ '^[1-9][0-9]{0,15}$'
      and (pg_catalog.length(provider_company_id) <= 15
        or provider_company_id collate pg_catalog."C" <= '9007199254740991'))
    or (provider = 'exa'
      and pg_catalog.length(provider_company_id) between 1 and 200
      and provider_company_id = pg_catalog.btrim(provider_company_id)
      and provider_company_id !~ '[[:cntrl:]]')
  ),
  add constraint company_facts_pkey primary key (provider, provider_company_id);

alter table app.company_headcount_history
  add column provider text not null default 'crust',
  alter column provider_company_id type text
    using provider_company_id::pg_catalog.text,
  add constraint company_headcount_history_provider_check check (provider in ('crust', 'exa')),
  add constraint company_headcount_history_pkey
    primary key (provider, provider_company_id, observed_on),
  add constraint company_headcount_history_provider_company_id_fkey
    foreign key (provider, provider_company_id)
    references app.company_facts (provider, provider_company_id) on delete restrict;

alter table app.company_funding_rounds
  add column provider text not null default 'crust',
  alter column provider_company_id type text
    using provider_company_id::pg_catalog.text,
  add constraint company_funding_rounds_provider_check check (provider in ('crust', 'exa')),
  add constraint company_funding_rounds_pkey
    primary key (provider, provider_company_id, announced_on, round_type),
  add constraint company_funding_rounds_provider_company_id_fkey
    foreign key (provider, provider_company_id)
    references app.company_facts (provider, provider_company_id) on delete restrict;

comment on column app.company_facts.provider is
  'PRO-481: the provider whose company id provider_company_id is: crust (a positive integer as text) or exa.';
comment on column app.company_facts.provider_company_id is
  'PRO-481: the provider''s company id as text, unique with provider.';

create or replace function private.load_company_facts(
  p_provider text,
  p_company_ids text[]
)
returns table(
  provider_company_id text,
  name text,
  year_founded integer,
  acquisition_status text,
  ipo_on date,
  total_investment_usd bigint,
  headcount_growth_12m_bp integer,
  snapshot_observed_at timestamptz,
  history_status text,
  history_points jsonb,
  headcount_total bigint,
  last_round_type text,
  last_fundraise_on date,
  funding_rounds jsonb
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    f.provider_company_id,
    f.name,
    f.year_founded,
    f.acquisition_status,
    f.ipo_on,
    f.total_investment_usd,
    f.headcount_growth_12m_bp,
    f.snapshot_observed_at,
    f.history_status,
    coalesce(
      (select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('observedOn', h.observed_on, 'headcount', h.headcount)
        order by h.observed_on
      )
      from app.company_headcount_history h
      where h.provider = f.provider
        and h.provider_company_id = f.provider_company_id),
      '[]'::jsonb
    ) as history_points,
    f.headcount_total,
    f.last_round_type,
    f.last_fundraise_on,
    coalesce(
      (select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'announcedOn', r.announced_on,
          'roundType', r.round_type,
          'amountUsd', r.amount_usd
        )
        order by r.announced_on, r.round_type
      )
      from app.company_funding_rounds r
      where r.provider = f.provider
        and r.provider_company_id = f.provider_company_id),
      '[]'::jsonb
    ) as funding_rounds
  from app.company_facts f
  where f.provider = p_provider
    and f.provider_company_id = any (p_company_ids)
$function$;

comment on function private.load_company_facts(text, text[]) is
  'PRO-481: the stored facts of the named provider''s companies, keyed by the provider''s text company id.';

revoke all privileges on function private.load_company_facts(text, text[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_company_facts(text, text[])
to provena_worker;

create or replace function private.load_company_facts(p_company_ids bigint[])
returns table(
  provider_company_id bigint,
  name text,
  year_founded integer,
  acquisition_status text,
  ipo_on date,
  total_investment_usd bigint,
  headcount_growth_12m_bp integer,
  snapshot_observed_at timestamptz,
  history_status text,
  history_points jsonb,
  headcount_total bigint,
  last_round_type text,
  last_fundraise_on date,
  funding_rounds jsonb
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    facts.provider_company_id::pg_catalog.int8,
    facts.name,
    facts.year_founded,
    facts.acquisition_status,
    facts.ipo_on,
    facts.total_investment_usd,
    facts.headcount_growth_12m_bp,
    facts.snapshot_observed_at,
    facts.history_status,
    facts.history_points,
    facts.headcount_total,
    facts.last_round_type,
    facts.last_fundraise_on,
    facts.funding_rounds
  from private.load_company_facts(
    'crust', p_company_ids::pg_catalog.text[]
  ) as facts
$function$;

create function private.reserve_company_fact_fetches(
  p_job_id uuid,
  p_claim_token uuid,
  p_provider text,
  p_company_ids text[],
  p_kind text,
  p_run_id uuid
)
returns table(company_id text, outcome text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  now_value timestamptz;
  one_id text;
  existing app.company_facts%rowtype;
  reserved_count integer;
  history_budget_left integer;
begin
  if p_provider not in ('crust', 'exa')
    or p_kind not in ('snapshot', 'history') or p_company_ids is null
    or pg_catalog.array_length(p_company_ids, 1) is null
    or pg_catalog.array_length(p_company_ids, 1) > 25
    or (p_kind = 'history' and p_run_id is null)
  then
    raise exception using errcode = '22023',
      message = 'Company facts reservation input is invalid.';
  end if;

  job_record := private.company_facts_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    foreach one_id in array p_company_ids loop
      return query select one_id, 'pending_elsewhere'::text;
    end loop;
    return;
  end if;

  now_value := pg_catalog.transaction_timestamp();

  if p_kind = 'history' then
    select count(*) into reserved_count
    from app.company_facts
    where company_facts.provider = p_provider
      and history_requested_by_run_id = p_run_id;
    history_budget_left := greatest(0, 100 - reserved_count);
  end if;

  foreach one_id in array p_company_ids loop
    insert into app.company_facts (provider, provider_company_id)
    values (p_provider, one_id)
    on conflict (provider, provider_company_id) do nothing;

    select * into existing from app.company_facts
    where company_facts.provider = p_provider
      and provider_company_id = one_id
    for update;

    if p_kind = 'snapshot' then
      if existing.snapshot_reserved_by_job_id is not null
        and existing.snapshot_reserved_by_job_id <> job_record.id
        and existing.snapshot_reserved_until > now_value
      then
        return query select one_id, 'pending_elsewhere'::text;
        continue;
      end if;
      if existing.snapshot_observed_at is not null
        and existing.snapshot_observed_at > now_value - interval '30 days'
      then
        return query select one_id, 'fresh'::text;
        continue;
      end if;
      update app.company_facts
      set snapshot_reserved_by_job_id = job_record.id,
        snapshot_reserved_until = now_value + interval '180 seconds',
        updated_at = now_value
      where company_facts.provider = p_provider
        and provider_company_id = one_id;
      return query select one_id, 'reserve'::text;
    else
      if existing.history_status = 'complete' then
        return query select one_id, 'fresh'::text;
        continue;
      end if;
      if existing.history_reserved_by_job_id is not null
        and existing.history_reserved_by_job_id <> job_record.id
        and existing.history_reserved_until > now_value
      then
        return query select one_id, 'pending_elsewhere'::text;
        continue;
      end if;
      if existing.history_requested_by_run_id is null and history_budget_left <= 0 then
        return query select one_id, 'pending_elsewhere'::text;
        continue;
      end if;
      if existing.history_requested_by_run_id is null then
        history_budget_left := history_budget_left - 1;
      end if;
      update app.company_facts
      set history_status = 'pending',
        history_reserved_by_job_id = job_record.id,
        history_reserved_until = now_value + interval '180 seconds',
        history_requested_by_run_id = coalesce(history_requested_by_run_id, p_run_id),
        updated_at = now_value
      where company_facts.provider = p_provider
        and provider_company_id = one_id;
      return query select one_id, 'reserve'::text;
    end if;
  end loop;
end
$function$;

comment on function private.reserve_company_fact_fetches(uuid, uuid, text, text[], text, uuid) is
  'PRO-481: reserves snapshot or history fetches for the named provider''s companies, fenced by the calling job''s claim.';

revoke all privileges on function private.reserve_company_fact_fetches(uuid, uuid, text, text[], text, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.reserve_company_fact_fetches(uuid, uuid, text, text[], text, uuid)
to provena_worker;

create or replace function private.reserve_company_fact_fetches(
  p_job_id uuid,
  p_claim_token uuid,
  p_company_ids bigint[],
  p_kind text,
  p_run_id uuid
)
returns table(company_id bigint, outcome text)
language sql
security definer
set search_path = ''
as $function$
  select reserved.company_id::pg_catalog.int8, reserved.outcome
  from private.reserve_company_fact_fetches(
    p_job_id, p_claim_token, 'crust', p_company_ids::pg_catalog.text[],
    p_kind, p_run_id
  ) as reserved
$function$;

create function private.record_company_history(
  p_job_id uuid,
  p_claim_token uuid,
  p_provider text,
  p_company_id text,
  p_points jsonb,
  p_rounds jsonb,
  p_status text
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  now_value timestamptz;
  point_value jsonb;
  round_value jsonb;
  min_observed date;
  max_observed date;
begin
  if p_provider not in ('crust', 'exa')
    or p_status not in ('complete', 'unavailable') or p_company_id is null then
    raise exception using errcode = '22023',
      message = 'Company history record input is invalid.';
  end if;
  job_record := private.company_facts_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    return 'stale';
  end if;
  now_value := pg_catalog.transaction_timestamp();

  if p_status = 'complete' then
    for point_value in select * from pg_catalog.jsonb_array_elements(coalesce(p_points, '[]'::jsonb)) loop
      insert into app.company_headcount_history (provider, provider_company_id, observed_on, headcount)
      values (
        p_provider,
        p_company_id,
        (point_value ->> 'observedOn')::date,
        (point_value ->> 'headcount')::bigint
      )
      on conflict (provider, provider_company_id, observed_on) do nothing;
    end loop;
    for round_value in select * from pg_catalog.jsonb_array_elements(coalesce(p_rounds, '[]'::jsonb)) loop
      insert into app.company_funding_rounds (provider, provider_company_id, announced_on, round_type, amount_usd)
      values (
        p_provider,
        p_company_id,
        (round_value ->> 'announcedOn')::date,
        round_value ->> 'roundType',
        (round_value ->> 'amountUsd')::bigint
      )
      on conflict (provider, provider_company_id, announced_on, round_type) do nothing;
    end loop;

    select min(observed_on), max(observed_on) into min_observed, max_observed
    from app.company_headcount_history
    where company_headcount_history.provider = p_provider
      and provider_company_id = p_company_id;

    update app.company_facts
    set history_status = 'complete',
      history_observed_at = now_value,
      history_from = min_observed,
      history_to = max_observed,
      history_reserved_by_job_id = null,
      history_reserved_until = null,
      updated_at = now_value
    where company_facts.provider = p_provider
      and provider_company_id = p_company_id;
  else
    update app.company_facts
    set history_status = 'unavailable',
      history_observed_at = now_value,
      history_reserved_by_job_id = null,
      history_reserved_until = null,
      updated_at = now_value
    where company_facts.provider = p_provider
      and provider_company_id = p_company_id;
  end if;

  return 'recorded';
end
$function$;

comment on function private.record_company_history(uuid, uuid, text, text, jsonb, jsonb, text) is
  'PRO-481: records a company''s headcount history and funding rounds for the named provider, fenced by the calling job''s claim.';

revoke all privileges on function private.record_company_history(uuid, uuid, text, text, jsonb, jsonb, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.record_company_history(uuid, uuid, text, text, jsonb, jsonb, text)
to provena_worker;

create or replace function private.record_company_history(
  p_job_id uuid,
  p_claim_token uuid,
  p_company_id bigint,
  p_points jsonb,
  p_rounds jsonb,
  p_status text
)
returns text
language sql
security definer
set search_path = ''
as $function$
  select private.record_company_history(
    p_job_id, p_claim_token, 'crust', p_company_id::pg_catalog.text,
    p_points, p_rounds, p_status
  )
$function$;

create or replace function private.record_company_fact_snapshots(
  p_job_id uuid,
  p_claim_token uuid,
  p_snapshots jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  now_value timestamptz;
  row_value jsonb;
  written_count integer := 0;
begin
  job_record := private.company_facts_claim_job(p_job_id, p_claim_token);
  if job_record.id is null or p_snapshots is null
    or pg_catalog.jsonb_typeof(p_snapshots) <> 'array'
  then
    return 0;
  end if;
  now_value := pg_catalog.transaction_timestamp();

  for row_value in select * from pg_catalog.jsonb_array_elements(p_snapshots) loop
    insert into app.company_facts (
      provider, provider_company_id, name, logo_url, year_founded,
      headcount_total, headcount_growth_1m_bp, headcount_growth_3m_bp,
      headcount_growth_6m_bp, headcount_growth_12m_bp,
      total_investment_usd, last_round_type, last_fundraise_on,
      ipo_on, acquisition_status, snapshot_observed_at,
      snapshot_reserved_by_job_id, snapshot_reserved_until, updated_at
    )
    values (
      coalesce(row_value ->> 'provider', 'crust'),
      row_value ->> 'providerCompanyId',
      row_value ->> 'name', row_value ->> 'logoUrl',
      (row_value ->> 'yearFounded')::integer,
      (row_value ->> 'headcountTotal')::bigint,
      (row_value ->> 'headcountGrowth1mBp')::integer,
      (row_value ->> 'headcountGrowth3mBp')::integer,
      (row_value ->> 'headcountGrowth6mBp')::integer,
      (row_value ->> 'headcountGrowth12mBp')::integer,
      (row_value ->> 'totalInvestmentUsd')::bigint,
      row_value ->> 'lastRoundType',
      (row_value ->> 'lastFundraiseOn')::date,
      (row_value ->> 'ipoOn')::date,
      row_value ->> 'acquisitionStatus',
      now_value, null, null, now_value
    )
    on conflict (provider, provider_company_id) do update set
      name = excluded.name, logo_url = excluded.logo_url,
      year_founded = excluded.year_founded,
      headcount_total = excluded.headcount_total,
      headcount_growth_1m_bp = excluded.headcount_growth_1m_bp,
      headcount_growth_3m_bp = excluded.headcount_growth_3m_bp,
      headcount_growth_6m_bp = excluded.headcount_growth_6m_bp,
      headcount_growth_12m_bp = excluded.headcount_growth_12m_bp,
      total_investment_usd = excluded.total_investment_usd,
      last_round_type = excluded.last_round_type,
      last_fundraise_on = excluded.last_fundraise_on,
      ipo_on = excluded.ipo_on,
      acquisition_status = excluded.acquisition_status,
      snapshot_observed_at = excluded.snapshot_observed_at,
      snapshot_reserved_by_job_id = null,
      snapshot_reserved_until = null,
      updated_at = excluded.updated_at
    where app.company_facts.provider = excluded.provider
      and app.company_facts.provider_company_id = excluded.provider_company_id;
    written_count := written_count + 1;
  end loop;

  return written_count;
end
$function$;

do $patch_slack_presentation$
declare
  definition text;
  marker text := $marker$    left join app.company_facts facts on facts.provider_company_id = case
      when job.value ->> 'companyId' ~ '^[0-9]{1,15}$' then (job.value ->> 'companyId')::bigint end$marker$;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.slack_submission_presentation(uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'Unexpected definition of slack_submission_presentation: found % occurrences of the company facts join.',
      occurrences;
  end if;
  execute pg_catalog.replace(definition, marker, $replacement$    left join app.company_facts facts on facts.provider = 'crust'
      and facts.provider_company_id = case
        when job.value ->> 'companyId' ~ '^[0-9]{1,15}$'
          then ((job.value ->> 'companyId')::pg_catalog.int8)::pg_catalog.text end$replacement$);
end
$patch_slack_presentation$;

-- ---------------------------------------------------------------------------
-- 8. The Exa request rate gate.
-- ---------------------------------------------------------------------------

create table app.exa_rate_gate (
  singleton boolean not null default true,
  last_admission_id uuid,
  last_endpoint text,
  last_admitted_at timestamptz,
  next_allowed_at timestamptz not null default '-infinity',
  cooldown_until timestamptz,
  constraint exa_rate_gate_pkey primary key (singleton),
  constraint exa_rate_gate_singleton_check check (singleton is true),
  constraint exa_rate_gate_last_admission_check check (
    (
      (last_admission_id is null and last_endpoint is null and last_admitted_at is null)
      or (last_admission_id is not null
        and last_endpoint in ('search', 'company_search')
        and last_admitted_at is not null)
    ) is true
  )
);

comment on table app.exa_rate_gate is
  'PRO-481: the single shared admission clock for Exa requests. One row; admit_exa_request spaces admissions to the caller''s queries-per-second and record_exa_rate_cooldown holds every caller back after a Retry-After. Worker-only through those doors.';

alter table app.exa_rate_gate enable row level security;
revoke all on app.exa_rate_gate
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant select on app.exa_rate_gate to provena_backup;
create policy backup_select on app.exa_rate_gate
  for select to provena_backup using (true);

create function private.admit_exa_request(
  p_admission_id uuid,
  p_endpoint text,
  p_qps numeric,
  p_consume boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  gate app.exa_rate_gate%rowtype;
  now_value timestamptz;
  spacing_ms bigint;
begin
  if p_admission_id is null or p_endpoint is null
    or p_endpoint not in ('search', 'company_search')
    or p_consume is null
    or (p_qps is not null and (p_qps <= 0 or p_qps > 1000))
  then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;

  insert into app.exa_rate_gate (singleton) values (true)
  on conflict (singleton) do nothing;
  select * into gate from app.exa_rate_gate where singleton for update;
  now_value := pg_catalog.clock_timestamp();

  if not p_consume then
    return pg_catalog.jsonb_build_object('outcome', 'locked');
  end if;

  if gate.cooldown_until > now_value then
    return pg_catalog.jsonb_build_object('outcome', 'waiting',
      'nextEligibleAt', private.enrichment_timestamp(gate.cooldown_until));
  end if;

  if p_qps is not null and gate.next_allowed_at > now_value then
    return pg_catalog.jsonb_build_object('outcome', 'waiting',
      'nextEligibleAt', private.enrichment_timestamp(gate.next_allowed_at));
  end if;

  spacing_ms := case when p_qps is null then 0
    else pg_catalog.ceil(1000 / p_qps)::bigint end;

  update app.exa_rate_gate
  set last_admission_id = p_admission_id,
    last_endpoint = p_endpoint,
    last_admitted_at = now_value,
    next_allowed_at = now_value + spacing_ms * interval '1 millisecond'
  where singleton;

  return pg_catalog.jsonb_build_object('outcome', 'admitted',
    'admittedAt', private.enrichment_timestamp(now_value),
    'nextEligibleAt', private.enrichment_timestamp(
      now_value + spacing_ms * interval '1 millisecond'));
end
$function$;

comment on function private.admit_exa_request(uuid, text, numeric, boolean) is
  'PRO-481: admits one Exa request at the caller''s queries-per-second. outcome admitted, waiting (with nextEligibleAt, spaced by ceil(1000 / p_qps) ms or held by a cooldown), locked when p_consume is false, or unavailable for an invalid argument.';

create function private.record_exa_rate_cooldown(
  p_admission_id uuid,
  p_retry_after_ms integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  now_value timestamptz;
begin
  if p_admission_id is null or p_retry_after_ms is null
    or p_retry_after_ms not between 0 and 3600000
  then
    raise exception using errcode = '22023',
      message = 'Exa rate cooldown input is invalid.';
  end if;

  insert into app.exa_rate_gate (singleton) values (true)
  on conflict (singleton) do nothing;
  perform 1 from app.exa_rate_gate where singleton for update;
  now_value := pg_catalog.clock_timestamp();

  update app.exa_rate_gate
  set cooldown_until = greatest(
    coalesce(cooldown_until, '-infinity'::timestamptz),
    now_value + p_retry_after_ms * interval '1 millisecond'
  )
  where singleton;
end
$function$;

comment on function private.record_exa_rate_cooldown(uuid, integer) is
  'PRO-481: holds every Exa admission back until a Retry-After has elapsed. The latest cooldown wins; a shorter one never shortens an active one.';

revoke all privileges on function private.admit_exa_request(uuid, text, numeric, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.admit_exa_request(uuid, text, numeric, boolean)
to provena_worker;
revoke all privileges on function private.record_exa_rate_cooldown(uuid, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.record_exa_rate_cooldown(uuid, integer)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 9. Run doors: request, claim, settle and stopped-spend for either provider.
--    The deployed signatures become wrappers that pass the Crust defaults.
-- ---------------------------------------------------------------------------

create function private.request_sourcing_run_unchecked(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_requested_match_count integer,
  p_credit_cap_milli bigint,
  p_parent_run_id uuid,
  p_pool_as_of_date date,
  p_strategy_id uuid,
  p_source text,
  p_cost_cap_micro_usd bigint,
  p_query_variant_cap integer
)
returns table(
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid,
  blocking_strategy_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_version_id uuid;
  company_brain_version_id uuid;
  idempotency_record app.idempotency_records%rowtype;
  strategy_record app.strategies%rowtype;
  active_run_id uuid;
  active_run_status app.run_status;
  active_run_job_id uuid;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
  evaluation_job_id uuid;
  evaluation_job_status app.work_status;
  evaluation_job_last_seen_at timestamptz;
  request_hash text;
  next_run_number integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  current_version_id_for_kind uuid;
  spec_kind text;
  is_checklist boolean;
  job_type_value text;
  event_type_value text;
  event_key_prefix text;
  newest_crust_run app.sourcing_runs%rowtype;
  paged_ancestor app.sourcing_runs%rowtype;
  stored_pool_as_of_date date;
  stored_lineage_root uuid;
  carried_cursor_json jsonb;
  carried_count_value integer;
  carried_pass_counts_value jsonb;
  active_run_strategy_id uuid;
  violated_constraint text;
  is_exa boolean;
  query_plan_value jsonb;
  effective_variant_cap integer;
  effective_cost_cap bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid, null::uuid;
    return;
  end if;

  if p_role_id is null
    or p_version_id is null
    or p_batch_size is null
    or p_batch_size not in (100, 200, 300, 400, 500)
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query) <> 'object')
    or (p_requested_match_count is not null
      and p_requested_match_count not in (25, 50, 100, 200))
    or (p_credit_cap_milli is not null
      and p_credit_cap_milli not between 1000 and 1000000)
    or p_pool_as_of_date is null
    or p_source is null
    or p_source not in ('crust_search', 'exa_search')
    or (p_source = 'crust_search'
      and (p_cost_cap_micro_usd is not null or p_query_variant_cap is not null))
    or (p_source = 'exa_search' and (
      p_credit_cap_milli is not null
      or p_requested_match_count is null
      or (p_cost_cap_micro_usd is not null
        and p_cost_cap_micro_usd not between 100000 and 10000000)
      or (p_query_variant_cap is not null
        and p_query_variant_cap not between 1 and 25)
    ))
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid, null::uuid;
    return;
  end if;

  is_exa := p_source = 'exa_search';

  -- The freshness window only means anything for a fresh pool: a
  -- continuation always inherits its parent's own pinned date below,
  -- however old that date has become.
  if p_parent_run_id is null
    and p_pool_as_of_date not between (current_date - 1) and (current_date + 1)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  -- PRO-326: one active search per Role across threads. Every path that
  -- creates a search run (crust_search or exa_search) takes this lock before it reads the active
  -- run, so two threads' requests serialize here instead of racing the insert.
  for no key update of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid, null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, role_record.id, role_record.company_id, false,
      null::uuid, null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  -- PRO-326: a run belongs to one thread. A caller that cannot name exactly
  -- one (the rolling-compatibility wrappers on a Role with none or several
  -- open threads) is refused rather than guessed for.
  if p_strategy_id is null then
    return query select 'thread_required'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = role_record.id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      null::uuid;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      null::uuid;
    return;
  end if;

  select brain_row.current_version_id into role_brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid, null::uuid;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version_id
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;

  current_version_id_for_kind := strategy_record.current_version_id;

  if current_version_id_for_kind is not null then
    select version_row.filters_json ->> 'kind' into spec_kind
    from app.strategy_versions as version_row
    where version_row.id = current_version_id_for_kind;
  end if;

  is_checklist := spec_kind = 'checklist';

  if p_parent_run_id is not null and (is_exa or not is_checklist) then
    return query select 'continuation_unavailable'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid, null::uuid;
    return;
  end if;

  if not is_exa and is_checklist
    and (p_requested_match_count is null or p_credit_cap_milli is null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  if not is_exa and not is_checklist
    and (p_requested_match_count is not null or p_credit_cap_milli is not null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        (pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'strategyId', strategy_record.id,
          'versionId', p_version_id,
          'batchSize', p_batch_size,
          'providerQuery', p_provider_query,
          'requestedMatchCount', p_requested_match_count,
          'creditCapMilli', p_credit_cap_milli,
          'parentRunId', p_parent_run_id,
          'poolAsOfDate', p_pool_as_of_date
        ) || case when is_exa then pg_catalog.jsonb_build_object(
          'source', p_source,
          'costCapMicroUsd', p_cost_cap_micro_usd,
          'queryVariantCap', p_query_variant_cap
        ) else '{}'::pg_catalog.jsonb end)::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing_run:' || role_record.id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_run:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query
    select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'runNumber')::integer,
      role_record.id,
      company_record.id,
      true,
      null::uuid, null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
  for update;

  -- Repeated under the lock: an archive that committed while this request
  -- waited has to win.
  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      null::uuid;
    return;
  end if;

  if strategy_record.latest_approved_version_id is null
    or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'not_approved'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  if strategy_record.current_version_id is distinct from p_version_id
    or (p_lock_version is not null
      and strategy_record.lock_version <> p_lock_version)
  then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  if is_exa then
    -- The plan is authored once, in the spec; the version carries a copy that
    -- this door and the page claim read.
    select version_row.query_plan_json into query_plan_value
    from app.strategy_versions as version_row
    where version_row.id = p_version_id
      and version_row.strategy_id = strategy_record.id;

    if query_plan_value is null then
      return query select 'plan_missing'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid,
        null::uuid;
      return;
    end if;

    -- The cap is a ceiling: a plan with fewer variants than the requested cap
    -- is bounded by its own length.
    effective_variant_cap := least(
      coalesce(p_query_variant_cap, 25),
      pg_catalog.jsonb_array_length(query_plan_value -> 'variants')
    );
    effective_cost_cap := coalesce(p_cost_cap_micro_usd, 2500000);
  end if;

  if p_parent_run_id is not null then
    select run_row.* into newest_crust_run
    from app.sourcing_runs as run_row
    where run_row.strategy_id = strategy_record.id
      and run_row.status <> 'cancelled'::app.run_status
      and run_row.source = 'crust_search'::app.run_source
    order by run_row.run_number desc
    limit 1
    for update;

    if newest_crust_run.id is distinct from p_parent_run_id
      or newest_crust_run.status is distinct from 'completed'::app.run_status
      or newest_crust_run.strategy_version_id is distinct from p_version_id
    then
      return query select 'continuation_unavailable'::text, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid, null::uuid;
      return;
    end if;

    select run_row.* into paged_ancestor
    from app.sourcing_runs as run_row
    where coalesce(run_row.lineage_root_run_id, run_row.id)
        = coalesce(newest_crust_run.lineage_root_run_id, newest_crust_run.id)
      and run_row.page_size is not null
      and run_row.status <> 'cancelled'::app.run_status
    order by run_row.run_number desc
    limit 1;

    if paged_ancestor.id is null
      or paged_ancestor.stop_reason not in ('target_reached', 'credit_cap', 'page_cap')
      or newest_crust_run.provider_cursor_json ->> 'cursor' is null
      or newest_crust_run.provider_cursor_json ->> 'state'
        is distinct from 'more_available'
    then
      return query select 'continuation_unavailable'::text, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid, null::uuid;
      return;
    end if;

    if p_provider_query is distinct from paged_ancestor.provider_query_json then
      return query select 'pool_changed'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
      return;
    end if;

    stored_pool_as_of_date := coalesce(
      newest_crust_run.pool_as_of_date, p_pool_as_of_date
    );
    stored_lineage_root := coalesce(
      newest_crust_run.lineage_root_run_id, newest_crust_run.id
    );
    carried_cursor_json := newest_crust_run.provider_cursor_json;

    select pg_catalog.count(*)::integer into carried_count_value
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = newest_crust_run.id;

    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', merged.requirement_id, 'passedCount', merged.total
        )
      ),
      '[]'::jsonb
    ) into carried_pass_counts_value
    from (
      select combined.element ->> 'id' as requirement_id,
        pg_catalog.sum((combined.element ->> 'passedCount')::integer) as total
      from (
        select pg_catalog.jsonb_array_elements(
          coalesce(
            newest_crust_run.carried_requirement_pass_counts_json, '[]'::jsonb
          )
        ) as element
        union all
        select pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
        from app.sourcing_run_pages as page_row
        where page_row.sourcing_run_id = newest_crust_run.id
          and page_row.status = 'persisted'
      ) as combined
      group by combined.element ->> 'id'
    ) as merged;
  else
    stored_pool_as_of_date := p_pool_as_of_date;
    stored_lineage_root := null;
    carried_cursor_json := null;
    carried_count_value := null;
    carried_pass_counts_value := null;
  end if;

  select run_row.id, run_row.status, run_row.job_run_id, job_row.status,
    job_row.lease_expires_at, coalesce(job_row.heartbeat_at, job_row.created_at),
    run_row.strategy_id
  into active_run_id, active_run_status, active_run_job_id, active_job_status,
    active_job_lease_expires_at, active_job_last_seen_at,
    active_run_strategy_id
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.role_id = role_record.id
    and private.is_search_run_source(run_row.source)
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  for update of run_row, job_row;

  if active_run_id is not null and active_run_status = 'evaluating'::app.run_status
  then
    select job_row.id, job_row.status,
      coalesce(job_row.heartbeat_at, job_row.created_at)
    into evaluation_job_id, evaluation_job_status, evaluation_job_last_seen_at
    from app.job_runs as job_row
    where job_row.job_type = 'evaluate-sourcing-run-v1'
      and job_row.subject_id = active_run_id
    order by job_row.attempt_number desc,job_row.created_at desc,job_row.id desc
    limit 1 for update;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
      and evaluation_job_last_seen_at
        > pg_catalog.transaction_timestamp() - interval '180 seconds'
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid, active_run_strategy_id;
      return;
    end if;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
    then
      perform private.finalize_sourcing_run_evaluation(evaluation_job_id);
    end if;
    if exists (select 1 from app.sourcing_runs live_run where live_run.id=active_run_id
      and live_run.status='evaluating'::app.run_status) then
      return query select 'run_active'::text,null::uuid,null::uuid,
        null::integer,role_record.id,company_record.id,false,null::uuid, active_run_strategy_id;
      return;
    end if;
  elsif active_run_id is not null then
    if (active_job_status = 'processing'::app.work_status
        and active_job_lease_expires_at is not null
        and active_job_lease_expires_at > pg_catalog.transaction_timestamp())
      or (active_job_status = 'pending'::app.work_status
        and active_job_last_seen_at
          > pg_catalog.transaction_timestamp() - interval '180 seconds')
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid, active_run_strategy_id;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'workflow_retries_exhausted',
      claim_token = null,
      lease_expires_at = null
    where job_row.id = active_run_job_id;

    update app.sourcing_runs as run_row
    set status = 'failed'::app.run_status,
      completed_at = pg_catalog.transaction_timestamp(),
      failure_code = 'workflow_retries_exhausted'
    where run_row.id = active_run_id;
  end if;

  select coalesce(pg_catalog.max(run_row.run_number), 0) + 1
  into next_run_number
  from app.sourcing_runs as run_row
  where run_row.role_id = role_record.id;

  if is_checklist or is_exa then
    job_type_value := 'execute-sourcing-scan-v1';
    event_type_value := 'provena/sourcing-scan.requested.v1';
    event_key_prefix := 'sourcing-scan.requested.v1:';
  else
    job_type_value := 'execute-sourcing-run-v1';
    event_type_value := 'provena/sourcing-run.requested.v1';
    event_key_prefix := 'sourcing-run.requested.v1:';
  end if;

  -- The Role lock above makes the one-active-search index unreachable here;
  -- the handler is the backstop for a writer that bypassed the lock, answering
  -- the same closed outcome instead of a raw constraint error.
  begin
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id, job_type_value, 'bulk', 'sourcing_run', new_run_id,
    'pending'::app.work_status, 1, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'sourcingRunId', new_run_id, 'roleId', role_record.id,
      'companyId', company_record.id
    ),
    p_correlation_id
  );

  insert into app.sourcing_runs (
    id, role_id, strategy_id, run_number, source, strategy_version_id,
    role_brain_version_id, company_brain_version_id, requested_batch_size,
    status, provider_query_json, provider_cursor_json, requested_by_member_id,
    job_run_id, correlation_id, requested_match_count, page_size,
    credit_cap_milli, parent_run_id, lineage_kind, lineage_root_run_id,
    pool_as_of_date, carried_result_count, carried_requirement_pass_counts_json,
    cost_cap_micro_usd, query_variant_cap
  ) values (
    new_run_id, role_record.id, strategy_record.id, next_run_number,
    p_source::app.run_source,
    p_version_id, role_brain_version_id, company_brain_version_id,
    case when is_checklist or is_exa then 100 else p_batch_size end,
    'queued'::app.run_status, p_provider_query,
    case when is_exa
      then pg_catalog.jsonb_build_object('schemaVersion', 1, 'variantIndex', 0)
      else carried_cursor_json end,
    p_actor_member_id, new_job_id, p_correlation_id,
    p_requested_match_count,
    case when is_checklist or is_exa then 100 else null end,
    p_credit_cap_milli, p_parent_run_id,
    case when p_parent_run_id is not null then 'continuation' else null end,
    stored_lineage_root, stored_pool_as_of_date, carried_count_value,
    carried_pass_counts_value,
    case when is_exa then effective_cost_cap end,
    case when is_exa then effective_variant_cap end
  );
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'sourcing_runs_one_active_search_idx' then
      raise;
    end if;
    select run_row.strategy_id into active_run_strategy_id
    from app.sourcing_runs as run_row
    where run_row.role_id = role_record.id
      and private.is_search_run_source(run_row.source)
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
    limit 1;
    return query select 'run_active'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      active_run_strategy_id;
    return;
  end;

  if p_parent_run_id is not null then
    insert into app.sourcing_run_results (
      id, sourcing_run_id, role_id, strategy_version_id, person_id,
      candidacy_id, profile_snapshot_id, provider_rank, is_net_new,
      eligibility, exclusion_reason, review_disposition,
      contact_safety_check_id, created_at, match_score,
      match_rank, signal_scores_json, band, carried_from_result_id
    )
    select
      pg_catalog.gen_random_uuid(), new_run_id, parent_row.role_id,
      parent_row.strategy_version_id, parent_row.person_id,
      parent_row.candidacy_id, parent_row.profile_snapshot_id,
      -- Offset out of the child's own page range: persist_sourcing_run_chunk
      -- skips any (sourcing_run_id, provider_rank) that already exists, and a
      -- scan page never ranks past 10 x 100, so an unshifted carried rank
      -- would silently drop the child's first freshly scanned people.
      case when parent_row.provider_rank is null then null
        else parent_row.provider_rank + 1000000 end,
      false, parent_row.eligibility,
      parent_row.exclusion_reason, parent_row.review_disposition,
      parent_row.contact_safety_check_id, pg_catalog.transaction_timestamp(),
      parent_row.match_score,
      case when parent_row.match_rank is null then null
        else parent_row.match_rank + 2000000 end,
      parent_row.signal_scores_json, parent_row.band, parent_row.id
    from app.sourcing_run_results as parent_row
    where parent_row.sourcing_run_id = p_parent_run_id;

    insert into app.candidate_evaluations (
      id, sourcing_run_result_id, role_id, person_id, candidacy_id,
      strategy_version_id, profile_snapshot_id, ai_run_id, score, tier,
      ranking_reason, thresholds_version, evaluation_kind,
      checklist_evidence_json
    )
    select
      pg_catalog.gen_random_uuid(), carried_result.id, carried_result.role_id,
      carried_result.person_id, carried_result.candidacy_id,
      carried_result.strategy_version_id, carried_result.profile_snapshot_id,
      parent_evaluation.ai_run_id, parent_evaluation.score, parent_evaluation.tier,
      parent_evaluation.ranking_reason, parent_evaluation.thresholds_version,
      parent_evaluation.evaluation_kind, parent_evaluation.checklist_evidence_json
    from app.sourcing_run_results as carried_result
    join app.candidate_evaluations as parent_evaluation
      on parent_evaluation.sourcing_run_result_id = carried_result.carried_from_result_id
    where carried_result.sourcing_run_id = new_run_id
      and parent_evaluation.evaluation_kind = 'checklist';

    insert into app.criterion_evaluations (
      candidate_evaluation_id, strategy_criterion_id, strategy_version_id,
      outcome, score_contribution, explanation, evidence_json
    )
    select new_evaluation.id, parent_criterion.strategy_criterion_id,
      parent_criterion.strategy_version_id, parent_criterion.outcome,
      parent_criterion.score_contribution, parent_criterion.explanation,
      parent_criterion.evidence_json
    from app.sourcing_run_results as carried_result
    join app.candidate_evaluations as parent_evaluation
      on parent_evaluation.sourcing_run_result_id = carried_result.carried_from_result_id
      and parent_evaluation.evaluation_kind = 'checklist'
    join app.candidate_evaluations as new_evaluation
      on new_evaluation.sourcing_run_result_id = carried_result.id
    join app.criterion_evaluations as parent_criterion
      on parent_criterion.candidate_evaluation_id = parent_evaluation.id
    where carried_result.sourcing_run_id = new_run_id;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'sourcing_run', new_run_id,
    event_type_value,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    event_key_prefix || new_job_id::text,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.run_requested', 'sourcing_run', new_run_id, 'member'::app.actor_kind,
    p_actor_member_id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id, 'strategyId', strategy_record.id,
      'jobId', new_job_id, 'batchSize', p_batch_size, 'runNumber', next_run_number,
      'requestedMatchCount', p_requested_match_count,
      'creditCapMilli', p_credit_cap_milli,
      'source', p_source,
      'costCapMicroUsd', case when is_exa then effective_cost_cap end,
      'queryVariantCap', case when is_exa then effective_variant_cap end,
      'parentRunId', p_parent_run_id, 'poolAsOfDate', stored_pool_as_of_date
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed',
    resource_type = 'sourcing_run',
    resource_id = new_run_id,
    response_json = pg_catalog.jsonb_build_object(
      'jobId', new_job_id, 'runNumber', next_run_number
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_run_id, new_job_id, next_run_number,
    role_record.id, company_record.id, false, new_outbox_id, null::uuid;
end
$function$;

comment on function private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer) is
  'PRO-481: requests a search run of either source. An exa_search run needs a version carrying a query plan (outcome plan_missing otherwise), takes a cost cap of 100000 to 10000000 micro-dollars (default 2500000) and a query-variant cap bounded by the plan''s length, and never continues a parent run. A crust_search run takes neither cap.';

create function private.request_sourcing_run(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_requested_match_count integer,
  p_credit_cap_milli bigint,
  p_parent_run_id uuid,
  p_pool_as_of_date date,
  p_strategy_id uuid,
  p_source text,
  p_cost_cap_micro_usd bigint,
  p_query_variant_cap integer
)
returns table(
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid,
  blocking_strategy_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare role_record app.roles%rowtype; company_record app.companies%rowtype;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,null::integer,
      null::uuid,null::uuid,false,null::uuid,null::uuid;
    return;
  end if;
  if p_role_id is null or p_version_id is null or p_batch_size is null
    or p_batch_size not in (100,200,300,400,500) or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key)='' or pg_catalog.length(p_idempotency_key)>200
    or p_correlation_id is null or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query)<>'object')
    or (p_requested_match_count is not null and p_requested_match_count not in (25,50,100,200))
    or (p_credit_cap_milli is not null and p_credit_cap_milli not between 1000 and 1000000)
    or p_pool_as_of_date is null
  then
    return query select * from private.request_sourcing_run_unchecked(
      p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
      p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
      p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date,
      p_strategy_id,p_source,p_cost_cap_micro_usd,p_query_variant_cap);
    return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is not null then
    select c.* into company_record from app.companies c
      where c.id=role_record.company_id for share;
    -- PRO-326: the lock mode the inner door needs, taken here first so the
    -- share lock is never upgraded under a concurrent request (a deadlock).
    select r.* into role_record from app.roles r
      where r.id=p_role_id and r.company_id=company_record.id
      for no key update;
  end if;
  if company_record.status is distinct from 'active'::app.company_status then
    return query select * from private.request_sourcing_run_unchecked(
      p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
      p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
      p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date,
      p_strategy_id,p_source,p_cost_cap_micro_usd,p_query_variant_cap);
    return;
  end if;
  if role_record.id is not null and role_record.status is distinct from 'active'::app.role_status then
    return query select 'role_locked'::text,null::uuid,null::uuid,null::integer,
      role_record.id,role_record.company_id,false,null::uuid,null::uuid;
    return;
  end if;
  return query select * from private.request_sourcing_run_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
    p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
    p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date,
      p_strategy_id,p_source,p_cost_cap_micro_usd,p_query_variant_cap);
end
$function$;

comment on function private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer) is
  'PRO-481: the web runtime''s run request, for either provider; see request_sourcing_run_unchecked.';

create or replace function private.request_sourcing_run_unchecked(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_requested_match_count integer,
  p_credit_cap_milli bigint,
  p_parent_run_id uuid,
  p_pool_as_of_date date,
  p_strategy_id uuid
)
returns table(
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid,
  blocking_strategy_id uuid
)
language sql
security definer
set search_path = ''
as $function$
  select requested.*
  from private.request_sourcing_run_unchecked(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_version_id,
    p_lock_version, p_batch_size, p_provider_query, p_idempotency_key,
    p_correlation_id, p_requested_match_count, p_credit_cap_milli,
    p_parent_run_id, p_pool_as_of_date, p_strategy_id,
    'crust_search', null, null
  ) as requested;
$function$;

create or replace function private.request_sourcing_run(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_requested_match_count integer,
  p_credit_cap_milli bigint,
  p_parent_run_id uuid,
  p_pool_as_of_date date,
  p_strategy_id uuid
)
returns table(
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid,
  blocking_strategy_id uuid
)
language sql
security definer
set search_path = ''
as $function$
  select requested.*
  from private.request_sourcing_run(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_version_id,
    p_lock_version, p_batch_size, p_provider_query, p_idempotency_key,
    p_correlation_id, p_requested_match_count, p_credit_cap_milli,
    p_parent_run_id, p_pool_as_of_date, p_strategy_id,
    'crust_search', null, null
  ) as requested;
$function$;

revoke all privileges on function private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)
to provena_web;

-- The price of one Exa query variant in micro-dollars: a base search of 7,000
-- covers ten results and each further result costs 1,000. The page claim
-- projects it before a request and the settlement charges it when the provider
-- reported no cost, so one figure bounds the run's dollar cap.
create function private.exa_variant_price_micro_usd(p_variant jsonb)
returns bigint
language sql
immutable
set search_path = ''
as $function$
  select 7000::bigint
    + greatest(0, coalesce((p_variant ->> 'numResults')::integer, 10) - 10)::bigint * 1000;
$function$;

comment on function private.exa_variant_price_micro_usd(jsonb) is
  'PRO-481: the price of an Exa query variant in micro-dollars, 7000 plus 1000 for each result beyond ten.';

revoke all privileges on function private.exa_variant_price_micro_usd(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create function private.claim_sourcing_run_page_v2(
  p_job_id uuid,
  p_page_ordinal integer
)
returns table(
  outcome text,
  job_id uuid,
  run_id uuid,
  role_id uuid,
  company_id uuid,
  page_id uuid,
  page_ordinal integer,
  page_size smallint,
  cursor_in text,
  spec_json jsonb,
  claim_token uuid,
  lease_expires_at timestamptz,
  stop_reason text,
  next_eligible_at timestamptz,
  pool_as_of_date date,
  remaining_credit_milli integer,
  remaining_cost_micro_usd bigint,
  variant_index integer,
  query_variant jsonb
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  page_record app.sourcing_run_pages%rowtype;
  previous_page app.sourcing_run_pages%rowtype;
  version_record app.strategy_versions%rowtype;
  max_ordinal_value integer;
  new_claim_token uuid;
  new_lease_expires_at timestamptz;
  new_page_id uuid;
  admission jsonb;
  gate_next_eligible_at timestamptz;
  computed_stop_reason text;
  price_value bigint;
  headroom_value bigint;
  known_sum bigint;
  total_credits bigint;
  effect_key text;
  effect_result record;
  is_exa boolean;
  effect_scope text;
  variant_value jsonb;
  projected_cost_value bigint;
begin
  if p_job_id is null or p_page_ordinal is null or p_page_ordinal <= 0 then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::integer, null::smallint, null::text,
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz,
      null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'execute-sourcing-scan-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, p_job_id, null::uuid, null::uuid,
      null::uuid, null::uuid, null::integer, null::smallint, null::text,
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz,
      null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'already_settled'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null
    or run_record.status not in ('queued'::app.run_status, 'running'::app.run_status)
  then
    return query select 'already_settled'::text, job_record.id,
      run_record.id, null::uuid, null::uuid, null::uuid, null::integer,
      null::smallint, null::text, null::jsonb, null::uuid, null::timestamptz,
      null::text, null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;

  is_exa := run_record.source::pg_catalog.text = 'exa_search';
  effect_scope := case when is_exa then 'provider_effect:exa'
    else 'provider_effect:crust' end;

  select c.* into company_record from app.companies c
    join app.roles r on r.company_id = c.id where r.id = run_record.role_id
    for share of c;
  select r.* into role_record from app.roles r
    where r.id = run_record.role_id and r.company_id = company_record.id
    for share;

  if role_record.status is distinct from 'active'::app.role_status
    or company_record.status is distinct from 'active'::app.company_status
  then
    if job_record.status in ('pending'::app.work_status, 'processing'::app.work_status)
      and run_record.status in ('queued'::app.run_status, 'running'::app.run_status)
    then
      perform private.settle_sourcing_run_failed(
        job_record.id, run_record.id, 'role_inactive', run_record.credits_used_milli
      );
    end if;
    return query select 'role_inactive'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;

  -- A pending job is activated by its first claim. A first scan job finds
  -- its run queued; a scan job re-opened after judgement (PRO-449) finds its
  -- run already running and walks the pages the earlier job persisted.
  if job_record.status = 'pending'::app.work_status then
    if run_record.status = 'queued'::app.run_status and p_page_ordinal <> 1 then
      return query select 'not_found'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'processing'::app.work_status,
      started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null,
      execution_attempt_count = job_row.execution_attempt_count + 1
    where job_row.id = job_record.id;

    if run_record.status = 'queued'::app.run_status then
      update app.sourcing_runs as run_row
      set status = 'running'::app.run_status,
        started_at = coalesce(run_row.started_at, pg_catalog.transaction_timestamp())
      where run_row.id = run_record.id;

      run_record.status := 'running'::app.run_status;
    end if;

    job_record.status := 'processing'::app.work_status;
  end if;

  select coalesce(pg_catalog.max(page_row.page_ordinal), 0)
  into max_ordinal_value
  from app.sourcing_run_pages as page_row
  where page_row.sourcing_run_id = run_record.id;

  if p_page_ordinal <= max_ordinal_value then
    select page_row.* into page_record
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.page_ordinal = p_page_ordinal
    for update;

    if page_record.id is null then
      return query select 'not_found'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
      return;
    end if;

    if page_record.status = 'persisted' then
      return query select 'already_persisted'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
      return;
    end if;

    if page_record.status in ('failed', 'ambiguous') then
      return query select 'already_settled'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
      return;
    end if;

    effect_key := 'v1|sourcing_scan_page|' || page_record.id::text;

    if page_record.status = 'dispatched' then
      perform private.mark_provider_effect_ambiguous(
        effect_scope, effect_key, 'worker_lost'
      );
      select sum(known.credits_used_milli) into known_sum
      from app.sourcing_run_pages as known
      where known.sourcing_run_id = run_record.id and known.status = 'persisted';
      total_credits := case
        when known_sum is null and run_record.credits_used_milli is null then null
        else coalesce(known_sum, run_record.credits_used_milli, 0)
      end;
      update app.sourcing_run_pages
      set status = 'ambiguous', settled_at = pg_catalog.transaction_timestamp(),
        failure_code = 'sourcing_search_outcome_unknown'
      where id = page_record.id;
      perform private.settle_sourcing_run_failed(
        job_record.id, run_record.id, 'sourcing_search_outcome_unknown', total_credits
      );
      update app.sourcing_runs set stop_reason = 'failed' where id = run_record.id;
      return query select 'ambiguous'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, page_record.id, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
      return;
    end if;

    -- page_record.status = 'claimed': a crash between claim and dispatch.
    -- The page row is the authority, not the provider effect's own lease --
    -- claim_provider_effect is never called again.
    new_claim_token := pg_catalog.gen_random_uuid();
    new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
    update app.job_runs
    set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where id = job_record.id;

    select version_row.* into version_record
    from app.strategy_versions as version_row
    where version_row.id = run_record.strategy_version_id;

    return query select 'page'::text, job_record.id, run_record.id,
      run_record.role_id, role_record.company_id, page_record.id,
      page_record.page_ordinal, run_record.page_size, page_record.cursor_in,
      version_record.filters_json, new_claim_token, new_lease_expires_at,
      null::text, null::timestamptz, run_record.pool_as_of_date,
      case when is_exa then null
        else private.sourcing_scan_remaining_credit_milli(run_record.id) end,
      case when is_exa then greatest(0,
        run_record.cost_cap_micro_usd - run_record.cost_micro_usd) end,
      case when is_exa then page_record.page_ordinal - 1 end,
      case when is_exa then version_record.query_plan_json -> 'variants'
        -> (page_record.page_ordinal - 1) end;
    return;
  end if;

  if p_page_ordinal <> max_ordinal_value + 1 then
    return query select 'not_found'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;

  -- A fresh next page. Stop decisions in order: target reached, pool
  -- exhausted, page cap, credit cap.
  computed_stop_reason := null;

  if run_record.match_count is not null
    and run_record.requested_match_count is not null
    and run_record.match_count >= run_record.requested_match_count
  then
    computed_stop_reason := 'target_reached';
  end if;

  if computed_stop_reason is null and max_ordinal_value > 0 and not is_exa then
    select page_row.* into previous_page
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.page_ordinal = max_ordinal_value;
    if previous_page.cursor_state in ('provider_exhausted', 'unreported')
      or coalesce(previous_page.returned_count, 0) < run_record.page_size
    then
      computed_stop_reason := 'pool_exhausted';
    end if;
  end if;

  -- The page cap. Crust: forty pages of one hundred profiles each is 4,000
  -- profiles, about 120 of the 250-credit default cap at the observed
  -- 0.03 credits/result rate (PRO-320; twenty pages before), the backstop when
  -- x-credits-used is missing. Exa: one page is one query variant, so the cap
  -- is the run's own variant budget.
  if computed_stop_reason is null and not is_exa and p_page_ordinal > 40 then
    computed_stop_reason := 'page_cap';
  end if;

  if computed_stop_reason is null and is_exa then
    select version_row.* into version_record
    from app.strategy_versions as version_row
    where version_row.id = run_record.strategy_version_id;
    variant_value := version_record.query_plan_json -> 'variants'
      -> (p_page_ordinal - 1);
    if p_page_ordinal > run_record.query_variant_cap or variant_value is null then
      computed_stop_reason := 'page_cap';
    else
      projected_cost_value := private.exa_variant_price_micro_usd(variant_value);
      if run_record.cost_micro_usd + projected_cost_value
        > run_record.cost_cap_micro_usd
      then
        computed_stop_reason := 'credit_cap';
      end if;
    end if;
  end if;

  if not is_exa then
    select projection.price_milli, projection.headroom_milli
    into price_value, headroom_value
    from private.sourcing_scan_credit_projection(run_record.id) as projection;

    if computed_stop_reason is null and headroom_value - price_value < 0 then
      computed_stop_reason := 'credit_cap';
    end if;
  end if;

  if computed_stop_reason is not null then
    new_claim_token := pg_catalog.gen_random_uuid();
    new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
    update app.job_runs
    set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where id = job_record.id;
    return query select 'stop'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, new_claim_token, new_lease_expires_at,
      computed_stop_reason, null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;

  new_page_id := pg_catalog.gen_random_uuid();

  -- Crust admission is spaced here; the worker admits an Exa request through
  -- admit_exa_request just before it issues the request.
  if not is_exa then
    admission := private.admit_crust_token_rate(new_page_id, 'search', 30, true);
  end if;
  if not is_exa and admission ->> 'outcome' <> 'admitted' then
    gate_next_eligible_at := private.crust_discovery_timestamp(
      admission -> 'nextEligibleAt'
    );
    if gate_next_eligible_at is null then
      gate_next_eligible_at := pg_catalog.transaction_timestamp() + interval '2 minutes';
    end if;
    return query select 'waiting'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      gate_next_eligible_at, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;

  insert into app.sourcing_run_pages (
    id, sourcing_run_id, page_ordinal, cursor_in, status
  ) values (
    new_page_id, run_record.id, p_page_ordinal,
    run_record.provider_cursor_json ->> 'cursor', 'claimed'
  );

  effect_key := 'v1|sourcing_scan_page|' || new_page_id::text;
  select * into effect_result
  from private.claim_provider_effect(
    effect_scope, effect_key, effect_key, 180
  );
  if effect_result.outcome <> 'claimed' then
    raise exception using errcode = '55000',
      message = 'Sourcing scan page effect admission unavailable.';
  end if;

  new_claim_token := pg_catalog.gen_random_uuid();
  new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
  update app.job_runs
  set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where id = job_record.id;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = run_record.strategy_version_id;

  return query select 'page'::text, job_record.id, run_record.id,
    run_record.role_id, role_record.company_id, new_page_id, p_page_ordinal,
    run_record.page_size,
    run_record.provider_cursor_json ->> 'cursor', version_record.filters_json,
    new_claim_token, new_lease_expires_at, null::text, null::timestamptz,
    run_record.pool_as_of_date,
    case when is_exa then null
      else private.sourcing_scan_remaining_credit_milli(run_record.id) end,
    case when is_exa then greatest(0,
      run_record.cost_cap_micro_usd - run_record.cost_micro_usd) end,
    case when is_exa then p_page_ordinal - 1 end,
    case when is_exa then variant_value end;
end
$function$;

comment on function private.claim_sourcing_run_page_v2(uuid, integer) is
  'PRO-481: claim_sourcing_run_page for either source. A new name rather than a new signature: the arguments are identical to the Crust door the deployed worker calls. An exa_search page is one query variant (variant_index, query_variant), stops with credit_cap when spend so far plus the variant''s projected price (7000 + max(0, numResults - 10) * 1000 micro-dollars) would pass the run''s cap and with page_cap past the run''s variant cap, and returns remaining_cost_micro_usd; its provider effect is recorded under provider_effect:exa.';

revoke all privileges on function private.claim_sourcing_run_page_v2(uuid, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.claim_sourcing_run_page_v2(uuid, integer)
to provena_worker;

create function private.record_stopped_scan_page_spend(
  p_job_id uuid,
  p_page_id uuid,
  p_people_credits_milli bigint,
  p_company_credits_milli bigint,
  p_cost_micro_usd bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  page_record app.sourcing_run_pages%rowtype;
begin
  if p_job_id is null or p_page_id is null
    or coalesce(p_people_credits_milli, 0) < 0
    or coalesce(p_company_credits_milli, 0) < 0
    or coalesce(p_cost_micro_usd, 0) < 0
  then
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = p_job_id
    and run_row.status = 'cancelled'::app.run_status
  for update;

  if run_record.id is null then
    return;
  end if;

  -- Only the page the stop left ambiguous for this run: a page of a run that
  -- is still live, one already settled and one the stop failed unissued carry
  -- their own figures.
  select page_row.* into page_record
  from app.sourcing_run_pages as page_row
  where page_row.id = p_page_id
    and page_row.sourcing_run_id = run_record.id
    and page_row.status = 'ambiguous'
    and page_row.failure_code = 'sourcing_search_outcome_unknown'
  for update;

  if page_record.id is null then
    return;
  end if;

  -- A figure is recorded once, so a replayed report changes nothing.
  if p_people_credits_milli is not null
    and page_record.credits_used_milli is null
  then
    update app.sourcing_run_pages as page_row
    set credits_used_milli = p_people_credits_milli
    where page_row.id = page_record.id;

    update app.sourcing_runs as run_row
    set credits_used_milli = (
      select pg_catalog.sum(spent.credits_used_milli)
      from app.sourcing_run_pages as spent
      where spent.sourcing_run_id = run_record.id
        and spent.status in ('persisted', 'ambiguous')
    )
    where run_row.id = run_record.id;
  end if;

  -- Dollar cost is recorded once too, and added to the run's running total.
  if p_cost_micro_usd is not null and page_record.cost_micro_usd is null then
    update app.sourcing_run_pages as page_row
    set cost_micro_usd = p_cost_micro_usd
    where page_row.id = page_record.id;

    update app.sourcing_runs as run_row
    set cost_micro_usd = run_row.cost_micro_usd + p_cost_micro_usd
    where run_row.id = run_record.id;
  end if;

  if coalesce(p_company_credits_milli, 0) > 0
    and page_record.company_credits_used_milli = 0
  then
    update app.sourcing_run_pages as page_row
    set company_credits_used_milli = p_company_credits_milli
    where page_row.id = page_record.id;

    update app.sourcing_runs as run_row
    set company_credits_used_milli
      = run_row.company_credits_used_milli + p_company_credits_milli
    where run_row.id = run_record.id;
  end if;
end
$function$;

comment on function private.record_stopped_scan_page_spend(uuid, uuid, bigint, bigint, bigint) is
  'PRO-481: records the spend a stopped run''s ambiguous page reports late, now including dollar cost; each figure is recorded once.';

revoke all privileges on function private.record_stopped_scan_page_spend(uuid, uuid, bigint, bigint, bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create or replace function private.record_stopped_scan_page_spend(
  p_job_id uuid,
  p_page_id uuid,
  p_people_credits_milli bigint,
  p_company_credits_milli bigint
)
returns void
language sql
security definer
set search_path = ''
as $function$
  select private.record_stopped_scan_page_spend(
    p_job_id, p_page_id, p_people_credits_milli, p_company_credits_milli, null
  );
$function$;

create function private.settle_sourcing_run_page(
  p_job_id uuid,
  p_claim_token uuid,
  p_page_id uuid,
  p_outcome text,
  p_returned_count integer,
  p_credits_used_milli bigint,
  p_cursor_out text,
  p_cursor_state text,
  p_pool_total_count integer,
  p_failure_code text,
  p_requirement_pass_counts jsonb,
  p_cost_micro_usd bigint,
  p_suppressed_before_storage_count integer
)
returns table(
  outcome text,
  scanned_count integer,
  match_count integer,
  near_miss_count integer,
  hidden_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  page_record app.sourcing_run_pages%rowtype;
  effect_key text;
  new_scanned_count integer;
  new_match_count integer;
  new_near_miss_count integer;
  new_hidden_count integer;
  known_sum bigint;
  total_credits bigint;
  effect_scope text;
  charged_cost bigint;
  variant_value jsonb;
begin
  if p_outcome not in ('persisted', 'failed', 'ambiguous') then
    raise exception using errcode = '22023',
      message = 'Sourcing scan page settlement outcome is invalid.';
  end if;
  if p_outcome = 'persisted' and (
    p_returned_count is null or p_returned_count < 0
    or p_cursor_state is null
    or p_cursor_state not in ('more_available', 'provider_exhausted', 'unreported')
    or p_requirement_pass_counts is null
    or pg_catalog.jsonb_typeof(p_requirement_pass_counts) <> 'array'
  ) then
    raise exception using errcode = '22023',
      message = 'Sourcing scan page persisted settlement is missing a required field.';
  end if;
  if p_outcome in ('failed', 'ambiguous') and p_failure_code is null then
    raise exception using errcode = '22023',
      message = 'Sourcing scan page failure settlement requires a failure code.';
  end if;
  if (p_credits_used_milli is not null and p_credits_used_milli < 0)
    or (p_cost_micro_usd is not null and p_cost_micro_usd < 0)
    or coalesce(p_suppressed_before_storage_count, 0) < 0
  then
    raise exception using errcode = '22023',
      message = 'Sourcing scan page settlement input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    if p_claim_token is not null and job_record.id is not null then
      perform private.record_stopped_scan_page_spend(
        p_job_id, p_page_id, p_credits_used_milli, null, p_cost_micro_usd
      );
    end if;
    return query select 'stale'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  select page_row.* into page_record
  from app.sourcing_run_pages as page_row
  where page_row.id = p_page_id
    and page_row.sourcing_run_id = run_record.id
  for update;

  if page_record.id is null then
    return query select 'stale'::text, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  if page_record.status in ('persisted', 'failed', 'ambiguous') then
    return query select 'replayed'::text, run_record.scanned_count,
      run_record.match_count, run_record.near_miss_count, run_record.hidden_count;
    return;
  end if;

  if page_record.status <> 'dispatched' then
    raise exception using errcode = '55000',
      message = 'Sourcing scan page is not dispatched.';
  end if;

  effect_key := 'v1|sourcing_scan_page|' || page_record.id::text;
  effect_scope := case when run_record.source::pg_catalog.text = 'exa_search'
    then 'provider_effect:exa' else 'provider_effect:crust' end;

  -- A page whose request may have been billed but reported no cost is charged
  -- the price of its variant, as a Crust page of unknown cost is charged a
  -- projection, so an adapter that cannot read the cost never lets a run spend
  -- past its cap unseen. A failed page is a refused request and costs nothing.
  charged_cost := p_cost_micro_usd;
  if charged_cost is null
    and run_record.source::pg_catalog.text = 'exa_search'
    and p_outcome in ('persisted', 'ambiguous')
  then
    select version_row.query_plan_json -> 'variants'
      -> (page_record.page_ordinal - 1)
    into variant_value
    from app.strategy_versions as version_row
    where version_row.id = run_record.strategy_version_id;
    charged_cost := private.exa_variant_price_micro_usd(variant_value);
  end if;

  if p_outcome = 'persisted' then
    update app.sourcing_run_pages
    set status = 'persisted', settled_at = pg_catalog.transaction_timestamp(),
      returned_count = p_returned_count, credits_used_milli = p_credits_used_milli,
      cursor_out = p_cursor_out, cursor_state = p_cursor_state,
      pool_total_count = p_pool_total_count,
      requirement_pass_counts_json = p_requirement_pass_counts,
      cost_micro_usd = charged_cost,
      suppressed_before_storage_count = coalesce(p_suppressed_before_storage_count, 0)
    where id = page_record.id;

    perform private.complete_provider_effect(
      effect_scope, effect_key, page_record.id::text, 'sourcing_run_page'
    );

    select
      pg_catalog.count(*) filter (where result_row.band = 'match')::integer,
      pg_catalog.count(*) filter (where result_row.band = 'near_miss')::integer,
      pg_catalog.count(*) filter (where result_row.band = 'hidden')::integer
    into new_match_count, new_near_miss_count, new_hidden_count
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = run_record.id;

    select
      pg_catalog.sum(page_row.returned_count)::integer,
      pg_catalog.sum(page_row.credits_used_milli)
    into new_scanned_count, total_credits
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.status = 'persisted';

    update app.sourcing_runs
    set scanned_count = new_scanned_count,
      match_count = new_match_count,
      near_miss_count = new_near_miss_count,
      hidden_count = new_hidden_count,
      credits_used_milli = total_credits,
      cost_micro_usd = run_record.cost_micro_usd + coalesce(charged_cost, 0),
      pool_total_count = coalesce(p_pool_total_count, run_record.pool_total_count),
      provider_cursor_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'cursor', p_cursor_out, 'state', p_cursor_state,
        'afterPageOrdinal', page_record.page_ordinal
      )
    where id = run_record.id;

    update app.job_runs
    set heartbeat_at = pg_catalog.transaction_timestamp(),
      lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
    where id = job_record.id;

    return query select 'persisted'::text, new_scanned_count, new_match_count,
      new_near_miss_count, new_hidden_count;
    return;
  end if;

  -- failed / ambiguous
  update app.sourcing_run_pages
  set status = p_outcome, settled_at = pg_catalog.transaction_timestamp(),
    failure_code = p_failure_code, credits_used_milli = p_credits_used_milli,
    returned_count = p_returned_count, cost_micro_usd = charged_cost,
    suppressed_before_storage_count = coalesce(p_suppressed_before_storage_count, 0)
  where id = page_record.id;

  update app.sourcing_runs
  set cost_micro_usd = run_record.cost_micro_usd + coalesce(charged_cost, 0)
  where id = run_record.id;

  if p_outcome = 'failed' then
    perform private.fail_provider_effect(effect_scope, effect_key, p_failure_code);
  else
    perform private.mark_provider_effect_ambiguous(
      effect_scope, effect_key, p_failure_code
    );
  end if;

  select sum(known.credits_used_milli) into known_sum
  from app.sourcing_run_pages as known
  where known.sourcing_run_id = run_record.id and known.status = 'persisted';
  total_credits := case
    when known_sum is null and p_credits_used_milli is null then null
    else coalesce(known_sum, 0) + coalesce(p_credits_used_milli, 0)
  end;

  perform private.settle_sourcing_run_failed(
    job_record.id, run_record.id, p_failure_code, total_credits
  );
  update app.sourcing_runs set stop_reason = 'failed' where id = run_record.id;

  return query select p_outcome, run_record.scanned_count, run_record.match_count,
    run_record.near_miss_count, run_record.hidden_count;
end
$function$;

comment on function private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb, bigint, integer) is
  'PRO-481: settles a scan page of either source. Records the page''s dollar cost (the variant''s projected price when an Exa page that may have been billed reports none) and the rows dropped by suppression before storage, and adds the cost to the run''s running total once.';

revoke all privileges on function private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb, bigint, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb, bigint, integer)
to provena_worker;

create or replace function private.settle_sourcing_run_page(
  p_job_id uuid,
  p_claim_token uuid,
  p_page_id uuid,
  p_outcome text,
  p_returned_count integer,
  p_credits_used_milli bigint,
  p_cursor_out text,
  p_cursor_state text,
  p_pool_total_count integer,
  p_failure_code text,
  p_requirement_pass_counts jsonb
)
returns table(
  outcome text,
  scanned_count integer,
  match_count integer,
  near_miss_count integer,
  hidden_count integer
)
language sql
security definer
set search_path = ''
as $function$
  select settled.*
  from private.settle_sourcing_run_page(
    p_job_id, p_claim_token, p_page_id, p_outcome, p_returned_count,
    p_credits_used_milli, p_cursor_out, p_cursor_state, p_pool_total_count,
    p_failure_code, p_requirement_pass_counts, null, 0
  ) as settled;
$function$;

-- ---------------------------------------------------------------------------
-- 10. Doors that find a Role's search run, patched to treat either provider as
--     a search. Each is re-created from the definition the database holds; the
--     patch refuses to run unless its marker occurs exactly as many times as
--     expected, so a changed definition fails the migration instead of being
--     half-patched.
-- ---------------------------------------------------------------------------

do $patch_search_source_doors$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      ('private.stop_sourcing_run(uuid, uuid, uuid, uuid, uuid)',
        $m$    and run_row.source = 'crust_search'::app.run_source;$m$,
        $r$    and private.is_search_run_source(run_row.source);$r$,
        1),
      ('private.archive_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid)',
        $m$    and run_row.source = 'crust_search'::app.run_source$m$,
        $r$    and private.is_search_run_source(run_row.source)$r$,
        1),
      ('private.load_sourcing_label_queue(uuid, uuid, uuid, uuid, integer)',
        $m$      and run_row.source = 'crust_search'::app.run_source$m$,
        $r$      and private.is_search_run_source(run_row.source)$r$,
        1),
      ('private.approve_reviewed_candidate_unchecked(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, jsonb, text[], integer, text, jsonb)',
        $m$run_record.source not in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$m$,
        $r$not (private.is_search_run_source(run_record.source) or run_record.source = 'linkedin_url_import'::app.run_source)$r$,
        1),
      ('private.reject_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid, text, text, integer, uuid, uuid, text, jsonb, jsonb)',
        $m$run_record.source not in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$m$,
        $r$not (private.is_search_run_source(run_record.source) or run_record.source = 'linkedin_url_import'::app.run_source)$r$,
        1),
      ('private.load_sourcing_run_results_page(uuid, uuid, uuid, integer, integer, integer)',
        $m$    and run_row.source = 'crust_search'::app.run_source$m$,
        $r$    and private.is_search_run_source(run_row.source)$r$,
        1),
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $m$and sr.source in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$m$,
        $r$and (private.is_search_run_source(sr.source) or sr.source = 'linkedin_url_import'::app.run_source)$r$,
        2),
      ('private.load_sourcing_run_results_for_run_page(uuid, uuid, uuid, uuid, integer, integer, integer)',
        $m$sr.source='crust_search'::app.run_source$m$,
        $r$private.is_search_run_source(sr.source)$r$,
        1),
      ('private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)',
        $m$and sr.source in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$m$,
        $r$and (private.is_search_run_source(sr.source) or sr.source = 'linkedin_url_import'::app.run_source)$r$,
        1),
      ('private.load_unfinished_candidate_review_runs(uuid, uuid, uuid, bigint, integer)',
        $m$sr.source in ('crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$m$,
        $r$(private.is_search_run_source(sr.source) or sr.source = 'linkedin_url_import'::app.run_source)$r$,
        1),
      ('private.load_sourcing_run_sources(uuid, uuid, uuid, uuid[])',
        $m$run_row.source in (
      'crust_search'::app.run_source, 'linkedin_url_import'::app.run_source)$m$,
        $r$(private.is_search_run_source(run_row.source)
      or run_row.source = 'linkedin_url_import'::app.run_source)$r$,
        1),
      ('private.request_sourcing_run_rescore(uuid, uuid, uuid, uuid, uuid, uuid, uuid)',
        $m$sr.source in ('crust_search', 'linkedin_url_import')$m$,
        $r$(private.is_search_run_source(sr.source) or sr.source = 'linkedin_url_import'::app.run_source)$r$,
        1),
      ('private.request_sourcing_run_rescore(uuid, uuid, uuid, uuid, uuid, uuid, uuid)',
        $m$other.source='crust_search'::app.run_source$m$,
        $r$private.is_search_run_source(other.source)$r$,
        1),
      -- A rescore run belongs to the search it re-scores: it carries the
      -- parent's source and, for an Exa parent, the budget its check needs.
      ('private.request_sourcing_checklist_rescore(uuid, uuid, uuid, uuid, uuid, uuid)',
        $m$    'crust_search'::app.run_source,$m$,
        $r$    case when private.is_search_run_source(parent_record.source)
      then parent_record.source else 'crust_search'::app.run_source end,$r$,
        1),
      ('private.request_sourcing_checklist_rescore(uuid, uuid, uuid, uuid, uuid, uuid)',
        $m$    lineage_root_run_id, pool_as_of_date$m$,
        $r$    lineage_root_run_id, pool_as_of_date, cost_cap_micro_usd, query_variant_cap$r$,
        1),
      ('private.request_sourcing_checklist_rescore(uuid, uuid, uuid, uuid, uuid, uuid)',
        $m$    parent_record.pool_as_of_date$m$,
        $r$    parent_record.pool_as_of_date, parent_record.cost_cap_micro_usd,
    parent_record.query_variant_cap$r$,
        1),
      ('private.save_sourcing_checklist_tuning(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid, uuid)',
        $m$    and run_row.source = 'crust_search'::app.run_source$m$,
        $r$    and private.is_search_run_source(run_row.source)$r$,
        2),
      -- This door issues the Crust page. An exa_search run's scan is claimed by
      -- claim_sourcing_run_page_v2; an old worker, or a rolled-back one, that
      -- reaches an Exa job is answered not_found, which the scan already
      -- returns as a closed status, and nothing is issued, claimed or paid.
      ('private.claim_sourcing_run_page(uuid, integer)',
        $m$  if run_record.id is null
    or run_record.status not in ('queued'::app.run_status, 'running'::app.run_status)
  then$m$,
        $r$  if run_record.id is not null
    and run_record.source::pg_catalog.text <> 'crust_search'
  then
    return query select 'not_found'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer;
    return;
  end if;

  if run_record.id is null
    or run_record.status not in ('queued'::app.run_status, 'running'::app.run_status)
  then$r$,
        1),
      -- Stopping or dead-lettering a scan settles the page's provider effect
      -- under the scope the run's own provider claimed it with.
      ('private.stop_sourcing_run(uuid, uuid, uuid, uuid, uuid)',
        $m$'provider_effect:crust'$m$,
        $r$(case when run_record.source::pg_catalog.text = 'exa_search'
          then 'provider_effect:exa' else 'provider_effect:crust' end)$r$,
        2),
      ('private.dead_letter_sourcing_scan(uuid, text)',
        $m$'provider_effect:crust'$m$,
        $r$(case when run_record.source::pg_catalog.text = 'exa_search'
          then 'provider_effect:exa' else 'provider_effect:crust' end)$r$,
        2),
      ('private.set_sourcing_strategy_approval(uuid, uuid, uuid, bigint, uuid, boolean, uuid, uuid)',
        $m$      and run_row.source = 'crust_search'::app.run_source$m$,
        $r$      and private.is_search_run_source(run_row.source)$r$,
        1),
      ('private.load_sourcing_status(uuid, uuid, uuid, uuid, uuid)',
        $m$    and run_row.source = 'crust_search'::app.run_source$m$,
        $r$    and private.is_search_run_source(run_row.source)$r$,
        2),
      -- Only the newest and the active run read as a search. Find more stays
      -- a Crust affordance: an Exa run is extended through its query variants.
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $m$  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source$m$,
        $r$  where run_row.role_id = p_role_id
    and private.is_search_run_source(run_row.source)$r$,
        1),
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $m$    and run_row.source = 'crust_search'::app.run_source
  order by run_row.run_number desc$m$,
        $r$    and private.is_search_run_source(run_row.source)
  order by run_row.run_number desc$r$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker %.',
        patch.signature, occurrences, patch.marker;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_search_source_doors$;

-- ---------------------------------------------------------------------------
-- 11. Decision context version 3 (decisions made in the chat) and evidence
--     version 7 (provider-agnostic checklist evidence).
-- ---------------------------------------------------------------------------

create function private.review_decision_context_v3_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object'
    or not (p_value ?& array[
      'schemaVersion', 'view', 'turnId', 'cardOrdinal', 'cardsShown', 'band',
      'promptVersionId', 'dwellMs', 'dialogOpenMs', 'firstReasonCode'])
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value)) <> 10
    or pg_catalog.jsonb_typeof(p_value -> 'schemaVersion') <> 'number'
    or p_value ->> 'schemaVersion' <> '3'
    or pg_catalog.jsonb_typeof(p_value -> 'view') <> 'string'
    or p_value ->> 'view' <> 'chat'
    or pg_catalog.jsonb_typeof(p_value -> 'turnId') <> 'string'
    or p_value ->> 'turnId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.jsonb_typeof(p_value -> 'promptVersionId') <> 'string'
    or p_value ->> 'promptVersionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.jsonb_typeof(p_value -> 'cardOrdinal') <> 'number'
    or p_value ->> 'cardOrdinal' !~ '^[1-9][0-9]{0,8}$'
    or pg_catalog.jsonb_typeof(p_value -> 'cardsShown') <> 'number'
    or p_value ->> 'cardsShown' !~ '^[1-9][0-9]{0,8}$'
    or (p_value ->> 'cardsShown')::integer < (p_value ->> 'cardOrdinal')::integer
    or pg_catalog.jsonb_typeof(p_value -> 'band') <> 'string'
    or p_value ->> 'band' not in ('match', 'near_miss')
  then return false; end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dwellMs') = 'number' then
    if p_value ->> 'dwellMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dwellMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dwellMs') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dialogOpenMs') = 'number' then
    if p_value ->> 'dialogOpenMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dialogOpenMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dialogOpenMs') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'firstReasonCode') = 'string' then
    if p_value ->> 'firstReasonCode' !~ '^[a-z_]{1,64}$' then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'firstReasonCode') <> 'null' then
    return false;
  end if;

  return true;
exception when data_exception then return false;
end
$function$;

comment on function private.review_decision_context_v3_valid(jsonb) is
  'PRO-481: the closed shape of a decision context written from the chat: schemaVersion 3, view chat, the turn and prompt version it was decided under, the card position, band, and the session figures. It never validates through the version 1 shape, so a table, cards or focus view cannot be stored under version 3.';

revoke all privileges on function private.review_decision_context_v3_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create or replace function private.review_decision_context_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object' then false
    when p_value -> 'schemaVersion' = '1'::pg_catalog.jsonb
      then private.review_decision_context_v1_valid(p_value)
    when p_value -> 'schemaVersion' = '2'::pg_catalog.jsonb
      then private.review_decision_context_v2_valid(p_value)
    when p_value -> 'schemaVersion' = '3'::pg_catalog.jsonb
      then private.review_decision_context_v3_valid(p_value)
    else false
  end;
$function$;

alter table app.candidate_evaluations
  drop constraint candidate_evaluations_kind_check,
  add constraint candidate_evaluations_kind_check check (
    (
      evaluation_kind = 'judgement'
      and ai_run_id is not null
      and score is not null
      and tier is not null
      and (score >= 0 and score <= 100)
      and (tier >= 1 and tier <= 3)
      and thresholds_version = 1
      and btrim(ranking_reason) <> ''
      and checklist_evidence_json is null
    ) or (
      evaluation_kind = 'deterministic'
      and ai_run_id is null
      and score is not null
      and tier is not null
      and (score >= 0 and score <= 100)
      and (tier >= 1 and tier <= 3)
      and thresholds_version = 1
      and ranking_reason = 'signal_criteria_only'
      and checklist_evidence_json is null
    ) or (
      evaluation_kind = 'not_ranked'
      and ai_run_id is null
      and score is null
      and tier is null
      and thresholds_version = 1
      and ranking_reason = 'no_scorable_ranking_criteria'
      and checklist_evidence_json is null
    ) or (
      evaluation_kind = 'checklist'
      and (tier = any (array[1, 2]))
      and (score is null or (score >= 0 and score <= 100))
      and thresholds_version = 1
      and ranking_reason = case tier
        when 1 then 'checklist_match'
        else 'checklist_near_miss'
      end
      and checklist_evidence_json is not null
      and jsonb_typeof(checklist_evidence_json) = 'object'
      and ((checklist_evidence_json ->> 'schemaVersion')::integer = any (array[1, 2, 3, 4, 5, 6, 7]))
      and octet_length(checklist_evidence_json::text) <= 16384
      and (ai_run_id is not null) = (
        (checklist_evidence_json ->> 'schemaVersion')::integer in (3, 4, 5, 6, 7)
        and checklist_evidence_json -> 'judgement' ->> 'state' = 'complete'
      )
      and (
        (checklist_evidence_json ->> 'schemaVersion')::integer < 6
        or coalesce((checklist_evidence_json ->> 'evaluatorVersion')::integer, 0) >= 1
      )
      and (
        (checklist_evidence_json ->> 'schemaVersion')::integer < 7
        or (
          coalesce((checklist_evidence_json ->> 'evaluatorVersion')::integer, 0) >= 2
          and coalesce(checklist_evidence_json ->> 'provider' in ('crust', 'exa', 'import'), false)
          and coalesce(
            checklist_evidence_json ->> 'profileSchemaVersion' in ('1', '2', '3', '4', '5'),
            false)
        )
      )
    )
  );

comment on column app.candidate_evaluations.checklist_evidence_json is
  'S1 (PRO-300) v1 / S3 (PRO-302) v2 / S6 (PRO-305) v3 / T1 (PRO-308) v4 / M1 (PRO-316) v5 / PRO-343 v6 / PRO-481 v7: closed-shape, data-only per-requirement evidence for a checklist evaluation (evaluation_kind = ''checklist'') -- null for every other kind. v6 adds the version of the code evaluator that produced the evidence (evaluatorVersion). v7 requires evaluatorVersion >= 2 and names the provider (crust, exa or import) and the profile schema version (1 to 5) the evidence was computed from. Immutable, like every other evaluation column; a re-score is a new run/result, never an in-place edit.';

do $patch_evidence_versions$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      ('private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint, integer)',
        $m$not in (3, 4, 5, 6)$m$,
        $r$not in (3, 4, 5, 6, 7)$r$,
        1),
      ('private.sourcing_run_evaluation_completeness(uuid, uuid)',
        $m$e.evidence_version in ('3','4','5','6')$m$,
        $r$e.evidence_version in ('3','4','5','6','7')$r$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker %.',
        patch.signature, occurrences, patch.marker;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_evidence_versions$;

-- ---------------------------------------------------------------------------
-- 12. Chat doors: system turns, the 23-argument completion and the claim that
--     carries the thread's prompt, plan and lock.
-- ---------------------------------------------------------------------------

create function private.record_sourcing_system_turn(
  p_job_id uuid,
  p_claim_token uuid,
  p_run_id uuid,
  p_components jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  entry_digest text;
  new_turn_id uuid;
begin
  if p_job_id is null or p_claim_token is null or p_run_id is null
    or p_components is null
    or not private.sourcing_chat_components_are_valid(p_components)
    or pg_catalog.jsonb_array_length(p_components) <> 1
    or p_components -> 0 ->> 'kind' <> 'run_status'
  then
    raise exception using errcode = '22023',
      message = 'Sourcing system turn input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type in ('execute-sourcing-scan-v1', 'evaluate-sourcing-run-v1')
  for share;

  if job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
    or job_record.status <> 'processing'::app.work_status
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return null;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.id = p_run_id
    and private.is_search_run_source(run_row.source)
    and (run_row.job_run_id = job_record.id
      or (job_record.job_type = 'evaluate-sourcing-run-v1'
        and job_record.subject_id = run_row.id));

  if run_record.id is null then
    return null;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = run_record.role_id;

  -- A replay of the same transition of the same run records once. The unique
  -- key on (run, digest of the components) serialises concurrent replays, and
  -- two runs that report identical components each record their own entry.
  entry_digest := pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_components::pg_catalog.text, 'UTF8'), 'sha256'),
    'hex');

  insert into app.sourcing_chat_turns (
    id, role_id, company_id, strategy_id, member_message, agent_reply, status,
    progress_label, kind, role_brain_version_id, company_brain_version_id,
    correlation_id, created_by_member_id, completed_at, turn_intent,
    envelope_version, components_json, system_run_id, system_entry_digest
  ) values (
    pg_catalog.gen_random_uuid(), run_record.role_id, role_record.company_id,
    run_record.strategy_id, null, 'Run update.', 'succeeded', 'queued',
    'message', run_record.role_brain_version_id,
    run_record.company_brain_version_id, run_record.correlation_id,
    run_record.requested_by_member_id, pg_catalog.transaction_timestamp(),
    'system', 6, p_components, run_record.id, entry_digest
  )
  on conflict (system_run_id, system_entry_digest)
    where system_run_id is not null do nothing
  returning id into new_turn_id;

  if new_turn_id is null then
    select turn_row.id into new_turn_id
    from app.sourcing_chat_turns as turn_row
    where turn_row.system_run_id = run_record.id
      and turn_row.system_entry_digest = entry_digest;
  end if;

  return new_turn_id;
end
$function$;

comment on function private.record_sourcing_system_turn(uuid, uuid, uuid, jsonb) is
  'PRO-481: records one run lifecycle entry (a single run_status component) in the run''s thread. Worker-only, fenced by the calling scan or evaluation job''s own claim and by the run belonging to that job; answers null when the fence fails and records a replayed transition of the same run once.';

revoke all privileges on function private.record_sourcing_system_turn(uuid, uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.record_sourcing_system_turn(uuid, uuid, uuid, jsonb)
to provena_worker;

do $derive_complete_turn$
declare
  definition text;
  patch record;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb)'::pg_catalog.regprocedure
  ) into strict definition;

  for patch in
    select * from (values
      ($m$p_estimate jsonb, p_analysis jsonb)$m$,
        $r$p_estimate jsonb, p_analysis jsonb, p_turn_intent text, p_envelope_version integer, p_components jsonb, p_prompt_text text, p_query_plan jsonb, p_turn_cost_micro_usd bigint)$r$,
        1),
      ($m$    or p_cost_minor is null or p_cost_minor < 0$m$,
        $r$    or p_cost_minor is null or p_cost_minor < 0
    -- PRO-481: the envelope columns. A system turn is never written here, the
    -- components are the same closed shape the table checks, the prompt text is
    -- bounded, and a query plan is only stored with the spec it was authored in.
    or (p_turn_intent is not null
      and p_turn_intent not in ('answer', 'clarify', 'proposal', 'acknowledge'))
    or (p_envelope_version is not null and p_envelope_version <= 0)
    or (p_components is not null
      and not private.sourcing_chat_components_are_valid(p_components))
    or (p_prompt_text is not null
      and (pg_catalog.btrim(p_prompt_text) = '' or pg_catalog.length(p_prompt_text) > 50000))
    or (p_query_plan is not null
      and (not private.sourcing_query_plan_is_valid(p_query_plan)
        or p_spec is null
        or p_spec -> 'queryPlan' is distinct from p_query_plan))
    or p_turn_cost_micro_usd is null or p_turn_cost_micro_usd < 0$r$,
        1),
      ($m$estimate_json = p_estimate,$m$,
        $r$estimate_json = p_estimate,
      turn_intent = p_turn_intent,
      envelope_version = p_envelope_version,
      components_json = p_components,
      cost_micro_usd = p_turn_cost_micro_usd,$r$,
        2),
      ($m$    ai_run_id, created_by_member_id
  ) values ($m$,
        $r$    ai_run_id, created_by_member_id, prompt_text, query_plan_json
  ) values ($r$,
        1),
      ($m$    turn_record.created_by_member_id
  );$m$,
        $r$    turn_record.created_by_member_id,
    p_prompt_text,
    p_query_plan
  );$r$,
        1)
    ) as patches(marker, replacement, expected_occurrences)
  loop
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of complete_sourcing_chat_turn: found % occurrences of the marker %.',
        occurrences, patch.marker;
    end if;
    definition := pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;

  execute definition;
end
$derive_complete_turn$;

comment on function private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb, text, integer, jsonb, text, jsonb, bigint) is
  'PRO-481: completes a chat turn and stores its intent, envelope version, components, dollar cost and, when it saves a spec, the version''s prompt text and a copy of spec.queryPlan (refused unless identical to the spec''s own).';

revoke all privileges on function private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb, text, integer, jsonb, text, jsonb, bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb, text, integer, jsonb, text, jsonb, bigint)
to provena_worker;

create or replace function private.complete_sourcing_chat_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_spec jsonb,
  p_agent_reply text,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_assumptions jsonb,
  p_output_json jsonb,
  p_input_token_count integer,
  p_output_token_count integer,
  p_cost_minor integer,
  p_preview jsonb,
  p_web_sources jsonb,
  p_questions jsonb,
  p_estimate jsonb,
  p_analysis jsonb
)
returns table(
  outcome text,
  turn_id uuid,
  strategy_id uuid,
  result_version_id uuid,
  version_number integer
)
language sql
security definer
set search_path = ''
as $function$
  select * from private.complete_sourcing_chat_turn(
    p_job_id, p_ai_run_id, p_claim_token, p_spec, p_agent_reply,
    p_filters_display_text, p_criteria_display_text, p_assumptions,
    p_output_json, p_input_token_count, p_output_token_count, p_cost_minor,
    p_preview, p_web_sources, p_questions, p_estimate, p_analysis,
    null, null, null, null, null, 0
  );
$function$;

create function private.claim_sourcing_chat_turn_v2(p_job_id uuid)
returns table(
  outcome text,
  job_id uuid,
  turn_id uuid,
  ai_run_id uuid,
  claim_token uuid,
  lease_expires_at timestamptz,
  role_id uuid,
  company_id uuid,
  strategy_id uuid,
  member_message text,
  base_version_id uuid,
  base_spec jsonb,
  role_title text,
  company_name text,
  prompt_version_id uuid,
  provider text,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  schema_version integer,
  recent_turns_json jsonb,
  answers_json jsonb,
  base_version_estimated boolean,
  source_kind text,
  source_ordinal integer,
  source_section text,
  source_text text,
  turn_kind text,
  base_estimate_json jsonb,
  job_description_text text,
  prompt_text text,
  query_plan_json jsonb,
  locked boolean,
  newest_run_source text
)
language sql
security definer
set search_path = ''
as $function$
  select claimed.*,
    job_description_row.effective_text,
    base_version_row.prompt_text,
    base_version_row.query_plan_json,
    -- A version that is not a checklist v2 spec locks the thread, including a
    -- legacy spec with no kind or schemaVersion, whose comparisons are null:
    -- coalescing each one to false keeps the answer a real boolean that fails
    -- closed. A thread with no version yet is locked only by a Crust run.
    case when claimed.outcome = 'claimed' then (
      (current_version_row.id is not null
        and not (
          coalesce(current_version_row.filters_json ->> 'kind' = 'checklist', false)
          and coalesce(current_version_row.filters_json ->> 'schemaVersion' = '2', false)
        ))
      or coalesce(newest_run.source::pg_catalog.text = 'crust_search', false)
    ) end,
    newest_run.source::pg_catalog.text
  from private.claim_sourcing_chat_turn(p_job_id) as claimed
  left join app.roles as role_row on role_row.id = claimed.role_id
  left join app.job_description_versions as job_description_row
    on job_description_row.id = role_row.current_job_description_id
  left join app.strategy_versions as base_version_row
    on base_version_row.id = claimed.base_version_id
  left join app.strategies as strategy_row on strategy_row.id = claimed.strategy_id
  left join app.strategy_versions as current_version_row
    on current_version_row.id = strategy_row.current_version_id
  left join lateral (
    select run_row.source
    from app.sourcing_runs as run_row
    where run_row.strategy_id = claimed.strategy_id
      and run_row.status <> 'cancelled'::app.run_status
      and private.is_search_run_source(run_row.source)
    order by run_row.run_number desc
    limit 1
  ) as newest_run on true;
$function$;

comment on function private.claim_sourcing_chat_turn_v2(uuid) is
  'PRO-481: claim_sourcing_chat_turn plus the Role''s job description text, the base version''s prompt text and query plan, whether the thread is locked (its current version is not a checklist v2 spec, or its newest search run is a crust_search run) and the newest search run''s source. The deployed worker checks the old door''s keys exactly, so the columns cannot be added there.';

revoke all privileges on function private.claim_sourcing_chat_turn_v2(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.claim_sourcing_chat_turn_v2(uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 13. Read doors that carry the new keys. The workspace v2 is created from the
--     patched live v1 definition; the v1 doors are then kept free of system
--     turns, which the deployed build does not know how to decode.
-- ---------------------------------------------------------------------------

do $derive_workspace_v2$
declare
  definition text;
  patch record;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.load_sourcing_workspace(uuid, uuid, uuid, uuid)'::pg_catalog.regprocedure
  ) into strict definition;

  for patch in
    select * from (values
      ($m$FUNCTION private.load_sourcing_workspace(p_actor_member_id uuid$m$,
        $r$FUNCTION private.load_sourcing_workspace_v2(p_actor_member_id uuid$r$,
        1),
      ($m$    'createdByName', author_row.display_name$m$,
        $r$    'createdByName', author_row.display_name,
    'promptText', version_row.prompt_text,
    'queryPlan', version_row.query_plan_json$r$,
        1),
      ($m$        'completedAt', turn_row.completed_at,$m$,
        $r$        'completedAt', turn_row.completed_at,
        'turnIntent', turn_row.turn_intent,
        'envelopeVersion', turn_row.envelope_version,
        'components', turn_row.components_json,
        'costMicroUsd', turn_row.cost_micro_usd,$r$,
        1),
      ($m$    'creditsKnown', run_row.credits_used_milli is not null,$m$,
        $r$    'creditsKnown', run_row.credits_used_milli is not null,
    'costMicroUsd', run_row.cost_micro_usd,
    'costCapMicroUsd', run_row.cost_cap_micro_usd,
    'queryVariantCap', run_row.query_variant_cap,
    'source', run_row.source::pg_catalog.text,
    'provider', run_row.source::pg_catalog.text,$r$,
        1),
      -- The Member's own messages fill the 20-message window; a system turn
      -- never takes a slot in it. System turns stay visible: those created
      -- since the oldest windowed message, newest 40 at most, ride along
      -- beside the newest analysis, so lifecycle rows cannot push a message out.
      ($m$            and message_turn.kind = 'message'
            and message_turn.status <> 'cancelled'$m$,
        $r$            and message_turn.kind = 'message'
            and message_turn.turn_intent is distinct from 'system'
            and message_turn.status <> 'cancelled'$r$,
        1),
      ($m$        or recent_turn.id = (
          select analysis_turn.id$m$,
        $r$        or recent_turn.id in (
          select system_turn.id
          from app.sourcing_chat_turns as system_turn
          where system_turn.strategy_id = strategy_record.id
            and system_turn.turn_intent = 'system'
            and system_turn.created_at >= coalesce((
              select pg_catalog.min(oldest_turn.created_at)
              from (
                select window_turn.created_at
                from app.sourcing_chat_turns as window_turn
                where window_turn.strategy_id = strategy_record.id
                  and window_turn.kind = 'message'
                  and window_turn.turn_intent is distinct from 'system'
                  and window_turn.status <> 'cancelled'
                order by window_turn.created_at desc, window_turn.id desc
                limit 20
              ) as oldest_turn
            ), '-infinity'::pg_catalog.timestamptz)
          order by system_turn.created_at desc, system_turn.id desc
          limit 40
        )
        or recent_turn.id = (
          select analysis_turn.id$r$,
        1),
      ($m$        'hasActiveTurn', exists ($m$,
        $r$        'newestRunSource', (
          select newest_run.source::pg_catalog.text
          from app.sourcing_runs as newest_run
          where newest_run.strategy_id = thread_row.id
            and newest_run.status <> 'cancelled'::app.run_status
            and private.is_search_run_source(newest_run.source)
          order by newest_run.run_number desc
          limit 1
        ),
        'hasActiveTurn', exists ($r$,
        1)
    ) as patches(marker, replacement, expected_occurrences)
  loop
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of load_sourcing_workspace: found % occurrences of the marker %.',
        occurrences, patch.marker;
    end if;
    definition := pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;

  execute definition;
end
$derive_workspace_v2$;

comment on function private.load_sourcing_workspace_v2(uuid, uuid, uuid, uuid) is
  'PRO-481: load_sourcing_workspace with the keys the Exa chat reads: the version''s promptText and queryPlan, each turn''s turnIntent, envelopeVersion, components and costMicroUsd (system turns included), the latest run''s costMicroUsd, costCapMicroUsd, queryVariantCap, source and provider (the run''s source), and each thread''s newestRunSource.';

revoke all privileges on function private.load_sourcing_workspace_v2(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_workspace_v2(uuid, uuid, uuid, uuid)
to provena_web;

create function private.load_sourcing_status_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_run_id uuid
)
returns table(
  outcome text,
  active_run_id uuid,
  active_run_status text,
  other_thread_turn_active boolean,
  viewed_turn_id uuid,
  viewed_turn_status text,
  viewed_turn_progress_label text,
  viewed_turn_progress_detail text,
  viewed_turn_updated_at timestamptz,
  viewed_thread_current_version_id uuid,
  run_id uuid,
  run_status text,
  run_completed_at timestamptz,
  run_evaluation_job_id uuid,
  run_pending_judgement_count integer,
  run_persisted_rescore_batches integer,
  thread_run_id uuid,
  thread_run_status text,
  thread_run_scanned_count integer,
  thread_run_match_count integer,
  thread_run_near_miss_count integer,
  thread_run_pool_total_count integer,
  thread_run_persisted_pages integer,
  thread_run_rechecked_count integer,
  thread_run_not_rechecked_count integer,
  thread_run_pending_judgement_count integer,
  run_eligible_count integer,
  run_scored_count integer,
  run_match_count integer,
  run_near_miss_count integer,
  run_hidden_count integer,
  active_run_source text,
  thread_run_source text,
  thread_run_provider text,
  thread_run_cost_micro_usd bigint,
  thread_run_cost_cap_micro_usd bigint,
  thread_run_query_variant_cap integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select status_row.*,
    active_run.source::pg_catalog.text,
    thread_run.source::pg_catalog.text,
    thread_run.source::pg_catalog.text,
    thread_run.cost_micro_usd,
    thread_run.cost_cap_micro_usd,
    thread_run.query_variant_cap
  from private.load_sourcing_status(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_strategy_id, p_run_id
  ) as status_row
  left join app.sourcing_runs as active_run on active_run.id = status_row.active_run_id
  left join app.sourcing_runs as thread_run on thread_run.id = status_row.thread_run_id;
$function$;

comment on function private.load_sourcing_status_v2(uuid, uuid, uuid, uuid, uuid) is
  'PRO-481: load_sourcing_status plus the active run''s source and, for the viewed thread''s newest search run, its source, provider (the run''s source), dollar cost, cost cap and query-variant cap.';

revoke all privileges on function private.load_sourcing_status_v2(uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_status_v2(uuid, uuid, uuid, uuid, uuid)
to provena_web;

do $exclude_system_turns$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $m$    where recent_turn.strategy_id = strategy_record.id
      and ($m$,
        $r$    where recent_turn.strategy_id = strategy_record.id
      and recent_turn.turn_intent is distinct from 'system'
      and ($r$,
        1),
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $m$            and message_turn.kind = 'message'
            and message_turn.status <> 'cancelled'$m$,
        $r$            and message_turn.kind = 'message'
            and message_turn.turn_intent is distinct from 'system'
            and message_turn.status <> 'cancelled'$r$,
        1),
      -- A system turn is not part of the conversation, so it never makes a
      -- pending question bundle stale.
      ('private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid, text)',
        $m$      and newest_row.kind = 'message'$m$,
        $r$      and newest_row.kind = 'message'
      and newest_row.turn_intent is distinct from 'system'$r$,
        1),
      ('private.claim_sourcing_chat_turn(uuid)',
        $m$        and older_turn.kind = 'message'$m$,
        $r$        and older_turn.kind = 'message'
        and older_turn.turn_intent is distinct from 'system'$r$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker %.',
        patch.signature, occurrences, patch.marker;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$exclude_system_turns$;

-- ---------------------------------------------------------------------------
-- 14. Training dataset reader: exactly the columns the classification names.
--     query_plan_json, the new chat-turn columns, the page cost and
--     company_facts.provider are deliberately not granted.
-- ---------------------------------------------------------------------------

grant select (prompt_text) on app.strategy_versions to provena_dataset_reader;
grant select (provider) on app.person_profile_snapshots to provena_dataset_reader;
grant select (cost_micro_usd, cost_cap_micro_usd) on app.sourcing_runs
to provena_dataset_reader;

-- ---------------------------------------------------------------------------
-- 15. Self-check. exa_search is looked up by label text: the enum value is not
--     usable until this transaction commits.
-- ---------------------------------------------------------------------------

do $check$
declare
  signature text;
begin
  if not exists (
    select 1
    from pg_catalog.pg_enum as enum_row
    join pg_catalog.pg_type as type_row on type_row.oid = enum_row.enumtypid
    join pg_catalog.pg_namespace as namespace_row
      on namespace_row.oid = type_row.typnamespace
    where namespace_row.nspname = 'app'
      and type_row.typname = 'run_source'
      and enum_row.enumlabel = 'exa_search'
  ) then
    raise exception 'app.run_source is missing exa_search.';
  end if;

  if pg_catalog.to_regclass('app.sourcing_runs_one_active_search_idx') is null
    or pg_catalog.to_regclass('app.sourcing_runs_one_active_crust_idx') is not null
    or pg_catalog.to_regclass('app.exa_rate_gate') is null
  then
    raise exception 'The one-active-search index or the Exa rate gate is missing.';
  end if;

  foreach signature in array array[
    'private.is_search_run_source(app.run_source)',
    'private.find_suppression_by_linkedin_url(uuid, text)',
    'private.persist_sourcing_run_chunk(uuid, uuid, jsonb, uuid)',
    'private.persist_sourcing_run_chunk(uuid, uuid, jsonb)',
    'private.ensure_global_provider_connection_id(text)',
    'private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)',
    'private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)',
    'private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid)',
    'private.claim_sourcing_run_page_v2(uuid, integer)',
    'private.claim_sourcing_run_page(uuid, integer)',
    'private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb, bigint, integer)',
    'private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb)',
    'private.record_stopped_scan_page_spend(uuid, uuid, bigint, bigint, bigint)',
    'private.record_stopped_scan_page_spend(uuid, uuid, bigint, bigint)',
    'private.record_sourcing_system_turn(uuid, uuid, uuid, jsonb)',
    'private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb, text, integer, jsonb, text, jsonb, bigint)',
    'private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb, jsonb)',
    'private.claim_sourcing_chat_turn_v2(uuid)',
    'private.load_company_facts(text, text[])',
    'private.load_company_facts(bigint[])',
    'private.reserve_company_fact_fetches(uuid, uuid, text, text[], text, uuid)',
    'private.reserve_company_fact_fetches(uuid, uuid, bigint[], text, uuid)',
    'private.record_company_history(uuid, uuid, text, text, jsonb, jsonb, text)',
    'private.record_company_history(uuid, uuid, bigint, jsonb, jsonb, text)',
    'private.admit_exa_request(uuid, text, numeric, boolean)',
    'private.record_exa_rate_cooldown(uuid, integer)',
    'private.review_decision_context_v3_valid(jsonb)',
    'private.load_sourcing_workspace_v2(uuid, uuid, uuid, uuid)',
    'private.load_sourcing_status_v2(uuid, uuid, uuid, uuid, uuid)'
  ] loop
    if pg_catalog.to_regprocedure(signature) is null then
      raise exception 'Missing door %.', signature;
    end if;
  end loop;
end
$check$;

reset search_path;
reset role;

commit;
