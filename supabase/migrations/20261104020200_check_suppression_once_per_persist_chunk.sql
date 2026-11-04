begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The Exa persist door asked two per-row functions about suppression, each
-- normalising LinkedIn URLs again inside the chunk's transaction. It now
-- resolves the whole chunk's suppression once before the row loop. Signature,
-- return shape and per-row outcomes are unchanged, so no runtime floor moves.

create or replace function private.persist_sourcing_run_chunk_bound(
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
  row_ordinal integer;
  chunk_canonical_urls text[];
  chunk_url_suppressed boolean[];
  chunk_suppressed_person_ids uuid[] := array[]::uuid[];
  chunk_evaluated_person_ids uuid[] := array[]::uuid[];
  loop_created_person_ids uuid[] := array[]::uuid[];
  person_suppressed boolean;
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

  -- An Exa chunk resolves its suppression once, before any row is stored, so
  -- the loop below only reads the answers: every distinct URL spelling is
  -- normalised once, and the people the chunk already knows (by stored URL or
  -- by the provider's id) are checked against the Company's active
  -- suppressions in one pass. A person this loop creates cannot be suppressed:
  -- its only identifier is a URL that the row's own check just cleared. Any
  -- other person a row resolves to (an identifier another transaction
  -- committed after this pass) was never evaluated, so it is asked of
  -- find_person_suppression inline: not evaluated never means not suppressed.
  if connection_record.provider = 'exa' then
    with chunk_row as (
      select item.ordinality::integer as ordinal,
        item.value ->> 'linkedinUrl' as raw_url,
        item.value ->> 'providerPersonId' as provider_person_id
      from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
    ), spelling as (
      select distinct_url.raw_url,
        private.normalize_linkedin_url(distinct_url.raw_url) as canonical_url
      from (
        select distinct chunk_row.raw_url from chunk_row where chunk_row.raw_url is not null
      ) as distinct_url
    ), chunk_url as materialized (
      select chunk_row.ordinal, chunk_row.provider_person_id, spelling.canonical_url,
        'https://www.' || spelling.canonical_url as stored_url
      from chunk_row
      left join spelling on spelling.raw_url = chunk_row.raw_url
    ), active_suppression as (
      select suppression_row.id, suppression_row.person_id
      from app.company_suppressions as suppression_row
      where suppression_row.company_id = company_id_value and suppression_row.is_active
    ), url_person as (
      select identifier_row.normalized_value as stored_url, identifier_row.person_id
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
        and identifier_row.normalized_value in (
          select chunk_url.stored_url from chunk_url where chunk_url.stored_url is not null)
    ), known_person as (
      select url_person.person_id from url_person
      union
      select identifier_row.person_id
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'provider_person_id'
        and identifier_row.provider_connection_id = connection_id_value
        and identifier_row.normalized_value in (
          select chunk_url.provider_person_id from chunk_url
          where chunk_url.provider_person_id is not null)
    ), suppressed_person as materialized (
      select known_person.person_id
      from known_person
      where exists (select 1 from active_suppression)
        and (
          exists (
            select 1 from active_suppression
            where active_suppression.person_id = known_person.person_id
          )
          or exists (
            select 1
            from app.person_identifiers as identifier_row
            join app.company_suppression_identifiers as suppressed_identifier
              on suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'linkedin_url'
              and suppressed_identifier.normalized_value
                = private.normalize_linkedin_url(identifier_row.raw_value)
            where identifier_row.person_id = known_person.person_id
              and identifier_row.kind = 'linkedin_url'
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
          or exists (
            select 1
            from app.contact_methods as contact_row
            join app.company_suppression_identifiers as suppressed_identifier
              on suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'email'
              and suppressed_identifier.normalized_value
                = private.normalize_email(contact_row.value::pg_catalog.text)
            where contact_row.person_id = known_person.person_id
              and contact_row.kind = 'email'
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
        )
    )
    select
      pg_catalog.array_agg(resolved.canonical_url order by resolved.ordinal),
      pg_catalog.array_agg(resolved.url_suppressed order by resolved.ordinal),
      (
        select coalesce(pg_catalog.array_agg(suppressed_person.person_id), array[]::uuid[])
        from suppressed_person
      ),
      (
        select coalesce(pg_catalog.array_agg(known_person.person_id), array[]::uuid[])
        from known_person
      )
    into chunk_canonical_urls, chunk_url_suppressed, chunk_suppressed_person_ids,
      chunk_evaluated_person_ids
    from (
      select chunk_url.ordinal, chunk_url.canonical_url,
        case
          -- A URL that already belongs to a person is answered through that
          -- person only, never through the Company's URL identifiers, as the
          -- LinkedIn import answers it.
          when url_person.person_id is not null
            then url_person.person_id in (
              select suppressed_person.person_id from suppressed_person)
          else exists (
            select 1
            from app.company_suppression_identifiers as suppressed_identifier
            where suppressed_identifier.company_id = company_id_value
              and suppressed_identifier.kind = 'linkedin_url'
              and suppressed_identifier.normalized_value = chunk_url.canonical_url
              and suppressed_identifier.suppression_id in (
                select active_suppression.id from active_suppression)
          )
        end as url_suppressed
      from chunk_url
      left join url_person on url_person.stored_url = chunk_url.stored_url
    ) as resolved;
  end if;

  for row_value, row_ordinal in
    select item.value, item.ordinality::integer
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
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
      canonical_url_value := chunk_canonical_urls[row_ordinal];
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
      and chunk_url_suppressed[row_ordinal] is distinct from false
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
    if connection_record.provider = 'exa' and person_id_value is not null then
      person_suppressed := person_id_value = any (chunk_suppressed_person_ids);
      if not person_suppressed
        and person_id_value <> all (chunk_evaluated_person_ids)
        and person_id_value <> all (loop_created_person_ids)
      then
        person_suppressed := private.find_person_suppression(
          company_id_value, person_id_value) is not null;
      end if;
      if person_suppressed then
        suppressed_delta := suppressed_delta + 1;
        continue;
      end if;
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
      loop_created_person_ids := loop_created_person_ids || person_id_value;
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
  'PRO-481: the persist body. p_allow_revoked lets the three-argument wrapper keep binding the Crust row whatever its status, as the deployed door always did. PRO-509: an Exa chunk resolves its suppression once before the row loop instead of calling find_suppression_by_linkedin_url and find_person_suppression per row; find_person_suppression remains only for a person the pass did not evaluate.';

comment on function private.find_suppression_by_linkedin_url(uuid, text) is
  'PRO-481: the active Company suppression covering a LinkedIn profile URL, or null. Extracted from claim_linkedin_import_row; the Exa persist door resolves a whole chunk set-based instead of calling it per row.';

do $check$
begin
  if pg_catalog.to_regprocedure(
    'private.persist_sourcing_run_chunk_bound(uuid, uuid, jsonb, uuid, boolean)') is null
    or pg_catalog.to_regprocedure('private.find_suppression_by_linkedin_url(uuid, text)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid, uuid)') is null
  then
    raise exception 'The persist door or a suppression function it was built on is missing.';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_proc as proc_row
    where proc_row.oid = pg_catalog.to_regprocedure(
        'private.persist_sourcing_run_chunk_bound(uuid, uuid, jsonb, uuid, boolean)')
      and proc_row.prosrc like '%find_suppression_by_linkedin_url%'
  ) then
    raise exception 'The persist door still calls the per-row URL suppression function.';
  end if;
end $check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261104020200', '20261101021046', null);

reset search_path;
reset role;

commit;
