begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- S6 (PRO-305): AI-judged requirements and preferences, only on survivors.
--
-- D14 (owner decision): a checklist survivor of a version carrying any
-- judgement criterion is written as a new eligibility, 'awaiting_judgement',
-- with no Candidacy and no evaluation -- settle admits it (Candidacy opened,
-- checklist evaluation written) only once the judge worker resolves its
-- verdicts, re-checking duplicate and suppression fresh at that later time.
-- A judged Hidden verdict becomes 'filtered' and never has a Candidacy.
-- D15: a judgement predicate is only ever a requirement's whole rule, never
-- nested in a group -- no evaluator re-run and no company-facts load happen
-- in the judge worker. D16: a code Match still awaiting judgement counts
-- toward a scan's requested match count as a provisional Match; the final
-- count can be lower once judging finishes.
--
-- Legacy (non-checklist) F13 behaviour is untouched: every branch below that
-- serves a legacy run keeps its exact pre-existing SQL.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. app.sourcing_run_results: the new eligibility and its staging column.
-- ---------------------------------------------------------------------------

alter table app.sourcing_run_results
  drop constraint sourcing_run_results_eligibility_check,
  add constraint sourcing_run_results_eligibility_check check (
    eligibility = any (array[
      'eligible', 'suppressed', 'recent_contact', 'duplicate', 'error',
      'filtered', 'awaiting_judgement'
    ])
  );

alter table app.sourcing_run_results
  add column code_checklist_evidence_json jsonb;

comment on column app.sourcing_run_results.code_checklist_evidence_json is
  'S6 (PRO-305). An awaiting_judgement row''s own staged code evidence (schemaVersion 3, judgement.state "none"), read back by settle_sourcing_judgement_batch and finalize_sourcing_run_evaluation_unchecked to build the row''s final evidence. Null for every other row.';

alter table app.sourcing_run_results
  add constraint sourcing_run_results_awaiting_check check (
    eligibility <> 'awaiting_judgement'
    or (
      band in ('match', 'near_miss')
      and match_rank > 0
      and review_disposition = 'not_reviewable'
      and candidacy_id is null
      and code_checklist_evidence_json is not null
      and jsonb_typeof(code_checklist_evidence_json) = 'object'
    )
  );

