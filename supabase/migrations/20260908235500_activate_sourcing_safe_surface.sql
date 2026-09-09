-- A5-07: converge canonical identities under durable locks, turn normalized
-- Search profiles into immutable safety decisions, and expose only protected
-- result reads and exact recent-contact override confirmation.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260908235500', '20260908022000', null);

-- Unique indexes alone do not lock an absent identity. This durable subject row
-- is acquired before identity lookup so concurrent Search/import writers agree
-- on both the Person root and the order in which multi-key profiles are locked.
create table app.person_identity_subjects (
  id uuid not null default pg_catalog.gen_random_uuid(),
  kind text not null,
  provider_connection_id uuid,
  normalized_value text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint person_identity_subjects_pkey primary key (id),
  constraint person_identity_subjects_identity_key unique nulls not distinct (
    kind, provider_connection_id, normalized_value
  ),
  constraint person_identity_subjects_kind_check check (
    kind in ('linkedin_url', 'provider_person_id')
  ),
  constraint person_identity_subjects_provider_check check (
    (kind = 'provider_person_id' and provider_connection_id is not null)
    or (kind = 'linkedin_url' and provider_connection_id is null)
  ),
  constraint person_identity_subjects_value_check check (
    pg_catalog.btrim(normalized_value) <> ''
  ),
  constraint person_identity_subjects_provider_fkey foreign key (
    provider_connection_id
  ) references app.provider_connections(id) on delete restrict
);

alter table app.sourcing_runs
  add column completion_revision bigint not null default 1,
  add constraint sourcing_runs_completion_revision_check check (
    completion_revision > 0
  );

alter table app.sourcing_run_results
  add constraint sourcing_run_results_exclusion_reason_check check (
    (eligibility = 'eligible' and exclusion_reason is null)
    or (eligibility = 'suppressed'
      and exclusion_reason = 'company_suppressed')
    or (eligibility = 'recent_contact'
      and exclusion_reason = 'recent_contact_other_role')
    or (eligibility = 'duplicate'
      and exclusion_reason = 'existing_candidacy')
    or (eligibility = 'error'
      and exclusion_reason = 'identity_conflict')
  ),
  add constraint sourcing_run_results_reviewability_check check (
    (eligibility = 'eligible' and review_disposition <> 'not_reviewable')
    or (eligibility <> 'eligible' and review_disposition = 'not_reviewable')
  );

alter table app.contact_safety_checks
  add column sourcing_run_result_id uuid,
  add column overridden_check_id uuid,
  add constraint contact_safety_checks_surface_result_check check (
    (phase = 'surface' and sourcing_run_result_id is not null)
    or (phase <> 'surface' and sourcing_run_result_id is null
      and overridden_check_id is null)
  ) not valid,
  add constraint contact_safety_checks_override_source_check check (
    (outcome = 'overridden' and overridden_check_id is not null)
    or (outcome <> 'overridden' and overridden_check_id is null)
  ) not valid,
  add constraint contact_safety_checks_surface_result_fkey foreign key (
    sourcing_run_result_id, role_id, person_id
  ) references app.sourcing_run_results(id, role_id, person_id)
    on delete restrict deferrable initially deferred,
  add constraint contact_safety_checks_overridden_check_fkey foreign key (
    overridden_check_id, role_id, person_id
  ) references app.contact_safety_checks(id, role_id, person_id)
    on delete restrict deferrable initially deferred;

-- Earlier dormant surface checks are not assumed to have a result pointer.
-- All A5-07 writes satisfy the stronger constraint; validation deliberately
-- remains deferred until legacy rows, if any, have a first-class migration.

create unique index contact_safety_checks_one_override_idx
  on app.contact_safety_checks(overridden_check_id)
  where overridden_check_id is not null;
create index contact_safety_checks_surface_result_idx
  on app.contact_safety_checks(sourcing_run_result_id, checked_at desc)
  where sourcing_run_result_id is not null;

create table app.sourcing_evaluation_work_items (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_result_id uuid not null,
  sourcing_run_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  person_id uuid not null,
  candidacy_id uuid not null,
  profile_snapshot_id uuid not null,
  strategy_version_id uuid not null,
  contact_safety_check_id uuid not null,
  work_generation bigint not null default 1,
  status text not null default 'awaiting_prompt',
  scoring_policy_version integer not null,
  thresholds_version integer not null,
  scoring_cost_policy_id text not null,
  reserved_scoring_milli_credits bigint not null,
  registered_at timestamptz not null default pg_catalog.transaction_timestamp(),
  correlation_id uuid not null,
  constraint sourcing_evaluation_work_items_pkey primary key (id),
  constraint sourcing_evaluation_work_items_result_key unique (
    sourcing_run_result_id
  ),
  constraint sourcing_evaluation_work_items_id_generation_key unique (
    id, work_generation
  ),
  constraint sourcing_evaluation_work_items_status_check check (
    status in ('awaiting_prompt', 'pending', 'processing', 'succeeded',
      'failed', 'cancelled')
  ),
  constraint sourcing_evaluation_work_items_versions_check check (
    work_generation > 0 and scoring_policy_version > 0
      and thresholds_version > 0
  ),
  constraint sourcing_evaluation_work_items_cost_check check (
    reserved_scoring_milli_credits > 0
  ),
  constraint sourcing_evaluation_work_items_result_fkey foreign key (
    sourcing_run_result_id, role_id, person_id, profile_snapshot_id,
    strategy_version_id
  ) references app.sourcing_run_results(
    id, role_id, person_id, profile_snapshot_id, strategy_version_id
  ) on delete restrict,
  constraint sourcing_evaluation_work_items_run_fkey foreign key (
    sourcing_run_id, role_id, strategy_version_id
  ) references app.sourcing_runs(id, role_id, strategy_version_id)
    on delete restrict,
  constraint sourcing_evaluation_work_items_role_company_fkey foreign key (
    company_id, role_id
  ) references app.roles(company_id, id) on delete restrict,
  constraint sourcing_evaluation_work_items_candidacy_fkey foreign key (
    candidacy_id, role_id, person_id
  ) references app.candidacies(id, role_id, person_id) on delete restrict,
  constraint sourcing_evaluation_work_items_profile_fkey foreign key (
    profile_snapshot_id, person_id
  ) references app.person_profile_snapshots(id, person_id) on delete restrict,
  constraint sourcing_evaluation_work_items_check_fkey foreign key (
    contact_safety_check_id, role_id, person_id
  ) references app.contact_safety_checks(id, role_id, person_id)
    on delete restrict
);

create index sourcing_evaluation_work_items_run_status_idx
  on app.sourcing_evaluation_work_items(
    sourcing_run_id, status, registered_at, id
  );
