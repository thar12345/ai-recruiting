begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- One rule for a Role's scheduling link, shared by the four doors that check
-- it so they cannot disagree. It mirrors normalizeRoleSchedulingUrl in
-- packages/domain/src/role-intake.ts by hand; the accept and refuse cases in
-- both packages' tests are what keep the two in step.
create function private.is_role_scheduling_url(p_url text)
returns boolean language sql immutable set search_path = '' as $function$
  select pg_catalog.lower(p_url) ~ (
    '^https://('
    || '([a-z0-9-]+[.])*(calendly[.]com|cal[.]com)/[^/?#[:space:]][^[:space:]]*'
    || '|calendar[.]app[.]google/[^/?#[:space:]][^[:space:]]*'
    || '|calendar[.]google[.]com/calendar/(u/[0-9]+/)?appointments/schedules/[a-z0-9_-]+/?([?#][^[:space:]]*)?'
    || ')$'
  );
$function$;

comment on function private.is_role_scheduling_url(text) is
  'Whether a link is a booking page a candidate can open: any https page on cal.com, Calendly or their subdomains, a calendar.app.google short link, or a calendar.google.com appointment schedule page, never another calendar.google.com page because those are private calendars. Case-insensitive; null input is null. Mirrors normalizeRoleSchedulingUrl.';
revoke all on function private.is_role_scheduling_url(text)
  from public, anon, authenticated, provena_web, provena_worker, provena_backup;

-- Each door is patched in place so its body, signature, owner and grants stay
-- exactly as they are apart from the one check. A definition that does not
-- hold the expected check exactly once stops the migration.
do $patch$
declare
  target record;
  definition text;
begin
  for target in
    select *
    from (values
      ('create_role_draft_core',
       $old$pg_catalog.lower(normalized_scheduling_url)
          !~ '^https://([a-z0-9-]+[.])*(calendly[.]com|cal[.]com)/[^/?#[:space:]][^[:space:]]*$'$old$,
       'not private.is_role_scheduling_url(normalized_scheduling_url)'),
      ('preflight_create_role_draft',
       $old$pg_catalog.lower(normalized_scheduling_url)
          !~ '^https://([a-z0-9-]+[.])*(calendly[.]com|cal[.]com)/[^/?#[:space:]][^[:space:]]*$'$old$,
       'not private.is_role_scheduling_url(normalized_scheduling_url)'),
      ('normalize_inline_company_role_intent',
       $old$pg_catalog.lower(scheduling_url_value)
          !~ '^https://([a-z0-9-]+[.])*(calendly[.]com|cal[.]com)/[^/?#[:space:]][^[:space:]]*$'$old$,
       'not private.is_role_scheduling_url(scheduling_url_value)'),
      ('update_role_scheduling_url',
       $old$p_scheduling_url !~* '^https://([a-z0-9-]+[.])*(cal[.]com|calendly[.]com)/[^/?#]+'$old$,
       'not private.is_role_scheduling_url(p_scheduling_url)')
    ) as patch(function_name, marker, replacement)
  loop
    select pg_catalog.pg_get_functiondef(procedure_row.oid) into strict definition
    from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid = procedure_row.pronamespace
    where namespace_row.nspname = 'private'
      and procedure_row.proname = target.function_name;

    if (pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, target.marker, ''))) <> pg_catalog.length(target.marker) then
      raise exception 'Unexpected % definition', target.function_name;
    end if;

    execute pg_catalog.replace(definition, target.marker, target.replacement);
  end loop;
end
$patch$;

do $check$
begin
  if exists (
    select 1
    from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid = procedure_row.pronamespace
    where namespace_row.nspname = 'private'
      and (procedure_row.prosrc like '%calendly[.]com|cal[.]com%'
        or procedure_row.prosrc like '%cal[.]com|calendly[.]com%')
      and procedure_row.proname <> 'is_role_scheduling_url'
  ) then
    raise exception 'A scheduling link check outside private.is_role_scheduling_url remains';
  end if;

  if (
    select pg_catalog.count(*)
    from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid = procedure_row.pronamespace
    where namespace_row.nspname = 'private'
      and procedure_row.proname in (
        'create_role_draft_core',
        'preflight_create_role_draft',
        'normalize_inline_company_role_intent',
        'update_role_scheduling_url'
      )
      and procedure_row.prosrc like '%private.is_role_scheduling_url(%'
  ) <> 4 then
    raise exception 'A scheduling link door does not call private.is_role_scheduling_url';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261210235213', '20261130133859', null);

reset search_path;
reset role;

commit;