-- ---------------------------------------------------------------------------
-- 2. candidate_evaluations_kind_check: the checklist arm now admits
--    ai_run_id exactly when evidence is v3 with judgement.state "complete",
--    and accepts schemaVersion 3 alongside the historical 1 and 2.
-- ---------------------------------------------------------------------------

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
      and ((checklist_evidence_json ->> 'schemaVersion')::integer = any (array[1, 2, 3]))
      and octet_length(checklist_evidence_json::text) <= 16384
      and (ai_run_id is not null) = (
        (checklist_evidence_json ->> 'schemaVersion')::integer = 3
        and checklist_evidence_json -> 'judgement' ->> 'state' = 'complete'
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 3. private.sourcing_version_judgement_criteria: the one SQL source of
--    truth for a version's judgement criteria, mirroring
--    sourcingChecklistJudgementCriteria (@provena/contracts) exactly.
--    Requirement rows use key 'requirement|<text>', effect 'hard_exclude',
--    weight 0 (weight_label stays NOT NULL on the table, so a requirement
--    row stores 'low' -- unread, since blendSourcingJudgement never sees a
--    requirement-role assessment) and an ordinal offset high enough that it
--    never collides with a ranking row's own 0-based ordinal (at most
--    twelve ranking criteria exist, contracts' own bound).
-- ---------------------------------------------------------------------------

create function private.sourcing_version_judgement_criteria(p_version_id uuid)
returns table (
  criterion_key text,
  requirement_id text,
  role text,
  text_value text,
  weight_label text,
  weight numeric,
  ordinal integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select 'judgement|' || (criterion.value ->> 'text'), null::text, 'preference',
    criterion.value ->> 'text', criterion.value ->> 'weight',
    case criterion.value ->> 'weight'
      when 'high' then 3 when 'medium' then 2 else 1 end,
    (criterion.ordinality - 1)::integer
  from app.strategy_versions sv,
    pg_catalog.jsonb_array_elements(coalesce(sv.filters_json -> 'ranking', '[]'::jsonb))
      with ordinality criterion(value, ordinality)
  where sv.id = p_version_id
    and criterion.value ->> 'kind' = 'judgement'
  union all
  select 'requirement|' || (requirement.value -> 'rule' ->> 'text'),
    requirement.value ->> 'id', 'requirement',
    requirement.value -> 'rule' ->> 'text', 'low', 0,
    100 + (requirement.ordinality - 1)::integer
  from app.strategy_versions sv,
    pg_catalog.jsonb_array_elements(coalesce(sv.filters_json -> 'requirements', '[]'::jsonb))
      with ordinality requirement(value, ordinality)
  where sv.id = p_version_id
    and requirement.value -> 'rule' ->> 'kind' = 'judgement';
$function$;

comment on function private.sourcing_version_judgement_criteria(uuid) is
  'S6 (PRO-305). Every judgement criterion a checklist version carries, across requirements (role "requirement", key requirement|<text>) and ranking preferences (role "preference", key judgement|<text>), mirroring sourcingChecklistJudgementCriteria (@provena/contracts). Empty for a legacy version, or a checklist version with none.';

revoke all privileges on function private.sourcing_version_judgement_criteria(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- 4. private.admit_checklist_survivor: the Candidacy -> suppression ->
--    open_candidacy order, extracted from persist_sourcing_run_chunk and
--    widened with persist_sourcing_rescore_chunk's own lineage-aware
--    disposition rule. Called by persist_sourcing_run_chunk and
--    persist_sourcing_rescore_chunk to decide immediate admission (no
--    judgement criteria) or deferral (p_defer_when_open), and again by
--    settle_sourcing_judgement_batch to actually admit a judged Match/Near-
--    miss row -- so duplicate and suppression are re-checked fresh at
--    settle time, not trusted from the (possibly stale) persist-time check.
--    p_defer_when_open only ever changes the "no existing Candidacy, no
--    suppression" branch: a duplicate or suppressed row is resolved
--    immediately either way, matching "Duplicate and suppressed rows are
--    resolved at persist and are not judged."
-- ---------------------------------------------------------------------------

create function private.admit_checklist_survivor(
  p_role_id uuid,
  p_person_id uuid,
  p_result_id uuid,
  p_sourcing_run_id uuid,
  p_correlation_id uuid,
  p_observed_at timestamptz,
  p_lineage_root_run_id uuid,
  p_parent_candidacy_id uuid,
  p_parent_review_disposition text,
  p_defer_when_open boolean
)
returns table (
  eligibility text,
  exclusion_reason text,
  review_disposition text,
  candidacy_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  existing_candidacy_id uuid;
  is_lineage_candidacy boolean := false;
  candidacy_record app.candidacies%rowtype;
  suppression_id_value uuid;
  opened_outcome text;
  opened_candidacy_id uuid;
begin
  select existing.id into existing_candidacy_id
  from app.candidacies as existing
  where existing.role_id = p_role_id and existing.person_id = p_person_id
  for update;

  if existing_candidacy_id is not null then
    -- S5a (PRO-303)'s own lineage membership test: an eligible result with
    -- this candidacy_id exists somewhere in the same lineage root. Only a
    -- rescore/continuation caller ever supplies a lineage root at all.
    is_lineage_candidacy := p_lineage_root_run_id is not null and exists (
      select 1
      from app.sourcing_run_results as lineage_result
      join app.sourcing_runs as lineage_run
        on lineage_run.id = lineage_result.sourcing_run_id
      where lineage_result.candidacy_id = existing_candidacy_id
        and lineage_result.eligibility = 'eligible'
        and coalesce(lineage_run.lineage_root_run_id, lineage_run.id)
          = p_lineage_root_run_id
    );

    if not is_lineage_candidacy then
      return query select
        'duplicate'::text, 'existing_candidacy'::text, 'not_reviewable'::text,
        null::uuid;
      return;
    end if;
  else
    suppression_id_value := private.find_person_suppression(
      (select role_row.company_id from app.roles as role_row where role_row.id = p_role_id),
      p_person_id
    );
    if suppression_id_value is not null then
      return query select
        'suppressed'::text, 'company_suppressed'::text, 'not_reviewable'::text,
        null::uuid;
      return;
    end if;
  end if;

  -- S6 (PRO-305): a genuinely open admission -- a fresh Candidacy or
  -- reopening one this exact lineage already owns -- defers to
  -- awaiting_judgement when the pinned version carries any judgement
  -- criterion; a duplicate or suppressed row above is resolved either way,
  -- because it is not a survivor a judge verdict could change.
  if p_defer_when_open then
    return query select
      'awaiting_judgement'::text, null::text, 'not_reviewable'::text, null::uuid;
    return;
  end if;

  if is_lineage_candidacy then
    select cand.* into candidacy_record
    from app.candidacies as cand
    where cand.id = existing_candidacy_id;
    return query select
      'eligible'::text,
      null::text,
      case
        when p_parent_candidacy_id = existing_candidacy_id
          then p_parent_review_disposition
        when candidacy_record.current_pipeline_state
          = 'surfaced'::app.candidate_pipeline_state then 'pending'
        when candidacy_record.current_pipeline_state
          = 'cpl_rejected'::app.candidate_pipeline_state then 'rejected'
        else 'approved'
      end,
      existing_candidacy_id;
    return;
  end if;

  select opened.outcome, opened.candidacy_id
  into opened_outcome, opened_candidacy_id
  from private.open_candidacy(
    p_role_id, p_person_id, 'system'::app.actor_kind,
    null, null, null, null, 'sourcing_run_result', p_result_id,
    p_observed_at, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'sourcingRunId', p_sourcing_run_id
    )
  ) as opened;

  if opened_outcome = 'opened' then
    return query select
      'eligible'::text, null::text, 'pending'::text, opened_candidacy_id;
  elsif opened_outcome = 'already_open' then
    return query select
      'duplicate'::text, 'existing_candidacy'::text, 'not_reviewable'::text,
      null::uuid;
  else
    raise exception using errcode = '23514',
      message = 'Sourcing run result could not open its Candidacy.';
  end if;
end
$function$;

comment on function private.admit_checklist_survivor(
  uuid, uuid, uuid, uuid, uuid, timestamptz, uuid, uuid, text, boolean
) is
  'S6 (PRO-305). Candidacy -> suppression -> open_candidacy admission, including S5a''s lineage Candidacy and disposition rule. p_defer_when_open=true turns the "no existing Candidacy, no suppression" branch into awaiting_judgement instead of opening one; a duplicate or suppressed row is resolved either way.';

revoke all privileges on function private.admit_checklist_survivor(
  uuid, uuid, uuid, uuid, uuid, timestamptz, uuid, uuid, text, boolean
) from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- 5. private.rank_checklist_run_results: the band-aware re-rank
--    complete_sourcing_run_unchecked (6-arg) and complete_sourcing_rescore
--    already carry out over every non-filtered row, extracted so
--    finalize_sourcing_run_evaluation_unchecked's checklist branch can reuse
--    it once judging resolves every awaiting row. The two-phase +1,000,000
--    offset avoids colliding with sourcing_run_results_run_match_rank_key
--    mid-update; it is scoped per run (match_rank is unique per
--    sourcing_run_id), so the same offset is safe for every caller.
-- ---------------------------------------------------------------------------

create function private.rank_checklist_run_results(p_run_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  update app.sourcing_run_results as result_row
  set match_rank = match_rank + 1000000
  where result_row.sourcing_run_id = p_run_id
    and result_row.match_rank is not null;

  with ordered as (
    select result_row.id,
      pg_catalog.row_number() over (
        order by
          case result_row.band when 'match' then 1 when 'near_miss' then 2 else 3 end,
          case
            when result_row.band = 'near_miss'
              and evaluation_row.checklist_evidence_json is not null
            then pg_catalog.round(
              (result_row.match_score * coalesce(
                (evaluation_row.checklist_evidence_json ->> 'closeness')::numeric, 1
              ))::numeric, 4
            )
            else result_row.match_score
          end desc nulls last,
          result_row.provider_rank asc
      ) as new_rank
    from app.sourcing_run_results as result_row
    left join app.candidate_evaluations as evaluation_row
      on evaluation_row.sourcing_run_result_id = result_row.id
    where result_row.sourcing_run_id = p_run_id
      and result_row.eligibility <> 'filtered'
  )
  update app.sourcing_run_results as result_row
  set match_rank = ordered.new_rank
  from ordered
  where ordered.id = result_row.id;
end
$function$;

comment on function private.rank_checklist_run_results(uuid) is
  'S6 (PRO-305). The band-aware re-rank over a checklist run''s every non-filtered row -- extracted from complete_sourcing_run_unchecked (6-arg) and complete_sourcing_rescore so finalize_sourcing_run_evaluation_unchecked can reuse it exactly once judging resolves every awaiting row.';

revoke all privileges on function private.rank_checklist_run_results(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;


-- ---------------------------------------------------------------------------
-- 6. persist_sourcing_run_chunk: same 3-arg signature. A non-hidden row on a
--    version with any judgement criterion is written awaiting_judgement
--    through admit_checklist_survivor's new deferral, staging its code
--    evidence in code_checklist_evidence_json; everything else (identity
--    resolution, cross-page duplicate skip, snapshot/person upsert) is
--    byte-identical to the S2 (PRO-301) body.
-- ---------------------------------------------------------------------------

create or replace function private.persist_sourcing_run_chunk(
  p_job_id uuid,
  p_claim_token uuid,
  p_rows jsonb
)
returns table (
  outcome text,
  persisted_count integer,
  identity_conflict_count integer,
  run_duplicate_count integer
)
language plpgsql
volatile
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
    return query select 'stale'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status
  then
    return query select 'stale'::text, null::integer, null::integer, null::integer;
    return;
  end if;

  update app.job_runs as job_row
  set heartbeat_at = pg_catalog.transaction_timestamp(),
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
  where job_row.id = job_record.id;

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

    select exists (
      select 1 from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_record.id
        and result_row.provider_rank = provider_rank_value
    ) into already_persisted;

    if already_persisted then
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

    if provider_person_id_value is not null and provider_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'provider_person_id', connection_id_value,
        provider_person_id_value, provider_person_id_value, true,
        observed_at_value, observed_at_value
      );
    end if;

    if linkedin_normalized_value is not null and network_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'linkedin_url', null, linkedin_normalized_value,
        linkedin_normalized_value, true, observed_at_value, observed_at_value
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
      photo_url, evidence_scope, profile_json, content_checksum, observed_at
    ) values (
      person_id_value, connection_id_value, external_profile_id_value,
      profile_schema_version_value,
      first_name_value, last_name_value, full_name_value, headline_value,
      company_name_value, title_value, null, photo_url_value, 'search',
      profile_json_value, checksum_value, observed_at_value
    )
    on conflict (provider_connection_id, external_profile_id, content_checksum)
    do nothing;

    select snapshot_row.id into snapshot_id_value
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.provider_connection_id = connection_id_value
      and snapshot_row.external_profile_id = external_profile_id_value
      and snapshot_row.content_checksum = checksum_value;

    update app.people as person_row
    set first_name = coalesce(first_name_value, person_row.first_name),
      last_name = coalesce(last_name_value, person_row.last_name),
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
    run_duplicate_delta;
end
$function$;

comment on function private.persist_sourcing_run_chunk(uuid, uuid, jsonb) is
  'Worker-only, at most one hundred already-normalized and already-scored rows per call. Idempotent per (sourcing_run_id, provider_rank). S2 (PRO-301): a person already recorded on an earlier page of this run is skipped and counted in run_duplicate_count rather than raising the run''s own (sourcing_run_id, person_id) uniqueness. S6 (PRO-305): a non-hidden survivor of a version with any judgement criterion is written awaiting_judgement, staging its code evidence, instead of opening a Candidacy immediately.';


-- ---------------------------------------------------------------------------
-- 7. persist_sourcing_rescore_chunk: same 5-arg signature. A non-hidden row
--    on a version with any judgement criterion is written awaiting_judgement
--    through admit_checklist_survivor's lineage-aware deferral -- a genuine
--    duplicate or suppressed row still gets its code-only evaluation
--    immediately, as before. Everything else (the redacted-snapshot carry,
--    match rank assignment, hidden-band carry) is byte-identical to the S5a
--    (PRO-303) body.
-- ---------------------------------------------------------------------------

create or replace function private.persist_sourcing_rescore_chunk(
  p_job_id uuid,
  p_claim_token uuid,
  p_batch_index integer,
  p_rows jsonb,
  p_requirement_pass_counts jsonb
)
returns table (
  outcome text,
  persisted_count integer,
  not_rechecked_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  batch_record app.sourcing_rescore_batches%rowtype;
  row_value jsonb;
  parent_result_id_value uuid;
  parent_row app.sourcing_run_results%rowtype;
  redacted_value boolean;
  band_value text;
  match_score_value numeric(8, 4);
  signal_scores_value jsonb;
  checklist_evidence_value jsonb;
  new_result_id uuid;
  running_match_rank integer;
  lineage_root_value uuid;
  candidacy_id_value uuid;
  eligibility_value text;
  exclusion_reason_value text;
  disposition_value text;
  new_checklist_evaluation_id uuid;
  judgement_criteria_exist boolean;
  persisted_delta integer := 0;
  not_rechecked_delta integer := 0;
begin
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array'
    or pg_catalog.jsonb_array_length(p_rows) = 0
    or pg_catalog.jsonb_array_length(p_rows) > 100
    or p_requirement_pass_counts is null
    or pg_catalog.jsonb_typeof(p_requirement_pass_counts) <> 'array'
  then
    raise exception using errcode = '22023',
      message = 'Sourcing rescore chunk must carry between one and one hundred rows and its own requirement pass counts.';
  end if;

  job_record := private.rescore_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    return query select 'stale'::text, null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status then
    return query select 'stale'::text, null::integer, null::integer;
    return;
  end if;

  select batch_row.* into batch_record
  from app.sourcing_rescore_batches as batch_row
  where batch_row.sourcing_run_id = run_record.id
    and batch_row.batch_index = p_batch_index
  for update;

  if batch_record.id is null then
    return query select 'stale'::text, null::integer, null::integer;
    return;
  end if;

  if batch_record.status = 'persisted' then
    return query select 'replayed'::text, batch_record.row_count,
      batch_record.not_rechecked_count;
    return;
  end if;

  update app.job_runs as job_row
  set heartbeat_at = pg_catalog.transaction_timestamp(),
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
  where job_row.id = job_record.id;

  lineage_root_value := coalesce(run_record.lineage_root_run_id, run_record.id);

  select coalesce(pg_catalog.max(result_row.match_rank), 2000000)
  into running_match_rank
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id;

  select exists (
    select 1 from private.sourcing_version_judgement_criteria(run_record.strategy_version_id)
  ) into judgement_criteria_exist;

  for row_value in select value from pg_catalog.jsonb_array_elements(p_rows)
  loop
    parent_result_id_value := (row_value ->> 'sourcingRunResultId')::uuid;

    if exists (
      select 1 from app.sourcing_run_results as existing
      where existing.sourcing_run_id = run_record.id
        and existing.carried_from_result_id = parent_result_id_value
    ) then
      continue;
    end if;

    select parent.* into parent_row
    from app.sourcing_run_results as parent
    where parent.id = parent_result_id_value
      and parent.sourcing_run_id = run_record.parent_run_id;

    if parent_row.id is null then
      raise exception using errcode = '22023',
        message = 'Sourcing rescore chunk row does not belong to this run''s parent.';
    end if;

    -- The door re-derives redaction from the snapshot itself rather than
    -- trusting the worker's claim.
    select snapshot_row.profile_redacted_at is not null into redacted_value
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.id = parent_row.profile_snapshot_id
      and snapshot_row.person_id = parent_row.person_id;

    if redacted_value then
      -- Snapshot redacted: carry as filtered, not re-checked. Only a Hidden
      -- row can have a redacted snapshot.
      new_result_id := pg_catalog.gen_random_uuid();
      insert into app.sourcing_run_results (
        id, sourcing_run_id, role_id, strategy_version_id, person_id,
        candidacy_id, profile_snapshot_id, provider_rank, match_rank,
        match_score, signal_scores_json, band, is_net_new,
        eligibility, exclusion_reason, review_disposition, created_at,
        carried_from_result_id
      ) values (
        new_result_id, run_record.id, run_record.role_id,
        run_record.strategy_version_id, parent_row.person_id,
        null, parent_row.profile_snapshot_id, parent_row.provider_rank,
        null, null, parent_row.signal_scores_json, 'hidden', false,
        'filtered', 'checklist_hidden', 'not_reviewable',
        pg_catalog.transaction_timestamp(), parent_result_id_value
      );
      persisted_delta := persisted_delta + 1;
      not_rechecked_delta := not_rechecked_delta + 1;
      continue;
    end if;

    band_value := row_value ->> 'band';
    match_score_value := (row_value ->> 'matchScore')::numeric(8, 4);
    signal_scores_value := row_value -> 'signalScores';
    checklist_evidence_value := case
      when (row_value -> 'checklistEvidence') = 'null'::jsonb then null
      else row_value -> 'checklistEvidence'
    end;

    if band_value is null or band_value not in ('match', 'near_miss', 'hidden')
      or signal_scores_value is null
      or checklist_evidence_value is null
      or pg_catalog.jsonb_typeof(checklist_evidence_value) <> 'object'
    then
      -- A null matchScore is legitimate: a checklist version with
      -- requirements but no ranking criteria bands rows without a score, and
      -- candidate_evaluations_kind_check allows a null checklist score.
      raise exception using errcode = '22023',
        message = 'Sourcing rescore chunk row is missing a required field.';
    end if;

    if band_value = 'hidden' then
      -- New band Hidden. The Candidacy and its decision stay exactly as
      -- they are; only this run's own row is written.
      new_result_id := pg_catalog.gen_random_uuid();
      insert into app.sourcing_run_results (
        id, sourcing_run_id, role_id, strategy_version_id, person_id,
        candidacy_id, profile_snapshot_id, provider_rank, match_rank,
        match_score, signal_scores_json, band, is_net_new,
        eligibility, exclusion_reason, review_disposition, created_at,
        carried_from_result_id
      ) values (
        new_result_id, run_record.id, run_record.role_id,
        run_record.strategy_version_id, parent_row.person_id,
        null, parent_row.profile_snapshot_id, parent_row.provider_rank,
        null, match_score_value, signal_scores_value, 'hidden', false,
        'filtered', 'checklist_hidden', 'not_reviewable',
        pg_catalog.transaction_timestamp(), parent_result_id_value
      );
      persisted_delta := persisted_delta + 1;
      continue;
    end if;

    running_match_rank := running_match_rank + 1;
    new_result_id := pg_catalog.gen_random_uuid();

    select admitted.eligibility, admitted.exclusion_reason,
      admitted.review_disposition, admitted.candidacy_id
    into eligibility_value, exclusion_reason_value, disposition_value,
      candidacy_id_value
    from private.admit_checklist_survivor(
      run_record.role_id, parent_row.person_id, new_result_id, run_record.id,
      run_record.correlation_id, pg_catalog.transaction_timestamp(),
      lineage_root_value, parent_row.candidacy_id, parent_row.review_disposition,
      judgement_criteria_exist
    ) as admitted;

    insert into app.sourcing_run_results (
      id, sourcing_run_id, role_id, strategy_version_id, person_id,
      candidacy_id, profile_snapshot_id, provider_rank, match_rank,
      match_score, signal_scores_json, band, is_net_new, eligibility,
      exclusion_reason, review_disposition, created_at, carried_from_result_id,
      code_checklist_evidence_json
    ) values (
      new_result_id, run_record.id, run_record.role_id,
      run_record.strategy_version_id, parent_row.person_id,
      candidacy_id_value, parent_row.profile_snapshot_id,
      parent_row.provider_rank, running_match_rank, match_score_value,
      signal_scores_value, band_value, false, eligibility_value,
      exclusion_reason_value, disposition_value,
      pg_catalog.transaction_timestamp(), parent_result_id_value,
      case when eligibility_value = 'awaiting_judgement'
        then checklist_evidence_value else null end
    );

    -- S6 (PRO-305): an awaiting row is not scored yet, so it gets no
    -- evaluation here -- settle_sourcing_judgement_batch writes one once the
    -- judge worker resolves it. A duplicate, suppressed or immediately
    -- eligible row keeps the S5a (PRO-303) unconditional write below.
    if eligibility_value <> 'awaiting_judgement' then
      new_checklist_evaluation_id := pg_catalog.gen_random_uuid();
      insert into app.candidate_evaluations (
        id, sourcing_run_result_id, role_id, person_id, candidacy_id,
        strategy_version_id, profile_snapshot_id, ai_run_id, score, tier,
        ranking_reason, thresholds_version, evaluation_kind,
        checklist_evidence_json
      ) values (
        new_checklist_evaluation_id, new_result_id, run_record.role_id,
        parent_row.person_id, candidacy_id_value, run_record.strategy_version_id,
        parent_row.profile_snapshot_id, null, match_score_value,
        case band_value when 'match' then 1 else 2 end,
        case band_value when 'match' then 'checklist_match' else 'checklist_near_miss' end,
        1, 'checklist', checklist_evidence_value
      );

      if candidacy_id_value is not null then
        update app.candidacies as cand
        set current_tier = case band_value when 'match' then 1 else 2 end,
          current_score = match_score_value,
          current_ranking_reason =
            case band_value when 'match' then 'checklist_match' else 'checklist_near_miss' end,
          latest_evaluation_id = new_checklist_evaluation_id,
          lock_version = cand.lock_version + 1,
          updated_at = pg_catalog.transaction_timestamp()
        where cand.id = candidacy_id_value
          and cand.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
          and (
            cand.current_profile_snapshot_id is null
            or cand.current_profile_snapshot_id = parent_row.profile_snapshot_id
          )
          and not exists (
            select 1 from app.candidate_evaluations prior
            join app.sourcing_run_results prior_result
              on prior_result.id = prior.sourcing_run_result_id
            join app.sourcing_runs prior_run on prior_run.id = prior_result.sourcing_run_id
            where prior.id = cand.latest_evaluation_id
              and prior_run.run_number > run_record.run_number
          );
      end if;
    end if;

    persisted_delta := persisted_delta + 1;
  end loop;

  update app.sourcing_rescore_batches
  set status = 'persisted',
    row_count = persisted_delta,
    not_rechecked_count = not_rechecked_delta,
    requirement_pass_counts_json = p_requirement_pass_counts,
    settled_at = pg_catalog.transaction_timestamp()
  where id = batch_record.id;

  return query select 'persisted'::text, persisted_delta, not_rechecked_delta;
end
$function$;

comment on function private.persist_sourcing_rescore_chunk(uuid, uuid, integer, jsonb, jsonb) is
  'S5a (PRO-303). Worker-only, at most one hundred rows per batch. Idempotent per (sourcing_run_id, carried_from_result_id). S6 (PRO-305): a non-hidden survivor of a version with any judgement criterion is written awaiting_judgement, staging its code evidence, instead of writing its checklist evaluation immediately; a duplicate or suppressed row is unaffected.';


-- ---------------------------------------------------------------------------
-- 8. complete_sourcing_run_unchecked (6-arg, paged completion): if any row
--    is now awaiting_judgement, transitions to evaluating and appends one
--    evaluate-sourcing-run-v1 job and outbox row, exactly like the 5-arg
--    door -- the band-aware re-rank moves to finalize_sourcing_run_evaluation_unchecked's
--    checklist branch in that case. Otherwise this is byte-identical to the
--    S5a (PRO-303) body, now calling the extracted rank_checklist_run_results.
-- ---------------------------------------------------------------------------

create or replace function private.complete_sourcing_run_unchecked(
  p_job_id uuid,
  p_claim_token uuid,
  p_returned_count integer,
  p_quarantined_count integer,
  p_credits_used_milli bigint,
  p_stop_reason text
)
returns table (
  outcome text,
  run_id uuid,
  net_new_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  computed_net_new_count integer;
  has_awaiting_rows boolean;
  role_company_id uuid;
  evaluation_job_id uuid := pg_catalog.gen_random_uuid();
  evaluation_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_stop_reason is null
    or p_stop_reason not in ('target_reached', 'pool_exhausted', 'credit_cap', 'page_cap')
  then
    raise exception using errcode = '22023',
      message = 'Sourcing scan completion requires a valid stop reason.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    select run_row.id, run_row.net_new_count into run_record.id, computed_net_new_count
    from app.sourcing_runs as run_row
    where run_row.job_run_id = job_record.id;
    return query select 'replayed'::text, run_record.id, computed_net_new_count;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::uuid, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status
    or job_record.status <> 'processing'::app.work_status
    or run_record.page_size is null
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  if exists (
    select 1 from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.status in ('claimed', 'dispatched')
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing scan has an unsettled page.';
  end if;

  -- S5a (PRO-303): a carried row's disposition follows its parent's current
  -- one, so a decision made on the parent while this child scanned is kept.
  if run_record.parent_run_id is not null then
    update app.sourcing_run_results as child_row
    set review_disposition = parent_row.review_disposition
    from app.sourcing_run_results as parent_row
    where child_row.sourcing_run_id = run_record.id
      and child_row.carried_from_result_id = parent_row.id
      and child_row.review_disposition is distinct from parent_row.review_disposition;

    -- Advance the Candidacy projection for a carried checklist evaluation,
    -- the same newer-run_number-wins rule persist_sourcing_run_chunk uses
    -- for a freshly opened one, moved here because carrying happens at
    -- request time, before this run has a run_number relationship worth
    -- comparing against.
    update app.candidacies as cand
    set current_tier = evaluation_row.tier,
      current_score = evaluation_row.score,
      current_ranking_reason = evaluation_row.ranking_reason,
      latest_evaluation_id = evaluation_row.id,
      lock_version = cand.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    from app.sourcing_run_results as child_row
    join app.candidate_evaluations as evaluation_row
      on evaluation_row.sourcing_run_result_id = child_row.id
      and evaluation_row.evaluation_kind = 'checklist'
    where child_row.sourcing_run_id = run_record.id
      and child_row.carried_from_result_id is not null
      and child_row.candidacy_id = cand.id
      and cand.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
      and (
        cand.current_profile_snapshot_id is null
        or cand.current_profile_snapshot_id = child_row.profile_snapshot_id
      )
      and not exists (
        select 1 from app.candidate_evaluations prior
        join app.sourcing_run_results prior_result
          on prior_result.id = prior.sourcing_run_result_id
        join app.sourcing_runs prior_run on prior_run.id = prior_result.sourcing_run_id
        where prior.id = cand.latest_evaluation_id
          and prior_run.run_number > run_record.run_number
      );
  end if;

  select pg_catalog.count(*)::integer into computed_net_new_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id
    and result_row.is_net_new;

  select exists (
    select 1 from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = run_record.id
      and result_row.eligibility = 'awaiting_judgement'
  ) into has_awaiting_rows;

  if has_awaiting_rows then
    select role_row.company_id into role_company_id
    from app.roles as role_row
    where role_row.id = run_record.role_id;

    update app.sourcing_runs as run_row
    set status = 'evaluating'::app.run_status,
      returned_count = coalesce(run_row.scanned_count, 0),
      net_new_count = computed_net_new_count,
      qualified_count = 0,
      stop_reason = p_stop_reason
    where run_row.id = run_record.id;

    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id
    ) values (
      evaluation_job_id, 'evaluate-sourcing-run-v1', 'bulk', 'sourcing_run',
      run_record.id, 'pending'::app.work_status, 1, run_record.id::text,
      pg_catalog.jsonb_build_object(
        'sourcingRunId', run_record.id, 'roleId', run_record.role_id,
        'companyId', role_company_id
      ),
      run_record.correlation_id
    )
    on conflict (job_type, idempotency_key, attempt_number) do nothing;

    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      evaluation_outbox_id, 'sourcing_run', run_record.id,
      'provena/sourcing-run.evaluation.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', run_record.correlation_id,
        'causationId', null,
        'outboxEventId', evaluation_outbox_id,
        'companyId', role_company_id,
        'roleId', run_record.role_id,
        'candidacyId', null,
        'recordId', evaluation_job_id
      ),
      1,
      'sourcing-run.evaluation.requested.v1:' || evaluation_job_id::text,
      run_record.correlation_id
    )
    on conflict (idempotency_key) do nothing;

    update app.job_runs as job_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null,
      claim_token = null,
      lease_expires_at = null,
      output_summary_json = pg_catalog.jsonb_build_object(
        'returnedCount', coalesce(run_record.scanned_count, 0),
        'quarantinedCount', p_quarantined_count,
        'netNewCount', computed_net_new_count,
        'stopReason', p_stop_reason
      )
    where job_row.id = job_record.id;

    return query select 'evaluating'::text, run_record.id, computed_net_new_count;
    return;
  end if;

  -- Run-wide re-rank over every non-hidden row, in the same order the
  -- results reader shows (match before near-miss, displayed score desc
  -- nulls last, provider_rank asc). Carried rows share this run's
  -- sourcing_run_id, so this covers them too.
  perform private.rank_checklist_run_results(run_record.id);

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = null,
    lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'returnedCount', coalesce(run_record.scanned_count, 0),
      'quarantinedCount', p_quarantined_count,
      'netNewCount', computed_net_new_count,
      'stopReason', p_stop_reason
    )
  where job_row.id = job_record.id;

  update app.sourcing_runs as run_row
  set status = 'completed'::app.run_status,
    completed_at = pg_catalog.transaction_timestamp(),
    returned_count = coalesce(run_row.scanned_count, 0),
    net_new_count = computed_net_new_count,
    qualified_count = 0,
    stop_reason = p_stop_reason
  where run_row.id = run_record.id;

  return query select 'completed'::text, run_record.id, computed_net_new_count;
end
$function$;

comment on function private.complete_sourcing_run_unchecked(uuid, uuid, integer, integer, bigint, text) is
  'S5a (PRO-303). Worker-only, the paged (checklist scan) completion, refusing while any page is unsettled. S6 (PRO-305): any awaiting_judgement row moves the run to evaluating instead of completing outright, appending the evaluation job/outbox row exactly like the 5-arg door.';


-- ---------------------------------------------------------------------------
-- 9. complete_sourcing_rescore: same 2-arg signature. If any row is now
--    awaiting_judgement (a tuning rescore of a judgement-bearing version),
--    transitions to evaluating and appends one evaluate-sourcing-run-v1 job
--    and outbox row instead of completing outright -- credits_used_milli
--    stays zero either way, since a rescore never calls the search
--    provider. Otherwise byte-identical to the S5a (PRO-303) body, now
--    calling the extracted rank_checklist_run_results.
-- ---------------------------------------------------------------------------

create or replace function private.complete_sourcing_rescore(p_job_id uuid, p_claim_token uuid)
returns table (
  outcome text,
  run_id uuid,
  match_count integer,
  near_miss_count integer,
  hidden_count integer,
  not_rechecked_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  computed_match_count integer;
  computed_near_miss_count integer;
  computed_hidden_count integer;
  computed_scanned_count integer;
  computed_not_rechecked integer;
  has_awaiting_rows boolean;
  role_company_id uuid;
  evaluation_job_id uuid := pg_catalog.gen_random_uuid();
  evaluation_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  job_record := private.rescore_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    select job_row.* into job_record from app.job_runs as job_row where job_row.id = p_job_id;
    if job_record.status = 'succeeded'::app.work_status then
      select run_row.id, run_row.match_count, run_row.near_miss_count,
        run_row.hidden_count
      into run_record.id, computed_match_count, computed_near_miss_count,
        computed_hidden_count
      from app.sourcing_runs as run_row
      where run_row.job_run_id = job_record.id;
      select coalesce(pg_catalog.sum(batch_row.not_rechecked_count), 0)::integer
      into computed_not_rechecked
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_record.id and batch_row.status = 'persisted';
      return query select 'replayed'::text, run_record.id, computed_match_count,
        computed_near_miss_count, computed_hidden_count, computed_not_rechecked;
      return;
    end if;
    return query select 'stale'::text, null::uuid, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status then
    return query select 'stale'::text, null::uuid, null::integer, null::integer,
      null::integer, null::integer;
    return;
  end if;

  if exists (
    select 1 from app.sourcing_rescore_batches as batch_row
    where batch_row.sourcing_run_id = run_record.id and batch_row.status = 'claimed'
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing rescore has an unsettled batch.';
  end if;

  select
    pg_catalog.count(*) filter (where result_row.band = 'match')::integer,
    pg_catalog.count(*) filter (where result_row.band = 'near_miss')::integer,
    pg_catalog.count(*) filter (where result_row.band = 'hidden')::integer,
    pg_catalog.count(*)::integer
  into computed_match_count, computed_near_miss_count, computed_hidden_count,
    computed_scanned_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id;

  select coalesce(pg_catalog.sum(batch_row.not_rechecked_count), 0)::integer
  into computed_not_rechecked
  from app.sourcing_rescore_batches as batch_row
  where batch_row.sourcing_run_id = run_record.id and batch_row.status = 'persisted';

  select exists (
    select 1 from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = run_record.id
      and result_row.eligibility = 'awaiting_judgement'
  ) into has_awaiting_rows;

  if has_awaiting_rows then
    select role_row.company_id into role_company_id
    from app.roles as role_row
    where role_row.id = run_record.role_id;

    update app.job_runs as job_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null, claim_token = null, lease_expires_at = null,
      output_summary_json = pg_catalog.jsonb_build_object(
        'matchCount', computed_match_count, 'nearMissCount', computed_near_miss_count,
        'hiddenCount', computed_hidden_count, 'notRecheckedCount', computed_not_rechecked
      )
    where job_row.id = job_record.id;

    update app.sourcing_runs as run_row
    set status = 'evaluating'::app.run_status,
      scanned_count = computed_scanned_count,
      match_count = computed_match_count,
      near_miss_count = computed_near_miss_count,
      hidden_count = computed_hidden_count,
      returned_count = computed_scanned_count,
      net_new_count = 0,
      qualified_count = 0,
      credits_used_milli = 0
    where run_row.id = run_record.id;

    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id
    ) values (
      evaluation_job_id, 'evaluate-sourcing-run-v1', 'bulk', 'sourcing_run',
      run_record.id, 'pending'::app.work_status, 1, run_record.id::text,
      pg_catalog.jsonb_build_object(
        'sourcingRunId', run_record.id, 'roleId', run_record.role_id,
        'companyId', role_company_id
      ),
      run_record.correlation_id
    )
    on conflict (job_type, idempotency_key, attempt_number) do nothing;

    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      evaluation_outbox_id, 'sourcing_run', run_record.id,
      'provena/sourcing-run.evaluation.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', run_record.correlation_id,
        'causationId', null,
        'outboxEventId', evaluation_outbox_id,
        'companyId', role_company_id,
        'roleId', run_record.role_id,
        'candidacyId', null,
        'recordId', evaluation_job_id
      ),
      1,
      'sourcing-run.evaluation.requested.v1:' || evaluation_job_id::text,
      run_record.correlation_id
    )
    on conflict (idempotency_key) do nothing;

    return query select 'evaluating'::text, run_record.id, computed_match_count,
      computed_near_miss_count, computed_hidden_count, computed_not_rechecked;
    return;
  end if;

  -- The same run-wide re-rank complete_sourcing_run_unchecked uses, over
  -- every non-hidden row (every row this run wrote is its own).
  perform private.rank_checklist_run_results(run_record.id);

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null, claim_token = null, lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'matchCount', computed_match_count, 'nearMissCount', computed_near_miss_count,
      'hiddenCount', computed_hidden_count, 'notRecheckedCount', computed_not_rechecked
    )
  where job_row.id = job_record.id;

  update app.sourcing_runs as run_row
  set status = 'completed'::app.run_status,
    completed_at = pg_catalog.transaction_timestamp(),
    scanned_count = computed_scanned_count,
    match_count = computed_match_count,
    near_miss_count = computed_near_miss_count,
    hidden_count = computed_hidden_count,
    returned_count = computed_scanned_count,
    net_new_count = 0,
    qualified_count = 0,
    credits_used_milli = 0
  where run_row.id = run_record.id;

  return query select 'completed'::text, run_record.id, computed_match_count,
    computed_near_miss_count, computed_hidden_count, computed_not_rechecked;