create index sourcing_evaluation_work_items_person_status_idx
  on app.sourcing_evaluation_work_items(person_id, status, registered_at);

create table app.sourcing_run_continuations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  sourcing_run_result_id uuid not null,
  previous_completion_revision bigint not null,
  next_completion_revision bigint not null,
  previous_completed_at timestamptz not null,
  previous_returned_count integer not null,
  previous_net_new_count integer not null,
  previous_qualified_count integer not null,
  bounded_scoring_allowance_milli bigint not null,
  authorized_by_member_id uuid not null,
  contact_safety_check_id uuid not null,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  continued_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_continuations_pkey primary key (id),
  constraint sourcing_run_continuations_result_key unique (
    sourcing_run_result_id
  ),
  constraint sourcing_run_continuations_idempotency_key unique (
    authorized_by_member_id, idempotency_key
  ),
  constraint sourcing_run_continuations_revision_check check (
    previous_completion_revision > 0
      and next_completion_revision = previous_completion_revision + 1
  ),
  constraint sourcing_run_continuations_counts_check check (
    previous_returned_count >= 0 and previous_net_new_count >= 0
      and previous_qualified_count >= 0
      and previous_net_new_count <= previous_returned_count
      and previous_qualified_count <= previous_returned_count
  ),
  constraint sourcing_run_continuations_allowance_check check (
    bounded_scoring_allowance_milli > 0
  ),
  constraint sourcing_run_continuations_run_fkey foreign key (
    sourcing_run_id
  ) references app.sourcing_runs(id) on delete restrict,
  constraint sourcing_run_continuations_result_fkey foreign key (
    sourcing_run_result_id
  ) references app.sourcing_run_results(id) on delete restrict,
  constraint sourcing_run_continuations_actor_fkey foreign key (
    authorized_by_member_id
  ) references app.members(id) on delete restrict,
  constraint sourcing_run_continuations_check_fkey foreign key (
    contact_safety_check_id
  ) references app.contact_safety_checks(id) on delete restrict
);

alter table app.strategy_expansion_proposals
  add column basis_invalidated_at timestamptz,
  add column basis_invalidation_reason text,
  add constraint strategy_expansion_proposals_basis_invalidation_check check (
    (basis_invalidated_at is null and basis_invalidation_reason is null)
    or (basis_invalidated_at is not null
      and basis_invalidation_reason = 'sourcing_run_continued')
  );

alter table app.strategy_feedback_reviews
  add column basis_invalidated_at timestamptz,
  add column basis_invalidation_reason text,
  add constraint strategy_feedback_reviews_basis_invalidation_check check (
    (basis_invalidated_at is null and basis_invalidation_reason is null)
    or (basis_invalidated_at is not null
      and basis_invalidation_reason = 'sourcing_run_continued')
  );

create function private.lock_person_identity_subjects(
  p_provider_connection_id uuid,
  p_provider_person_id text,
  p_linkedin_url text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  identity_record record;
begin
  if p_provider_person_id is null and p_linkedin_url is null then
    raise exception using errcode='22023',
      message='At least one canonical Person identity is required.';
  end if;
  if p_provider_person_id is not null and p_provider_connection_id is null then
    raise exception using errcode='22023',
      message='Provider Person identity requires its connection.';
  end if;
  for identity_record in
    select identity.kind, identity.provider_connection_id,
      identity.normalized_value
    from (
      select 'linkedin_url'::text as kind, null::uuid as provider_connection_id,
        p_linkedin_url as normalized_value
      where p_linkedin_url is not null
      union all
      select 'provider_person_id'::text, p_provider_connection_id,
        p_provider_person_id
      where p_provider_person_id is not null
    ) identity
    order by identity.kind, identity.provider_connection_id,
      identity.normalized_value
  loop
    insert into app.person_identity_subjects(
      kind, provider_connection_id, normalized_value
    ) values (
      identity_record.kind, identity_record.provider_connection_id,
      identity_record.normalized_value
    ) on conflict (
      kind, provider_connection_id, normalized_value
    ) do nothing;
    perform 1 from app.person_identity_subjects subject_row
    where subject_row.kind=identity_record.kind
      and subject_row.provider_connection_id
        is not distinct from identity_record.provider_connection_id
      and subject_row.normalized_value=identity_record.normalized_value
    for update;
  end loop;
end
$function$;

-- Forward-patch the A5-06 writer in place without editing its migration. The
-- marker is intentionally exact: drift stops the migration instead of leaving
-- the only live Search identity writer with an absent-key race.
do $patch$
declare
  definition text;
  marker text := '    select identifier.* into provider_identifier';
  replacement text := '    perform private.lock_person_identity_subjects(' ||
    'connection_record.id,row_record.provider_person_id,' ||
    'row_record.professional_network_url);' || chr(10) ||
    '    select identifier.* into provider_identifier';
begin
  select pg_catalog.pg_get_functiondef(
    'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,uuid)'::regprocedure
  ) into definition;
  if pg_catalog.strpos(definition,'private.lock_person_identity_subjects(')=0 then
    if pg_catalog.strpos(definition,marker)=0 then
      raise exception using errcode='55000',
        message='A5-06 ingestion identity seam drifted.';
    end if;
    execute pg_catalog.replace(definition, marker, replacement);
  end if;
end
$patch$;

create function private.find_recent_sourcing_contact(
  p_company_id uuid,
  p_person_id uuid,
  p_current_role_id uuid,
  p_checked_at timestamptz
)
returns uuid
language sql
stable
set search_path = ''
as $function$
  select message_row.id
  from app.messages message_row
  where message_row.company_id=p_company_id
    and message_row.person_id=p_person_id
    and message_row.role_id<>p_current_role_id
    and message_row.direction='outbound'
    and message_row.channel in ('email','linkedin')
    and message_row.sent_at is not null
    and message_row.sent_at>p_checked_at-pg_catalog.make_interval(days=>90)
    and message_row.sent_at<=p_checked_at
  order by message_row.sent_at desc, message_row.id
  limit 1
$function$;

create function private.sourcing_surface_identifier_hashes(p_person_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'kind', identifier.kind,
      'sha256', pg_catalog.encode(
        extensions.digest(identifier.normalized_value,'sha256'),'hex'
      )
    ) order by identifier.kind, identifier.normalized_value
  ),'[]'::jsonb)
  from (
    select 'person'::text kind, p_person_id::text normalized_value
    union
    select actual.kind, actual.normalized_value
    from private.person_contact_identifiers(p_person_id) actual
  ) identifier
$function$;

