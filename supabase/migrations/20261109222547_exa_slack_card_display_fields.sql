begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regprocedure('private.slack_card_visuals(uuid)') is null
    or pg_catalog.to_regprocedure('private.slack_card_headline(uuid)') is null then
    raise exception 'Slack card display helpers are missing.';
  end if;
end
$prerequisites$;

create or replace function private.slack_card_visuals(p_candidacy_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'photoUrl', case when snapshot.profile_redacted_at is null
      and pg_catalog.char_length(snapshot.photo_url) <= 2048
      and snapshot.photo_url ~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(/[^[:space:]]*)?$'
      then snapshot.photo_url end,
    'employerName', case when snapshot.profile_redacted_at is null then snapshot.current_company_name end,
    'employerLogoUrl', case when snapshot.profile_redacted_at is null then employer.logo_url end)
  from app.candidacies candidacy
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
    left join app.company_facts facts
      on facts.provider = case when snapshot.provider = 'exa' then 'exa' else 'crust' end
      and facts.provider_company_id = case
        when snapshot.provider = 'exa' then job.value ->> 'providerCompanyId'
        when job.value ->> 'companyId' ~ '^[0-9]{1,15}$'
          then ((job.value ->> 'companyId')::pg_catalog.int8)::pg_catalog.text end
    where job.value ->> 'employerName' = snapshot.current_company_name
    order by job.ordinal limit 1
  ) employer on true
  where candidacy.id = p_candidacy_id;
$function$;
comment on function private.slack_card_visuals(uuid) is
  'Card photo, employer name and employer logo for a Candidacy: the scoped profile or person fallback, exact provider-scoped employer logo or the favicon-service URL for the saved employer domain. A link-shortener or job-board domain has no logo. Redacted scoped profiles never fall back.';
revoke all on function private.slack_card_visuals(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

create or replace function private.slack_card_headline(p_person_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  select case when snapshot.profile_redacted_at is null then coalesce(
    nullif(pg_catalog.btrim(snapshot.current_headline), ''),
    nullif(pg_catalog.btrim(person.current_headline), ''),
    case when nullif(pg_catalog.btrim(snapshot.current_title), '') is not null
      then pg_catalog.btrim(snapshot.current_title)
        || coalesce(' at ' || nullif(pg_catalog.btrim(snapshot.current_company_name), ''), '') end) end
  from app.people person
  left join lateral (
    select profile.current_headline, profile.current_title,
      profile.current_company_name, profile.profile_redacted_at
    from app.person_profile_snapshots profile where profile.person_id = person.id
    order by profile.observed_at desc, profile.id desc limit 1
  ) snapshot on true
  where person.id = p_person_id;
$function$;
comment on function private.slack_card_headline(uuid) is
  'The latest saved profile headline, then the Person headline, then the saved current role. Redacted latest profiles never fall back.';
revoke all on function private.slack_card_headline(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261109222547', '20261101021046', null);

reset search_path;
reset role;
commit;