end
$function$;

comment on function private.complete_sourcing_rescore(uuid, uuid) is
  'S5a (PRO-303). Worker-only. Refuses while any batch is claimed, derives scanned/match/near-miss/hidden and not-rechecked counts from this run''s own rows, re-ranks it exactly as complete_sourcing_run_unchecked does, sets credits_used_milli to zero and marks the run completed -- reviewable immediately even though its pinned version is unapproved (owner decision 3). S6 (PRO-305): any awaiting_judgement row moves the run to evaluating instead, appending the evaluation job/outbox row.';


-- ---------------------------------------------------------------------------
-- 10. begin_sourcing_run_evaluation_unchecked: same 1-arg signature.
--     Materializes app.strategy_criteria for both criterion kinds through
--     the new shared helper -- a legacy version's ranking-only judgement
--     criteria still materialize byte-identically, since the helper's
--     requirements branch yields nothing for a version with no
--     `requirements` array. A checklist run's cohorts are its awaiting
--     rows; a legacy run's stay its eligible rows.
-- ---------------------------------------------------------------------------

create or replace function private.begin_sourcing_run_evaluation_unchecked(p_job_id uuid)
returns table (outcome text, run_id uuid, batch_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  cohort_count integer;
  is_checklist boolean;
begin
  select j.* into job_record from app.job_runs j
    where j.id = p_job_id and j.job_type = 'evaluate-sourcing-run-v1'
      and j.subject_type = 'sourcing_run' for update;
  if job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::integer; return;
  end if;
  if job_record.status in ('succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status) then
    return query select 'already_settled'::text, job_record.subject_id, null::integer;
    return;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id = job_record.subject_id for update;
  if run_record.id is null or run_record.status <> 'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type = 'evaluate-sourcing-run-v1'
        and successor.subject_id = job_record.subject_id
        and successor.attempt_number > job_record.attempt_number) then
    return query select 'stale'::text, job_record.subject_id, null::integer; return;
  end if;

  select sv.* into version_record from app.strategy_versions sv
    where sv.id = run_record.strategy_version_id;
  is_checklist := coalesce(version_record.filters_json ->> 'kind' = 'checklist', false);

  -- S6 (PRO-305): materializes both a checklist requirement's judgement
  -- rule (role "requirement") and a ranking judgement preference (role
  -- "preference", the F13 shape this insert already wrote) through the one
  -- shared helper.
  insert into app.strategy_criteria (
    strategy_version_id, criterion_key, label, description, effect,
    weight_label, weight, ordinal
  )
  select run_record.strategy_version_id, criterion.criterion_key,
    criterion.text_value, criterion.text_value,
    case criterion.role when 'requirement' then 'hard_exclude' else 'positive' end,
    criterion.weight_label, criterion.weight, criterion.ordinal
  from private.sourcing_version_judgement_criteria(run_record.strategy_version_id) criterion
  on conflict (strategy_version_id, criterion_key) do nothing;

  if job_record.input_json ->> 'promptVersionId' is null then
    select p.* into prompt_record from app.ai_prompt_versions p
      where p.capability = 'sourcing_profile_judgement'
        and p.activated_at is not null and p.retired_at is null
      order by p.version_number desc limit 1;
    if prompt_record.id is not null then
      update app.job_runs j set input_json = j.input_json ||
        pg_catalog.jsonb_build_object('promptVersionId', prompt_record.id,
          'model', prompt_record.model_default)
      where j.id = p_job_id;
    end if;
  end if;

  insert into app.sourcing_judgement_batches (
    evaluation_job_id, batch_index, run_id, original_result_ids
  )
  select p_job_id, cohort.batch_index, run_record.id,
    pg_catalog.array_agg(cohort.id order by cohort.provider_rank, cohort.id)
  from (
    select rr.id, rr.provider_rank,
      ((pg_catalog.row_number() over (order by rr.provider_rank, rr.id) - 1) / 25)::integer
        as batch_index
    from app.sourcing_run_results rr
    where rr.sourcing_run_id = run_record.id
      and rr.eligibility = case when is_checklist then 'awaiting_judgement' else 'eligible' end
  ) cohort
  group by cohort.batch_index
  on conflict (evaluation_job_id, batch_index) do nothing;
  select pg_catalog.count(*)::integer into cohort_count
    from app.sourcing_judgement_batches b where b.evaluation_job_id = p_job_id;
  update app.job_runs j set status = 'processing'::app.work_status,
    started_at = coalesce(j.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    execution_attempt_count = j.execution_attempt_count + 1
  where j.id = p_job_id;
  return query select 'claimed'::text, run_record.id, cohort_count;
end
$function$;

comment on function private.begin_sourcing_run_evaluation_unchecked(uuid) is
  'F13 (PRO-263). Materializes the strategy criteria and claims the pending batches for this evaluation job. S6 (PRO-305): materializes both requirement and preference judgement criteria through private.sourcing_version_judgement_criteria, and cohorts a checklist run''s awaiting_judgement rows rather than its eligible ones.';


-- ---------------------------------------------------------------------------
-- 11. begin_sourcing_judgement_batch: DROP then CREATE, because the return
--     shape widens with reasoning_effort, run_kind and each row's
--     codeChecklistEvidence/provisionalBand/provisionalMatchScore, and each
--     criterion's role/requirementId. A checklist run's "missing" (not yet
--     resolved) rows are its own still-awaiting_judgement ones rather than
--     rows lacking an evaluation, because a settled duplicate or suppressed
--     checklist row never gets one (see settle_sourcing_judgement_batch
--     below) and would otherwise read as permanently missing.
-- ---------------------------------------------------------------------------

drop function private.begin_sourcing_judgement_batch(uuid, integer);

create function private.begin_sourcing_judgement_batch(p_job_id uuid, p_batch_index integer)
returns table (
  outcome text,
  ai_run_id uuid,
  claim_token uuid,
  attempt_number integer,
  prompt_template text,
  output_schema_json jsonb,
  model text,
  reasoning_effort text,
  run_kind text,
  criteria_json jsonb,
  rows_json jsonb
)
language plpgsql
security definer
set search_path = ''
as $function$
declare job_record app.job_runs%rowtype; run_record app.sourcing_runs%rowtype;
  company_record app.companies%rowtype; role_record app.roles%rowtype;
  version_record app.strategy_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  batch_record app.sourcing_judgement_batches%rowtype;
  rows_agg jsonb; criteria_agg jsonb; new_ai_run_id uuid;
  new_token uuid; now_value timestamptz; original_count integer;
  missing_count integer; is_checklist boolean; run_kind_value text;
begin
  if p_batch_index is null or p_batch_index<0 then
    raise exception using errcode='22023',message='invalid_sourcing_batch_index';
  end if;
  select sr.* into run_record from app.job_runs j join app.sourcing_runs sr
    on sr.id=j.subject_id where j.id=p_job_id
      and j.job_type='evaluate-sourcing-run-v1';
  if run_record.id is null then
    return query select 'stale'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;
  select c.* into company_record from app.companies c join app.roles r
    on r.company_id=c.id where r.id=run_record.role_id for share of c;
  select r.* into role_record from app.roles r where r.id=run_record.role_id
    and r.company_id=company_record.id for share;
  select j.* into job_record from app.job_runs j where j.id=p_job_id for update;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=job_record.subject_id for update;
  if company_record.status is distinct from 'active'::app.company_status
    or role_record.status is distinct from 'active'::app.role_status then
    return query select 'role_inactive'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;
  if job_record.status<>'processing'::app.work_status
    or run_record.status<>'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type='evaluate-sourcing-run-v1'
        and successor.subject_id=run_record.id
        and successor.attempt_number>job_record.attempt_number) then
    return query select 'stale'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;
  select b.* into batch_record from app.sourcing_judgement_batches b
    where b.evaluation_job_id=p_job_id and b.batch_index=p_batch_index for update;
  if batch_record.evaluation_job_id is null then
    return query select 'stale'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;

  select sv.* into version_record from app.strategy_versions sv
    where sv.id = run_record.strategy_version_id;
  is_checklist := coalesce(version_record.filters_json ->> 'kind' = 'checklist', false);
  run_kind_value := case when is_checklist then 'checklist' else 'legacy' end;

  now_value:=pg_catalog.clock_timestamp();
  select pg_catalog.cardinality(batch_record.original_result_ids) into original_count;
  select pg_catalog.count(*)::integer into missing_count
  from pg_catalog.unnest(batch_record.original_result_ids) original(id)
  join app.sourcing_run_results rr on rr.id = original.id
  where (is_checklist and rr.eligibility = 'awaiting_judgement')
    or (not is_checklist and not exists (select 1 from app.candidate_evaluations ce
      where ce.sourcing_run_result_id=original.id
        and ce.strategy_version_id=run_record.strategy_version_id));
  if missing_count=0 then
    if batch_record.status='processing' then
      update app.ai_runs ai set status='failed'::app.work_status,
        error_code='sourcing_profile_judgement_output_invalid',
        output_json=pg_catalog.jsonb_build_object('reason','attempt_expired'),
        output_schema_version=1,completed_at=now_value
      where ai.id=batch_record.current_ai_run_id
        and ai.status='processing'::app.work_status;
    end if;
    update app.sourcing_judgement_batches b set status='settled',
      current_ai_run_id=null,claim_token=null,lease_expires_at=null,
      updated_at=now_value where b.evaluation_job_id=p_job_id
        and b.batch_index=p_batch_index;
    return query select 'already_scored'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;
  if batch_record.status='processing'
    and batch_record.lease_expires_at>now_value then
    return query select 'busy'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;
  if batch_record.status='processing' then
    update app.ai_runs ai set status='failed'::app.work_status,
      error_code='sourcing_profile_judgement_output_invalid',
      output_json=pg_catalog.jsonb_build_object('reason','attempt_expired',
        'attemptNumber',batch_record.attempt_count,'expectedCount',missing_count),
      output_schema_version=1,completed_at=now_value
    where ai.id=batch_record.current_ai_run_id
      and ai.status='processing'::app.work_status;
    update app.sourcing_judgement_batches b set status='pending',
      current_ai_run_id=null,claim_token=null,lease_expires_at=null,
      updated_at=now_value where b.evaluation_job_id=p_job_id
        and b.batch_index=p_batch_index;
  end if;
  if batch_record.status='exhausted' or batch_record.attempt_count>=3 then
    update app.sourcing_judgement_batches b set status='exhausted',
      updated_at=now_value where b.evaluation_job_id=p_job_id
        and b.batch_index=p_batch_index;
    return query select 'retry_exhausted'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;
  select p.* into prompt_record from app.ai_prompt_versions p
    where p.id=(job_record.input_json->>'promptVersionId')::uuid
      and p.capability='sourcing_profile_judgement';
  if prompt_record.id is null or prompt_record.model_default
      is distinct from job_record.input_json->>'model' then
    return query select 'prompt_unavailable'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'strategyCriterionId', sc.id, 'text', sc.description,
      'weight', sc.weight_label, 'role', criterion.role,
      'requirementId', criterion.requirement_id
    ) order by sc.ordinal), '[]'::jsonb)
    into criteria_agg
  from app.strategy_criteria sc
  join private.sourcing_version_judgement_criteria(run_record.strategy_version_id) criterion
    on criterion.criterion_key = sc.criterion_key
  where sc.strategy_version_id = run_record.strategy_version_id
    and (sc.criterion_key like 'judgement|%' or sc.criterion_key like 'requirement|%');
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'resultId',rr.id,'profileSnapshotId',rr.profile_snapshot_id,
      'contentChecksum',ps.content_checksum,'profileJson',ps.profile_json,
      'signalScoresJson',rr.signal_scores_json,
      'codeChecklistEvidence',rr.code_checklist_evidence_json,
      'provisionalBand',rr.band,'provisionalMatchScore',rr.match_score)
      order by original.ordinality),'[]'::jsonb) into rows_agg
  from pg_catalog.unnest(batch_record.original_result_ids)
    with ordinality original(id,ordinality)
  join app.sourcing_run_results rr on rr.id=original.id
    and rr.sourcing_run_id=run_record.id
    and rr.eligibility = case when is_checklist then 'awaiting_judgement' else 'eligible' end
    and rr.strategy_version_id=run_record.strategy_version_id
  join app.person_profile_snapshots ps on ps.id=rr.profile_snapshot_id
    and ps.person_id=rr.person_id
  where is_checklist or not exists (select 1 from app.candidate_evaluations ce
    where ce.sourcing_run_result_id=rr.id);
  if pg_catalog.jsonb_array_length(rows_agg)<>missing_count then
    return query select 'stale'::text,null::uuid,null::uuid,null::integer,
      null::text,null::jsonb,null::text,null::text,null::text,null::jsonb,null::jsonb; return;
  end if;
  new_ai_run_id:=pg_catalog.gen_random_uuid();
  new_token:=pg_catalog.gen_random_uuid();
  insert into app.ai_runs(id,capability,prompt_version_id,provider,model,status,
    idempotency_key,input_manifest_json,started_at)
  values(new_ai_run_id,'sourcing_profile_judgement',prompt_record.id,
    prompt_record.provider,prompt_record.model_default,'processing'::app.work_status,
    p_job_id::text||':'||p_batch_index::text||':'||(batch_record.attempt_count+1)::text,
    pg_catalog.jsonb_build_object('jobId',p_job_id,'batchIndex',p_batch_index,
      'attemptNumber',batch_record.attempt_count+1,
      'resultIds',(select pg_catalog.jsonb_agg(value->'resultId')
        from pg_catalog.jsonb_array_elements(rows_agg))),now_value);
  insert into app.ai_run_sources(ai_run_id,ordinal,source_type,source_id,
    content_checksum,source_label)
  select new_ai_run_id,(entry.ordinality-1)::integer,'person_profile_snapshot',
    (entry.value->>'profileSnapshotId')::uuid,entry.value->>'contentChecksum',
    entry.value->>'resultId'
  from pg_catalog.jsonb_array_elements(rows_agg)
    with ordinality entry(value,ordinality);
  update app.sourcing_judgement_batches b set status='processing',
    attempt_count=b.attempt_count+1,current_ai_run_id=new_ai_run_id,
    claim_token=new_token,lease_expires_at=now_value+interval '120 seconds',
    updated_at=now_value where b.evaluation_job_id=p_job_id
      and b.batch_index=p_batch_index;
  update app.job_runs j set heartbeat_at=now_value where j.id=p_job_id;
  return query select 'claimed'::text,new_ai_run_id,new_token,
    (batch_record.attempt_count+1)::integer,prompt_record.prompt_template,
    prompt_record.output_schema_json,prompt_record.model_default,
    prompt_record.reasoning_effort,run_kind_value,
    criteria_agg,rows_agg;