create function private.sourcing_surface_state_token(
  p_result_id uuid,
  p_check_id uuid
)
returns text
language sql
stable
set search_path = ''
as $function$
  select private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,
      'resultId',result_row.id,
      'eligibility',result_row.eligibility,
      'candidacyId',result_row.candidacy_id,
      'contactSafetyCheckId',check_row.id,
      'checkedAt',check_row.checked_at,
      'recentMessageId',check_row.recent_contact_message_id,
      'matchedSuppressionId',check_row.matched_suppression_id,
      'outcome',check_row.outcome,
      'messageSentAt',message_row.sent_at
    )
  ))
  from app.sourcing_run_results result_row
  join app.contact_safety_checks check_row
    on check_row.id=p_check_id
    and check_row.sourcing_run_result_id=result_row.id
  left join app.messages message_row
    on message_row.id=check_row.recent_contact_message_id
  where result_row.id=p_result_id
$function$;

create function private.register_sourcing_evaluation_work(
  p_sourcing_run_result_id uuid,
  p_contact_safety_check_id uuid,
  p_correlation_id uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  result_record app.sourcing_run_results%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  role_company_id uuid;
  existing_record app.sourcing_evaluation_work_items%rowtype;
  reserve_value bigint;
  new_id uuid:=pg_catalog.gen_random_uuid();
begin
  if p_sourcing_run_result_id is null or p_contact_safety_check_id is null
    or p_correlation_id is null then
    raise exception using errcode='22023',
      message='Evaluation work requires exact result, safety and correlation.';
  end if;
  select result_row.* into result_record
  from app.sourcing_run_results result_row
  where result_row.id=p_sourcing_run_result_id for update;
  if result_record.id is null or result_record.eligibility<>'eligible'
    or result_record.candidacy_id is null
    or result_record.contact_safety_check_id
      is distinct from p_contact_safety_check_id then
    raise exception using errcode='23514',
      message='Only an exact eligible surface proof can register evaluation.';
  end if;
  select detail_row.* into detail_record
  from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=result_record.sourcing_run_id;
  select role_row.company_id into role_company_id
  from app.roles role_row where role_row.id=result_record.role_id;
  if detail_record.sourcing_run_id is null
    or detail_record.role_id<>result_record.role_id
    or detail_record.strategy_version_id<>result_record.strategy_version_id
    or role_company_id is null then
    raise exception using errcode='23514',
      message='Evaluation work provenance is unavailable.';
  end if;
  reserve_value:=greatest(
    1::bigint,
    detail_record.scoring_maximum_milli_credits /
      (select requested_batch_size from app.sourcing_runs
        where id=result_record.sourcing_run_id)
  );
  if coalesce((select pg_catalog.sum(work_row.reserved_scoring_milli_credits)
      from app.sourcing_evaluation_work_items work_row
      where work_row.sourcing_run_id=result_record.sourcing_run_id),0)
      +reserve_value>detail_record.scoring_maximum_milli_credits then
    raise exception using errcode='23514',
      message='Pinned scoring allowance is exhausted.';
  end if;
  insert into app.sourcing_evaluation_work_items(
    id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,person_id,
    candidacy_id,profile_snapshot_id,strategy_version_id,
    contact_safety_check_id,scoring_policy_version,thresholds_version,
    scoring_cost_policy_id,reserved_scoring_milli_credits,correlation_id
  ) values (
    new_id,result_record.id,result_record.sourcing_run_id,result_record.role_id,
    role_company_id,result_record.person_id,result_record.candidacy_id,
    result_record.profile_snapshot_id,result_record.strategy_version_id,
    p_contact_safety_check_id,detail_record.scoring_policy_version,
    detail_record.thresholds_version,detail_record.scoring_cost_policy_id,
    reserve_value,p_correlation_id
  ) on conflict(sourcing_run_result_id) do nothing
  returning * into existing_record;
  if existing_record.id is null then
    select work_row.* into existing_record
    from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_result_id=p_sourcing_run_result_id
    for update;
    if existing_record.contact_safety_check_id
        is distinct from p_contact_safety_check_id
      or existing_record.profile_snapshot_id
        is distinct from result_record.profile_snapshot_id
      or existing_record.strategy_version_id
        is distinct from result_record.strategy_version_id then
      raise exception using errcode='23514',
        message='Existing evaluation intent has different provenance.';
    end if;
  end if;
  return existing_record.id;
end
$function$;

create function private.surface_sourcing_run_results(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_maximum_rows integer,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  receipt_record app.sourcing_search_receipts%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  reference_record app.sourcing_search_profile_references%rowtype;
  existing_candidacy app.candidacies%rowtype;
  opened record;
  safety_subject record;
  selected_people uuid[];
  result_id_value uuid;
  check_id_value uuid;
  work_id_value uuid;
  suppression_id_value uuid;
  recent_message_id_value uuid;
  eligibility_value text;
  exclusion_reason_value text;
  candidacy_id_value uuid;
  state_event_id_value uuid;
  advanced_count_value integer:=0;
  now_value timestamptz:=pg_catalog.transaction_timestamp();
  remaining_count_value integer;
  eligible_count_value integer;
  excluded_count_value integer;
  evaluation_work_count_value integer;
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_expected_generation<1 or p_correlation_id is null
    or p_maximum_rows not between 1 and 50 then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale'
    );
  end if;
  select run_row.* into run_record
  from app.sourcing_runs run_row where run_row.id=p_sourcing_run_id;
  if run_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found'
    );
  end if;
  select role_row.* into role_record
  from app.roles role_row where role_row.id=run_record.role_id;
  select company_row.* into company_record
  from app.companies company_row where company_row.id=role_record.company_id
  for update;
  select role_row.* into role_record
  from app.roles role_row where role_row.id=run_record.role_id
    and role_row.company_id=company_record.id for update;
  select run_row.* into run_record
  from app.sourcing_runs run_row where run_row.id=p_sourcing_run_id
    and run_row.role_id=role_record.id for update;
  select detail_row.* into detail_record
  from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=run_record.id;
  if company_record.id is null or company_record.status<>'active'
    or role_record.id is null or role_record.status<>'active'
    or role_record.archived_at is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','inactive'
    );
  end if;
  if run_record.source<>'crust_search'
    or run_record.status<>'evaluating'
    or detail_record.sourcing_run_id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','inactive'
    );
  end if;
  if detail_record.work_generation<>p_expected_generation
    or not exists (
      select 1 from app.job_runs job_row
      where job_row.id=detail_record.job_run_id
        and job_row.correlation_id=p_correlation_id
    ) then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale'
    );
  end if;
  select receipt_row.* into receipt_record
  from app.sourcing_search_receipts receipt_row
  where receipt_row.sourcing_run_id=run_record.id
    and receipt_row.generation=p_expected_generation
    and receipt_row.selected_for_ingestion;
  if receipt_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale'
    );
  end if;
  if receipt_record.ingestion_state<>'completed' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','inactive'
    );
  end if;

  select pg_catalog.array_agg(selected.person_id order by selected.person_id)
  into selected_people
  from (
    select distinct reference_row.person_id
    from app.sourcing_search_profile_references reference_row
    where reference_row.sourcing_run_id=p_sourcing_run_id
      and not exists (
        select 1 from app.sourcing_run_results result_row
        where result_row.sourcing_run_id=p_sourcing_run_id
          and result_row.person_id=reference_row.person_id
      )
    order by reference_row.person_id
    limit p_maximum_rows
  ) selected;
  if pg_catalog.cardinality(selected_people)>0 then
    perform 1 from app.people person_row
    where person_row.id=any(selected_people)
    order by person_row.id for no key update;
    for safety_subject in
      select 'person'::text kind, person_id::text key
      from pg_catalog.unnest(selected_people) people(person_id)
      union
      select actual.kind, actual.normalized_value
      from pg_catalog.unnest(selected_people) people(person_id)
      cross join lateral private.person_contact_identifiers(person_id) actual
      order by kind,key
    loop
      insert into app.contact_safety_subjects(
        company_id,subject_kind,subject_key
      ) values (
        company_record.id,safety_subject.kind,safety_subject.key
      ) on conflict(company_id,subject_kind,subject_key) do nothing;
      perform 1 from app.contact_safety_subjects subject_row
      where subject_row.company_id=company_record.id
        and subject_row.subject_kind=safety_subject.kind
        and subject_row.subject_key=safety_subject.key
      for update;
    end loop;
    perform 1 from app.candidacies candidacy_row
    where candidacy_row.role_id=role_record.id
      and candidacy_row.person_id=any(selected_people)
    order by candidacy_row.id for update;
  end if;

  for reference_record in
    select reference_row.*
    from app.sourcing_search_profile_references reference_row
    where reference_row.sourcing_run_id=p_sourcing_run_id
      and reference_row.person_id=any(coalesce(selected_people,array[]::uuid[]))
      and not exists (
        select 1 from app.sourcing_run_results result_row
        where result_row.sourcing_run_id=p_sourcing_run_id
          and result_row.person_id=reference_row.person_id
      )
    order by reference_row.provider_rank,reference_row.id
    for update
  loop
    advanced_count_value:=advanced_count_value+1;
    result_id_value:=pg_catalog.gen_random_uuid();
    check_id_value:=pg_catalog.gen_random_uuid();
    work_id_value:=null;
    candidacy_id_value:=null;
    state_event_id_value:=null;
    select candidacy_row.* into existing_candidacy
    from app.candidacies candidacy_row
    where candidacy_row.role_id=role_record.id
      and candidacy_row.person_id=reference_record.person_id
    for update;
    begin
      suppression_id_value:=private.find_person_suppression(
        company_record.id,reference_record.person_id
      );
      recent_message_id_value:=private.find_recent_sourcing_contact(
        company_record.id,reference_record.person_id,role_record.id,now_value
      );
    exception when serialization_failure or deadlock_detected then
      raise;
    when others then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','unavailable'
      );
    end;

    if existing_candidacy.id is not null then
      eligibility_value:='duplicate';
      exclusion_reason_value:='existing_candidacy';
    elsif suppression_id_value is not null then
      eligibility_value:='suppressed';
      exclusion_reason_value:='company_suppressed';
    elsif recent_message_id_value is not null then
      eligibility_value:='recent_contact';
      exclusion_reason_value:='recent_contact_other_role';
    else
      select * into opened from private.open_candidacy(
        role_record.id,reference_record.person_id,'system',null,null,null,null,
        'sourcing_run_result',result_id_value,now_value,p_correlation_id,
        pg_catalog.jsonb_build_object(
          'schemaVersion',1,'sourcingRunId',run_record.id,
          'sourcingRunResultId',result_id_value
        )
      );
      if opened.outcome='opened' then
        eligibility_value:='eligible';
        exclusion_reason_value:=null;
        candidacy_id_value:=opened.candidacy_id;
        state_event_id_value:=opened.state_event_id;
      elsif opened.outcome='already_open' then
        eligibility_value:='duplicate';
        exclusion_reason_value:='existing_candidacy';
      else
        raise exception using errcode='23514',
          message='Eligible sourcing result could not open its Candidacy.';
      end if;
    end if;

    insert into app.sourcing_run_results(
      id,sourcing_run_id,role_id,strategy_version_id,person_id,
      candidacy_id,profile_snapshot_id,provider_rank,is_net_new,
      eligibility,exclusion_reason,review_disposition,created_at
    ) values (
      result_id_value,run_record.id,role_record.id,
      run_record.strategy_version_id,reference_record.person_id,
      candidacy_id_value,reference_record.profile_snapshot_id,
      reference_record.provider_rank,eligibility_value='eligible',
      eligibility_value,exclusion_reason_value,
      case when eligibility_value='eligible' then 'pending'
        else 'not_reviewable' end,now_value
    ) on conflict(sourcing_run_id,person_id) do nothing;
    if not found then
      continue;
    end if;
    insert into app.contact_safety_checks(
      id,company_id,person_id,candidacy_id,role_id,phase,
      matched_suppression_id,recent_contact_message_id,contact_window_days,
      outcome,checked_identifier_hashes_json,checked_at,correlation_id,
      sourcing_run_result_id
    ) values (
      check_id_value,company_record.id,reference_record.person_id,
      candidacy_id_value,role_record.id,'surface',suppression_id_value,
      recent_message_id_value,90,
      case when suppression_id_value is null
          and recent_message_id_value is null then 'allowed' else 'blocked' end,
      private.sourcing_surface_identifier_hashes(reference_record.person_id),
      now_value,p_correlation_id,result_id_value
    );
    update app.sourcing_run_results result_row
    set contact_safety_check_id=check_id_value
    where result_row.id=result_id_value;
    if eligibility_value='eligible' then
      work_id_value:=private.register_sourcing_evaluation_work(
        result_id_value,check_id_value,p_correlation_id
      );
      if work_id_value is null or state_event_id_value is null then
        raise exception using errcode='23514',
          message='Eligible sourcing result is missing atomic work or event.';
      end if;
    end if;
  end loop;

  select pg_catalog.count(*)::integer into remaining_count_value
  from app.sourcing_search_profile_references reference_row
  where reference_row.sourcing_run_id=p_sourcing_run_id
    and not exists (
      select 1 from app.sourcing_run_results result_row
      where result_row.sourcing_run_id=p_sourcing_run_id
        and result_row.person_id=reference_row.person_id
    );
  select pg_catalog.count(*) filter(where result_row.eligibility='eligible')::integer,
    pg_catalog.count(*) filter(where result_row.eligibility<>'eligible')::integer
  into eligible_count_value,excluded_count_value
  from app.sourcing_run_results result_row
  where result_row.sourcing_run_id=p_sourcing_run_id;
  select pg_catalog.count(*)::integer into evaluation_work_count_value
  from app.sourcing_evaluation_work_items work_row
  where work_row.sourcing_run_id=p_sourcing_run_id;
  update app.sourcing_runs run_row
  set net_new_count=eligible_count_value
  where run_row.id=p_sourcing_run_id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'outcome',case when remaining_count_value=0 then 'completed'
      else 'advanced' end,
    'sourcingRunId',p_sourcing_run_id,
    'advancedCount',advanced_count_value,
    'remainingCount',remaining_count_value,
    'eligibleCount',eligible_count_value,
    'excludedCount',excluded_count_value,
    'evaluationWorkCount',evaluation_work_count_value
  );
