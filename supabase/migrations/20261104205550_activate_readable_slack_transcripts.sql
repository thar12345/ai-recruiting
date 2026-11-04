begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- New Slack submissions freeze presentation version 3, which formats the email
-- thread with the readable transcript composer. The body is the favicon-service
-- presentation from 20261102070056 with only the version changed. Snapshots
-- already frozen keep the version, and so the formatter, they were frozen with.
create or replace function private.slack_submission_presentation(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('version', 3,
    'photoUrl', case when snapshot.profile_redacted_at is null
      and pg_catalog.char_length(snapshot.photo_url) <= 2048
      and snapshot.photo_url ~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(/[^[:space:]]*)?$'
      then snapshot.photo_url end,
    'employerName', case when snapshot.profile_redacted_at is null then snapshot.current_company_name end,
    'employerLogoUrl', case when snapshot.profile_redacted_at is null then employer.logo_url end)
  from app.submissions submission
  join app.candidacies candidacy on candidacy.id = submission.candidacy_id
  join app.people person on person.id = candidacy.person_id
  left join app.person_profile_snapshots snapshot on snapshot.id = coalesce(candidacy.current_profile_snapshot_id, person.current_profile_snapshot_id)
    and snapshot.person_id = candidacy.person_id
  left join lateral (
    select coalesce(facts.logo_url, case
      when pg_catalog.length(job.value ->> 'employerDomain') <= 253
        and job.value ->> 'employerDomain' ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
        and job.value ->> 'employerDomain' !~ '(^www\.|\.localhost$)'
        and private.is_employer_identity_domain(job.value ->> 'employerDomain')
      then 'https://www.google.com/s2/favicons?domain=' || (job.value ->> 'employerDomain') || '&sz=64' end) as logo_url
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(snapshot.profile_json -> 'currentEmployment') = 'array'
      then snapshot.profile_json -> 'currentEmployment' else '[]'::jsonb end) with ordinality job(value, ordinal)
    left join app.company_facts facts on facts.provider = 'crust'
      and facts.provider_company_id = case
        when job.value ->> 'companyId' ~ '^[0-9]{1,15}$'
          then ((job.value ->> 'companyId')::pg_catalog.int8)::pg_catalog.text end
    where job.value ->> 'employerName' = snapshot.current_company_name
    order by job.ordinal limit 1
  ) employer on true
  where submission.id = p_submission_id;
$function$;
comment on function private.slack_submission_presentation(uuid) is 'New cards freeze the scoped profile or person fallback, exact employer logo or the favicon-service URL for the saved employer domain, and transcript formatter version. A link-shortener or job-board domain has no logo. Redacted scoped profiles never fall back.';
revoke all on function private.slack_submission_presentation(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

do $check$
begin
  if pg_catalog.to_regprocedure('private.is_employer_identity_domain(text)') is null then
    raise exception 'Employer identity domain predicate is missing.';
  end if;
  if pg_catalog.to_regprocedure('private.slack_submission_presentation(uuid)') is null then
    raise exception 'Slack submission presentation is missing.';
  end if;
  if pg_catalog.pg_get_functiondef('private.slack_submission_presentation(uuid)'::pg_catalog.regprocedure)
    not like '%google.com/s2/favicons%' then
    raise exception 'Slack submission presentation does not use the favicon service.';
  end if;
  if pg_catalog.pg_get_functiondef('private.slack_submission_presentation(uuid)'::pg_catalog.regprocedure)
    not like '%jsonb_build_object(''version'', 3,%' then
    raise exception 'Slack submission presentation does not freeze version 3.';
  end if;
end $check$;

-- Every runtime the current floor admits was built after the version-3 reader
-- (20261026182753) and renders version 3 with the same unchanged composer, so a
-- delivery resumed by another build reproduces its stored chunks. The floor
-- stays at the previous head's.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261104205550', '20261101021046', null);

reset search_path;
reset role;

commit;