end
$function$;

comment on function private.begin_sourcing_judgement_batch(uuid, integer) is
  'F13 (PRO-263). Worker-only, claims one batch attempt for scoring. S6 (PRO-305): also returns reasoning_effort, run_kind and each criterion''s role/requirementId, plus each row''s staged codeChecklistEvidence/provisionalBand/provisionalMatchScore; a checklist run''s "missing" rows are its own still-awaiting_judgement ones.';

revoke all privileges on function private.begin_sourcing_judgement_batch(uuid, integer)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_backup;
grant execute on function private.begin_sourcing_judgement_batch(uuid, integer)
to provena_worker;


-- ---------------------------------------------------------------------------
-- 12. settle_sourcing_judgement_batch: same 11-arg signature. Adds a
--     checklist branch: a Hidden verdict settles filtered directly (no
--     admission check, matching persist's own hidden-row shortcut); a
--     Match/Near-miss verdict re-checks duplicate and suppression fresh
--     through admit_checklist_survivor before admitting, so a settled
--     duplicate or suppressed row writes no evaluation, matching persist's
--     own "resolved, not judged" rule. The legacy branch is byte-identical.
-- ---------------------------------------------------------------------------

create or replace function private.settle_sourcing_judgement_batch(p_job_id uuid, p_batch_index integer, p_ai_run_id uuid, p_claim_token uuid, p_rows jsonb, p_diagnostics jsonb, p_error_code text, p_retryable boolean, p_input_token_count integer, p_output_token_count integer, p_cost_minor bigint)
returns table (outcome text, scored_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare run_record app.sourcing_runs%rowtype; role_record app.roles%rowtype;
  company_record app.companies%rowtype; job_record app.job_runs%rowtype;
  batch_record app.sourcing_judgement_batches%rowtype;
  ai_record app.ai_runs%rowtype; result_record app.sourcing_run_results%rowtype;
  row_value jsonb; assessment_value jsonb; new_evaluation_id uuid;
  criteria_total integer; any_criteria_total integer; expected_count integer;
  scored_delta integer:=0;
  missing_after integer; reason_key text; reason_value jsonb;
  source_record app.ai_run_sources%rowtype; now_value timestamptz;
  settlement_hash text; version_record app.strategy_versions%rowtype;
  is_checklist boolean; eligibility_value text; exclusion_reason_value text;
  review_disposition_value text; candidacy_id_value uuid;
  parent_row app.sourcing_run_results%rowtype; band_value text; tier_value smallint;
  score_value numeric(8,4); checklist_evidence_value jsonb;
begin
  if p_batch_index is null or p_batch_index<0 or p_ai_run_id is null
    or p_claim_token is null or p_rows is null
    or pg_catalog.jsonb_typeof(p_rows)<>'array'
    or pg_catalog.jsonb_array_length(p_rows)>25
    or p_diagnostics is null or pg_catalog.jsonb_typeof(p_diagnostics)<>'object'
    or p_retryable is null
    or p_input_token_count is null or p_input_token_count<0
    or p_output_token_count is null or p_output_token_count<0
    or p_cost_minor is null or p_cost_minor<0
    or (p_error_code is not null and p_error_code not in (
      'configuration_unavailable','provider_authentication_failed',
      'provider_credits_exhausted','provider_permission_denied',
      'provider_rate_limited','provider_refused','provider_timeout',
      'provider_unavailable','provider_unknown_failure',
      'sourcing_profile_judgement_output_invalid')) then
    raise exception using errcode='22023',message='invalid_sourcing_batch_settlement';
  end if;
  select sr.* into run_record from app.job_runs j join app.sourcing_runs sr
    on sr.id=j.subject_id where j.id=p_job_id
      and j.job_type='evaluate-sourcing-run-v1';
  if run_record.id is null then
    return query select 'stale'::text,null::integer; return;
  end if;
  select c.* into company_record from app.companies c join app.roles r
    on r.company_id=c.id where r.id=run_record.role_id for share of c;
  select r.* into role_record from app.roles r where r.id=run_record.role_id
    and r.company_id=company_record.id for share;
  select j.* into job_record from app.job_runs j where j.id=p_job_id for update;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=job_record.subject_id for update;
  if company_record.status is distinct from 'active'::app.company_status
    or role_record.status is distinct from 'active'::app.role_status
    or job_record.status<>'processing'::app.work_status
    or run_record.status<>'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type='evaluate-sourcing-run-v1'
        and successor.subject_id=run_record.id
        and successor.attempt_number>job_record.attempt_number) then
    return query select 'stale'::text,null::integer; return;
  end if;

  select sv.* into version_record from app.strategy_versions sv
    where sv.id = run_record.strategy_version_id;
  is_checklist := coalesce(version_record.filters_json ->> 'kind' = 'checklist', false);
  now_value:=pg_catalog.clock_timestamp();

  select b.* into batch_record from app.sourcing_judgement_batches b
    where b.evaluation_job_id=p_job_id and b.batch_index=p_batch_index for update;
  select ai.* into ai_record from app.ai_runs ai where ai.id=p_ai_run_id for update;
  settlement_hash:=pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('jobId',p_job_id,'batchIndex',p_batch_index,
      'aiRunId',p_ai_run_id,'claimToken',p_claim_token,'rows',p_rows,
      'diagnostics',p_diagnostics,'errorCode',p_error_code,
      'retryable',p_retryable,'inputTokens',p_input_token_count,
      'outputTokens',p_output_token_count,'costMinor',p_cost_minor)::text,
    'UTF8'),'sha256'),'hex');
  if ai_record.id is not null
    and ai_record.status in ('succeeded'::app.work_status,
      'failed'::app.work_status)
    and ai_record.input_manifest_json->>'jobId'=p_job_id::text
    and (ai_record.input_manifest_json->>'batchIndex')::integer=p_batch_index
    and ai_record.output_json->>'settlementHash'=settlement_hash then
    return query select 'replayed'::text,
      (ai_record.output_json->>'scoredCount')::integer;
    return;
  end if;
  if batch_record.evaluation_job_id is null
    or batch_record.status is distinct from 'processing'
    or batch_record.claim_token is distinct from p_claim_token
    or batch_record.current_ai_run_id is distinct from p_ai_run_id
    or batch_record.lease_expires_at is null
    or batch_record.lease_expires_at<=now_value then
    return query select 'stale'::text,null::integer; return;
  end if;
  if ai_record.id is null
    or ai_record.status is distinct from 'processing'::app.work_status
    or ai_record.capability<>'sourcing_profile_judgement'
    or ai_record.prompt_version_id is distinct from
      (job_record.input_json->>'promptVersionId')::uuid
    or ai_record.model is distinct from job_record.input_json->>'model'
    or ai_record.input_manifest_json->>'jobId' is distinct from p_job_id::text
    or (ai_record.input_manifest_json->>'batchIndex')::integer
      is distinct from p_batch_index
    or (ai_record.input_manifest_json->>'attemptNumber')::integer
      is distinct from batch_record.attempt_count then
    return query select 'stale'::text,null::integer; return;
  end if;
  expected_count:=pg_catalog.jsonb_array_length(
    ai_record.input_manifest_json->'resultIds');
  if expected_count<1 or expected_count>25
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_diagnostics))<>5
    or exists (select 1 from pg_catalog.jsonb_object_keys(p_diagnostics) keys(key)
      where keys.key not in ('expectedCount','validCount','missingCount',
        'invalidCount','reasons'))
    or pg_catalog.jsonb_typeof(p_diagnostics->'expectedCount')<>'number'
    or pg_catalog.jsonb_typeof(p_diagnostics->'validCount')<>'number'
    or pg_catalog.jsonb_typeof(p_diagnostics->'missingCount')<>'number'
    or pg_catalog.jsonb_typeof(p_diagnostics->'invalidCount')<>'number'
    or pg_catalog.jsonb_array_length(p_rows)>expected_count
    or p_diagnostics->>'expectedCount' is distinct from expected_count::text
    or p_diagnostics->>'validCount' is distinct from
      pg_catalog.jsonb_array_length(p_rows)::text
    or p_diagnostics->>'missingCount' is distinct from
      (expected_count-pg_catalog.jsonb_array_length(p_rows))::text
    or (p_diagnostics->>'invalidCount')::integer not between 0 and
      expected_count-pg_catalog.jsonb_array_length(p_rows)
    or pg_catalog.jsonb_typeof(p_diagnostics->'reasons')<>'object'
    or (p_error_code is null and pg_catalog.jsonb_array_length(p_rows)<>expected_count)
  then
    raise exception using errcode='22023',message='invalid_sourcing_batch_diagnostics';
  end if;
  for reason_key,reason_value in
    select key,value from pg_catalog.jsonb_each(p_diagnostics->'reasons')
  loop
    if reason_key not in ('malformed_json','invalid_envelope',
      'invalid_profile_shape','missing_profile_refs','duplicate_profile_refs',
      'unexpected_profile_refs','missing_criteria','duplicate_criteria',
      'unexpected_criteria','invalid_verdict','response_incomplete',
      'attempt_expired')
      or pg_catalog.jsonb_typeof(reason_value)<>'number'
      or (reason_value::text)::numeric<>pg_catalog.floor((reason_value::text)::numeric)
      or (reason_value::text)::integer not between 1 and 25 then
      raise exception using errcode='22023',message='invalid_sourcing_batch_diagnostics';
    end if;
  end loop;
  select pg_catalog.count(*)::integer into criteria_total
  from app.strategy_criteria sc where sc.strategy_version_id=run_record.strategy_version_id
    and sc.criterion_key like 'judgement|%';
  select pg_catalog.count(*)::integer into any_criteria_total
  from app.strategy_criteria sc where sc.strategy_version_id=run_record.strategy_version_id
    and (sc.criterion_key like 'judgement|%' or sc.criterion_key like 'requirement|%');
  if any_criteria_total<1 then
    raise exception using errcode='23514',message='sourcing_criteria_unavailable';
  end if;
  for row_value in select value from pg_catalog.jsonb_array_elements(p_rows)
  loop
    if pg_catalog.jsonb_typeof(row_value)<>'object' or
      row_value->>'resultId' is null then
      raise exception using errcode='22023',message='invalid_sourcing_batch_candidate';
    end if;
    select rr.* into result_record from app.sourcing_run_results rr
      where rr.id=(row_value->>'resultId')::uuid
        and rr.sourcing_run_id=run_record.id
        and rr.eligibility = case when is_checklist then 'awaiting_judgement' else 'eligible' end
        and rr.strategy_version_id=run_record.strategy_version_id
        and rr.id=any(batch_record.original_result_ids) for update;
    if result_record.id is null
      or not (ai_record.input_manifest_json->'resultIds')
        @> pg_catalog.jsonb_build_array(result_record.id)
      or exists (select 1 from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=result_record.id)
      or exists (select 1 from pg_catalog.jsonb_array_elements(p_rows) duplicate(value)
        where duplicate.value->>'resultId'=result_record.id::text
        group by duplicate.value->>'resultId' having pg_catalog.count(*)>1)
    then
      raise exception using errcode='23514',message='sourcing_batch_source_mismatch';
    end if;
    select src.* into source_record from app.ai_run_sources src
      where src.ai_run_id=p_ai_run_id
        and src.source_type='person_profile_snapshot'
        and src.source_id=result_record.profile_snapshot_id
        and src.source_label=result_record.id::text;
    if source_record.ai_run_id is null or not exists (
      select 1 from app.person_profile_snapshots ps
      where ps.id=result_record.profile_snapshot_id
        and ps.person_id=result_record.person_id
        and ps.content_checksum=source_record.content_checksum) then
      raise exception using errcode='23514',message='sourcing_batch_source_mismatch';
    end if;

    if is_checklist then
      band_value := row_value->>'band';
      score_value := (row_value->>'score')::numeric(8,4);
      checklist_evidence_value := row_value->'checklistEvidenceJson';
      if band_value is null or band_value not in ('match','near_miss','hidden')
        or checklist_evidence_value is null
        or pg_catalog.jsonb_typeof(checklist_evidence_value)<>'object'
        or (checklist_evidence_value->>'schemaVersion')::integer <> 3
        or checklist_evidence_value->'judgement'->>'state' <> 'complete'
        or (score_value is not null and (score_value<0 or score_value>100))
        or ((band_value='hidden') <> (row_value->>'tier' is null))
        or (band_value<>'hidden' and (row_value->>'tier')::integer
          <> case band_value when 'match' then 1 else 2 end)
        or pg_catalog.jsonb_typeof(row_value->'assessments')<>'array'
        or (band_value='hidden' and pg_catalog.jsonb_array_length(row_value->'assessments')<>0)
        or (band_value<>'hidden'
          and pg_catalog.jsonb_array_length(row_value->'assessments')<>any_criteria_total)
      then
        raise exception using errcode='22023',message='invalid_sourcing_batch_candidate';
      end if;

      if band_value = 'hidden' then
        -- A "not" verdict on a judgement requirement can flip a provisional
        -- Match/Near-miss to Hidden: sync band/match_score to the judged
        -- reality (score_value is null here, matching resolveSourcingChecklistJudgement's
        -- own rule) so sourcing_run_results_filtered_check's
        -- (band='hidden')=(eligibility='filtered') holds.
        update app.sourcing_run_results rr set
          eligibility='filtered', exclusion_reason='checklist_hidden',
          review_disposition='not_reviewable', candidacy_id=null, match_rank=null,
          band='hidden', match_score=score_value
        where rr.id=result_record.id;
      else
        parent_row := null;
        if result_record.carried_from_result_id is not null then
          select parent.* into parent_row from app.sourcing_run_results parent
            where parent.id=result_record.carried_from_result_id;
        end if;
        select admitted.eligibility, admitted.exclusion_reason,
          admitted.review_disposition, admitted.candidacy_id
        into eligibility_value, exclusion_reason_value, review_disposition_value,
          candidacy_id_value
        from private.admit_checklist_survivor(
          result_record.role_id, result_record.person_id, result_record.id,
          run_record.id, run_record.correlation_id, now_value,
          coalesce(run_record.lineage_root_run_id, run_record.id),
          parent_row.candidacy_id, parent_row.review_disposition, false
        ) as admitted;

        -- Sync band/match_score to the judged reality for every non-hidden
        -- outcome (eligible, duplicate or suppressed): rank_checklist_run_results
        -- (called once every awaiting row in this run settles) reads these
        -- columns directly, and a duplicate/suppressed row is still shown
        -- in the results reader.
        update app.sourcing_run_results rr set
          eligibility=eligibility_value, exclusion_reason=exclusion_reason_value,
          review_disposition=review_disposition_value, candidacy_id=candidacy_id_value,
          band=band_value, match_score=score_value
        where rr.id=result_record.id;

        if eligibility_value = 'eligible' then
          tier_value := case band_value when 'match' then 1 else 2 end;
          new_evaluation_id:=pg_catalog.gen_random_uuid();
          insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,
            person_id,candidacy_id,strategy_version_id,profile_snapshot_id,
            ai_run_id,score,tier,ranking_reason,thresholds_version,evaluation_kind,
            checklist_evidence_json)
          values(new_evaluation_id,result_record.id,result_record.role_id,
            result_record.person_id,candidacy_id_value,
            run_record.strategy_version_id,result_record.profile_snapshot_id,
            p_ai_run_id,score_value,tier_value,
            case band_value when 'match' then 'checklist_match' else 'checklist_near_miss' end,
            1,'checklist',checklist_evidence_value);
          for assessment_value in select value from
            pg_catalog.jsonb_array_elements(row_value->'assessments')
          loop
            if assessment_value->>'outcome' is null
              or assessment_value->>'strategyCriterionId' is null
              or assessment_value->>'explanation' is null
              or assessment_value->>'scoreContribution' is null
              or (assessment_value->>'outcome') not in
                ('matched','partial','missed','unknown')
              or not exists (select 1 from app.strategy_criteria sc
                where sc.id=(assessment_value->>'strategyCriterionId')::uuid
                  and sc.strategy_version_id=run_record.strategy_version_id
                  and (sc.criterion_key like 'judgement|%'
                    or sc.criterion_key like 'requirement|%'))
              or pg_catalog.btrim(assessment_value->>'explanation')=''
              or pg_catalog.length(assessment_value->>'explanation')>300
              or (assessment_value->>'scoreContribution')::numeric not between -100 and 100
            then
              raise exception using errcode='22023',message='invalid_sourcing_batch_assessment';
            end if;
            insert into app.criterion_evaluations(candidate_evaluation_id,
              strategy_criterion_id,strategy_version_id,outcome,score_contribution,
              explanation,evidence_json)
            values(new_evaluation_id,(assessment_value->>'strategyCriterionId')::uuid,
              run_record.strategy_version_id,assessment_value->>'outcome',
              (assessment_value->>'scoreContribution')::numeric,
              assessment_value->>'explanation',
              pg_catalog.jsonb_build_object('schemaVersion',1));
          end loop;

          update app.candidacies cand set current_tier=tier_value,
            current_score=score_value,
            current_ranking_reason=
              case band_value when 'match' then 'checklist_match' else 'checklist_near_miss' end,
            latest_evaluation_id=new_evaluation_id,
            lock_version=cand.lock_version+1,updated_at=now_value
          where cand.id=candidacy_id_value
            and cand.current_pipeline_state='surfaced'::app.candidate_pipeline_state
            and (cand.current_profile_snapshot_id is null
              or cand.current_profile_snapshot_id=result_record.profile_snapshot_id)
            and not exists (
              select 1 from app.candidate_evaluations prior
              join app.sourcing_run_results prior_result
                on prior_result.id=prior.sourcing_run_result_id
              join app.sourcing_runs prior_run on prior_run.id=prior_result.sourcing_run_id
              where prior.id=cand.latest_evaluation_id
                and prior_run.run_number>run_record.run_number);
        end if;
        -- eligibility_value in ('duplicate','suppressed'): resolved, no
        -- evaluation -- matches persist's own "resolved rows are not
        -- judged" rule.
      end if;
      scored_delta:=scored_delta+1;
      continue;
    end if;

    -- Legacy branch, byte-identical to the pre-S6 body.
    if row_value->>'score' is null
      or row_value->>'tier' is null
      or row_value->>'rankingReason' is null
      or row_value->>'thresholdsVersion' is null
      or (row_value->>'score')::numeric not between 0 and 100
      or (row_value->>'tier')::integer not in (1,2,3)
      or pg_catalog.btrim(row_value->>'rankingReason')=''
      or pg_catalog.length(row_value->>'rankingReason')>400
      or (row_value->>'thresholdsVersion')::integer<>1
      or pg_catalog.jsonb_typeof(row_value->'assessments')<>'array'
      or pg_catalog.jsonb_array_length(row_value->'assessments')<>criteria_total then
      raise exception using errcode='22023',message='invalid_sourcing_batch_candidate';
    end if;
    new_evaluation_id:=pg_catalog.gen_random_uuid();
    insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,
      person_id,candidacy_id,strategy_version_id,profile_snapshot_id,
      ai_run_id,score,tier,ranking_reason,thresholds_version,evaluation_kind)
    values(new_evaluation_id,result_record.id,result_record.role_id,
      result_record.person_id,result_record.candidacy_id,
      run_record.strategy_version_id,result_record.profile_snapshot_id,
      p_ai_run_id,(row_value->>'score')::numeric,
      (row_value->>'tier')::smallint,row_value->>'rankingReason',1,'judgement');
    for assessment_value in select value from
      pg_catalog.jsonb_array_elements(row_value->'assessments')
    loop
      if assessment_value->>'outcome' is null
        or assessment_value->>'strategyCriterionId' is null
        or assessment_value->>'explanation' is null
        or assessment_value->>'scoreContribution' is null
        or (assessment_value->>'outcome') not in
        ('matched','partial','missed','unknown')
        or not exists (select 1 from app.strategy_criteria sc
          where sc.id=(assessment_value->>'strategyCriterionId')::uuid
            and sc.strategy_version_id=run_record.strategy_version_id
            and sc.criterion_key like 'judgement|%')
        or pg_catalog.btrim(assessment_value->>'explanation')=''
        or pg_catalog.length(assessment_value->>'explanation')>300
        or (assessment_value->>'scoreContribution')::numeric not between -100 and 100
      then
        raise exception using errcode='22023',message='invalid_sourcing_batch_assessment';
      end if;
      insert into app.criterion_evaluations(candidate_evaluation_id,
        strategy_criterion_id,strategy_version_id,outcome,score_contribution,
        explanation,evidence_json)
      values(new_evaluation_id,(assessment_value->>'strategyCriterionId')::uuid,
        run_record.strategy_version_id,assessment_value->>'outcome',
        (assessment_value->>'scoreContribution')::numeric,
        assessment_value->>'explanation',
        pg_catalog.jsonb_build_object('schemaVersion',1));
    end loop;
    -- Only current, unreviewed sourcing evidence may update the shared
    -- Candidacy projection. A repair of an older run stays run-pinned.
    update app.candidacies cand set current_tier=(row_value->>'tier')::smallint,
      current_score=(row_value->>'score')::numeric,
      current_ranking_reason=row_value->>'rankingReason',
      latest_evaluation_id=new_evaluation_id,
      lock_version=cand.lock_version+1,updated_at=now_value
    where cand.id=result_record.candidacy_id
      and cand.current_pipeline_state='surfaced'::app.candidate_pipeline_state
      and result_record.review_disposition='pending'
      and (cand.current_profile_snapshot_id is null
        or cand.current_profile_snapshot_id=result_record.profile_snapshot_id)
      and not exists (
        select 1 from app.candidate_evaluations prior
        join app.sourcing_run_results prior_result
          on prior_result.id=prior.sourcing_run_result_id
        join app.sourcing_runs prior_run on prior_run.id=prior_result.sourcing_run_id
        where prior.id=cand.latest_evaluation_id
          and prior_run.run_number>run_record.run_number);
    scored_delta:=scored_delta+1;
  end loop;
  if is_checklist then
    select pg_catalog.count(*)::integer into missing_after
    from pg_catalog.unnest(batch_record.original_result_ids) original(id)
    join app.sourcing_run_results rr on rr.id=original.id
    where rr.eligibility='awaiting_judgement';
  else
    select pg_catalog.count(*)::integer into missing_after
    from pg_catalog.unnest(batch_record.original_result_ids) original(id)
    where not exists (select 1 from app.candidate_evaluations ce
      where ce.sourcing_run_result_id=original.id
        and ce.strategy_version_id=run_record.strategy_version_id);
  end if;
  update app.ai_runs ai set status=case when p_error_code is null
      then 'succeeded'::app.work_status else 'failed'::app.work_status end,
    error_code=p_error_code,
    output_json=pg_catalog.jsonb_build_object(
      'attemptNumber',batch_record.attempt_count,
      'diagnostics',p_diagnostics,'scoredCount',scored_delta,
      'settlementHash',settlement_hash),
    output_schema_version=1,input_token_count=p_input_token_count,
    output_token_count=p_output_token_count,
    total_token_count=p_input_token_count+p_output_token_count,
    cost_minor=p_cost_minor,completed_at=now_value
  where ai.id=p_ai_run_id;
  update app.sourcing_judgement_batches b set
    status=case when missing_after=0 then 'settled'
      when not p_retryable or b.attempt_count>=3 then 'exhausted'
      else 'pending' end,
    current_ai_run_id=null,claim_token=null,lease_expires_at=null,
    updated_at=now_value where b.evaluation_job_id=p_job_id
      and b.batch_index=p_batch_index;
  update app.job_runs j set heartbeat_at=now_value where j.id=p_job_id;
  return query select 'settled'::text,scored_delta;