end
$function$;

create function private.load_sourcing_surface_snapshot(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  results_json jsonb;
  identity_conflicts_json jsonb;
begin
  perform 1 from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active';
  if not found then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','forbidden'
    );
  end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id;
  if role_record.id is null or run_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found'
    );
  end if;
  select coalesce(pg_catalog.jsonb_agg(projected.row_json
    order by projected.provider_rank nulls last,projected.result_id),'[]'::jsonb)
  into results_json
  from (
    select result_row.id result_id,result_row.provider_rank,
      pg_catalog.jsonb_build_object(
        'id',result_row.id,
        'personId',result_row.person_id,
        'profileSnapshotId',result_row.profile_snapshot_id,
        'candidacyId',result_row.candidacy_id,
        'evaluationWorkItemId',work_row.id,
        'providerRank',result_row.provider_rank,
        'display',pg_catalog.jsonb_build_object(
          'fullName',snapshot.full_name,
          'headline',snapshot.current_headline,
          'currentCompanyName',snapshot.current_company_name,
          'currentTitle',snapshot.current_title,
          'location',coalesce(
            snapshot.profile_json#>>'{location,value}',snapshot.country_code
          )
        ),
        'eligibility',result_row.eligibility,
        'exclusionReason',result_row.exclusion_reason,
        'reviewDisposition',result_row.review_disposition,
        'currentReviewability',case
          when suppression.id is not null then 'suppressed'
          when result_row.eligibility='eligible' then 'reviewable'
          else 'not_reviewable' end,
        'currentSuppression',case when suppression.id is null then null
          else pg_catalog.jsonb_build_object('suppressionId',suppression.id) end,
        'recentContact',case when safety.recent_contact_message_id is null
          then null else pg_catalog.jsonb_build_object(
            'contactSafetyCheckId',safety.id,
            'messageId',message_row.id,
            'otherRoleId',message_row.role_id,
            'channel',message_row.channel,
            'sentAt',message_row.sent_at,
            'checkedAt',safety.checked_at,
            'windowDays',safety.contact_window_days,
            'expectedStateToken',private.sourcing_surface_state_token(
              result_row.id,safety.id
            )
          ) end
      ) row_json
    from app.sourcing_run_results result_row
    join app.person_profile_snapshots snapshot
      on snapshot.id=result_row.profile_snapshot_id
      and snapshot.person_id=result_row.person_id
    left join app.contact_safety_checks safety
      on safety.id=result_row.contact_safety_check_id
      and safety.sourcing_run_result_id=result_row.id
    left join app.messages message_row
      on message_row.id=safety.recent_contact_message_id
    left join app.sourcing_evaluation_work_items work_row
      on work_row.sourcing_run_result_id=result_row.id
    left join lateral (
      select suppression_row.id
      from app.company_suppressions suppression_row
      where suppression_row.id=private.find_person_suppression(
        role_record.company_id,result_row.person_id
      )
    ) suppression on true
    where result_row.sourcing_run_id=run_record.id
  ) projected;
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id',conflict.id,'providerOrdinal',conflict.provider_ordinal,
      'displayName',conflict.display_name
    ) order by conflict.provider_ordinal,conflict.id
  ),'[]'::jsonb) into identity_conflicts_json
  from (
    select receipt_row.id,receipt_row.provider_ordinal,
      case
        when private.sourcing_search_profile_record_valid(
            receipt_row.profile_json
          )
          and pg_catalog.jsonb_typeof(
            receipt_row.profile_json#>'{snapshot,fullName,value}'
          )='string'
          and pg_catalog.length(pg_catalog.btrim(
            receipt_row.profile_json#>>'{snapshot,fullName,value}'
          )) between 1 and 500
        then pg_catalog.btrim(
          receipt_row.profile_json#>>'{snapshot,fullName,value}'
        )
        else null
      end display_name
    from app.sourcing_run_jobs detail_row
    join app.sourcing_search_receipts receipt
      on receipt.sourcing_run_id=detail_row.sourcing_run_id
      and receipt.generation=detail_row.work_generation
      and receipt.selected_for_ingestion
    join app.sourcing_search_receipt_rows receipt_row
      on receipt_row.receipt_id=receipt.id
    where detail_row.sourcing_run_id=run_record.id
      and receipt_row.state='quarantined'
      and receipt_row.quarantine_reason='identity_conflict'
    union all
    select quarantine_row.id,quarantine_row.provider_ordinal,null::text
    from app.sourcing_run_jobs detail_row
    join app.sourcing_search_receipts receipt
      on receipt.sourcing_run_id=detail_row.sourcing_run_id
      and receipt.generation=detail_row.work_generation
      and receipt.selected_for_ingestion
    join app.sourcing_search_quarantines quarantine_row
      on quarantine_row.receipt_id=receipt.id
    where detail_row.sourcing_run_id=run_record.id
      and quarantine_row.reason='identity_conflict'
  ) conflict;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready',
    'roleId',role_record.id,'companyId',role_record.company_id,
    'run',pg_catalog.jsonb_build_object(
      'id',run_record.id,'runNumber',run_record.run_number,
      'status',run_record.status,'source',run_record.source,
      'isLatest',not exists(
        select 1 from app.sourcing_runs newer
        where newer.role_id=run_record.role_id
          and newer.run_number>run_record.run_number
      )
    ),
    'results',results_json,'identityConflicts',identity_conflicts_json
  );
