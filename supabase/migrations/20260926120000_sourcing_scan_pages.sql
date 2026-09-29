begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-301 S2: a checklist run's search becomes a scan across provider pages.
--
-- S1 (20260925120000) made a checklist run's rows Match/Near-miss/Hidden
-- after one bounded pull -- at a low pass rate that pull cannot deliver "N
-- matches". S2 adds `execute-sourcing-scan-v1`, a new worker function with
-- one Inngest step per provider page (`retries: 3`, following
-- `evaluate-sourcing-run-v1`'s own claimed-batch-per-step shape), scanning
-- until the requested match count, pool exhaustion, a page cap of ten or a
-- credit cap stops it. `execute-sourcing-run-v1` and its single-shot
-- `claim_sourcing_run` / `complete_sourcing_run` (5-arg) / `persist_
-- sourcing_run_chunk` doors keep serving a legacy (non-checklist) version's
-- one bounded request exactly as F6 built it; this migration only adds to
-- them where explicitly noted (a defensive guard on `claim_sourcing_run`,
-- and a new duplicate-skip branch inside `persist_sourcing_run_chunk`, whose
-- return gains one column every existing caller must select by name).
--
-- Every new worker-only door is fenced by an exact job claim token and a
-- live lease, mirroring `claim_enrichment_attempt` / `settle_enrichment_
-- attempt` (20260908020500). The per-page provider-effect fence lives here
-- in SQL (`claim_provider_effect` / `complete_provider_effect` /
-- `fail_provider_effect` / `mark_provider_effect_ambiguous`, key
-- `v1|sourcing_scan_page|<page id>`, scope `provider_effect:crust`) rather
-- than in TypeScript, so a crash between the paid call and its settlement
-- can never re-issue that exact page.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. app.sourcing_runs: additive scan columns, all nullable so a legacy row
--    stays untouched.
-- ---------------------------------------------------------------------------

alter table app.sourcing_runs
  add column requested_match_count smallint,
  add column page_size smallint,
  add column scanned_count integer,
  add column match_count integer,
  add column near_miss_count integer,
  add column hidden_count integer,
  add column pool_total_count integer,
  add column credit_cap_milli bigint,
  add column stop_reason text;

alter table app.sourcing_runs
  add constraint sourcing_runs_requested_match_count_check check (
    requested_match_count is null
    or requested_match_count in (25, 50, 100, 200)
  ),
  add constraint sourcing_runs_page_size_check check (
    page_size is null or page_size = 100
  ),
  add constraint sourcing_runs_paged_pair_check check (
    (page_size is null) = (requested_match_count is null)
  ),
  add constraint sourcing_runs_scan_counts_check check (
    (scanned_count is null or scanned_count >= 0)
    and (match_count is null or match_count >= 0)
    and (near_miss_count is null or near_miss_count >= 0)
    and (hidden_count is null or hidden_count >= 0)
  ),
  add constraint sourcing_runs_pool_total_count_check check (
    pool_total_count is null or pool_total_count >= 0
  ),
  add constraint sourcing_runs_credit_cap_check check (
    credit_cap_milli is null or credit_cap_milli > 0
  ),
  add constraint sourcing_runs_stop_reason_check check (
    stop_reason is null
    or stop_reason in (
      'target_reached', 'pool_exhausted', 'credit_cap', 'page_cap', 'failed'
    )
  ),
  -- A legacy run never carries a stop reason; only a paged run can.
  add constraint sourcing_runs_stop_reason_paged_check check (
    stop_reason is null or page_size is not null
  );

comment on column app.sourcing_runs.requested_match_count is
  'S2 (PRO-301): a checklist scan''s "matches to find" target (25/50/100/200). Null for a legacy run.';
comment on column app.sourcing_runs.page_size is
  'S2 (PRO-301): fixed at 100 for a paged run; null for a legacy run, which keeps requested_batch_size instead.';
comment on column app.sourcing_runs.scanned_count is
  'S2 (PRO-301): sum of returned_count over this run''s persisted pages, quarantined rows included.';
comment on column app.sourcing_runs.credit_cap_milli is
  'S2 (PRO-301): the milli-credit ceiling a scan may not exceed before issuing its next page.';
comment on column app.sourcing_runs.stop_reason is
  'S2 (PRO-301): why a scan stopped issuing pages -- target_reached, pool_exhausted, credit_cap, page_cap, or failed (a provider failure or an ambiguous page, named more precisely by failure_code).';

-- `provider_cursor_json` was already free-form jsonb (or null); a paged run
-- now writes `{schemaVersion, cursor, state, afterPageOrdinal}` there.
comment on column app.sourcing_runs.provider_cursor_json is
  'S2 (PRO-301): for a paged run, {schemaVersion: 1, cursor, state, afterPageOrdinal} after the newest persisted page. Unused by a legacy run.';

-- ---------------------------------------------------------------------------
-- 2. app.sourcing_run_pages: one row per claimed provider page.
-- ---------------------------------------------------------------------------

create table app.sourcing_run_pages (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null references app.sourcing_runs (id) on delete restrict,
  page_ordinal integer not null check (page_ordinal > 0),
  cursor_in text,
  cursor_out text,
  cursor_state text check (
    cursor_state is null
    or cursor_state in ('more_available', 'provider_exhausted', 'unreported')
  ),
  status text not null default 'claimed' check (
    status in ('claimed', 'dispatched', 'persisted', 'failed', 'ambiguous')
  ),
  credits_used_milli bigint check (credits_used_milli is null or credits_used_milli >= 0),
  returned_count integer check (returned_count is null or returned_count >= 0),
  pool_total_count integer check (pool_total_count is null or pool_total_count >= 0),
  failure_code text,
  requirement_pass_counts_json jsonb,
  claimed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint sourcing_run_pages_pkey primary key (id),
  constraint sourcing_run_pages_run_ordinal_key unique (sourcing_run_id, page_ordinal),
  constraint sourcing_run_pages_settled_check check (
    (status in ('persisted', 'failed', 'ambiguous')) = (settled_at is not null)
  ),
  constraint sourcing_run_pages_requirement_pass_counts_check check (
    requirement_pass_counts_json is null
    or (
      pg_catalog.jsonb_typeof(requirement_pass_counts_json) = 'array'
      and pg_catalog.octet_length(requirement_pass_counts_json::text) <= 16384
    )
  )
);

create index sourcing_run_pages_run_idx
  on app.sourcing_run_pages (sourcing_run_id, page_ordinal);

alter table app.sourcing_run_pages enable row level security;
revoke all on app.sourcing_run_pages from public, anon, authenticated,
  service_role, authenticator, supabase_auth_admin, provena_web,
  provena_worker, provena_release_operator, provena_backup;
grant select on app.sourcing_run_pages to provena_backup;
create policy backup_select on app.sourcing_run_pages
  for select to provena_backup using (true);

comment on table app.sourcing_run_pages is
  'S2 (PRO-301): one row per provider page a checklist scan claimed, dispatched and settled. Worker-only; RLS on, no runtime grants but the backup role''s read.';

-- ---------------------------------------------------------------------------
-- 3. claim_sourcing_run: a defensive guard so a mis-routed legacy delivery
--    can never single-shot a paged run. The existing job_type filter in the
--    unchecked door already excludes a scan job's job_run_id from ever
--    matching here; this is a second, independent check on the run row
--    itself, following the codebase's own "fail closed even on an assumption
--    that should already hold" posture.
-- ---------------------------------------------------------------------------

create or replace function private.claim_sourcing_run(p_job_id uuid)
returns table (
  outcome text,
  job_id uuid,
  run_id uuid,
  role_id uuid,
  company_id uuid,
  requested_batch_size smallint,
  spec_json jsonb,
  claim_token uuid,
  lease_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  job_record app.job_runs%rowtype;
  company_record app.companies%rowtype;
  paged_page_size smallint;
begin
  select sr.page_size into paged_page_size
  from app.job_runs as j
  join app.sourcing_runs as sr on sr.job_run_id = j.id
  where j.id = p_job_id;

  if paged_page_size is not null then
    return query select 'not_found'::text, p_job_id, null::uuid, null::uuid,
      null::uuid, null::smallint, null::jsonb, null::uuid, null::timestamptz;
    return;
  end if;

  select sr.* into run_record from app.job_runs j join app.sourcing_runs sr
    on sr.job_run_id=j.id where j.id=p_job_id and j.job_type='execute-sourcing-run-v1';
  if run_record.id is not null then
    select c.* into company_record from app.companies c
      join app.roles r on r.company_id=c.id where r.id=run_record.role_id for share of c;
    select r.* into role_record from app.roles r where r.id=run_record.role_id
      and r.company_id=company_record.id for share;
    if role_record.status is distinct from 'active'::app.role_status
      or company_record.status is distinct from 'active'::app.company_status then
      select j.* into job_record from app.job_runs j where j.id=p_job_id for update;
      select sr.* into run_record from app.sourcing_runs sr where sr.job_run_id=p_job_id for update;
      if job_record.status in ('pending'::app.work_status,'processing'::app.work_status)
        and run_record.status in ('queued'::app.run_status,'running'::app.run_status)
      then
        perform private.settle_sourcing_run_failed(p_job_id,run_record.id,'role_inactive',null);
      end if;
      return query select 'role_inactive'::text,p_job_id,run_record.id,null::uuid,
        null::uuid,null::smallint,null::jsonb,null::uuid,null::timestamptz;
      return;
    end if;
  end if;
  return query select * from private.claim_sourcing_run_unchecked(p_job_id);
end
$function$;

comment on function private.claim_sourcing_run(uuid) is
  'Worker-only claim for a legacy single-shot run. Refuses (not_found) a job whose run is paged, defense in depth alongside the job_type filter execute-sourcing-scan-v1 jobs never satisfy.';

-- ---------------------------------------------------------------------------
-- 4. persist_sourcing_run_chunk: same 3-arg signature, extended return.
--    A cross-page duplicate (the same person already recorded on an earlier
--    page of this run) is skipped and counted rather than raising
--    sourcing_run_results_run_person_key's 23505. The return gains
--    run_duplicate_count, so this must DROP then CREATE (CREATE OR REPLACE
--    refuses a changed return type).
-- ---------------------------------------------------------------------------

drop function private.persist_sourcing_run_chunk(uuid, uuid, jsonb);

create function private.persist_sourcing_run_chunk(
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
  existing_candidacy_id uuid;
  candidacy_id_value uuid;
  suppression_id_value uuid;
  eligibility_value text;
  exclusion_reason_value text;
  opened_outcome text;
  opened_candidacy_id uuid;
  result_id_value uuid;
  snapshot_id_value uuid;
  new_checklist_evaluation_id uuid;
  observed_at_value timestamptz;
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
    candidacy_id_value := null;
    select candidacy_row.id into existing_candidacy_id
    from app.candidacies as candidacy_row
    where candidacy_row.role_id = run_record.role_id
      and candidacy_row.person_id = person_id_value
    for update;

    if existing_candidacy_id is not null then
      eligibility_value := 'duplicate';
      exclusion_reason_value := 'existing_candidacy';
    else
      suppression_id_value := private.find_person_suppression(
        (select role_row.company_id from app.roles as role_row where role_row.id = run_record.role_id),
        person_id_value
      );
      if suppression_id_value is not null then
        eligibility_value := 'suppressed';
        exclusion_reason_value := 'company_suppressed';
      else
        select opened.outcome, opened.candidacy_id
        into opened_outcome, opened_candidacy_id
        from private.open_candidacy(
          run_record.role_id, person_id_value, 'system'::app.actor_kind,
          null, null, null, null, 'sourcing_run_result', result_id_value,
          observed_at_value, run_record.correlation_id,
          pg_catalog.jsonb_build_object(
            'schemaVersion', 1, 'sourcingRunId', run_record.id
          )
        ) as opened;

        if opened_outcome = 'opened' then
          eligibility_value := 'eligible';
          exclusion_reason_value := null;
          candidacy_id_value := opened_candidacy_id;
        elsif opened_outcome = 'already_open' then
          eligibility_value := 'duplicate';
          exclusion_reason_value := 'existing_candidacy';
        else
          raise exception using errcode = '23514',
            message = 'Sourcing run result could not open its Candidacy.';
        end if;
      end if;
    end if;

    insert into app.sourcing_run_results (
      id, sourcing_run_id, role_id, strategy_version_id, person_id,
      candidacy_id, profile_snapshot_id, provider_rank, match_rank,
      match_score, signal_scores_json, band, is_net_new,
      eligibility, exclusion_reason, review_disposition, created_at
    ) values (
      result_id_value, run_record.id,
      run_record.role_id, run_record.strategy_version_id, person_id_value,
      candidacy_id_value, snapshot_id_value,
      provider_rank_value, match_rank_value, match_score_value,
      signal_scores_value, band_value, eligibility_value = 'eligible', eligibility_value,
      exclusion_reason_value,
      case when eligibility_value = 'eligible' then 'pending' else 'not_reviewable' end,
      observed_at_value
    );

    if band_value is not null and opened_outcome = 'opened' then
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
  'Worker-only, at most one hundred already-normalized and already-scored rows per call. Idempotent per (sourcing_run_id, provider_rank). S2 (PRO-301): a person already recorded on an earlier page of this run is skipped and counted in run_duplicate_count rather than raising the run''s own (sourcing_run_id, person_id) uniqueness.';

revoke all privileges on function
  private.persist_sourcing_run_chunk(uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.persist_sourcing_run_chunk(uuid, uuid, jsonb)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 5. request_sourcing_run / request_sourcing_run_unchecked: 11-arg overload
--    for a checklist (paged) request, keeping the 9-arg signature as the
--    rolling-compatibility entry point.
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
  p_credit_cap_milli bigint
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_version_id uuid;
  company_brain_version_id uuid;
  strategy_record app.strategies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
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
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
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
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, role_record.id, role_record.company_id, false,
      null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  select brain_row.current_version_id into role_brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version_id
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;

  -- A plain, unlocked read of the Role's current strategy version's own
  -- `kind`, purely to shape the idempotency hash and validate the checklist/
  -- legacy param pairing below. The authoritative approved-and-current
  -- check, the strategy row lock and the version/lock conflict check stay
  -- exactly where they were (after the idempotency dance), so a replay of
  -- an already-completed request keeps short-circuiting before either --
  -- moving that lock earlier would make a pure replay newly sensitive to
  -- strategy state that changed after the original request already
  -- succeeded, which is not what "idempotent" means here.
  select strategy_row.current_version_id into current_version_id_for_kind
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id;

  if current_version_id_for_kind is not null then
    select version_row.filters_json ->> 'kind' into spec_kind
    from app.strategy_versions as version_row
    where version_row.id = current_version_id_for_kind;
  end if;

  is_checklist := spec_kind = 'checklist';

  if is_checklist
    and (p_requested_match_count is null or p_credit_cap_milli is null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if not is_checklist
    and (p_requested_match_count is not null or p_credit_cap_milli is not null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'versionId', p_version_id,
          'batchSize', p_batch_size,
          'providerQuery', p_provider_query,
          'requestedMatchCount', p_requested_match_count,
          'creditCapMilli', p_credit_cap_milli
        )::text,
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
      null::integer, role_record.id, company_record.id, false, null::uuid;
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
      null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
  for update;

  if strategy_record.id is null
    or strategy_record.latest_approved_version_id is null
    or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'not_approved'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if strategy_record.current_version_id is distinct from p_version_id
    or (p_lock_version is not null
      and strategy_record.lock_version <> p_lock_version)
  then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  select run_row.id, run_row.status, run_row.job_run_id, job_row.status,
    job_row.lease_expires_at, coalesce(job_row.heartbeat_at, job_row.created_at)
  into active_run_id, active_run_status, active_run_job_id, active_job_status,
    active_job_lease_expires_at, active_job_last_seen_at
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.role_id = role_record.id
    and run_row.source = 'crust_search'::app.run_source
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
        null::integer, role_record.id, company_record.id, false, null::uuid;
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
        null::integer,role_record.id,company_record.id,false,null::uuid;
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
        null::integer, role_record.id, company_record.id, false, null::uuid;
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

  if is_checklist then
    job_type_value := 'execute-sourcing-scan-v1';
    event_type_value := 'provena/sourcing-scan.requested.v1';
    event_key_prefix := 'sourcing-scan.requested.v1:';
  else
    job_type_value := 'execute-sourcing-run-v1';
    event_type_value := 'provena/sourcing-run.requested.v1';
    event_key_prefix := 'sourcing-run.requested.v1:';
  end if;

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
    id, role_id, run_number, source, strategy_version_id,
    role_brain_version_id, company_brain_version_id, requested_batch_size,
    status, provider_query_json, requested_by_member_id, job_run_id,
    correlation_id, requested_match_count, page_size, credit_cap_milli
  ) values (
    new_run_id, role_record.id, next_run_number, 'crust_search'::app.run_source,
    p_version_id, role_brain_version_id, company_brain_version_id,
    case when is_checklist then 100 else p_batch_size end,
    'queued'::app.run_status, p_provider_query,
    p_actor_member_id, new_job_id, p_correlation_id,
    p_requested_match_count,
    case when is_checklist then 100 else null end,
    p_credit_cap_milli
  );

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
      'roleId', role_record.id, 'jobId', new_job_id,
      'batchSize', p_batch_size, 'runNumber', next_run_number,
      'requestedMatchCount', p_requested_match_count,
      'creditCapMilli', p_credit_cap_milli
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
    role_record.id, company_record.id, false, new_outbox_id;
end
$function$;

comment on function private.request_sourcing_run_unchecked(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint
) is
  'S2 (PRO-301): the 11-arg checklist-aware request door. Null p_requested_match_count/p_credit_cap_milli for a legacy version, both required for a checklist one -- refused otherwise. Writes an execute-sourcing-scan-v1 job and a sourcing-scan.requested.v1 outbox row for a checklist version, execute-sourcing-run-v1/sourcing-run.requested.v1 for a legacy one.';

-- Rolling-compatibility 9-arg signature: thin wrapper with both new params
-- null, so a legacy request from an old deployed caller behaves exactly as
-- request_sourcing_run_unchecked always did.
create or replace function private.request_sourcing_run_unchecked(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.request_sourcing_run_unchecked(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_version_id,
    p_lock_version, p_batch_size, p_provider_query, p_idempotency_key,
    p_correlation_id, null::integer, null::bigint
  );
$function$;

comment on function private.request_sourcing_run_unchecked(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid
) is
  'Rolling-compatibility 9-arg signature: thin wrapper over the 11-arg door with both checklist params null.';

-- The checked door: same Role/Company admission the 9-arg wrapper already
-- performs, then delegates to the 11-arg unchecked door.
create function private.request_sourcing_run(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_version_id uuid, p_lock_version bigint, p_batch_size integer,
  p_provider_query jsonb, p_idempotency_key text, p_correlation_id uuid,
  p_requested_match_count integer, p_credit_cap_milli bigint
)
returns table(outcome text,run_id uuid,job_id uuid,run_number integer,
  role_id uuid,company_id uuid,was_replayed boolean,outbox_event_id uuid)
language plpgsql volatile security definer set search_path = ''
as $function$
declare role_record app.roles%rowtype; company_record app.companies%rowtype;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,null::integer,
      null::uuid,null::uuid,false,null::uuid;
    return;
  end if;
  if p_role_id is null or p_version_id is null or p_batch_size is null
    or p_batch_size not in (100,200,300,400,500) or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key)='' or pg_catalog.length(p_idempotency_key)>200
    or p_correlation_id is null or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query)<>'object')
    or (p_requested_match_count is not null and p_requested_match_count not in (25,50,100,200))
    or (p_credit_cap_milli is not null and p_credit_cap_milli not between 1000 and 1000000)
  then
    return query select * from private.request_sourcing_run_unchecked(
      p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
      p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
      p_requested_match_count,p_credit_cap_milli);
    return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is not null then
    select c.* into company_record from app.companies c
      where c.id=role_record.company_id for share;
    select r.* into role_record from app.roles r
      where r.id=p_role_id and r.company_id=company_record.id for share;
  end if;
  if company_record.status is distinct from 'active'::app.company_status then
    return query select * from private.request_sourcing_run_unchecked(
      p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
      p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
      p_requested_match_count,p_credit_cap_milli);
    return;
  end if;
  if role_record.id is not null and role_record.status is distinct from 'active'::app.role_status then
    return query select 'role_locked'::text,null::uuid,null::uuid,null::integer,
      role_record.id,role_record.company_id,false,null::uuid;
    return;
  end if;
  return query select * from private.request_sourcing_run_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
    p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
    p_requested_match_count,p_credit_cap_milli);
end
$function$;

comment on function private.request_sourcing_run(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint
) is
  'S2 (PRO-301): the checked 11-arg request door for a checklist scan or a legacy run, deciding by the pinned strategy version''s own kind rather than trusting the caller.';

-- Rolling-compatibility 9-arg signature: thin wrapper with both new params
-- null.
create or replace function private.request_sourcing_run(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_version_id uuid, p_lock_version bigint, p_batch_size integer,
  p_provider_query jsonb, p_idempotency_key text, p_correlation_id uuid
)
returns table(outcome text,run_id uuid,job_id uuid,run_number integer,
  role_id uuid,company_id uuid,was_replayed boolean,outbox_event_id uuid)
language sql volatile security definer set search_path = ''
as $function$
  select * from private.request_sourcing_run(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_version_id,
    p_lock_version, p_batch_size, p_provider_query, p_idempotency_key,
    p_correlation_id, null::integer, null::bigint
  );
$function$;

comment on function private.request_sourcing_run(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid
) is
  'Rolling-compatibility 9-arg signature: thin wrapper over the 11-arg door with both checklist params null.';

revoke all privileges on function
  private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint),
  private.request_sourcing_run_unchecked(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

revoke all privileges on function
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint),
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint),
  private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 6. complete_sourcing_run / complete_sourcing_run_unchecked: 6-arg overload
