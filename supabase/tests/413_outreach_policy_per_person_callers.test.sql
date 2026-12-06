-- private.outreach_conflict_reason reads the outreach policy for one person. A
-- path that calls it once per recipient costs recipients times the Company's
-- contact history, and an admission door that did so outran the worker's
-- 60-second statement timeout while it held its locks. A path over many people
-- passes all of them to one private.outreach_conflict_reasons call instead.
-- Neither the shape of a call nor the way its array is built can be checked
-- reliably, so every function that reads the policy is enumerated with the
-- form it reads, and a new reader fails here until it is reviewed and listed.
begin;
select plan(3);

-- Bodies only, so a function's own header is not a call; case, quoting and
-- spacing do not matter.
create function pg_temp.policy_readers() returns text[] language sql stable as $fn$
  select coalesce(pg_catalog.array_agg(reader.entry order by reader.entry),'{}')
  from (
    select procedure_row.oid::pg_catalog.regprocedure::text||': '||case
        when form.per_person and form.set_form then 'both' when form.per_person then 'per_person' else 'set' end as entry
    from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace on namespace.oid=procedure_row.pronamespace
    cross join lateral (select procedure_row.prosrc ~* '\moutreach_conflict_reason"?\s*\(' as per_person,
      procedure_row.prosrc ~* '\moutreach_conflict_reasons"?\s*\(' as set_form) form
    where namespace.nspname in ('app','private','public') and procedure_row.prokind<>'a'
      and (form.per_person or form.set_form)
  ) reader;
$fn$;
-- A door that decides one person per call is safe only while nothing in the
-- database loops over it; the worker calls it once per statement.
create function pg_temp.single_person_door_callers() returns text[] language sql stable as $fn$
  select coalesce(pg_catalog.array_agg(procedure_row.oid::pg_catalog.regprocedure::text
      order by procedure_row.oid::pg_catalog.regprocedure::text),'{}')
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace on namespace.oid=procedure_row.pronamespace
  where namespace.nspname in ('app','private','public') and procedure_row.prokind<>'a'
    and procedure_row.prosrc ~* '\madmit_linkedin_candidate"?\s*\(';
$fn$;

select is(pg_temp.policy_readers(),
  array[
    -- Decides one campaign membership per call.
    'private.admit_linkedin_candidate(uuid,uuid): per_person',
    'private.linkedin_delivery_scope_holds(uuid[],boolean): set',
    -- The single-person door itself, over the set form.
    'private.outreach_conflict_reason(uuid,uuid,uuid): set',
    'private.outreach_provider_effect_conflict(uuid): set',
    'private.outreach_release_batch_conflict(uuid): set',
    'private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid): set'
  ],
  'every reader of the outreach policy is listed with its form; only a single-person door reads it per person');
select is(pg_temp.single_person_door_callers(),'{}'::text[],
  'no function calls a single-person door, so none reads the policy once per person through it');

set local role provena_migrator;
create function private.__door_loop_probe(p_membership_ids uuid[],p_worker_id uuid) returns void
language plpgsql volatile set search_path = '' as $function$
declare membership_id uuid;
begin
  foreach membership_id in array p_membership_ids loop
    perform private.admit_linkedin_candidate(membership_id,p_worker_id);
  end loop;
end
$function$;
create function private.__slice_loop_probe(p_company_id uuid,p_role_id uuid,p_person_ids uuid[]) returns text
language plpgsql stable set search_path = '' as $function$
declare position integer; reason text;
begin
  for position in 1..coalesce(pg_catalog.array_length(p_person_ids,1),0) loop
    reason:=coalesce(reason,(select pg_catalog.min(conflict.reason)
      from private.outreach_conflict_reasons(p_company_id,p_role_id,p_person_ids[position:position]) conflict));
  end loop;
  return reason;
end
$function$;
create function private.__uppercase_probe(p_company_id uuid,p_role_id uuid,p_person_id uuid) returns text
language sql stable set search_path = '' as $function$
  SELECT PG_CATALOG.MIN(CONFLICT.REASON) FROM PRIVATE.OUTREACH_CONFLICT_REASONS(P_COMPANY_ID,P_ROLE_ID,ARRAY[P_PERSON_ID]) CONFLICT;
$function$;
create function private.__quoted_per_person_probe(p_company_id uuid,p_role_id uuid,p_person_ids uuid[]) returns text
language sql stable set search_path = '' as $function$
  select pg_catalog.min(private."outreach_conflict_reason" (p_company_id,person.id,p_role_id)) from pg_catalog.unnest(p_person_ids) person(id);
$function$;
reset role;

select is(pg_catalog.jsonb_build_object(
    'readers',(select pg_catalog.jsonb_agg(reader order by reader) from pg_catalog.unnest(pg_temp.policy_readers()) reader
      where reader like 'private.\_\_%'),
    'doorCallers',(select pg_catalog.jsonb_agg(caller order by caller) from pg_catalog.unnest(pg_temp.single_person_door_callers()) caller
      where caller like 'private.\_\_%')),
  '{"readers":["private.__quoted_per_person_probe(uuid,uuid,uuid[]): per_person",
      "private.__slice_loop_probe(uuid,uuid,uuid[]): set","private.__uppercase_probe(uuid,uuid,uuid): set"],
    "doorCallers":["private.__door_loop_probe(uuid[],uuid)"]}'::jsonb,
  'a new reader in any form, case or array shape, and a loop over a single-person door, are all caught');

select * from finish();
rollback;