end
$function$;

create function private.confirm_recent_contact_override(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_company_id uuid,
  p_sourcing_run_id uuid,
  p_sourcing_run_result_id uuid,
  p_person_id uuid,
  p_expected_contact_safety_check_id uuid,
  p_expected_recent_contact_message_id uuid,
  p_expected_state_token text,
  p_reason text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  member_record app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  result_record app.sourcing_run_results%rowtype;
  check_record app.contact_safety_checks%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  safety_subject record;
  opened record;
  current_message_id uuid;
  suppression_id_value uuid;
  new_check_id uuid:=pg_catalog.gen_random_uuid();
  work_id_value uuid;
  reserve_value bigint;
  state_event_id_value uuid;
  request_scope text;
  request_hash text;
  normalized_reason text:=nullif(pg_catalog.btrim(p_reason),'');
  response jsonb;
  continued boolean:=false;
  now_value timestamptz:=pg_catalog.transaction_timestamp();
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_company_id is null
    or p_sourcing_run_id is null or p_sourcing_run_result_id is null
    or p_person_id is null or p_expected_contact_safety_check_id is null
    or p_expected_recent_contact_message_id is null
    or p_expected_state_token !~ '^[0-9a-f]{64}$'
    or normalized_reason is null or pg_catalog.length(normalized_reason)>2000
    or p_idempotency_key is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','invalid_request'
    );
  end if;
  select member_row.* into member_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active' for share;
  if member_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','actor_forbidden'
    );
  end if;

  select company_row.* into company_record from app.companies company_row
  where company_row.id=p_company_id for update;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id and role_row.company_id=p_company_id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id
  for update;
  if company_record.id is null or role_record.id is null
    or run_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found'
    );
  end if;
  if company_record.status<>'active'
    or role_record.status<>'active' or role_record.archived_at is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','inactive'
    );
  end if;
  perform 1 from app.people person_row
  where person_row.id=p_person_id for no key update;
  if not found then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found'
    );
  end if;
  for safety_subject in
    select 'person'::text kind,p_person_id::text key
    union
    select actual.kind,actual.normalized_value
    from private.person_contact_identifiers(p_person_id) actual
    order by kind,key
  loop
    insert into app.contact_safety_subjects(
      company_id,subject_kind,subject_key
    ) values (
      p_company_id,safety_subject.kind,safety_subject.key
    ) on conflict(company_id,subject_kind,subject_key) do nothing;
    perform 1 from app.contact_safety_subjects subject_row
    where subject_row.company_id=p_company_id
      and subject_row.subject_kind=safety_subject.kind
      and subject_row.subject_key=safety_subject.key
    for update;
  end loop;
  perform 1 from app.candidacies candidacy_row
  where candidacy_row.role_id=p_role_id
    and candidacy_row.person_id=p_person_id
  order by candidacy_row.id for update;
  select result_row.* into result_record
  from app.sourcing_run_results result_row
  where result_row.id=p_sourcing_run_result_id
    and result_row.sourcing_run_id=p_sourcing_run_id
    and result_row.role_id=p_role_id and result_row.person_id=p_person_id
  for update;
  select check_row.* into check_record
  from app.contact_safety_checks check_row
  where check_row.id=p_expected_contact_safety_check_id
    and check_row.sourcing_run_result_id=p_sourcing_run_result_id
    and check_row.company_id=p_company_id and check_row.role_id=p_role_id
    and check_row.person_id=p_person_id for update;
  if result_record.id is null or check_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found'
    );
  end if;

  request_scope:='sourcing_surface_override:'||p_actor_member_id::text
    ||':'||p_role_id::text;
  request_hash:=private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'roleId',p_role_id,'companyId',p_company_id,
      'sourcingRunId',p_sourcing_run_id,
      'sourcingRunResultId',p_sourcing_run_result_id,
      'personId',p_person_id,
      'contactSafetyCheckId',p_expected_contact_safety_check_id,
      'recentContactMessageId',p_expected_recent_contact_message_id,
      'expectedStateToken',p_expected_state_token,'reason',normalized_reason
    )
  ));
  select record_row.* into idempotency_record
  from app.idempotency_records record_row
  where record_row.scope=request_scope
    and record_row.idempotency_key=p_idempotency_key::text
    and record_row.expires_at>now_value
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status<>'completed'
      or idempotency_record.resource_type<>'sourcing_run_result'
      or idempotency_record.resource_id<>p_sourcing_run_result_id then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','idempotency_conflict'
      );
    end if;
    return idempotency_record.response_json
      ||pg_catalog.jsonb_build_object('outcome','replayed');
  end if;
  if result_record.eligibility<>'recent_contact'
    or result_record.candidacy_id is not null
    or result_record.review_disposition<>'not_reviewable'
    or result_record.contact_safety_check_id<>check_record.id
    or check_record.outcome<>'blocked'
    or check_record.matched_suppression_id is not null
    or check_record.recent_contact_message_id
      <>p_expected_recent_contact_message_id
    or private.sourcing_surface_state_token(
      result_record.id,check_record.id
    )<>p_expected_state_token then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale'
    );
  end if;

  delete from app.idempotency_records expired
  where expired.scope=request_scope
    and expired.idempotency_key=p_idempotency_key::text
    and expired.expires_at<=now_value
    and expired.status in ('completed','failed');
  insert into app.idempotency_records(
    scope,idempotency_key,request_hash,status,started_at,expires_at
  ) values (
    request_scope,p_idempotency_key::text,request_hash,'processing',now_value,
    now_value+interval '24 hours'
  ) on conflict(scope,idempotency_key) do nothing
  returning * into idempotency_record;
  if idempotency_record.id is null then
    select record_row.* into idempotency_record
    from app.idempotency_records record_row
    where record_row.scope=request_scope
      and record_row.idempotency_key=p_idempotency_key::text for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status<>'completed'
      or idempotency_record.resource_type<>'sourcing_run_result'
      or idempotency_record.resource_id<>p_sourcing_run_result_id then
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','idempotency_conflict'
      );
    end if;
    return idempotency_record.response_json
      ||pg_catalog.jsonb_build_object('outcome','replayed');
  end if;

  suppression_id_value:=private.find_person_suppression(
    p_company_id,p_person_id
  );
  if suppression_id_value is not null then
    delete from app.idempotency_records where id=idempotency_record.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','suppressed'
    );
  end if;
  current_message_id:=private.find_recent_sourcing_contact(
    p_company_id,p_person_id,p_role_id,now_value
  );
  if current_message_id is distinct from p_expected_recent_contact_message_id
  then
    delete from app.idempotency_records where id=idempotency_record.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale'
    );
  end if;
  select detail_row.* into detail_record
  from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=p_sourcing_run_id;
  reserve_value:=greatest(
    1::bigint,detail_record.scoring_maximum_milli_credits/
      run_record.requested_batch_size
  );
  if detail_record.sourcing_run_id is null
    or coalesce((select pg_catalog.sum(
        work_row.reserved_scoring_milli_credits
      ) from app.sourcing_evaluation_work_items work_row
      where work_row.sourcing_run_id=p_sourcing_run_id),0)+reserve_value
        >detail_record.scoring_maximum_milli_credits then
    delete from app.idempotency_records where id=idempotency_record.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','budget_unavailable'
    );
  end if;

  if run_record.status='completed' then
    if exists(
      select 1 from app.sourcing_runs newer
      where newer.role_id=p_role_id and newer.run_number>run_record.run_number
    ) then
      delete from app.idempotency_records where id=idempotency_record.id;
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','not_latest'
      );
    end if;
    if exists(
      select 1 from app.sourcing_runs active_run
      where active_run.role_id=p_role_id and active_run.id<>run_record.id
        and active_run.source='crust_search'
        and active_run.status in (
          'queued','running','evaluating','partially_completed'
        )
    ) then
      delete from app.idempotency_records where id=idempotency_record.id;
      return pg_catalog.jsonb_build_object(
        'schemaVersion',1,'outcome','active_run_exists'
      );
    end if;
    insert into app.sourcing_run_continuations(
      sourcing_run_id,sourcing_run_result_id,previous_completion_revision,
      next_completion_revision,previous_completed_at,
      previous_returned_count,previous_net_new_count,
      previous_qualified_count,bounded_scoring_allowance_milli,
      authorized_by_member_id,contact_safety_check_id,idempotency_key,
      correlation_id,continued_at
    ) values (
      run_record.id,result_record.id,run_record.completion_revision,
      run_record.completion_revision+1,run_record.completed_at,
      run_record.returned_count,run_record.net_new_count,
      run_record.qualified_count,reserve_value,member_record.id,
      check_record.id,p_idempotency_key,p_correlation_id,now_value
    );
    update app.sourcing_runs run_row
    set status='evaluating',completed_at=null,failure_code=null,
      failure_detail=null,completion_revision=run_row.completion_revision+1
    where run_row.id=run_record.id;
    update app.strategy_expansion_proposals proposal
    set basis_invalidated_at=now_value,
      basis_invalidation_reason='sourcing_run_continued'
    where proposal.triggering_run_id=run_record.id
      and proposal.status='pending' and proposal.basis_invalidated_at is null;
    update app.strategy_feedback_reviews review_row
    set basis_invalidated_at=now_value,
      basis_invalidation_reason='sourcing_run_continued'
    where review_row.after_sourcing_run_id=run_record.id
      and review_row.status='pending'
      and review_row.basis_invalidated_at is null;
    continued:=true;
  elsif run_record.status<>'evaluating' then
    delete from app.idempotency_records where id=idempotency_record.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','inactive'
    );
  end if;

  select * into opened from private.open_candidacy(
    p_role_id,p_person_id,'member',member_record.id,null,null,null,
    'sourcing_run_result',result_record.id,now_value,p_correlation_id,
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'sourcingRunId',run_record.id,
      'sourcingRunResultId',result_record.id,
      'recentContactOverrideCheckId',new_check_id
    )
  );
  if opened.outcome<>'opened' then
    raise exception using errcode='23514',
      message='Recent-contact override could not open its Candidacy.';
  end if;
  state_event_id_value:=opened.state_event_id;
  insert into app.contact_safety_checks(
    id,company_id,person_id,candidacy_id,role_id,phase,
    recent_contact_message_id,contact_window_days,outcome,
    checked_identifier_hashes_json,override_by_member_id,override_reason,
    checked_at,correlation_id,sourcing_run_result_id,overridden_check_id
  ) values (
    new_check_id,p_company_id,p_person_id,opened.candidacy_id,p_role_id,
    'surface',p_expected_recent_contact_message_id,90,'overridden',
    private.sourcing_surface_identifier_hashes(p_person_id),member_record.id,
    normalized_reason,now_value,p_correlation_id,result_record.id,
    check_record.id
  );
  update app.sourcing_run_results result_row
  set candidacy_id=opened.candidacy_id,is_net_new=true,
    eligibility='eligible',exclusion_reason=null,review_disposition='pending',
    contact_safety_check_id=new_check_id
  where result_row.id=result_record.id;
  work_id_value:=private.register_sourcing_evaluation_work(
    result_record.id,new_check_id,p_correlation_id
  );
  update app.sourcing_runs run_row
  set net_new_count=(
    select pg_catalog.count(*)::integer
    from app.sourcing_run_results current_result
    where current_result.sourcing_run_id=run_row.id
      and current_result.eligibility='eligible'
  ) where run_row.id=run_record.id;
  response:=pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','confirmed',
    'roleId',p_role_id,'companyId',p_company_id,
    'sourcingRunId',p_sourcing_run_id,'resultId',result_record.id,
    'personId',p_person_id,'candidacyId',opened.candidacy_id,
    'stateEventId',state_event_id_value,
    'contactSafetyCheckId',new_check_id,
    'evaluationWorkItemId',work_id_value,'continued',continued
  );
  update app.idempotency_records record_row
  set status='completed',resource_type='sourcing_run_result',
    resource_id=result_record.id,response_json=response,completed_at=now_value
  where record_row.id=idempotency_record.id;
  insert into app.audit_events(
    action,resource_type,resource_id,actor_kind,member_id,request_id,
    correlation_id,before_json,after_json,occurred_at
  ) values (
    'sourcing.recent_contact_overridden','sourcing_run_result',
    result_record.id,'member',member_record.id,p_idempotency_key,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'eligibility','recent_contact','contactSafetyCheckId',check_record.id,
      'recentContactMessageId',p_expected_recent_contact_message_id
    ),
    pg_catalog.jsonb_build_object(
      'eligibility','eligible','contactSafetyCheckId',new_check_id,
      'candidacyId',opened.candidacy_id,
      'evaluationWorkItemId',work_id_value,'continued',continued
    ),now_value
  );
  return response;
