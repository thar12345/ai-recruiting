-- PRO-180: a continuously healthy Crust account keeps a current admission
-- proof, and a Sourcing Run executes under whichever current proof has the
-- capability shape it was requested under. Nothing here calls a provider.
--
-- The scheduled probe runs every fifteen minutes and discovery keeps a
-- fifteen-minute minimum spacing, so a proof that also lived fifteen minutes
-- lapsed whenever a tick fired a moment before spacing allowed, and stayed
-- stale for a whole cycle. A proof now lives forty-five minutes, a reservation
-- refreshes a current proof older than the spacing as soon as spacing allows,
-- and the previous proof stays consumable while that refresh is in flight. A settled failure,
-- billing stop, revocation or an expired unsettled lease still clears it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912122000', '20260908022000', null);

-- Apply exact marker replacements to one reviewed definition and execute it
-- once. A marker that does not match exactly once aborts the migration.
create function private.pro_180_patch_function(
  p_function pg_catalog.regprocedure,
  p_markers text[],
  p_replacements text[]
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  marker_index integer;
  occurrences integer;
begin
  if pg_catalog.cardinality(p_markers) is distinct from
    pg_catalog.cardinality(p_replacements)
  then
    raise exception 'PRO-180 patch of % has unpaired markers', p_function;
  end if;
  definition := pg_catalog.pg_get_functiondef(p_function);
  for marker_index in 1 .. pg_catalog.cardinality(p_markers) loop
    occurrences := (
      pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(
        definition, p_markers[marker_index], ''
      ))
    ) / pg_catalog.length(p_markers[marker_index]);
    if occurrences <> 1 then
      raise exception 'PRO-180 could not patch % marker %: matched % time(s)',
        p_function, marker_index, occurrences;
    end if;
    definition := pg_catalog.replace(
      definition, p_markers[marker_index], p_replacements[marker_index]
    );
  end loop;
  execute definition;
end
$function$;

-- Every stored account proof and its readers accept the longer lifetime.
-- Proofs written under the fifteen-minute bound remain valid.
select private.pro_180_patch_function(
  target.signature::pg_catalog.regprocedure,
  array[$old$expires>observed+interval '15 minutes'$old$],
  array[$new$expires>observed+interval '45 minutes'$new$]
)
from (values
  ('private.crust_account_observation_valid(jsonb)'),
  ('private.sourcing_search_admission_proof(jsonb,timestamp with time zone)'),
  ('private.sourcing_profile_admission_proof(jsonb,timestamp with time zone)'),
  ('private.enrichment_admission_proof(jsonb,timestamp with time zone)'),
  ('private.employer_facts_admission_proof_is_valid(jsonb)')
) target(signature);

