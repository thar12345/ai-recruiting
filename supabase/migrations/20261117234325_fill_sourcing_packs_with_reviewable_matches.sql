begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create function private.sourcing_exa_pack_counts(p_run_id uuid)
returns table (matches integer, near_misses integer, provisional_matches integer)
language sql
stable
set search_path = ''
as $function$
  select pg_catalog.count(*) filter (where rr.band = 'match'
      and rr.eligibility = 'eligible' and rr.review_disposition in ('pending', 'skipped'))::integer,
    pg_catalog.count(*) filter (where rr.band = 'near_miss'
      and rr.eligibility = 'eligible' and rr.review_disposition in ('pending', 'skipped'))::integer,
    pg_catalog.count(*) filter (where rr.band = 'match'
      and rr.eligibility = 'awaiting_judgement')::integer
  from app.sourcing_run_results rr
  where rr.sourcing_run_id = p_run_id and rr.band in ('match', 'near_miss');
$function$;

comment on function private.sourcing_exa_pack_counts(uuid) is
  'Internal. Counts the undecided Matches and Near misses of an Exa pack and its provisional matches awaiting judgement. Repeat candidates from other runs have no reviewable row in this pack.';

revoke all privileges on function private.sourcing_exa_pack_counts(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

do $patch_exa_pack_counts$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$    and run_record.match_count >= run_record.requested_match_count$m$,
        $r$    and run_record.match_count >= run_record.requested_match_count
    and (not is_exa or (select counts.matches + counts.provisional_matches
      from private.sourcing_exa_pack_counts(run_record.id) counts)
        >= run_record.requested_match_count)$r$),
      ('private.finalize_sourcing_run_evaluation_unchecked(uuid)',
        $m$      and judged_match_count<run_record.requested_match_count then$m$,
        $r$      and (case when run_record.source = 'exa_search' then
        (select counts.matches from private.sourcing_exa_pack_counts(run_record.id) counts)
        else judged_match_count end) < run_record.requested_match_count then$r$),
      ('private.load_agent_job_watches(uuid, uuid, uuid)',
        $m$        'matchCount', run_row.match_count,
        'nearMissCount', run_row.near_miss_count,$m$,
        $r$        'matchCount', case when run_row.source = 'exa_search' and watch_row.state = 'done'
          then counts.matches else run_row.match_count end,
        'nearMissCount', case when run_row.source = 'exa_search' and watch_row.state = 'done'
          then counts.near_misses else run_row.near_miss_count end,$r$),
      ('private.load_agent_job_watches(uuid, uuid, uuid)',
        $m$    where watch_row.conversation_id = p_conversation_id$m$,
        $r$    left join lateral private.sourcing_exa_pack_counts(
      case when run_row.source = 'exa_search' and watch_row.state = 'done' then run_row.id end
    ) counts on true
    where watch_row.conversation_id = p_conversation_id$r$),
      ('private.list_agent_waiting_jobs(uuid, uuid, integer)',
        $m$        'matchCount', run_row.match_count,$m$,
        $r$        'matchCount', case when run_row.source = 'exa_search' then counts.matches
          else run_row.match_count end,$r$),
      ('private.list_agent_waiting_jobs(uuid, uuid, integer)',
        $m$    join app.roles as role_row on role_row.id = run_row.role_id$m$,
        $r$    left join lateral private.sourcing_exa_pack_counts(
      case when run_row.source = 'exa_search' then run_row.id end
    ) counts on true
    join app.roles as role_row on role_row.id = run_row.role_id$r$)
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
$patch_exa_pack_counts$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261117234325', '20261117030958', null);

reset search_path;
reset role;
commit;