exception when serialization_failure or deadlock_detected then
  raise;
when data_exception then
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','invalid_request'
  );
when others then
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','check_unavailable'
  );
end
$function$;

-- A5-08 extends this admission with prompt/attempt fencing. This A5-07 seam
-- makes the required last-moment suppression decision authoritative now.
create function private.load_sourcing_evaluation_work_admission(
  p_work_item_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  work_record app.sourcing_evaluation_work_items%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  run_record app.sourcing_runs%rowtype;
  suppression_id_value uuid;
  safety_subject record;
begin
  if p_work_item_id is null or p_expected_generation is null
    or p_expected_generation<1 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id;
  if work_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found'
    );
  end if;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=work_record.company_id for update;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=work_record.role_id
    and role_row.company_id=company_record.id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id=work_record.sourcing_run_id
    and run_row.role_id=role_record.id for update;
  perform 1 from app.people person_row
  where person_row.id=work_record.person_id for no key update;
  for safety_subject in
    select 'person'::text kind,work_record.person_id::text key
    union
    select actual.kind,actual.normalized_value
    from private.person_contact_identifiers(work_record.person_id) actual
    order by kind,key
  loop
    insert into app.contact_safety_subjects(
      company_id,subject_kind,subject_key
    ) values (
      company_record.id,safety_subject.kind,safety_subject.key
    ) on conflict(company_id,subject_kind,subject_key) do nothing;
    perform 1 from app.contact_safety_subjects subject_row
    where subject_row.company_id=company_record.id
      and subject_row.subject_kind=safety_subject.kind
      and subject_row.subject_key=safety_subject.key for update;
  end loop;
  select work_row.* into work_record
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=p_work_item_id for update;
  if work_record.work_generation<>p_expected_generation
    or work_record.correlation_id<>p_correlation_id then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if company_record.status<>'active'
    or role_record.status<>'active' or role_record.archived_at is not null
    or run_record.status not in ('evaluating','partially_completed')
    or work_record.status not in ('awaiting_prompt','pending') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','inactive'
    );
  end if;
  suppression_id_value:=private.find_person_suppression(
    company_record.id,work_record.person_id
  );
  if suppression_id_value is not null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','suppressed',
      'workItemId',work_record.id,'sourcingRunResultId',
      work_record.sourcing_run_result_id,'suppressionId',suppression_id_value
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','workItemId',work_record.id,
    'workGeneration',work_record.work_generation,
    'sourcingRunId',work_record.sourcing_run_id,
    'sourcingRunResultId',work_record.sourcing_run_result_id,
    'roleId',work_record.role_id,'companyId',work_record.company_id,
    'personId',work_record.person_id,'candidacyId',work_record.candidacy_id,
    'profileSnapshotId',work_record.profile_snapshot_id,
    'strategyVersionId',work_record.strategy_version_id,
    'contactSafetyCheckId',work_record.contact_safety_check_id,
    'scoringPolicyVersion',work_record.scoring_policy_version,
    'thresholdsVersion',work_record.thresholds_version,
    'scoringCostPolicyId',work_record.scoring_cost_policy_id,
    'reservedScoringMilliCredits',work_record.reserved_scoring_milli_credits
  );
