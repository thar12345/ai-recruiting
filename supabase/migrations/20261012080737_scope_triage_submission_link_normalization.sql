begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- Materialization keeps the Unicode normalizer behind the Person predicate.
-- A flattened join otherwise evaluates it for every LinkedIn identifier.
create function private.triage_submission_linkedin_url(p_person_id uuid)
returns text language sql stable security definer set search_path = ''
as $function$
  with candidate_identifiers as materialized (
    select identifier.id,identifier.raw_value,identifier.is_primary,identifier.last_seen_at
    from app.person_identifiers as identifier
    where identifier.person_id=p_person_id and identifier.kind='linkedin_url'
  ), normalized as materialized (
    select id,is_primary,last_seen_at,private.normalize_linkedin_url(raw_value) as value
    from candidate_identifiers
  )
  select 'https://' || value from normalized
  where value is not null and pg_catalog.char_length(value)<=2040
  order by is_primary desc,last_seen_at desc,id desc limit 1
$function$;
comment on function private.triage_submission_linkedin_url(uuid) is
  'Normalize only the scoped Person identifiers, once each, preserving primary and recency ordering.';
revoke all on function private.triage_submission_linkedin_url(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;

do $scope_submission_link$
declare definition text;
  old_text constant text := $old$  select 'https://' || normalized.value into linkedin_url
  from app.candidacies as candidacy_row
  join app.person_identifiers as identifier on identifier.person_id = candidacy_row.person_id
  cross join lateral (
    select private.normalize_linkedin_url(identifier.raw_value) as value) as normalized
  where candidacy_row.id = thread_record.candidacy_id
    and identifier.kind = 'linkedin_url'
    and normalized.value is not null
    and pg_catalog.char_length(normalized.value) <= 2040
  order by identifier.is_primary desc, identifier.last_seen_at desc, identifier.id desc
  limit 1;$old$;
  new_text constant text := $new$  select private.triage_submission_linkedin_url(candidacy_row.person_id) into linkedin_url
  from app.candidacies as candidacy_row
  where candidacy_row.id = thread_record.candidacy_id;$new$;
begin
  definition := pg_catalog.pg_get_functiondef('private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)'::regprocedure);
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,old_text,'')))/pg_catalog.length(old_text) <> 1 then
    raise exception using errcode='55000',message='unexpected_submission_link_projection';
  end if;
  execute pg_catalog.replace(definition,old_text,new_text);
end
$scope_submission_link$;

-- The command signature, outcomes, validation and permissions are unchanged.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20261012080737','20261010000000',null);
reset search_path;
reset role;
commit;
