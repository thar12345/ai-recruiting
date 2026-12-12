begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

do $patch_repeat_qualification$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      ('private.admit_checklist_survivor(uuid, uuid, uuid, uuid, uuid, timestamptz, uuid, uuid, text, boolean)',
        $m$    if not is_lineage_candidacy then
      return query select$m$,
        $r$    if not is_lineage_candidacy then
      if p_defer_when_open and exists (
        select 1 from app.sourcing_runs run_row
        cross join lateral private.sourcing_version_judgement_criteria(run_row.strategy_version_id) criterion
        where run_row.id = p_sourcing_run_id and run_row.source = 'exa_search'
          and criterion.role = 'requirement'
      ) then
        if private.find_person_suppression(
          (select role_row.company_id from app.roles role_row where role_row.id = p_role_id),
          p_person_id
        ) is not null then
          return query select 'suppressed'::text, 'company_suppressed'::text,
            'not_reviewable'::text, null::uuid;
        else
          return query select 'awaiting_judgement'::text, 'existing_candidacy'::text,
            'not_reviewable'::text, null::uuid;
        end if;
        return;
      end if;
      return query select$r$),
      ('private.sourcing_exa_pack_counts(uuid)',
        $m$      and rr.eligibility = 'awaiting_judgement')::integer$m$,
        $r$      and rr.eligibility = 'awaiting_judgement'
      and rr.exclusion_reason is distinct from 'existing_candidacy')::integer$r$),
      ('private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)',
        $m$          band=band_value, match_score=score_value
        where rr.id=result_record.id;$m$,
        $r$          band=band_value, match_score=score_value,
          code_checklist_evidence_json=case
            when eligibility_value='duplicate' and run_record.source='exa_search'
              then checklist_evidence_value
            else rr.code_checklist_evidence_json end
        where rr.id=result_record.id;$r$),
      ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)',
        $m$      match_rank, signal_scores_json, band, carried_from_result_id
    )
    select$m$,
        $r$      match_rank, signal_scores_json, band, carried_from_result_id,
      code_checklist_evidence_json
    )
    select$r$),
      ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)',
        $m$      parent_row.signal_scores_json, parent_row.band, parent_row.id
    from app.sourcing_run_results as parent_row$m$,
        $r$      parent_row.signal_scores_json, parent_row.band, parent_row.id,
      case when is_exa and parent_row.eligibility = 'duplicate'
        then parent_row.code_checklist_evidence_json end
    from app.sourcing_run_results as parent_row$r$),
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $m$      and prior.role_id=rr.role_id and prior.person_id=rr.person_id$m$,
        $r$      and prior.role_id=rr.role_id and prior.person_id=rr.person_id
      and (run_record.source <> 'exa_search'
        or rr.code_checklist_evidence_json -> 'judgement' ->> 'state' = 'complete'
        or not exists (
          select 1 from private.sourcing_version_judgement_criteria(run_record.strategy_version_id) criterion
          where criterion.role = 'requirement'
        ))$r$)
    ) as patches(signature, marker, replacement)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
      into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> 1 then
      raise exception 'Unexpected definition of %: found % occurrences of the marker.',
        patch.signature, occurrences;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_repeat_qualification$;

comment on column app.sourcing_run_results.code_checklist_evidence_json is
  'The staged checklist evidence read by the judgement worker. A judged Exa duplicate keeps the completed evidence here because its review and evaluation history belongs to the earlier Candidacy.';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
select '20261118002151', minimum_runtime_revision, null
from app.schema_revisions where revision = '20261117235407';

reset search_path;
reset role;
commit;
