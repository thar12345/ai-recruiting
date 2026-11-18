begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

do $patch_pack_history$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $m$p_review not in ('all','undecided','approved','rejected')$m$,
        $r$p_review not in ('all','undecided','approved','rejected','previously_seen','decided')$r$),
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $m$      rr.review_disposition, company.name company_name,$m$,
        $r$      rr.review_disposition, prior.current_pipeline_state as prior_state,
      company.name company_name,$r$),
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $m$    left join completeness on completeness.result_id=rr.id$m$,
        $r$    left join app.candidacies prior on p_review in ('previously_seen','decided')
      and rr.eligibility='duplicate' and rr.exclusion_reason='existing_candidacy'
      and prior.role_id=rr.role_id and prior.person_id=rr.person_id
    left join completeness on completeness.result_id=rr.id$r$),
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $m$      and not private.sourcing_duplicate_decided_before_found(
        rr.role_id,rr.person_id,rr.eligibility,rr.exclusion_reason,rr.created_at)
  ), company_groups as ($m$,
        $r$      and (p_review='decided' or not private.sourcing_duplicate_decided_before_found(
        rr.role_id,rr.person_id,rr.eligibility,rr.exclusion_reason,rr.created_at))
  ), company_groups as ($r$),
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $m$        or (p_review='rejected' and b.review_disposition='rejected'))$m$,
        $r$        or (p_review='rejected' and b.review_disposition='rejected')
        or (p_review='previously_seen' and b.band in ('match','near_miss')
          and b.prior_state='surfaced'::app.candidate_pipeline_state)
        or (p_review='decided' and (b.review_disposition in ('approved','rejected')
          or (b.band in ('match','near_miss')
            and b.prior_state<>'surfaced'::app.candidate_pipeline_state))))$r$),
      ('private.load_sourcing_duplicate_decision_rows(uuid, uuid, uuid, uuid, uuid[])',
        $m$      and decision.occurred_at >= rr.created_at
$m$,
        $r$$r$)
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
$patch_pack_history$;

comment on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text) is
  'Member- and Role-scoped results for a run of the named thread, filtered before pagination. Pack history adds previously_seen for repeat candidates still surfaced and decided for approvals and rejections on this run or on an earlier run that found the same candidate. The other filters omit duplicates already decided when found.';

comment on function private.load_sourcing_duplicate_decision_rows(uuid, uuid, uuid, uuid, uuid[]) is
  'Web-only. For at most 100 repeat results of a Member-visible Role run, names the review row of each existing candidacy. Surfaced candidacies use the newest kept, unsuperseded pending or skipped row. Decided candidacies use the row of the latest approval or rejection, including decisions that predate the repeat result.';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261117235407', '20261117030958', null);

reset search_path;
reset role;
commit;
