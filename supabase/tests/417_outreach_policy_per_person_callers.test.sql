-- private.outreach_conflict_reason reads the outreach policy for one person. A
-- path that calls it once per recipient costs recipients times the Company's
-- contact history, and an admission door that did so outran the worker's
-- 60-second statement timeout while it held its locks. A path over many people
-- passes all of them to one private.outreach_conflict_reasons call instead.
-- Neither the shape of a call nor the way its array is built can be checked
-- reliably, so every function in app, private and public whose body names a
-- function that reaches the policy is enumerated with what it calls, and a new
-- one fails here until it is reviewed and listed. A call assembled in dynamic
-- SQL, and views, policies, defaults, constraints and trigger conditions, are
-- not scanned; none reads the policy today. The names say which form a
-- function calls, not how often, so a new loop inside a listed function over a
-- callee it already calls goes unseen here: the email doors' call counts are
-- guarded by suites 416 and 418, and LinkedIn delivery's are not guarded.
begin;
select plan(2);

-- Bodies only, so a function's own header is not a call; a begin atomic SQL
-- body is read through pg_get_function_sqlbody. Case, quoting and spacing do
-- not matter, and an overload is matched by name.
create function pg_temp.policy_readers() returns text[] language sql stable as $fn$
  with recursive bodies as (
    select procedure_row.oid,procedure_row.oid::pg_catalog.regprocedure::text as signature,
      procedure_row.proname::text collate "C" as name,
      coalesce(pg_catalog.pg_get_function_sqlbody(procedure_row.oid),procedure_row.prosrc) as body
    from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace on namespace.oid=procedure_row.pronamespace
    where namespace.nspname in ('app','private','public') and procedure_row.prokind<>'a'
  ), reader(oid,signature,name,callee) as (
    select bodies.oid,bodies.signature,bodies.name,form.callee collate "C"
    from bodies
    cross join lateral (values('outreach_conflict_reason'),('outreach_conflict_reasons')) form(callee)
    where bodies.name<>'outreach_conflict_reasons' and bodies.body ~* ('\m'||form.callee||'"?\s*\(')
    union
    select caller.oid,caller.signature,caller.name,callee.name
    from reader callee
    join bodies caller on caller.oid<>callee.oid and caller.body ~* ('\m'||callee.name||'"?\s*\(')
  )
  select coalesce(pg_catalog.array_agg(entry order by entry collate "C"),'{}')
  from (select reader.signature||' <- '||pg_catalog.string_agg(distinct reader.callee,', ' order by reader.callee) as entry
    from reader group by reader.signature) readers;
$fn$;

select is(pg_temp.policy_readers(),
  array[
    -- Decides one campaign membership per call; the worker calls it once per
    -- statement. The only caller of the per-person form.
    'private.admit_linkedin_candidate(uuid,uuid) <- outreach_conflict_reason',
    -- Both checks before and after its locks, and the pre-send recheck: one set
    -- evaluation each (suite 418).
    'private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid) <- outreach_provider_effect_conflict, recheck_release_before_send',
    -- Thin wrapper: one call to the pre-scoped door.
    'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid) <- admit_sending_release_effect_pre_scoped',
    -- One set evaluation before the replay read and one after its locks (418).
    'private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid) <- outreach_provider_effect_conflict',
    -- Pre-existing and not bounded by its claim limit, because a refused head
    -- claims nothing. Per authorized sender it reads one head's scope for each
    -- of up to 50 requeued dispatches, up to 50 continuations, every startable
    -- stage, and up to 25 invitation heads for each of up to 50 Roles, while
    -- holding the fenced Roles' and campaigns' rows.
    'private.claim_linkedin_delivery_slots(integer,uuid,integer,text) <- linkedin_delivery_dispatch_refusal, linkedin_delivery_scope_holds, linkedin_delivery_scope_refusal',
    -- One dispatch per call, reading its recipients' scope once.
    'private.linkedin_delivery_dispatch_refusal(app.linkedin_delivery_dispatches) <- linkedin_delivery_recipients_held, linkedin_delivery_scope_refusal',
    -- One participation per call.
    'private.linkedin_delivery_recipient_refusal(uuid) <- linkedin_delivery_scope_holds',
    -- Every recipient of a dispatch in one scope read.
    'private.linkedin_delivery_recipients_held(uuid[]) <- linkedin_delivery_scope_holds',
    -- LinkedIn delivery's set reader: one outreach_conflict_reasons call per
    -- scope read.
    'private.linkedin_delivery_scope_holds(uuid[],boolean) <- outreach_conflict_reasons',
    -- One stage or participation per call.
    'private.linkedin_delivery_scope_refusal(uuid,uuid,text) <- linkedin_delivery_recipient_refusal',
    -- One dispatch per call.
    'private.mark_linkedin_delivery_dispatching(uuid,uuid,bigint,uuid,text) <- linkedin_delivery_dispatch_refusal',
    -- The single-person door itself, over the set form.
    'private.outreach_conflict_reason(uuid,uuid,uuid) <- outreach_conflict_reasons',
    -- One set evaluation over the control's recipients, or its batch (416, 418).
    'private.outreach_provider_effect_conflict(uuid) <- outreach_conflict_reasons, outreach_release_batch_conflict',
    -- One set evaluation over the batch's unsettled members (416, 418).
    'private.outreach_release_batch_conflict(uuid) <- outreach_conflict_reasons',
    -- Thin wrapper: one call to the pre-send recheck.
    'private.recheck_release_before_dispatch(uuid) <- recheck_release_before_send',
    -- One batch check per call (418).
    'private.recheck_release_before_send(uuid) <- outreach_release_batch_conflict',
    -- Thin wrapper: one call to the pre-scoped release.
    'private.release_members(uuid,uuid,uuid[],uuid,text,uuid) <- release_members_pre_scoped',
    -- One set evaluation over every candidate, before its candidate loop (418).
    'private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid) <- outreach_conflict_reasons'
  ],
  'every function that reaches the outreach policy is listed with what it calls; only a single-person door calls it per person');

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
create function private.__wrapper_loop_probe(p_participation_ids uuid[]) returns text
language plpgsql stable set search_path = '' as $function$
declare participation_id uuid; reason text;
begin
  foreach participation_id in array p_participation_ids loop
    reason:=coalesce(reason,private.linkedin_delivery_recipient_refusal(participation_id));
  end loop;
  return reason;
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
create function private.__atomic_probe(p_company_id uuid,p_role_id uuid,p_person_id uuid) returns text
language sql stable
begin atomic
  select private.outreach_conflict_reason(p_company_id,p_person_id,p_role_id);
end;
reset role;

select is((select pg_catalog.jsonb_agg(reader order by reader collate "C") from pg_catalog.unnest(pg_temp.policy_readers()) reader
    where reader like 'private.\_\_%'),
  '["private.__atomic_probe(uuid,uuid,uuid) <- outreach_conflict_reason",
    "private.__door_loop_probe(uuid[],uuid) <- admit_linkedin_candidate",
    "private.__quoted_per_person_probe(uuid,uuid,uuid[]) <- outreach_conflict_reason",
    "private.__slice_loop_probe(uuid,uuid,uuid[]) <- outreach_conflict_reasons",
    "private.__uppercase_probe(uuid,uuid,uuid) <- outreach_conflict_reasons",
    "private.__wrapper_loop_probe(uuid[]) <- linkedin_delivery_recipient_refusal"]'::jsonb,
  'a new reader in any form, case, array shape or begin atomic body, and a loop over any function that reaches the policy, are all caught');

select * from finish();
rollback;