end
$function$;

comment on function private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint) is
  'F13 (PRO-263). Worker-only settle of one judgement batch attempt. S6 (PRO-305): adds a checklist branch -- a Hidden verdict settles filtered directly; a Match/Near-miss verdict re-checks duplicate and suppression fresh through admit_checklist_survivor, so a settled duplicate or suppressed row writes no evaluation. The legacy branch is byte-identical.';


-- ---------------------------------------------------------------------------
-- 13. finalize_sourcing_run_evaluation_unchecked: same 1-arg signature.
--     A checklist branch admits every still-awaiting row on its provisional
--     code band with the "not fully scored" fallback evaluation
--     (ai_run_id null, evidence judgement.state "unavailable"), re-ranks the
--     whole run and completes it -- never sourcing_scoring_incomplete for a
--     checklist run. The legacy branch (coverage check, fail incomplete,
--     re-rank, complete) is byte-identical.
-- ---------------------------------------------------------------------------

create or replace function private.finalize_sourcing_run_evaluation_unchecked(p_job_id uuid)
returns table (outcome text, run_id uuid, scored_count integer, eligible_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare job_record app.job_runs%rowtype; run_record app.sourcing_runs%rowtype;
  coverage_record record; now_value timestamptz:=pg_catalog.clock_timestamp();
  version_record app.strategy_versions%rowtype; is_checklist boolean;
  result_record app.sourcing_run_results%rowtype; parent_row app.sourcing_run_results%rowtype;
  eligibility_value text; exclusion_reason_value text; review_disposition_value text;
  candidacy_id_value uuid; new_evaluation_id uuid; tier_value smallint;
  fallback_evidence jsonb; computed_scored_count integer; computed_eligible_count integer;
begin
  select j.* into job_record from app.job_runs j
    where j.id=p_job_id and j.job_type='evaluate-sourcing-run-v1'
      and j.subject_type='sourcing_run' for update;
  if job_record.id is null then
    return query select 'not_found'::text,null::uuid,null::integer,null::integer;
    return;
  end if;
  if job_record.status='succeeded'::app.work_status then
    return query select 'replayed'::text,job_record.subject_id,null::integer,null::integer;
    return;
  end if;
  if job_record.status in ('failed'::app.work_status,
    'dead_lettered'::app.work_status,'cancelled'::app.work_status) then
    return query select 'already_settled'::text,job_record.subject_id,
      null::integer,null::integer; return;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=job_record.subject_id for update;
  if run_record.id is null then
    return query select 'not_found'::text,null::uuid,null::integer,null::integer;
    return;
  end if;
  if run_record.status<>'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type='evaluate-sourcing-run-v1'
        and successor.subject_id=run_record.id
        and successor.attempt_number>job_record.attempt_number) then
    return query select 'replayed'::text,run_record.id,null::integer,null::integer;
    return;
  end if;
  if exists (select 1 from app.sourcing_judgement_batches b
    where b.evaluation_job_id=p_job_id and b.status='processing'
      and b.lease_expires_at>now_value) then
    return query select 'busy'::text,run_record.id,null::integer,null::integer;
    return;
  end if;
  -- A claim that outlived the 120-second deadline cannot write after this
  -- point. Keep its evidence and paid-attempt count, then fail incomplete.
  update app.ai_runs ai set status='failed'::app.work_status,
    error_code='sourcing_profile_judgement_output_invalid',
    output_json=pg_catalog.jsonb_build_object('reason','attempt_expired'),
    output_schema_version=1,completed_at=now_value
  from app.sourcing_judgement_batches b
  where b.evaluation_job_id=p_job_id and b.status='processing'
    and b.lease_expires_at<=now_value and ai.id=b.current_ai_run_id
    and ai.status='processing'::app.work_status;
  update app.sourcing_judgement_batches b set status='exhausted',
    current_ai_run_id=null,claim_token=null,lease_expires_at=null,
    updated_at=now_value
  where b.evaluation_job_id=p_job_id and b.status='processing'
    and b.lease_expires_at<=now_value;

  select sv.* into version_record from app.strategy_versions sv
    where sv.id=run_record.strategy_version_id;
  is_checklist := coalesce(version_record.filters_json ->> 'kind' = 'checklist', false);

  if is_checklist then
    for result_record in select * from app.sourcing_run_results
      where sourcing_run_id=run_record.id and eligibility='awaiting_judgement'
      for update
    loop
      parent_row := null;
      if result_record.carried_from_result_id is not null then
        select parent.* into parent_row from app.sourcing_run_results parent
          where parent.id=result_record.carried_from_result_id;
      end if;
      select admitted.eligibility, admitted.exclusion_reason,
        admitted.review_disposition, admitted.candidacy_id
      into eligibility_value, exclusion_reason_value, review_disposition_value,
        candidacy_id_value
      from private.admit_checklist_survivor(
        result_record.role_id, result_record.person_id, result_record.id,
        run_record.id, run_record.correlation_id, now_value,
        coalesce(run_record.lineage_root_run_id, run_record.id),
        parent_row.candidacy_id, parent_row.review_disposition, false
      ) as admitted;

      update app.sourcing_run_results rr set
        eligibility=eligibility_value, exclusion_reason=exclusion_reason_value,
        review_disposition=review_disposition_value, candidacy_id=candidacy_id_value
      where rr.id=result_record.id;

      if eligibility_value='eligible' then
        tier_value := case result_record.band when 'match' then 1 else 2 end;
        fallback_evidence := pg_catalog.jsonb_set(
          result_record.code_checklist_evidence_json, '{judgement,state}',
          '"unavailable"'::jsonb
        );
        new_evaluation_id:=pg_catalog.gen_random_uuid();
        insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,
          person_id,candidacy_id,strategy_version_id,profile_snapshot_id,
          ai_run_id,score,tier,ranking_reason,thresholds_version,evaluation_kind,
          checklist_evidence_json)
        values(new_evaluation_id,result_record.id,result_record.role_id,
          result_record.person_id,candidacy_id_value,run_record.strategy_version_id,
          result_record.profile_snapshot_id,null,result_record.match_score,
          tier_value,
          case result_record.band when 'match' then 'checklist_match' else 'checklist_near_miss' end,
          1,'checklist',fallback_evidence);

        update app.candidacies cand set current_tier=tier_value,
          current_score=result_record.match_score,
          current_ranking_reason=
            case result_record.band when 'match' then 'checklist_match' else 'checklist_near_miss' end,
          latest_evaluation_id=new_evaluation_id,
          lock_version=cand.lock_version+1,updated_at=now_value
        where cand.id=candidacy_id_value
          and cand.current_pipeline_state='surfaced'::app.candidate_pipeline_state
          and (cand.current_profile_snapshot_id is null
            or cand.current_profile_snapshot_id=result_record.profile_snapshot_id)
          and not exists (
            select 1 from app.candidate_evaluations prior
            join app.sourcing_run_results prior_result
              on prior_result.id=prior.sourcing_run_result_id
            join app.sourcing_runs prior_run on prior_run.id=prior_result.sourcing_run_id
            where prior.id=cand.latest_evaluation_id
              and prior_run.run_number>run_record.run_number);
      end if;
    end loop;

    perform private.rank_checklist_run_results(run_record.id);

    select pg_catalog.count(*)::integer into computed_eligible_count
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=run_record.id and rr.eligibility='eligible';
    select pg_catalog.count(*)::integer into computed_scored_count
    from app.candidate_evaluations ce
    join app.sourcing_run_results rr on rr.id=ce.sourcing_run_result_id
    where rr.sourcing_run_id=run_record.id and ce.evaluation_kind='checklist'
      and ce.ai_run_id is not null;

    update app.sourcing_runs sr set status='completed'::app.run_status,
      failure_code=null,completed_at=now_value,
      match_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='match'),
      near_miss_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='near_miss'),
      hidden_count=(select pg_catalog.count(*)::integer from app.sourcing_run_results rr
        where rr.sourcing_run_id=run_record.id and rr.band='hidden')
    where sr.id=run_record.id;
    update app.job_runs j set status='succeeded'::app.work_status,
      error_code=null,completed_at=now_value,heartbeat_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'eligibleCount',computed_eligible_count,
        'scoredCount',computed_scored_count,'missingCount',0)
      where j.id=p_job_id;
    return query select 'completed'::text,run_record.id,computed_scored_count,
      computed_eligible_count;
    return;
  end if;

  select * into coverage_record
  from private.sourcing_run_evaluation_coverage(run_record.id);
  if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence then
    update app.sourcing_runs sr set status='failed'::app.run_status,
      failure_code='sourcing_scoring_incomplete',completed_at=now_value
    where sr.id=run_record.id;
    update app.job_runs j set status='failed'::app.work_status,
      error_code='sourcing_scoring_incomplete',completed_at=now_value,
      heartbeat_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'eligibleCount',coverage_record.eligible_count,
        'scoredCount',coverage_record.scored_count,
        'missingCount',coverage_record.missing_count)
    where j.id=p_job_id;
    return query select 'failed'::text,run_record.id,
      coverage_record.scored_count,coverage_record.eligible_count;
    return;
  end if;
  update app.sourcing_run_results rr set match_score=ce.score
  from app.candidate_evaluations ce
  where rr.sourcing_run_id=run_record.id and rr.eligibility='eligible'
    and ce.sourcing_run_result_id=rr.id
    and ce.strategy_version_id=run_record.strategy_version_id;
  with ranked as (
    select rr.id,pg_catalog.row_number() over (
      order by rr.match_score desc nulls last,rr.provider_rank asc,rr.id asc)
      as new_rank
    from app.sourcing_run_results rr where rr.sourcing_run_id=run_record.id
      and rr.eligibility<>'filtered'
  )
  update app.sourcing_run_results rr set match_rank=ranked.new_rank+1000000
  from ranked where ranked.id=rr.id;
  update app.sourcing_run_results rr set match_rank=rr.match_rank-1000000
    where rr.sourcing_run_id=run_record.id and rr.eligibility<>'filtered';
  update app.sourcing_runs sr set status='completed'::app.run_status,
    failure_code=null,completed_at=now_value where sr.id=run_record.id;
  update app.job_runs j set status='succeeded'::app.work_status,
    error_code=null,completed_at=now_value,heartbeat_at=now_value,
    output_summary_json=pg_catalog.jsonb_build_object(
      'eligibleCount',coverage_record.eligible_count,
      'scoredCount',coverage_record.scored_count,
      'missingCount',0)
    where j.id=p_job_id;
  return query select 'completed'::text,run_record.id,
    coverage_record.scored_count,coverage_record.eligible_count;
