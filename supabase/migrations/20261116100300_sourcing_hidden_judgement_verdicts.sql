-- PRO-494. A judged Hidden person keeps the model's verdicts.
--
-- settle_sourcing_judgement_batch settles a Hidden verdict as a filtered row and
-- throws the per-requirement verdicts and explanations away, so nothing can say
-- why a person was hidden. This revision keeps them in
-- app.sourcing_run_results.hidden_judgement_evidence_json, a small projection of
-- the settled evidence: for each judged requirement its id, code status, verdict
-- and the model's explanation. It holds no profile text. A person who was hidden
-- by the code rules alone, and every row that is not hidden, keeps it null.
--
-- The explanations are model text written from a profile, so they follow the
-- profile: when private.redact_expired_filtered_profile_snapshots redacts a
-- snapshot, it also nulls the explanations of that snapshot's results and keeps
-- the verdict words and statuses.
--
-- private.load_sourcing_run_hidden_verdicts is the web's read of them, per run.
--
-- Locking: the column add and the check hold ACCESS EXCLUSIVE on
-- app.sourcing_run_results until commit, and the check reads every existing row.
-- Searches that write results wait behind the migration for that span.
-- lock_timeout bounds the wait to start and statement_timeout bounds each
-- statement; either aborts the migration cleanly.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.sourcing_run_results') is null
    or pg_catalog.to_regclass('app.sourcing_runs') is null
    or pg_catalog.to_regclass('app.strategy_versions') is null
    or pg_catalog.to_regprocedure(
      'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'
    ) is null
    or pg_catalog.to_regprocedure(
      'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)'
    ) is null
  then
    raise exception 'Hidden judgement verdict prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- The column and its shape.
-- ---------------------------------------------------------------------------

alter table app.sourcing_run_results
  add column hidden_judgement_evidence_json jsonb,
  add constraint sourcing_run_results_hidden_judgement_check check (
    hidden_judgement_evidence_json is null
    or (
      band = 'hidden'
      and pg_catalog.jsonb_typeof(hidden_judgement_evidence_json) = 'object'
      and hidden_judgement_evidence_json ->> 'schemaVersion' = '1'
      and pg_catalog.jsonb_typeof(hidden_judgement_evidence_json -> 'requirements') = 'array'
      and pg_catalog.octet_length(hidden_judgement_evidence_json::text) <= 16384
    )
  );

comment on column app.sourcing_run_results.hidden_judgement_evidence_json is
  'PRO-494. Only for a row the judge settled as Hidden (band hidden): {schemaVersion 1, requirements [{id, status, verdict, explanation}]} for each requirement the judge assessed, in evidence order. The verdict is met, partly, not or not_enough_evidence; the explanation is the model''s text of at most 300 characters and is set to null when the profile snapshot is redacted. Never profile text. Null for a row hidden by the code rules alone and for every row that is not hidden.';

-- ---------------------------------------------------------------------------
-- The projection the settle door stores. Only assessed requirements with a
-- known verdict are kept, so a malformed entry cannot widen what is stored.
-- ---------------------------------------------------------------------------

create function private.sourcing_hidden_judgement_evidence(p_evidence jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'requirements', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'explanation', pg_catalog.to_jsonb(
            pg_catalog.left(requirement.value -> 'judgement' ->> 'explanation', 300)
          ),
          'id', requirement.value -> 'id',
          'status', requirement.value -> 'status',
          'verdict', requirement.value -> 'judgement' -> 'verdict'
        )
        order by requirement.ordinality
      )
      from pg_catalog.jsonb_array_elements(
        case
          when pg_catalog.jsonb_typeof(p_evidence -> 'requirements') = 'array'
            then p_evidence -> 'requirements'
          else '[]'::pg_catalog.jsonb
        end
      ) with ordinality as requirement(value, ordinality)
      where pg_catalog.jsonb_typeof(requirement.value -> 'judgement') = 'object'
        and requirement.value -> 'judgement' ->> 'verdict' in (
          'met', 'partly', 'not', 'not_enough_evidence'
        )
        and pg_catalog.jsonb_typeof(requirement.value -> 'id') = 'string'
        and pg_catalog.jsonb_typeof(requirement.value -> 'status') = 'string'
    ), '[]'::pg_catalog.jsonb)
  )
$function$;