end
$function$;

-- A processing override claim may never leak from a function return. Extend the
-- existing deferred A5 assertion without editing its owning migration.
do $patch$
declare
  definition text;
  marker text := $$if new.scope ~ '^(role\.activate_sourcing|sourcing\.run):'$$;
  replacement text := $$if new.scope ~ '^(role\.activate_sourcing|sourcing\.run|sourcing_surface_override):'$$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.validate_sourcing_idempotency_terminal()'::regprocedure
  ) into definition;
  if pg_catalog.strpos(definition,'sourcing_surface_override')=0 then
    if pg_catalog.strpos(definition,marker)=0 then
      raise exception using errcode='55000',
        message='A5 idempotency terminal assertion drifted.';
    end if;
    execute pg_catalog.replace(definition,marker,replacement);
  end if;
end
$patch$;

alter table app.person_identity_subjects enable row level security;
alter table app.sourcing_evaluation_work_items enable row level security;
alter table app.sourcing_run_continuations enable row level security;

revoke all privileges on table
  app.person_identity_subjects,
  app.sourcing_evaluation_work_items,
  app.sourcing_run_continuations
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant select on table
  app.person_identity_subjects,
  app.sourcing_evaluation_work_items,
  app.sourcing_run_continuations
to provena_backup;

create policy person_identity_subjects_backup_select
  on app.person_identity_subjects for select to provena_backup using(true);