end
$function$;

comment on function private.finalize_sourcing_run_evaluation_unchecked(uuid) is
  'F13 (PRO-263). Worker-only, finishes an evaluation job once every batch has settled or exhausted. S6 (PRO-305): a checklist branch admits every remaining awaiting_judgement row on its provisional band with the "not fully scored" fallback, re-ranks and always completes -- never sourcing_scoring_incomplete. The legacy branch is byte-identical.';


-- ---------------------------------------------------------------------------
-- 14. request_sourcing_run_rescore: same 7-arg signature. Derives the
--     judgement count through the shared helper (a requirement-only
--     checklist version counts), sees awaiting_judgement rows through
--     coverage so a checklist run stuck in evaluating can be re-enqueued
--     exactly like a legacy one, and never runs the deterministic backfill
--     on a banded row. A not-fully-scored row reads complete, so a finished
--     checklist run answers already_complete.
-- ---------------------------------------------------------------------------

create or replace function private.request_sourcing_run_rescore(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_expected_evaluation_job_id uuid, p_idempotency_key uuid, p_correlation_id uuid)
returns table (outcome text, run_id uuid, job_id uuid, was_replayed boolean, outbox_event_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare role_record app.roles%rowtype; company_record app.companies%rowtype;
  run_record app.sourcing_runs%rowtype; search_job app.job_runs%rowtype;
  latest_job app.job_runs%rowtype; existing_claim app.idempotency_records%rowtype;
  coverage_record record; version_record app.strategy_versions%rowtype;
  new_job_id uuid:=pg_catalog.gen_random_uuid();
  new_outbox_id uuid:=pg_catalog.gen_random_uuid();
  claim_scope text; request_hash text; judgement_count integer;
  next_attempt integer; now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id
    and m.status='active'::app.member_status for share) then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if p_role_id is null or p_run_id is null or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select c.* into company_record from app.companies c
    where c.id=role_record.company_id for update;
  select r.* into role_record from app.roles r where r.id=p_role_id
    and r.company_id=company_record.id for update;
  if company_record.status is distinct from 'active'::app.company_status
    or role_record.status is distinct from 'active'::app.role_status then
    return query select 'role_inactive'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=p_run_id and sr.role_id=p_role_id and sr.source='crust_search';
  if run_record.id is null then
    return query select 'run_not_found'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select sv.* into version_record from app.strategy_versions sv
    where sv.id=run_record.strategy_version_id;
  claim_scope:='sourcing.rescore:'||p_actor_member_id::text||':'||p_run_id::text;
  request_hash:=pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('roleId',p_role_id,'runId',p_run_id,
      'expectedJobId',p_expected_evaluation_job_id)::text,'UTF8'),'sha256'),'hex');
  select i.* into existing_claim from app.idempotency_records i
    where i.scope=claim_scope and i.idempotency_key=p_idempotency_key::text
    for update;
  if existing_claim.id is not null then
    if existing_claim.request_hash is distinct from request_hash
      or existing_claim.status<>'completed' then
      return query select 'conflict'::text,null::uuid,null::uuid,false,null::uuid;
      return;
    end if;
    return query select case when existing_claim.response_json->>'jobId' is null
        then 'completed' else 'replayed' end,p_run_id,
      (existing_claim.response_json->>'jobId')::uuid,true,
      (existing_claim.response_json->>'outboxEventId')::uuid;
    return;
  end if;
  select j.* into latest_job from app.job_runs j
    where j.job_type='evaluate-sourcing-run-v1'
      and j.subject_type='sourcing_run' and j.subject_id=p_run_id
    order by j.attempt_number desc,j.created_at desc,j.id desc
    limit 1 for update;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id=p_run_id and sr.role_id=p_role_id for update;
  if latest_job.id is distinct from p_expected_evaluation_job_id then
    return query select 'conflict'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if exists (select 1 from app.sourcing_runs other
    where other.role_id=p_role_id and other.id<>p_run_id
      and other.source='crust_search'::app.run_source
      and other.status in ('queued'::app.run_status,'running'::app.run_status,
        'evaluating'::app.run_status,'partially_completed'::app.run_status)) then
    return query select 'run_active'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if exists (select 1 from app.sourcing_judgement_batches b
    where b.run_id=p_run_id and b.status='processing'
      and b.lease_expires_at>now_value) then
    return query select 'run_active'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if run_record.status='evaluating'::app.run_status and latest_job.id is not null
    and latest_job.status in ('pending'::app.work_status,
      'processing'::app.work_status)
    and coalesce(latest_job.heartbeat_at,latest_job.created_at)
      >now_value-interval '180 seconds' then
    return query select 'run_active'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select j.* into search_job from app.job_runs j where j.id=run_record.job_run_id;
  if search_job.status is distinct from 'succeeded'::app.work_status
    or run_record.returned_count is null
    or version_record.id is null
    or exists (select 1 from app.sourcing_run_results rr
      left join app.person_profile_snapshots ps
        on ps.id=rr.profile_snapshot_id and ps.person_id=rr.person_id
      where rr.sourcing_run_id=p_run_id
        and rr.eligibility in ('eligible','awaiting_judgement')
        and (ps.id is null or rr.signal_scores_json is null)) then
    return query select 'source_unavailable'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  select * into coverage_record from private.sourcing_run_evaluation_coverage(p_run_id);
  if coverage_record.missing_count=0 and not coverage_record.inconsistent_evidence then
    return query select 'already_complete'::text,p_run_id,null::uuid,false,null::uuid;
    return;
  end if;
  if run_record.status not in ('failed'::app.run_status,
    'completed'::app.run_status,'evaluating'::app.run_status)
    or (run_record.status='failed'::app.run_status
      and run_record.failure_code<>'sourcing_scoring_incomplete') then
    return query select 'not_repairable'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if coverage_record.inconsistent_evidence then
    return query select 'source_unavailable'::text,null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  insert into app.idempotency_records(scope,idempotency_key,request_hash,
    status,started_at,expires_at)
  values(claim_scope,p_idempotency_key::text,request_hash,'processing',now_value,
    now_value+interval '30 days') returning * into existing_claim;
  select pg_catalog.count(*)::integer into judgement_count
  from private.sourcing_version_judgement_criteria(version_record.id);
  if judgement_count=0 then
    insert into app.candidate_evaluations(
      sourcing_run_result_id,role_id,person_id,candidacy_id,strategy_version_id,
      profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,
      evaluation_kind)
    select rr.id,rr.role_id,rr.person_id,rr.candidacy_id,rr.strategy_version_id,
      rr.profile_snapshot_id,null,rr.match_score,
      case when rr.match_score>=80 then 1 when rr.match_score>=50 then 2
        when rr.match_score is not null then 3 else null end,
      case when rr.match_score is null then 'no_scorable_ranking_criteria'
        else 'signal_criteria_only' end,1,
      case when rr.match_score is null then 'not_ranked' else 'deterministic' end
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=p_run_id and rr.eligibility='eligible' and rr.band is null
      and not exists(select 1 from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=rr.id);
    select * into coverage_record from private.sourcing_run_evaluation_coverage(p_run_id);
    if coverage_record.missing_count>0 or coverage_record.inconsistent_evidence then
      raise exception using errcode='23514', message='sourcing scoring repair incomplete';
    end if;
    update app.sourcing_runs sr set status='completed'::app.run_status,
      failure_code=null,completed_at=now_value where sr.id=p_run_id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,
      member_id,correlation_id,before_json,after_json,occurred_at)
    values('sourcing.rescore_completed','sourcing_run',p_run_id,
      'member'::app.actor_kind,p_actor_member_id,p_correlation_id,null,
      pg_catalog.jsonb_build_object('jobId',null,'missingCount',0),now_value);
    update app.idempotency_records i set status='completed',resource_type='sourcing_run',
      resource_id=p_run_id,response_json=pg_catalog.jsonb_build_object(
        'jobId',null,'outboxEventId',null),completed_at=now_value
      where i.id=existing_claim.id;
    return query select 'completed'::text,p_run_id,null::uuid,false,null::uuid;
    return;
  end if;
  if latest_job.id is not null and latest_job.status in
    ('pending'::app.work_status,'processing'::app.work_status) then
    update app.ai_runs ai set status='failed'::app.work_status,
      error_code='sourcing_profile_judgement_output_invalid',
      output_json=pg_catalog.jsonb_build_object('reason','attempt_expired'),
      output_schema_version=1,completed_at=now_value
    from app.sourcing_judgement_batches b
    where b.evaluation_job_id=latest_job.id and b.status='processing'
      and b.lease_expires_at<=now_value and ai.id=b.current_ai_run_id
      and ai.status='processing'::app.work_status;
    update app.sourcing_judgement_batches b set status='exhausted',
      current_ai_run_id=null,claim_token=null,lease_expires_at=null,
      updated_at=now_value where b.evaluation_job_id=latest_job.id
        and b.status='processing' and b.lease_expires_at<=now_value;
    update app.job_runs j set status='failed'::app.work_status,
      error_code='sourcing_scoring_incomplete',completed_at=now_value,
      heartbeat_at=now_value where j.id=latest_job.id;
  end if;
  next_attempt:=coalesce(latest_job.attempt_number,0)+1;
  update app.sourcing_runs sr set status='evaluating'::app.run_status,
    failure_code=null,completed_at=null where sr.id=p_run_id;
  insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,
    status,attempt_number,idempotency_key,input_json,correlation_id)
  values(new_job_id,'evaluate-sourcing-run-v1','bulk','sourcing_run',p_run_id,
    'pending'::app.work_status,next_attempt,p_run_id::text,
    pg_catalog.jsonb_build_object('sourcingRunId',p_run_id,'roleId',p_role_id,
      'companyId',company_record.id),p_correlation_id);
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,
    payload_json,payload_schema_version,idempotency_key,correlation_id)
  values(new_outbox_id,'sourcing_run',p_run_id,
    'provena/sourcing-run.evaluation.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'correlationId',p_correlation_id,
      'causationId',null,'outboxEventId',new_outbox_id,
      'companyId',company_record.id,'roleId',p_role_id,
      'candidacyId',null,'recordId',new_job_id),1,
    'sourcing-run.evaluation.requested.v1:'||new_job_id::text,p_correlation_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,
    member_id,correlation_id,before_json,after_json,occurred_at)
  values('sourcing.rescore_requested','sourcing_run',p_run_id,
    'member'::app.actor_kind,p_actor_member_id,p_correlation_id,null,
    pg_catalog.jsonb_build_object('jobId',new_job_id,
      'missingCount',coverage_record.missing_count,'attemptNumber',next_attempt),
    now_value);
  update app.idempotency_records i set status='completed',resource_type='sourcing_run',
    resource_id=p_run_id,response_json=pg_catalog.jsonb_build_object(
      'jobId',new_job_id,'outboxEventId',new_outbox_id),completed_at=now_value
    where i.id=existing_claim.id;
  return query select 'created'::text,p_run_id,new_job_id,false,new_outbox_id;