revoke all privileges on function private.sourcing_hidden_judgement_evidence(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

comment on function private.sourcing_hidden_judgement_evidence(jsonb) is
  'PRO-494. Projects settled checklist evidence to the verdicts kept for a judged Hidden row: for each assessed requirement its id, status, verdict and explanation cut to 300 characters. Called only by settle_sourcing_judgement_batch.';

-- ---------------------------------------------------------------------------
-- The settle door: only the hidden branch changes. The patch demands exactly one
-- occurrence of its marker, so a changed definition fails the migration instead
-- of silently skipping.
-- ---------------------------------------------------------------------------

do $patch$
declare
  definition text;
  marker constant text := $old$band='hidden', match_score=score_value$old$;
  replacement constant text := $new$band='hidden', match_score=score_value,
          hidden_judgement_evidence_json=private.sourcing_hidden_judgement_evidence(
            checklist_evidence_value)$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected settle_sourcing_judgement_batch hidden branch';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

-- ---------------------------------------------------------------------------
-- Redaction: the same pass that blanks a profile snapshot nulls the
-- explanations written from it. Rebuilt from the live body with each anchor
-- checked once.
-- ---------------------------------------------------------------------------

do $patch$
declare
  definition text;
  markers text[][] := array[
    array[
      $old$declare
  affected integer;
begin$old$,
      $new$declare
  affected integer;
  redacted_ids uuid[];
begin$new$
    ],
    array[
      $old$  update app.person_profile_snapshots as snapshot_row
  set profile_json = '{"redacted":true}'::jsonb,
    profile_redacted_at = p_now
  from claimed
  where snapshot_row.id = claimed.id;
  get diagnostics affected = row_count;
$old$,
      $new$  , redacted as (
    update app.person_profile_snapshots as snapshot_row
    set profile_json = '{"redacted":true}'::jsonb,
      profile_redacted_at = p_now
    from claimed
    where snapshot_row.id = claimed.id
    returning snapshot_row.id
  )
  select pg_catalog.count(*)::integer, pg_catalog.array_agg(redacted.id)
  into affected, redacted_ids
  from redacted;

  -- The explanations were written from the profile that was just blanked.
  -- The verdict words and statuses stay.
  update app.sourcing_run_results as result_row
  set hidden_judgement_evidence_json = pg_catalog.jsonb_set(
    result_row.hidden_judgement_evidence_json,
    '{requirements}',
    coalesce((
      select pg_catalog.jsonb_agg(
        requirement.value || '{"explanation": null}'::pg_catalog.jsonb
        order by requirement.ordinality
      )
      from pg_catalog.jsonb_array_elements(
        result_row.hidden_judgement_evidence_json -> 'requirements'
      ) with ordinality as requirement(value, ordinality)
    ), '[]'::pg_catalog.jsonb)
  )
  where result_row.hidden_judgement_evidence_json is not null
    and result_row.profile_snapshot_id = any (coalesce(redacted_ids, '{}'::uuid[]));
$new$
    ]
  ];
  marker_index integer;
  marker text;
  replacement text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)'::pg_catalog.regprocedure
  ) into strict definition;
  for marker_index in 1 .. pg_catalog.array_length(markers, 1) loop
    marker := markers[marker_index][1];
    replacement := markers[marker_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected redact_expired_filtered_profile_snapshots definition at marker %', marker_index;
    end if;
    definition := pg_catalog.replace(definition, marker, replacement);
  end loop;
  execute definition;
end
$patch$;

-- ---------------------------------------------------------------------------
-- The web's read: the verdicts kept for the Hidden people of one run, by result
-- id, with the requirement's label from the run's strategy version.
-- ---------------------------------------------------------------------------

create function private.load_sourcing_run_hidden_verdicts(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_after_result_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  hidden_count integer,
  row_json jsonb,
  has_next boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  strategy_version_value uuid;
  count_value integer;
  page_rows jsonb[];
  fetched integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::integer, null::jsonb,
      null::boolean;
    return;
  end if;

  if p_role_id is null or p_run_id is null
    or p_limit is null or p_limit not between 1 and 100
  then
    raise exception using errcode = '22023',
      message = 'Invalid hidden verdicts request.';
  end if;

  select run_row.strategy_version_id into strategy_version_value
  from app.sourcing_runs as run_row
  join app.roles as role_row on role_row.id = run_row.role_id
  join app.companies as company_row on company_row.id = role_row.company_id
  where run_row.id = p_run_id
    and run_row.role_id = p_role_id
    and private.is_search_run_source(run_row.source)
    and (
      run_row.status in ('completed'::app.run_status, 'evaluating'::app.run_status)
      or (
        run_row.status = 'failed'::app.run_status
        and run_row.failure_code = 'sourcing_scoring_incomplete'
      )
    )
    and role_row.status <> 'archived'::app.role_status
    and company_row.status = 'active'::app.company_status;
  if strategy_version_value is null then
    return query select 'run_not_found'::text, null::integer, null::jsonb,
      null::boolean;
    return;
  end if;

  select pg_catalog.count(*)::integer into count_value
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = p_run_id
    and result_row.band = 'hidden'
    and result_row.hidden_judgement_evidence_json is not null;

  with page as (
    select result_row.id,
      pg_catalog.jsonb_build_object(
        'personId', result_row.person_id,
        'requirements', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'explanation', requirement.value -> 'explanation',
              'id', requirement.value -> 'id',
              'label', (
                select spec_requirement.value ->> 'label'
                from app.strategy_versions as version_row
                cross join pg_catalog.jsonb_array_elements(
                  case
                    when pg_catalog.jsonb_typeof(version_row.filters_json -> 'requirements') = 'array'
                      then version_row.filters_json -> 'requirements'
                    else '[]'::pg_catalog.jsonb
                  end
                ) as spec_requirement(value)
                where version_row.id = strategy_version_value
                  and spec_requirement.value -> 'id' = requirement.value -> 'id'
                limit 1
              ),
              'status', requirement.value -> 'status',
              'verdict', requirement.value -> 'verdict'
            )
            order by requirement.ordinality
          )
          from pg_catalog.jsonb_array_elements(
            result_row.hidden_judgement_evidence_json -> 'requirements'
          ) with ordinality as requirement(value, ordinality)
        ), '[]'::pg_catalog.jsonb),
        'resultId', result_row.id
      ) as value
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = p_run_id
      and result_row.band = 'hidden'
      and result_row.hidden_judgement_evidence_json is not null
      and (p_after_result_id is null or result_row.id > p_after_result_id)
    order by result_row.id
    limit p_limit + 1
  )
  select pg_catalog.array_agg(page.value order by page.id),
    pg_catalog.count(*)::integer
  into page_rows, fetched
  from page;
  fetched := coalesce(fetched, 0);

  if fetched = 0 then
    return query select 'loaded'::text, count_value, null::jsonb, false;
    return;
  end if;
  return query
    select 'loaded'::text, count_value, entry, fetched > p_limit
    from pg_catalog.unnest(page_rows[1:least(fetched, p_limit)]) as entry;