--    for a paged run's completion. The 5-arg pair is untouched -- it keeps
--    completing a legacy run exactly as F6/F13 built it.
-- ---------------------------------------------------------------------------

create function private.complete_sourcing_run_unchecked(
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

  select pg_catalog.count(*)::integer into computed_net_new_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id
    and result_row.is_net_new;

  -- Run-wide re-rank over every non-hidden row, in the same order the
  -- results reader shows (match before near-miss, displayed score desc
  -- nulls last, provider_rank asc). A two-phase offset avoids colliding
  -- with sourcing_run_results_run_match_rank_key mid-update.
  update app.sourcing_run_results as result_row
  set match_rank = match_rank + 1000000
  where result_row.sourcing_run_id = run_record.id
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
    where result_row.sourcing_run_id = run_record.id
      and result_row.eligibility <> 'filtered'
  )
  update app.sourcing_run_results as result_row
  set match_rank = ordered.new_rank
  from ordered
  where ordered.id = result_row.id;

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

comment on function private.complete_sourcing_run_unchecked(
  uuid, uuid, integer, integer, bigint, text
) is
  'S2 (PRO-301): completes a paged run under an exact stop reason, refusing while any page is claimed/dispatched, deriving returned_count from scanned_count and re-ranking the whole run over eligibility <> filtered.';