create policy sourcing_evaluation_work_items_backup_select
  on app.sourcing_evaluation_work_items for select to provena_backup using(true);
create policy sourcing_run_continuations_backup_select
  on app.sourcing_run_continuations for select to provena_backup using(true);

comment on table app.person_identity_subjects is
  'Durable sorted lock subjects for absent global LinkedIn and provider-scoped Person identities. Names are never identity keys.';
comment on table app.sourcing_evaluation_work_items is
  'One immutable evaluation intent per eligible result with exact snapshot, Strategy, safety and pinned scoring-policy allowance; A5-08 attaches prompt and execution fencing.';
comment on table app.sourcing_run_continuations is
  'Immutable old completion counts and bounded allowance for one guarded recent-contact override continuation.';
comment on column app.sourcing_runs.completion_revision is
  'Current completion generation. A guarded continuation increments it while immutable old counts remain in sourcing_run_continuations.';
comment on function private.find_recent_sourcing_contact(uuid,uuid,uuid,timestamptz) is
  'Returns only the newest same-Company, other-Role, successful outbound email/LinkedIn sent in (checked_at - 90 days, checked_at].';
comment on function private.load_sourcing_evaluation_work_admission(uuid,bigint,uuid) is
  'Worker-only exact evaluation intent read that rechecks current suppression under the Company and sorted Person safety locks.';

revoke all privileges on function
  private.lock_person_identity_subjects(uuid,text,text),
  private.find_recent_sourcing_contact(uuid,uuid,uuid,timestamptz),
  private.sourcing_surface_identifier_hashes(uuid),
  private.sourcing_surface_state_token(uuid,uuid),
  private.register_sourcing_evaluation_work(uuid,uuid,uuid),
  private.surface_sourcing_run_results(uuid,bigint,integer,uuid),
  private.load_sourcing_surface_snapshot(uuid,uuid,uuid,uuid),
  private.confirm_recent_contact_override(
    uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid
  ),
  private.load_sourcing_evaluation_work_admission(uuid,bigint,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;

grant execute on function
  private.surface_sourcing_run_results(uuid,bigint,integer,uuid),
  private.load_sourcing_evaluation_work_admission(uuid,bigint,uuid)
to provena_worker;
grant execute on function
  private.load_sourcing_surface_snapshot(uuid,uuid,uuid,uuid),
  private.confirm_recent_contact_override(
    uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid
  )
to provena_web;

reset search_path;
reset role;
commit;
