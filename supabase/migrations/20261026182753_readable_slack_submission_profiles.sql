begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- Legacy normalized_value columns do not always use the suppression normal
-- form. Index the same raw-value normalization used by the safety checks.
create index person_identifiers_suppression_linkedin_idx
  on app.person_identifiers (private.normalize_linkedin_url(raw_value), person_id)
  where kind = 'linkedin_url';
create index contact_methods_suppression_email_idx
  on app.contact_methods (private.normalize_email(value::text), person_id)
  where kind = 'email';

comment on index app.person_identifiers_suppression_linkedin_idx is
  'Finds every person sharing a canonical LinkedIn identity without normalizing every person during a submission or suppression command.';
comment on index app.contact_methods_suppression_email_idx is
  'Finds every person sharing a canonical email identity, including legacy plus-tag and Unicode forms.';

create or replace function private.find_suppression_person_ids(
  p_company_id uuid, p_person_id uuid, p_normalized_identifiers jsonb
)
returns setof uuid language sql stable set search_path = '' as $function$
  select matched.person_id from (
    select person.id as person_id from app.people person where person.id = p_person_id
    union
    select person_identifier.person_id
    from pg_catalog.jsonb_array_elements(p_normalized_identifiers) identifier
    join app.person_identifiers person_identifier
      on person_identifier.kind = 'linkedin_url'
      and private.normalize_linkedin_url(person_identifier.raw_value) = identifier ->> 'normalizedValue'
    where identifier ->> 'kind' = 'linkedin_url'
    union
    select contact.person_id
    from pg_catalog.jsonb_array_elements(p_normalized_identifiers) identifier
    join app.contact_methods contact on contact.kind = 'email'
      and private.normalize_email(contact.value::text) = identifier ->> 'normalizedValue'
    where identifier ->> 'kind' = 'email'
  ) matched
  where exists(select 1 from app.companies company where company.id = p_company_id)
  order by matched.person_id;
$function$;
comment on function private.find_suppression_person_ids(uuid,uuid,jsonb) is
  'Returns the explicit person and all people sharing supplied canonical identifiers through indexed raw-value normal forms. Matches remain global; callers retain company-scoped locks and suppression checks.';

create or replace function private.slack_submission_presentation(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('version', 2,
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
  if pg_catalog.to_regprocedure('private.submission_delivery_snapshot(uuid)') is null then
    raise exception 'Submission delivery snapshot prerequisite is missing.';
  end if;
  if pg_catalog.to_regclass('app.person_identifiers_suppression_linkedin_idx') is null
    or pg_catalog.to_regclass('app.contact_methods_suppression_email_idx') is null then
    raise exception 'Submission suppression lookup indexes are missing.';
  end if;
end $check$;

-- Keep new snapshots readable by the serving version-2 worker while the
-- version-3 reader rolls out. Formatter activation belongs to a later release.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261026182753', '20261021042258', null);
reset search_path;
reset role;
commit;