-- The checked door: same Role/Company admission the 5-arg wrapper already
-- performs, delegating to the 6-arg unchecked door.
create function private.complete_sourcing_run(
  p_job_id uuid, p_claim_token uuid, p_returned_count integer,
  p_quarantined_count integer, p_credits_used_milli bigint, p_stop_reason text
)
returns table(outcome text,run_id uuid,net_new_count integer)
language plpgsql volatile security definer set search_path = ''
as $function$
declare run_record app.sourcing_runs%rowtype; role_record app.roles%rowtype;
  job_record app.job_runs%rowtype; company_record app.companies%rowtype;
begin
  if p_returned_count is null or p_returned_count<0
    or p_quarantined_count is null or p_quarantined_count<0
    or (p_credits_used_milli is not null and p_credits_used_milli<0) then
    raise exception using errcode='22023', message='Sourcing run completion input is invalid.';
  end if;
  select sr.* into run_record from app.sourcing_runs sr where sr.job_run_id=p_job_id;
  if run_record.id is not null then
    select c.* into company_record from app.companies c
      join app.roles r on r.company_id=c.id where r.id=run_record.role_id for share of c;
    select r.* into role_record from app.roles r where r.id=run_record.role_id
      and r.company_id=company_record.id for share;
    if role_record.status is distinct from 'active'::app.role_status
      or company_record.status is distinct from 'active'::app.company_status then
      select j.* into job_record from app.job_runs j where j.id=p_job_id for update;
      select sr.* into run_record from app.sourcing_runs sr where sr.job_run_id=p_job_id for update;
      if job_record.status='processing'::app.work_status and job_record.claim_token=p_claim_token
        and run_record.status='running'::app.run_status then
        perform private.settle_sourcing_run_failed(p_job_id,run_record.id,'role_inactive',p_credits_used_milli);
      end if;
      return query select 'role_inactive'::text,run_record.id,null::integer;
      return;
    end if;
  end if;
  return query select * from private.complete_sourcing_run_unchecked(
    p_job_id,p_claim_token,p_returned_count,p_quarantined_count,p_credits_used_milli,
    p_stop_reason);
