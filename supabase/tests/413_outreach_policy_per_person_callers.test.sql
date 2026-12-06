-- private.outreach_conflict_reason reads the outreach policy for one person. A
-- path that calls it once per recipient costs recipients times the Company's
-- contact history, and an admission door that did so outran the worker's
-- 60-second statement timeout while it held its locks. A path over many people
-- passes all of them to one private.outreach_conflict_reasons call instead, so
-- every live function that reads the policy one person at a time is listed
-- here on purpose.
begin;
select plan(2);

-- Matches the per-person form, quoted or spaced, and the set form fed an array
-- literal, which is the per-person form inlined.
create function pg_temp.per_person_readers() returns text[] language sql stable as $fn$
  select coalesce(pg_catalog.array_agg(procedure_row.oid::pg_catalog.regprocedure::text
      order by procedure_row.oid::pg_catalog.regprocedure::text),'{}')
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace on namespace.oid=procedure_row.pronamespace
  where namespace.nspname in ('app','private','public') and procedure_row.prokind<>'a'
    and procedure_row.oid<>'private.outreach_conflict_reason(uuid,uuid,uuid)'::pg_catalog.regprocedure
    and pg_catalog.pg_get_functiondef(procedure_row.oid)
      ~ '\moutreach_conflict_reason"?\s*\(|\moutreach_conflict_reasons"?\s*\([^()]*\marray\s*\[';
$fn$;

select is(pg_temp.per_person_readers(),
  array[
    -- Decides one campaign membership per call, outside any loop, and the
    -- worker calls it in a separate statement for each membership.
    'private.admit_linkedin_candidate(uuid,uuid)'
  ],
  'only single-person doors read the outreach policy per person; a path over many people makes one outreach_conflict_reasons call');

set local role provena_migrator;
create function private.__per_person_loop_probe(p_company_id uuid,p_role_id uuid,p_person_ids uuid[]) returns text
language plpgsql stable set search_path = '' as $function$
declare person_id uuid; reason text;
begin
  foreach person_id in array p_person_ids loop
    reason:=coalesce(reason,private.outreach_conflict_reason(p_company_id,person_id,p_role_id));
  end loop;
  return reason;
end
$function$;
create function private.__inlined_loop_probe(p_company_id uuid,p_role_id uuid,p_person_ids uuid[]) returns text
language plpgsql stable set search_path = '' as $function$
declare person_id uuid; reason text;
begin
  foreach person_id in array p_person_ids loop
    reason:=coalesce(reason,(select conflict.reason from private.outreach_conflict_reasons(p_company_id,p_role_id,array[person_id]) conflict));
  end loop;
  return reason;
end
$function$;
create function private.__per_row_probe(p_company_id uuid,p_role_id uuid,p_person_ids uuid[]) returns text
language sql stable set search_path = '' as $function$
  select pg_catalog.min(private."outreach_conflict_reason" (p_company_id,person.id,p_role_id)) from pg_catalog.unnest(p_person_ids) person(id);
$function$;
create function private.__one_set_call_probe(p_company_id uuid,p_role_id uuid,p_person_ids uuid[]) returns text
language sql stable set search_path = '' as $function$
  select pg_catalog.min(conflict.reason) from private.outreach_conflict_reasons(p_company_id,p_role_id,p_person_ids) conflict;
$function$;
reset role;

select is(array(select reader from pg_catalog.unnest(pg_temp.per_person_readers()) reader where reader like 'private.\_\_%' order by reader),
  array['private.__inlined_loop_probe(uuid,uuid,uuid[])','private.__per_person_loop_probe(uuid,uuid,uuid[])','private.__per_row_probe(uuid,uuid,uuid[])'],
  'a per-recipient loop, its inlined set form and a per-row call are caught; one set call over every person is not');

select * from finish();
rollback;