end
$function$;

comment on function private.load_sourcing_run_hidden_verdicts(uuid, uuid, uuid, uuid, uuid, integer) is
  'PRO-494. Web-only read of the verdicts kept for the judged Hidden people of one run, ascending by result id, after p_after_result_id, at most p_limit (1 to 100) per call with has_next for the rest. Needs an active Member, a run of the Role that is completed, evaluating or failed for incomplete scoring, an active Company and a Role that is not archived. Each row is the person id, the result id and the judged requirements (id, label from the run''s strategy version, status, verdict, explanation, null once the profile is redacted). Never returns profile text or a name. hidden_count is the run''s Hidden people with kept verdicts. Outcomes: loaded, actor_forbidden, run_not_found.';

revoke all privileges on function
  private.load_sourcing_run_hidden_verdicts(uuid, uuid, uuid, uuid, uuid, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_sourcing_run_hidden_verdicts(uuid, uuid, uuid, uuid, uuid, integer)
to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure(
    'private.load_sourcing_run_hidden_verdicts(uuid,uuid,uuid,uuid,uuid,integer)'
  ) is null
    or pg_catalog.to_regprocedure(
      'private.sourcing_hidden_judgement_evidence(jsonb)'
    ) is null
    or pg_catalog.pg_get_functiondef(
      'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::pg_catalog.regprocedure
    ) not like '%hidden_judgement_evidence_json=private.sourcing_hidden_judgement_evidence(%'
    or pg_catalog.pg_get_functiondef(
      'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)'::pg_catalog.regprocedure
    ) not like '%hidden_judgement_evidence_json = pg_catalog.jsonb_set(%'
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.sourcing_run_results'::pg_catalog.regclass
        and attribute_row.attname = 'hidden_judgement_evidence_json'
        and not attribute_row.attisdropped
    )
  then
    raise exception 'Hidden judgement verdict objects are incomplete.';
  end if;
end
$check$;

-- Purely additive for older builds: a nullable column, a helper, one web read
-- and two patched bodies that behave as before for every row but a judged
-- Hidden one. The web build calls the new read, so the web minimum moves to this
-- revision; the worker minimum and the ledger floor stay put, because an older
-- worker settles through the same signature and simply keeps nothing extra.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261116100300', '20261101021046', null);

reset search_path;
reset role;

commit;