end
$function$;

comment on function private.complete_sourcing_run(
  uuid, uuid, integer, integer, bigint, text
) is
  'S2 (PRO-301): the checked 6-arg completion door for a paged run.';

revoke all privileges on function
  private.complete_sourcing_run_unchecked(uuid,uuid,integer,integer,bigint,text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

revoke all privileges on function
  private.complete_sourcing_run(uuid,uuid,integer,integer,bigint,text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.complete_sourcing_run(uuid,uuid,integer,integer,bigint,text)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 7. claim_sourcing_run_page: the per-page claim, resume and stop-decision
--    door.
-- ---------------------------------------------------------------------------

create function private.claim_sourcing_run_page(
  p_job_id uuid,
  p_page_ordinal integer
)
returns table (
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
  next_eligible_at timestamptz
)
language plpgsql
volatile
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
  unknown_pages integer;
  known_sum bigint;
  total_credits bigint;
  effect_key text;
  effect_result record;
begin
  if p_job_id is null or p_page_ordinal is null or p_page_ordinal <= 0 then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::integer, null::smallint, null::text,
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz;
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
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'already_settled'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz;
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
      null::text, null::timestamptz;
    return;
  end if;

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
      null::timestamptz;
    return;
  end if;

  if run_record.status = 'queued'::app.run_status then
    if p_page_ordinal <> 1 then
      return query select 'not_found'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'processing'::app.work_status,
      started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null,
      execution_attempt_count = job_row.execution_attempt_count + 1
    where job_row.id = job_record.id;

    update app.sourcing_runs as run_row
    set status = 'running'::app.run_status,
      started_at = coalesce(run_row.started_at, pg_catalog.transaction_timestamp())
    where run_row.id = run_record.id;

    job_record.status := 'processing'::app.work_status;
    run_record.status := 'running'::app.run_status;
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
        null::timestamptz;
      return;
    end if;

    if page_record.status = 'persisted' then
      return query select 'already_persisted'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz;
      return;
    end if;

    if page_record.status in ('failed', 'ambiguous') then
      return query select 'already_settled'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz;
      return;
    end if;

    effect_key := 'v1|sourcing_scan_page|' || page_record.id::text;

    if page_record.status = 'dispatched' then
      perform private.mark_provider_effect_ambiguous(
        'provider_effect:crust', effect_key, 'worker_lost'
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
        null::timestamptz;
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
      null::text, null::timestamptz;
    return;
  end if;

  if p_page_ordinal <> max_ordinal_value + 1 then
    return query select 'not_found'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz;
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

  if computed_stop_reason is null and max_ordinal_value > 0 then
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

  -- The page cap: ten pages of one hundred profiles each is ~1,000
  -- profiles, approximately the 30-credit default cap at the observed
  -- 0.03 credits/result rate (plan §12). The backstop when x-credits-used
  -- is missing.
  if computed_stop_reason is null and p_page_ordinal > 10 then
    computed_stop_reason := 'page_cap';
  end if;

  if computed_stop_reason is null then
    select
      greatest(
        coalesce(pg_catalog.max(page_row.credits_used_milli), 0),
        run_record.page_size::bigint * 30
      ),
      pg_catalog.count(*) filter (where page_row.credits_used_milli is null)
    into price_value, unknown_pages
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.status = 'persisted';

    if price_value is null or price_value = 0 then
      price_value := run_record.page_size::bigint * 30;
    end if;
    unknown_pages := coalesce(unknown_pages, 0);

    if coalesce(run_record.credits_used_milli, 0)
      + unknown_pages::bigint * price_value + price_value
      > run_record.credit_cap_milli
    then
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
      computed_stop_reason, null::timestamptz;
    return;
  end if;

  new_page_id := pg_catalog.gen_random_uuid();

  admission := private.admit_crust_token_rate(new_page_id, 'search', 30, true);
  if admission ->> 'outcome' <> 'admitted' then
    gate_next_eligible_at := private.crust_discovery_timestamp(
      admission -> 'nextEligibleAt'
    );
    if gate_next_eligible_at is null then
      gate_next_eligible_at := pg_catalog.transaction_timestamp() + interval '2 minutes';
    end if;
    return query select 'waiting'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      gate_next_eligible_at;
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
    'provider_effect:crust', effect_key, effect_key, 180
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
    new_claim_token, new_lease_expires_at, null::text, null::timestamptz;
end
$function$;

comment on function private.claim_sourcing_run_page(uuid, integer) is
  'Worker-only. Claims, resumes or stops a checklist scan''s next page. Resume matrix: a claimed page is re-fenced and returned again; a dispatched page is settled ambiguous and the run failed; a persisted page reads already_persisted. A fresh page checks the stop decisions (target reached, pool exhausted, page cap, credit cap) before the token-rate gate, which may return waiting rather than failing the run.';

-- ---------------------------------------------------------------------------
-- 8. mark_sourcing_run_page_dispatched: durable intent immediately before
--    the provider call -- the line between "safe to re-issue" (claimed) and
--    "never re-issue" (dispatched).
-- ---------------------------------------------------------------------------

create function private.mark_sourcing_run_page_dispatched(
  p_job_id uuid,
  p_claim_token uuid,
  p_page_id uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  page_record app.sourcing_run_pages%rowtype;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id;

  select page_row.* into page_record
  from app.sourcing_run_pages as page_row
  where page_row.id = p_page_id
    and page_row.sourcing_run_id = run_record.id
  for update;

  if page_record.id is null then
    return query select 'stale'::text;
    return;
  end if;

  if page_record.status = 'dispatched' then
    return query select 'replayed'::text;
    return;
  end if;

  if page_record.status <> 'claimed' then
    raise exception using errcode = '55000',
      message = 'Sourcing scan page is not claimed.';
  end if;

  update app.sourcing_run_pages
  set status = 'dispatched'
  where id = p_page_id;

  update app.job_runs
  set heartbeat_at = pg_catalog.transaction_timestamp(),
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
  where id = job_record.id;

  return query select 'dispatched'::text;
end
$function$;

comment on function private.mark_sourcing_run_page_dispatched(uuid, uuid, uuid) is
  'Worker-only. Records the paid call is about to be issued, fenced by the exact claim token and a live lease. Called immediately before the provider call; never re-called for an already-dispatched page.';

-- ---------------------------------------------------------------------------
-- 9. settle_sourcing_run_page: persisted / failed / ambiguous.
-- ---------------------------------------------------------------------------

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
  p_requirement_pass_counts jsonb
)
returns table (
  outcome text,
  scanned_count integer,
  match_count integer,
  near_miss_count integer,
  hidden_count integer
)
language plpgsql
volatile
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
  if p_credits_used_milli is not null and p_credits_used_milli < 0 then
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

  if p_outcome = 'persisted' then
    update app.sourcing_run_pages
    set status = 'persisted', settled_at = pg_catalog.transaction_timestamp(),
      returned_count = p_returned_count, credits_used_milli = p_credits_used_milli,
      cursor_out = p_cursor_out, cursor_state = p_cursor_state,
      pool_total_count = p_pool_total_count,
      requirement_pass_counts_json = p_requirement_pass_counts
    where id = page_record.id;

    perform private.complete_provider_effect(
      'provider_effect:crust', effect_key, page_record.id::text, 'sourcing_run_page'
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
    returned_count = p_returned_count
  where id = page_record.id;

  if p_outcome = 'failed' then
    perform private.fail_provider_effect('provider_effect:crust', effect_key, p_failure_code);
  else
    perform private.mark_provider_effect_ambiguous(
      'provider_effect:crust', effect_key, p_failure_code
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

comment on function private.settle_sourcing_run_page(
  uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb
) is
  'Worker-only. Settles one page persisted (deriving run-wide scanned/match/near-miss/hidden/credits in SQL), failed or ambiguous (settling the whole run failed). Idempotent: a page already settled replays without writing.';

-- ---------------------------------------------------------------------------
-- 10. dead_letter_sourcing_scan: onFailure's terminal door, following
--     dead_letter_sourcing_run's own shape.
-- ---------------------------------------------------------------------------

create function private.dead_letter_sourcing_scan(
  p_job_id uuid,
  p_failure_code text default 'workflow_retries_exhausted'
)
returns table (outcome text, lease_expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  page_record app.sourcing_run_pages%rowtype;
  effect_key text;
begin
  if p_failure_code is null or p_failure_code not in (
    'configuration_unavailable','provider_authentication_failed','provider_credits_exhausted',
    'provider_not_entitled','provider_rate_limited','provider_invalid_request',
    'provider_unavailable','provider_timeout','provider_response_invalid',
    'sourcing_search_outcome_unknown','sourcing_run_spec_invalid',
    'workflow_retries_exhausted','role_inactive','sourcing_scoring_incomplete'
  ) then
    raise exception using errcode = '22023',
      message = 'Sourcing scan dead-letter failure code is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'execute-sourcing-scan-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.lease_expires_at;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  update app.job_runs
  set status = 'dead_lettered'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = p_failure_code,
    claim_token = null,
    lease_expires_at = null
  where id = p_job_id;

  if run_record.id is not null
    and run_record.status in ('queued'::app.run_status, 'running'::app.run_status)
  then
    update app.sourcing_runs
    set status = 'failed'::app.run_status,
      completed_at = pg_catalog.transaction_timestamp(),
      failure_code = p_failure_code,
      stop_reason = 'failed'
    where id = run_record.id;

    select page_row.* into page_record
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.status in ('claimed', 'dispatched')
    order by page_row.page_ordinal desc
    limit 1
    for update;

    if page_record.id is not null then
      effect_key := 'v1|sourcing_scan_page|' || page_record.id::text;
      if page_record.status = 'claimed' then
        perform private.release_provider_effect('provider_effect:crust', effect_key);
        update app.sourcing_run_pages
        set status = 'failed', settled_at = pg_catalog.transaction_timestamp(),
          failure_code = p_failure_code
        where id = page_record.id;
      else
        perform private.mark_provider_effect_ambiguous(
          'provider_effect:crust', effect_key, 'worker_lost'
        );
        update app.sourcing_run_pages
        set status = 'ambiguous', settled_at = pg_catalog.transaction_timestamp(),
          failure_code = 'sourcing_search_outcome_unknown'
        where id = page_record.id;
      end if;
    end if;
  end if;

  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

comment on function private.dead_letter_sourcing_scan(uuid, text) is
  'Terminalizes a checklist scan under the given closed failure code (default workflow_retries_exhausted, e.g. provider_rate_limited for a rate-gate horizon overrun). A leftover claimed page is released and marked failed (never dispatched); a leftover dispatched page is marked ambiguous.';

revoke all privileges on function
  private.claim_sourcing_run_page(uuid, integer),
  private.mark_sourcing_run_page_dispatched(uuid, uuid, uuid),
  private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb),
  private.dead_letter_sourcing_scan(uuid, text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.claim_sourcing_run_page(uuid, integer),
  private.mark_sourcing_run_page_dispatched(uuid, uuid, uuid),
  private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb),
  private.dead_letter_sourcing_scan(uuid, text)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 11. load_sourcing_workspace: the Sourcing tab's read gains scan progress
--     and per-requirement pass counts, summed over the run's persisted
--     pages.
-- ---------------------------------------------------------------------------

create or replace function private.load_sourcing_workspace(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_brain_approved boolean,
  strategy_id uuid,
  lock_version bigint,
  current_version_id uuid,
  latest_approved_version_id uuid,
  current_version_json jsonb,
  turns_json jsonb,
  latest_run_json jsonb,
  approval_json jsonb,
  run_active boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
  turns jsonb;
  approval jsonb;
  active_run boolean;
  latest_run jsonb;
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
      null::jsonb, null::jsonb, null::boolean;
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
      null::jsonb, null::jsonb, null::boolean;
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
    'creditCapMilli', run_row.credit_cap_milli,
    'creditsKnown', run_row.credits_used_milli is not null,
    'stopReason', run_row.stop_reason,
    'pageCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_pages as page_row
      where page_row.sourcing_run_id = run_row.id
    ),
    'strategyVersionId', run_row.strategy_version_id,
    'requirementPassCounts', coalesce((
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
  ) into latest_run
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
  order by run_row.run_number desc
  limit 1;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, latest_run,
      null::jsonb, active_run;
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
    latest_run, approval, active_run;
end
$function$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'The Sourcing tab''s read. S2 (PRO-301) widens latest_run_json with scan progress (scanned/match/near-miss/hidden/pool/credits/stop reason/page count) and per-requirement pass counts summed over the run''s persisted pages.';

-- ---------------------------------------------------------------------------
-- 12. Backfill/mirror bookkeeping: schema revision.
-- ---------------------------------------------------------------------------

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260926120000', '20260926120000', null);

reset search_path;
reset role;
commit;
