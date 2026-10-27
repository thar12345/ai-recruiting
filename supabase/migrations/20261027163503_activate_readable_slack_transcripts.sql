begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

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
      then 'https://' || (job.value ->> 'employerDomain') || '/favicon.ico' end) as logo_url
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(snapshot.profile_json -> 'currentEmployment') = 'array'
      then snapshot.profile_json -> 'currentEmployment' else '[]'::jsonb end) with ordinality job(value, ordinal)
    left join app.company_facts facts on facts.provider_company_id = case
      when job.value ->> 'companyId' ~ '^[0-9]{1,15}$' then (job.value ->> 'companyId')::bigint end
    where job.value ->> 'employerName' = snapshot.current_company_name
    order by job.ordinal limit 1
  ) employer on true
  where submission.id = p_submission_id;
$function$;
comment on function private.slack_submission_presentation(uuid) is 'New cards freeze the scoped profile or person fallback, exact employer logo or saved employer-domain favicon, and transcript formatter version. Redacted scoped profiles never fall back.';
revoke all on function private.slack_submission_presentation(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

do $check$
begin
  if not exists(select 1 from app.schema_revisions where revision='20261026182753')
    or pg_catalog.to_regprocedure('private.submission_delivery_snapshot(uuid)') is null then
    raise exception 'Readable transcript reader prerequisite is missing.';
  end if;
end $check$;

-- The preceding release already reads both versions. Its revision is the
-- oldest runtime that can safely serve new version-3 snapshots.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261027163503', '20261026182753', null);
reset search_path;
reset role;
commit;