select private.pro_180_patch_function(
  'private.reserve_crust_capability_probe(uuid,uuid,text)',
  array[
    $old$state jsonb; proof jsonb; observation jsonb;$old$,
    $old$  proof:=connection.config_json->'contactEnrichmentAdmissionV1';
  if connection.status in ('connected','degraded') and connection.last_error_code is null
    and private.enrichment_admission_proof(proof,now_value) is not null and proof->'creditsRemaining'<>'0'::jsonb then
    return pg_catalog.jsonb_build_object('outcome','current','proof',proof); end if;
  if state is not null and private.crust_discovery_timestamp(state->'nextEligibleAt')>now_value then
    return pg_catalog.jsonb_build_object('outcome','waiting','nextEligibleAt',state->'nextEligibleAt'); end if;$old$,
    $old$  if token_result->>'outcome'='waiting' then return token_result; end if;$old$,
    $old$  update app.provider_connections set config_json=(config_json
      -'contactEnrichmentAdmissionV1'-'sourcingSearchAdmissionV1'-'sourcingProfileAdmissionV1'-'employerFactsAdmissionV1') ||
      pg_catalog.jsonb_build_object('contactEnrichmentDiscoveryV1',state),updated_at=now_value where id=connection.id;$old$
  ],
  array[
    $new$state jsonb; proof jsonb; proof_current boolean; observation jsonb;$new$,
    $new$  proof:=connection.config_json->'contactEnrichmentAdmissionV1';
  proof_current:=coalesce(connection.status in ('connected','degraded') and connection.last_error_code is null
    and private.enrichment_admission_proof(proof,now_value) is not null and proof->'creditsRemaining'<>'0'::jsonb,false);
  -- A proof younger than the discovery spacing is current. An older current
  -- proof answers until spacing allows a refresh, which then runs ahead of the
  -- proof's expiry instead of after it.
  if proof_current and private.crust_discovery_timestamp(proof->'observedAt')+interval '15 minutes'>now_value then
    return pg_catalog.jsonb_build_object('outcome','current','proof',proof); end if;
  if state is not null and private.crust_discovery_timestamp(state->'nextEligibleAt')>now_value then
    if proof_current then
      return pg_catalog.jsonb_build_object('outcome','current','proof',proof); end if;
    return pg_catalog.jsonb_build_object('outcome','waiting','nextEligibleAt',state->'nextEligibleAt'); end if;$new$,
    $new$  if token_result->>'outcome'='waiting' then
    return case when proof_current
      then pg_catalog.jsonb_build_object('outcome','current','proof',proof) else token_result end;
  end if;$new$,
    $new$  -- The previous proof stays consumable while this refresh is in flight;
  -- its settlement replaces or clears it, and an expired lease clears it.
  update app.provider_connections set config_json=config_json ||
      pg_catalog.jsonb_build_object('contactEnrichmentDiscoveryV1',state),updated_at=now_value where id=connection.id;$new$
  ]
);

-- A Run pins the capability context and Search proof it was requested under.
-- A scheduled refresh replaces the account observation, its times and its
-- remaining credits, while the Run waits for pacing or retrieves a later
-- route. Execution therefore compares every other part of the pinned context
-- with the context observed now, which must itself be current; the pinned
-- proof must still describe its own context at request time. Reservation
-- separately reads the current proof for credits and pacing.
create function private.sourcing_run_capability_is_current(
  p_pinned_context jsonb,
  p_pinned_proof jsonb,
  p_now timestamptz
)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select coalesce(
    p_pinned_context #>> '{search,status}' = 'available'
    and private.sourcing_search_admission_proof_v2_is_valid(
      p_pinned_proof,
      p_pinned_context,
      private.crust_discovery_timestamp(p_pinned_context -> 'capturedAt')
    )
    and (
      private.current_strategy_capability_context(p_now)
        #- '{capturedAt}' #- '{search,observedAt}'
        #- '{search,expiresAt}' #- '{search,creditsRemaining}'
    ) = (
      p_pinned_context
        #- '{capturedAt}' #- '{search,observedAt}'
        #- '{search,expiresAt}' #- '{search,creditsRemaining}'
    ),
    false
  )
$function$;

comment on function private.sourcing_run_capability_is_current(jsonb,jsonb,timestamptz) is
  'A Run''s pinned capability context still holds now: same target, access, rates and fields under a current account observation.';

revoke all on function private.sourcing_run_capability_is_current(jsonb,jsonb,timestamptz)
  from public,anon,authenticated,provena_web,provena_worker;

select private.pro_180_patch_function(
  target.signature::pg_catalog.regprocedure,
  array[
    $old$  current_context jsonb;
  current_proof jsonb;
  captured_at timestamptz;
$old$,
    $old$  captured_at:=private.crust_discovery_timestamp(
    detail_record.capability_context_json->'capturedAt'
  );
  current_context:=private.current_strategy_capability_context(captured_at);
$old$,
    $old$    or current_context is distinct from detail_record.capability_context_json
    or not private.sourcing_search_admission_proof_v2_is_valid(
      detail_record.search_admission_proof_json,
      detail_record.capability_context_json,
      now_value
    )$old$
  ],
  array[
    $new$  current_proof jsonb;
$new$,
    '',
    $new$    or not private.sourcing_run_capability_is_current(
      detail_record.capability_context_json,
      detail_record.search_admission_proof_json,
      now_value
    )$new$
  ]
)
from (values
  ('private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)'),
  ('private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid)')
) target(signature);

drop function private.pro_180_patch_function(pg_catalog.regprocedure,text[],text[]);

reset role;
commit;