end
$function$;

comment on function private.request_sourcing_run_rescore(uuid, uuid, uuid, uuid, uuid, uuid, uuid) is
  'F13 (PRO-263). Active-Member Retry: repairs a run left sourcing_scoring_incomplete. S6 (PRO-305): also re-enqueues a checklist run stuck in evaluating with awaiting_judgement rows; a completed checklist run whose rows are complete or "not fully scored" answers already_complete.';


-- ---------------------------------------------------------------------------
-- 15. load_sourcing_run_results_filtered_page (10-arg): while a checklist
--     run is evaluating, includes its awaiting_judgement rows read-only
--     (already covered by the existing eligibility<>'filtered' predicate),
--     with a per-row scoringState "pending" and notFullyScored flag, and a
--     run-wide pendingJudgementCount. The 9-arg wrapper is untouched.
-- ---------------------------------------------------------------------------

create or replace function private.load_sourcing_run_results_filtered_page(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_page integer, p_page_size integer, p_company text, p_tier text, p_score text, p_band text)
returns table (outcome text, run_json jsonb, rows_json jsonb, pagination_json jsonb, company_options_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  coverage_record record;
  band_record record;
  latest_job_id uuid;
  judgement_count integer;
  pending_judgement_count integer;
  selected_rows jsonb;
  selected_pagination jsonb;
  selected_options jsonb;
begin
  if p_page is null or p_page < 1 or p_page_size not in (25,50,100)
    or p_page_size is null or p_tier is null
    or p_tier not in ('all','1','2','3','not_fully_scored')
    or p_score is null or p_score not in ('all','80_plus','50_to_80','below_50')
    or p_band is null or p_band not in ('all','match','near_miss')
    or (p_band<>'all' and p_tier<>'all')
    or (p_company is not null and p_company <> 'unknown' and (
      pg_catalog.left(p_company,5) <> 'name:'
      or pg_catalog.length(p_company) not between 6 and 305
      or pg_catalog.btrim(pg_catalog.substr(p_company,6)) = ''
      or pg_catalog.btrim(pg_catalog.substr(p_company,6)) <> pg_catalog.substr(p_company,6)
      or p_company ~ '[[:cntrl:]]'))
  then raise exception using errcode='22023', message='Invalid sourcing results request.'; end if;
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
      and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;
  if not exists(select 1 from app.roles r join app.companies c on c.id=r.company_id
      where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;

  if p_run_id is null then
    select sr.* into run_record from app.sourcing_runs sr
      where sr.role_id=p_role_id and sr.source='crust_search'::app.run_source
        and (sr.status in ('completed'::app.run_status,'evaluating'::app.run_status)
          or (sr.status='failed'::app.run_status
            and sr.failure_code='sourcing_scoring_incomplete'))
      order by sr.run_number desc limit 1;
  else
    select sr.* into run_record from app.sourcing_runs sr
      where sr.id=p_run_id and sr.role_id=p_role_id
        and sr.source='crust_search'::app.run_source
        and (sr.status in ('completed'::app.run_status,'evaluating'::app.run_status)
          or (sr.status='failed'::app.run_status
            and sr.failure_code='sourcing_scoring_incomplete'));
  end if;
  if run_record.id is null then
    return query select case when p_run_id is null then 'no_completed_run' else 'run_not_found' end::text,
      null::jsonb,null::jsonb,null::jsonb,null::jsonb;
    return;
  end if;

  select sv.* into version_record from app.strategy_versions sv
    where sv.id=run_record.strategy_version_id;
  select pg_catalog.count(*) into judgement_count
    from private.sourcing_version_judgement_criteria(version_record.id);
  select * into coverage_record from private.sourcing_run_evaluation_coverage(run_record.id);
  select j.id into latest_job_id from app.job_runs j
    where j.job_type='evaluate-sourcing-run-v1' and j.subject_id=run_record.id
    order by j.attempt_number desc,j.created_at desc,j.id desc limit 1;
  select pg_catalog.count(*)::integer into pending_judgement_count
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=run_record.id and rr.eligibility='awaiting_judgement';

  select
    pg_catalog.count(*) filter (where rr.band='match')::integer as match_count,
    pg_catalog.count(*) filter (where rr.band='near_miss')::integer as near_miss_count,
    pg_catalog.count(*) filter (where rr.band='hidden')::integer as hidden_count,
    coalesce(pg_catalog.bool_or(rr.band is not null),false) as is_checklist
  into band_record
  from app.sourcing_run_results rr
  where rr.sourcing_run_id=run_record.id;

  with base as materialized (
    select rr.id result_id, rr.match_rank, rr.provider_rank, rr.eligibility,
      rr.candidacy_id, rr.match_score, rr.signal_scores_json, rr.band,
      person.full_name, person.current_title, person.current_headline,
      identifier.normalized_value linkedin_url,
      nullif(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName'),'') company_name,
      case when nullif(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName'),'') is null
        then 'unknown'
        else 'name:' || pg_catalog.lower(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName')) end company_token,
      completeness.complete fully_scored,
      case when completeness.complete then evaluation.evaluation_kind else null end evaluation_kind,
      case when completeness.complete then evaluation.score else null end evaluated_score,
      case when completeness.complete then evaluation.tier else null end evaluated_tier,
      case when completeness.complete then evaluation.ranking_reason else null end ranking_reason,
      case when completeness.complete then evaluation.checklist_evidence_json else null end checklist_evidence_json,
      case when rr.eligibility='awaiting_judgement' then 'pending' else null end scoring_state,
      coalesce(completeness.complete
        and evaluation.checklist_evidence_json -> 'judgement' ->> 'state' = 'unavailable',
        false) not_fully_scored
    from app.sourcing_run_results rr
    join app.people person on person.id=rr.person_id
    join app.person_profile_snapshots snapshot
      on snapshot.id=rr.profile_snapshot_id and snapshot.person_id=rr.person_id
    left join lateral (
      select pi.normalized_value from app.person_identifiers pi
      where pi.person_id=rr.person_id and pi.kind='linkedin_url'
        and pi.provider_connection_id is null
      order by pi.id limit 1
    ) identifier on true
    cross join lateral (
      select case when rr.eligibility='eligible'
        then private.sourcing_run_result_evaluation_complete(rr.id)
        else false end complete
    ) completeness
    left join lateral (
      select ce.evaluation_kind,ce.score,ce.tier,ce.ranking_reason,ce.checklist_evidence_json
      from app.candidate_evaluations ce
      where ce.sourcing_run_result_id=rr.id
        and ce.strategy_version_id=rr.strategy_version_id
      order by ce.id limit 1
    ) evaluation on completeness.complete
    where rr.sourcing_run_id=run_record.id
      and rr.eligibility<>'filtered'
  ), company_groups as (
    select company_token value,
      case when company_token='unknown' then 'Company not recorded'
        else pg_catalog.min(company_name collate "C") end label
    from base group by company_token
  ), options as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'value',value,'label',label) order by value),'[]'::jsonb) value
    from company_groups
  ), filtered as materialized (
    select * from base b
    where (p_company is null or b.company_token=p_company)
      and (p_tier='all'
        or (p_tier='not_fully_scored' and b.eligibility='eligible' and not b.fully_scored)
        or (p_tier in ('1','2','3') and b.eligibility='eligible'
          and b.fully_scored and b.evaluated_score is not null
          and b.evaluated_tier=case when p_tier in ('1','2','3') then p_tier::integer end))
      and (p_score='all' or (b.eligibility='eligible' and b.fully_scored
        and b.evaluated_score is not null and (
          (p_score='80_plus' and b.evaluated_score>=80)
          or (p_score='50_to_80' and b.evaluated_score>=50 and b.evaluated_score<80)
          or (p_score='below_50' and b.evaluated_score<50))))
      and (p_band='all' or b.band=p_band)
  ), counts as (
    select pg_catalog.count(*)::integer total_count from filtered
  ), page_meta as (
    select total_count,
      ((total_count+p_page_size-1)/p_page_size)::integer total_pages,
      least(p_page,greatest(1,
        (total_count+p_page_size-1)/p_page_size))::integer page_number
    from counts
  ), numbered as (
    select f.*,row_number() over(order by f.match_rank asc,f.result_id asc) ordinal
    from filtered f
  ), selected as (
    select n.* from numbered n cross join page_meta m
    where n.ordinal > ((m.page_number-1)::bigint*p_page_size)
      and n.ordinal <= (m.page_number::bigint*p_page_size)
  ), row_payload as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'resultId',s.result_id,'fullName',s.full_name,
      'currentTitle',s.current_title,'currentCompanyName',s.company_name,
      'headline',s.current_headline,'linkedinUrl',s.linkedin_url,
      'eligibility',s.eligibility,'candidacyId',s.candidacy_id,
      'providerRank',s.provider_rank,'matchRank',s.match_rank,
      'matchScore',s.match_score,'signalScores',s.signal_scores_json,
      'fullyScored',s.fully_scored,'evaluationKind',s.evaluation_kind,
      'evaluatedScore',s.evaluated_score,'tier',s.evaluated_tier,
      'rankingReason',s.ranking_reason,'band',s.band,
      'checklistEvidence',s.checklist_evidence_json,
      'scoringState',s.scoring_state,'notFullyScored',s.not_fully_scored,
      'displayedScore',case
        when s.band='near_miss' and s.checklist_evidence_json is not null
          then pg_catalog.round(
            (s.match_score * coalesce(
              (s.checklist_evidence_json->>'closeness')::numeric,1))::numeric,4)
        else s.match_score end)
      order by s.match_rank,s.result_id),'[]'::jsonb) value from selected s
  )
  select row_payload.value,
    pg_catalog.jsonb_build_object('page',m.page_number,'pageSize',p_page_size,
      'totalCount',m.total_count,'totalPages',m.total_pages,
      'rangeStart',case when m.total_count=0 then 0 else (m.page_number-1)*p_page_size+1 end,
      'rangeEnd',least(m.page_number*p_page_size,m.total_count),
      'hasPrevious',m.page_number>1,'hasNext',m.page_number<m.total_pages),
    options.value into selected_rows,selected_pagination,selected_options
  from row_payload cross join page_meta m cross join options;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object('id',run_record.id,'runNumber',run_record.run_number,
      'status',run_record.status,'batchSize',run_record.requested_batch_size,
      'returnedCount',run_record.returned_count,'netNewCount',run_record.net_new_count,
      'failureCode',run_record.failure_code,'createdAt',run_record.created_at,
      'completedAt',run_record.completed_at,'eligibleCount',coverage_record.eligible_count,
      'scoredCount',coverage_record.scored_count,'missingCount',coverage_record.missing_count,
      'evaluationJobId',latest_job_id,'judgementCriteriaCount',judgement_count,
      'pendingJudgementCount',pending_judgement_count,
      'kind',case when band_record.is_checklist then 'checklist' else 'legacy' end,
      'matchCount',band_record.match_count,'nearMissCount',band_record.near_miss_count,
      'hiddenCount',band_record.hidden_count),
    selected_rows,selected_pagination,selected_options;
end
$function$;

comment on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text) is
  'F7/S1/S2/F13 (PRO-257/300/301/263). The Sourcing tab''s server-filtered results page. S6 (PRO-305): adds a per-row scoringState ("pending" while awaiting_judgement) and notFullyScored flag, and a run-wide pendingJudgementCount.';


-- ---------------------------------------------------------------------------
-- 16. load_sourcing_workspace: same 3-arg signature. Adds pendingJudgementCount
--     to latest_run_json so the Run card can state D16's provisional count.
--     Everything else is byte-identical to the S5a (PRO-303) body.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.load_sourcing_workspace(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
 RETURNS TABLE(outcome text, role_brain_approved boolean, strategy_id uuid, lock_version bigint, current_version_id uuid, latest_approved_version_id uuid, current_version_json jsonb, turns_json jsonb, latest_run_json jsonb, approval_json jsonb, run_active boolean, latest_estimate_json jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
  turns jsonb;
  approval jsonb;
  active_run boolean;
  latest_run jsonb;
  latest_estimate jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  );

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', turn_row.id,
        'status', turn_row.status,
        'progressLabel', turn_row.progress_label,
        'progressDetail', turn_row.progress_detail,
        'memberMessage', turn_row.member_message,
        'agentReply', turn_row.agent_reply,
        'assumptions', turn_row.assumptions_json,
        'preview', turn_row.preview_json,
        'webSources', turn_row.web_sources_json,
        'questions', turn_row.questions_json,
        'answers', turn_row.answers_json,
        'estimate', turn_row.estimate_json,
        'errorCode', turn_row.error_code,
        'baseVersionId', turn_row.base_version_id,
        'resultVersionId', turn_row.result_version_id,
        'createdAt', turn_row.created_at,
        'completedAt', turn_row.completed_at
      )
      order by turn_row.created_at, turn_row.id
    ),
    '[]'::jsonb
  ) into turns
  from (
    select newest_turn.*
    from app.sourcing_chat_turns as newest_turn
    where newest_turn.role_id = p_role_id
    order by newest_turn.created_at desc, newest_turn.id desc
    limit 20
  ) as turn_row;

  active_run := exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and run_row.source = 'crust_search'::app.run_source
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
  );

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id;

  select pg_catalog.jsonb_build_object(
    'id', run_row.id,
    'runNumber', run_row.run_number,
    'status', run_row.status::text,
    'batchSize', run_row.requested_batch_size,
    'returnedCount', run_row.returned_count,
    'netNewCount', run_row.net_new_count,
    'failureCode', run_row.failure_code,
    'createdAt', run_row.created_at,
    'completedAt', run_row.completed_at,
    'requestedMatchCount', run_row.requested_match_count,
    'scannedCount', run_row.scanned_count,
    'matchCount', run_row.match_count,
    'nearMissCount', run_row.near_miss_count,
    'hiddenCount', run_row.hidden_count,
    'poolTotalCount', run_row.pool_total_count,
    'creditsUsedMilli', run_row.credits_used_milli,
    'companyCreditsUsedMilli', run_row.company_credits_used_milli,
    'creditCapMilli', run_row.credit_cap_milli,
    'creditsKnown', run_row.credits_used_milli is not null,
    'stopReason', run_row.stop_reason,
    'pageCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_pages as page_row
      where page_row.sourcing_run_id = run_row.id
    ),
    'strategyVersionId', run_row.strategy_version_id,
    -- S5a (PRO-303): lineage identity and progress.
    'lineageKind', run_row.lineage_kind,
    'parentRunId', run_row.parent_run_id,
    'lineageScanPoolAsOfDate', run_row.pool_as_of_date,
    'lineageScanVersionId', run_row.strategy_version_id,
    'pendingJudgementCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.eligibility = 'awaiting_judgement'
    ),
    'resultMatchCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.band = 'match'
    ),
    'resultNearMissCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.band = 'near_miss'
    ),
    'recheckedCount', case when run_row.lineage_kind = 'rescore' then (
      select pg_catalog.sum(batch_row.row_count)::integer
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_row.id and batch_row.status = 'persisted'
    ) else null end,
    'notRecheckedCount', case when run_row.lineage_kind = 'rescore' then (
      select pg_catalog.sum(batch_row.not_rechecked_count)::integer
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_row.id and batch_row.status = 'persisted'
    ) else null end,
    'requirementPassCounts', case
      when run_row.lineage_kind = 'rescore' then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select (element.value ->> 'id') as requirement_id,
            pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
          from app.sourcing_rescore_batches as batch_row,
            pg_catalog.jsonb_array_elements(batch_row.requirement_pass_counts_json) as element
          where batch_row.sourcing_run_id = run_row.id
            and batch_row.status = 'persisted'
          group by element.value ->> 'id'
        ) as agg
      ), '[]'::jsonb)
      when run_row.lineage_kind = 'continuation' then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select combined.element ->> 'id' as requirement_id,
            pg_catalog.sum((combined.element ->> 'passedCount')::integer) as total
          from (
            select pg_catalog.jsonb_array_elements(
              coalesce(run_row.carried_requirement_pass_counts_json, '[]'::jsonb)
            ) as element
            union all
            select pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
            from app.sourcing_run_pages as page_row
            where page_row.sourcing_run_id = run_row.id
              and page_row.status = 'persisted'
          ) as combined
          group by combined.element ->> 'id'
        ) as agg
      ), '[]'::jsonb)
      else coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select (element.value ->> 'id') as requirement_id,
            pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
          from app.sourcing_run_pages as page_row,
            pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
          where page_row.sourcing_run_id = run_row.id
            and page_row.status = 'persisted'
          group by element.value ->> 'id'
        ) as agg
      ), '[]'::jsonb)
    end,
    'findMore', pg_catalog.jsonb_build_object(
      'available', (
        run_row.status = 'completed'::app.run_status
        and run_row.source = 'crust_search'::app.run_source
        and run_row.provider_cursor_json ->> 'cursor' is not null
        and run_row.provider_cursor_json ->> 'state' = 'more_available'
        and strategy_record.latest_approved_version_id is not null
        and strategy_record.latest_approved_version_id = strategy_record.current_version_id
        and run_row.strategy_version_id = strategy_record.current_version_id
      ),
      'reason', case
        when run_row.status is distinct from 'completed'::app.run_status then 'not_completed'
        when run_row.source is distinct from 'crust_search'::app.run_source then 'no_cursor'
        when run_row.provider_cursor_json ->> 'cursor' is null then 'no_cursor'
        when run_row.provider_cursor_json ->> 'state' is distinct from 'more_available' then 'pool_exhausted'
        when strategy_record.latest_approved_version_id is null
          or strategy_record.latest_approved_version_id is distinct from strategy_record.current_version_id
          then 'not_approved'
        when run_row.strategy_version_id is distinct from strategy_record.current_version_id
          then 'pool_changed_possible'
        else 'none'
      end
    )
  ) into latest_run
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
  order by run_row.run_number desc
  limit 1;

  -- S4 (PRO-304): the newest estimate whose turn produced the current
  -- version, or whose unchanged turn was based on it.
  if strategy_record.current_version_id is not null then
    select estimate_row.estimate_json into latest_estimate
    from app.sourcing_chat_turns as estimate_row
    where estimate_row.role_id = p_role_id
      and estimate_row.estimate_json is not null
      and (
        estimate_row.result_version_id = strategy_record.current_version_id
        or (
          estimate_row.result_version_id is null
          and estimate_row.base_version_id = strategy_record.current_version_id
        )
      )
    order by estimate_row.created_at desc, estimate_row.id desc
    limit 1;
  end if;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, latest_run,
      null::jsonb, active_run, latest_estimate;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', version_row.id,
    'versionNumber', version_row.version_number,
    'source', version_row.source::text,
    'spec', version_row.filters_json,
    'filtersDisplayText', version_row.filters_display_text,
    'criteriaDisplayText', version_row.criteria_display_text,
    'changeReason', version_row.change_reason,
    'createdAt', version_row.created_at,
    'createdByName', author_row.display_name
  ) into current_version
  from app.strategy_versions as version_row
  left join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;

  if strategy_record.latest_approved_version_id is not null then
    select pg_catalog.jsonb_build_object(
      'versionId', approved_version_row.id,
      'versionNumber', approved_version_row.version_number,
      'approvedAt', approval_row.approved_at,
      'approvedByName', approver_row.display_name
    ) into approval
    from app.strategy_versions as approved_version_row
    join app.strategy_approvals as approval_row
      on approval_row.strategy_version_id = approved_version_row.id
    left join app.members as approver_row
      on approver_row.id = approval_row.approved_by_member_id
    where approved_version_row.id = strategy_record.latest_approved_version_id
      and approved_version_row.strategy_id = strategy_record.id;
  end if;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, turns,
    latest_run, approval, active_run, latest_estimate;
end
$function$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'S5a (PRO-303). The Sourcing tab''s one workspace read: strategy, current version, recent turns, the newest run''s progress and lineage, approval and the kept estimate. S6 (PRO-305): latest_run_json also carries pendingJudgementCount.';


-- ---------------------------------------------------------------------------
-- 17. Continuation carries judged evaluations: request_sourcing_run_unchecked
--     copied each parent checklist evaluation with ai_run_id null, which the
--     widened candidate_evaluations_kind_check refuses for a judged one. Carry
--     the parent's ai_run_id and its criterion_evaluations rows (same
--     strategy version, so both foreign keys hold). Patched in place from the
--     live definition, asserting the replace matched.
-- ---------------------------------------------------------------------------

do $patch$
declare
  definition text;
  patched text;
  old_chunk constant text := $old$
      null, parent_evaluation.score, parent_evaluation.tier,
      parent_evaluation.ranking_reason, parent_evaluation.thresholds_version,
      parent_evaluation.evaluation_kind, parent_evaluation.checklist_evidence_json
    from app.sourcing_run_results as carried_result
    join app.candidate_evaluations as parent_evaluation
      on parent_evaluation.sourcing_run_result_id = carried_result.carried_from_result_id
    where carried_result.sourcing_run_id = new_run_id
      and parent_evaluation.evaluation_kind = 'checklist';
$old$;
  new_chunk constant text := $new$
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
$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date)'::pg_catalog.regprocedure);
  patched := pg_catalog.replace(definition, old_chunk, new_chunk);
  if patched = definition then
    raise exception 'request_sourcing_run_unchecked continuation carry chunk did not match';
  end if;
  execute patched;
end
$patch$;


-- ---------------------------------------------------------------------------
-- 18. Coverage requires the judged evaluation. For a checklist version with
--     any judgement criterion, an eligible row is complete only with a
--     checklist evaluation that was either judged (an evaluate-sourcing-run
--     AI run in the same lineage, plus a criterion_evaluations row for every
--     helper criterion) or is the "not fully scored" form (no AI run,
--     evidence v3 judgement.state unavailable). A version with no judgement
--     criteria keeps the existing checklist arm; the legacy arms are
--     unchanged. Coverage also counts awaiting_judgement rows, as missing.
-- ---------------------------------------------------------------------------

create or replace function private.sourcing_run_result_evaluation_complete(p_result_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select rr.eligibility='eligible' and pg_catalog.count(ce.id)=1
      and pg_catalog.bool_and(
        ce.role_id=rr.role_id and ce.person_id=rr.person_id
        and ce.profile_snapshot_id=rr.profile_snapshot_id
        and ce.strategy_version_id=rr.strategy_version_id
        and ((judgement.judgement_count=0 and rr.band is null and (
          (rr.match_score is not null and ce.evaluation_kind='deterministic'
            and ce.score=rr.match_score and ce.tier=case
              when ce.score>=80 then 1 when ce.score>=50 then 2 else 3 end)
          or (rr.match_score is null and ce.evaluation_kind='not_ranked'
            and ce.score is null and ce.tier is null)))
        or (rr.band in ('match','near_miss') and ce.evaluation_kind='checklist'
          and ce.score is not distinct from rr.match_score
          and ce.tier=case rr.band when 'match' then 1 else 2 end
          and (helper.criterion_count=0
            or (ce.ai_run_id is null
              and ce.checklist_evidence_json->>'schemaVersion'='3'
              and ce.checklist_evidence_json->'judgement'->>'state'='unavailable')
            or (ce.ai_run_id is not null
              and exists(select 1 from app.ai_runs ai
                join app.job_runs job on job.id::text=ai.input_manifest_json->>'jobId'
                  and job.job_type='evaluate-sourcing-run-v1'
                  and job.subject_type='sourcing_run'
                join app.sourcing_runs job_run on job_run.id=job.subject_id
                join app.sourcing_runs this_run on this_run.id=rr.sourcing_run_id
                where ai.id=ce.ai_run_id and ai.capability='sourcing_profile_judgement'
                  and coalesce(job_run.lineage_root_run_id,job_run.id)
                    =coalesce(this_run.lineage_root_run_id,this_run.id))
              and (select pg_catalog.count(*) from app.criterion_evaluations criterion
                where criterion.candidate_evaluation_id=ce.id)=helper.criterion_count
              and not exists(select 1
                from private.sourcing_version_judgement_criteria(rr.strategy_version_id) needed
                join app.strategy_criteria sc
                  on sc.strategy_version_id=rr.strategy_version_id
                  and sc.criterion_key=needed.criterion_key
                where not exists(select 1 from app.criterion_evaluations criterion
                  where criterion.candidate_evaluation_id=ce.id
                    and criterion.strategy_criterion_id=sc.id)))))
        or (judgement.judgement_count>0 and ce.evaluation_kind='judgement'
          and exists(select 1 from app.ai_runs ai
            join app.job_runs job on job.id::text=ai.input_manifest_json->>'jobId'
              and job.job_type='evaluate-sourcing-run-v1'
              and job.subject_type='sourcing_run'
              and job.subject_id=rr.sourcing_run_id
            where ai.id=ce.ai_run_id and ai.capability='sourcing_profile_judgement')
          and exists(select 1 from app.ai_run_sources src
            join app.person_profile_snapshots ps
              on ps.id=rr.profile_snapshot_id and ps.person_id=rr.person_id
            where src.ai_run_id=ce.ai_run_id
              and src.source_type='person_profile_snapshot'
              and src.source_id=rr.profile_snapshot_id
              and src.source_label=rr.id::text
              and src.content_checksum=ps.content_checksum)
          and (select pg_catalog.count(*) from app.strategy_criteria sc
            where sc.strategy_version_id=rr.strategy_version_id
              and sc.criterion_key like 'judgement|%')=judgement.judgement_count
          and (select pg_catalog.count(*) from app.criterion_evaluations criterion
            where criterion.candidate_evaluation_id=ce.id)=judgement.judgement_count
          and not exists(select 1 from app.strategy_criteria sc
            where sc.strategy_version_id=rr.strategy_version_id
              and sc.criterion_key like 'judgement|%'
              and not exists(select 1 from app.criterion_evaluations criterion
                where criterion.candidate_evaluation_id=ce.id
                  and criterion.strategy_criterion_id=sc.id)))))
    from app.sourcing_run_results rr
    join app.strategy_versions sv on sv.id=rr.strategy_version_id
    cross join lateral (select pg_catalog.count(*) judgement_count
      from pg_catalog.jsonb_array_elements(
        coalesce(sv.filters_json->'ranking','[]'::jsonb)) ranking(value)
      where ranking.value->>'kind'='judgement') judgement
    cross join lateral (select pg_catalog.count(*) criterion_count
      from private.sourcing_version_judgement_criteria(rr.strategy_version_id)) helper
    left join app.candidate_evaluations ce on ce.sourcing_run_result_id=rr.id
    where rr.id=p_result_id
    group by rr.id,rr.eligibility,rr.role_id,rr.person_id,rr.sourcing_run_id,
      rr.profile_snapshot_id,rr.strategy_version_id,rr.match_score,
      rr.band,judgement.judgement_count,helper.criterion_count
  ),false);
$function$;

comment on function private.sourcing_run_result_evaluation_complete(uuid) is
  'F7/F13/S1 (PRO-257/263/300). Whether an eligible result carries exactly its complete, run-pinned evaluation. S6 (PRO-305): a checklist result of a version with judgement criteria is complete only with a judged evaluation (same-lineage evaluate-sourcing-run AI run, one criterion_evaluations row per judgement criterion) or the "not fully scored" form.';

create or replace function private.sourcing_run_evaluation_coverage(p_run_id uuid)
returns table (eligible_count integer, scored_count integer, missing_count integer, inconsistent_evidence boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  with checked as (
    select rr.id,
      private.sourcing_run_result_evaluation_complete(rr.id) complete,
      (select pg_catalog.count(*) from app.candidate_evaluations ce
        where ce.sourcing_run_result_id=rr.id) evaluation_count
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=p_run_id
      and rr.eligibility in ('eligible','awaiting_judgement')
  )
  select pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter(where complete)::integer,
    pg_catalog.count(*) filter(where not complete)::integer,
    coalesce(pg_catalog.bool_or(evaluation_count>1
      or (evaluation_count=1 and not complete)),false)
  from checked;
$function$;

comment on function private.sourcing_run_evaluation_coverage(uuid) is
  'F13 (PRO-263). Run-wide evaluation coverage. S6 (PRO-305): an awaiting_judgement row counts as eligible and missing, so a checklist run stuck in evaluating is visible to the repair door.';


insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260930000000', '20260930000000', null);

reset search_path;
reset role;

commit;
