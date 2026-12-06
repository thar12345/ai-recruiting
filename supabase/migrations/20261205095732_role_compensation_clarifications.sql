begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create table app.role_compensation_clarifications (
  role_brain_version_id uuid not null,
  role_id uuid not null,
  source_brief_id uuid not null,
  confirmed_by_member_id uuid not null,
  policy_json jsonb not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_compensation_clarifications_pkey primary key(role_brain_version_id),
  constraint role_compensation_clarifications_version_fkey foreign key(role_brain_version_id) references app.role_brain_versions(id) on delete restrict,
  constraint role_compensation_clarifications_role_fkey foreign key(role_id) references app.roles(id) on delete restrict,
  constraint role_compensation_clarifications_brief_fkey foreign key(source_brief_id) references app.agent_sourcing_briefs(id) on delete restrict,
  constraint role_compensation_clarifications_member_fkey foreign key(confirmed_by_member_id) references app.members(id) on delete restrict,
  constraint role_compensation_clarifications_policy_check check(private.sourcing_compensation_policy_is_valid(policy_json)
    and policy_json->>'source'='role_clarification' and policy_json->>'roleBrainVersionId'=role_brain_version_id::text)
);
comment on table app.role_compensation_clarifications is 'The first confirmed, member-authored clarification of one approved role version. Search-only overrides never write this table. New role versions resolve their budget independently.';
create index role_compensation_clarifications_role_idx on app.role_compensation_clarifications(role_id);
alter table app.role_compensation_clarifications enable row level security;
revoke all on app.role_compensation_clarifications from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.role_compensation_clarifications to provena_backup;
create policy backup_select on app.role_compensation_clarifications for select to provena_backup using(true);

alter function private.role_compensation_policy(uuid) rename to role_compensation_policy_from_brain;
create function private.role_compensation_policy(p_version_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare direct_policy jsonb; saved_policy jsonb;
begin
  direct_policy:=private.role_compensation_policy_from_brain(p_version_id);
  if direct_policy->>'source'='role_brain' then return direct_policy; end if;
  select c.policy_json into saved_policy from app.role_compensation_clarifications c
    join app.role_brain_versions v on v.id=c.role_brain_version_id
    join app.role_brains b on b.id=v.role_brain_id and b.role_id=c.role_id
    where c.role_brain_version_id=p_version_id;
  return coalesce(saved_policy,direct_policy);
end
$function$;
comment on function private.role_compensation_policy(uuid) is 'An explicit approved salary band, otherwise its first confirmed clarification. Unresolved wording stays visible. Internal helper.';
revoke all on function private.role_compensation_policy(uuid),private.role_compensation_policy_from_brain(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.sourcing_compensation_budget_from_answer(p_answer jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $function$
declare units jsonb; budget jsonb;
begin
  if p_answer is null or pg_catalog.jsonb_typeof(p_answer)<>'object' or coalesce(p_answer->>'note','')='' then return null; end if;
  if pg_catalog.jsonb_typeof(p_answer->'min') is distinct from 'number' and pg_catalog.jsonb_typeof(p_answer->'max') is distinct from 'number' then
    return private.sourcing_compensation_budget_from_text(p_answer->>'note');
  end if;
  units:=private.sourcing_compensation_units_from_text(coalesce(p_answer->>'currency','')||' '||(p_answer->>'note'));
  if units is null then return null; end if;
  budget:=units||pg_catalog.jsonb_build_object('period','annual',
    'min',case when pg_catalog.jsonb_typeof(p_answer->'min')='number' then p_answer->'min' else 'null'::jsonb end,
    'max',case when pg_catalog.jsonb_typeof(p_answer->'max')='number' then p_answer->'max' else 'null'::jsonb end);
  if not private.sourcing_compensation_policy_is_valid(pg_catalog.jsonb_build_object('budgets',pg_catalog.jsonb_build_array(budget),'source','search_override','roleBrainVersionId',null)) then return null; end if;
  return budget;
end
$function$;
comment on function private.sourcing_compensation_budget_from_answer(jsonb) is 'A Member clarification keeps its numeric bounds; its note supplies only currency, pay basis and annual period. Mirrors readCompensationClarification.';
revoke all on function private.sourcing_compensation_budget_from_answer(jsonb)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create or replace function private.request_sourcing_run_with_compensation(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_version_id uuid,p_lock_version bigint,p_batch_size integer,p_provider_query jsonb,p_idempotency_key text,p_correlation_id uuid,p_requested_match_count integer,p_credit_cap_milli bigint,p_parent_run_id uuid,p_pool_as_of_date date,p_strategy_id uuid,p_source text,p_cost_cap_micro_usd bigint,p_query_variant_cap integer,p_compensation_policy jsonb
)
returns table(outcome text,run_id uuid,job_id uuid,run_number integer,role_id uuid,company_id uuid,was_replayed boolean,outbox_event_id uuid,blocking_strategy_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  requested record;
  effective jsonb;
  pinned_version uuid;
  saved_policy jsonb;
  source_brief uuid;
  brief_doc jsonb;
  answer jsonb;
  derived_budget jsonb;
begin
  if not exists(select 1 from app.members m where m.id=p_actor_member_id and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,null::integer,null::uuid,null::uuid,false,null::uuid,null::uuid; return;
  end if;
  if not private.sourcing_compensation_policy_is_valid(p_compensation_policy) then
    return query select 'invalid_request'::text,null::uuid,null::uuid,null::integer,null::uuid,null::uuid,false,null::uuid,null::uuid; return;
  end if;
  effective:=p_compensation_policy;
  if p_parent_run_id is not null then
    select r.compensation_policy_json into effective from app.sourcing_runs r where r.id=p_parent_run_id and r.role_id=p_role_id;
  elsif effective->>'roleBrainVersionId' is not null then
    select v.role_brain_version_id into pinned_version from app.strategy_versions v where v.id=p_version_id;
    if pinned_version is distinct from (effective->>'roleBrainVersionId')::uuid then
      return query select 'role_brain_not_approved'::text,null::uuid,null::uuid,null::integer,null::uuid,null::uuid,false,null::uuid,null::uuid; return;
    end if;
  end if;
  if effective->>'source'='role_brain' and effective is distinct from private.role_compensation_policy((effective->>'roleBrainVersionId')::uuid) then
    return query select 'invalid_request'::text,null::uuid,null::uuid,null::integer,null::uuid,null::uuid,false,null::uuid,null::uuid; return;
  end if;
  if effective->>'source'='role_clarification' and p_parent_run_id is null then
    select c.policy_json into saved_policy from app.role_compensation_clarifications c
      where c.role_brain_version_id=(effective->>'roleBrainVersionId')::uuid and c.role_id=p_role_id;
    if saved_policy is not null then
      if saved_policy is distinct from effective then
        return query select 'invalid_request'::text,null::uuid,null::uuid,null::integer,null::uuid,null::uuid,false,null::uuid,null::uuid; return;
      end if;
    else
      select b.id,b.brief_json into source_brief,brief_doc
      from app.strategy_versions v join app.agent_sourcing_briefs b on b.id=v.agent_sourcing_brief_id
      where v.id=p_version_id and b.role_id=p_role_id and b.created_by_member_id=p_actor_member_id
        and b.brief_json->>'roleBrainVersionId'=v.role_brain_version_id::text;
      answer:=brief_doc#>'{items,compensation,answer}';
      if source_brief is null or brief_doc#>>'{items,compensation,status}' is distinct from 'answered'
        or brief_doc#>>'{items,compensation,source}' is distinct from 'member'
        or coalesce(answer->>'note','')='' then
        return query select 'invalid_request'::text,null::uuid,null::uuid,null::integer,null::uuid,null::uuid,false,null::uuid,null::uuid; return;
      end if;
      derived_budget:=private.sourcing_compensation_budget_from_answer(answer);
      if derived_budget is null or effective->'budgets' is distinct from pg_catalog.jsonb_build_array(derived_budget) then
        return query select 'invalid_request'::text,null::uuid,null::uuid,null::integer,null::uuid,null::uuid,false,null::uuid,null::uuid; return;
      end if;
    end if;
  end if;
  select * into requested from private.request_sourcing_run(p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date,p_strategy_id,p_source,p_cost_cap_micro_usd,p_query_variant_cap);
  if requested.run_id is not null and not requested.was_replayed then
    update app.sourcing_runs r set compensation_policy_json=effective where r.id=requested.run_id;
    if effective->>'source'='role_clarification' and source_brief is not null then
      insert into app.role_compensation_clarifications(role_brain_version_id,role_id,source_brief_id,confirmed_by_member_id,policy_json)
      values((effective->>'roleBrainVersionId')::uuid,p_role_id,source_brief,p_actor_member_id,effective)
      on conflict(role_brain_version_id) do nothing;
      if not exists(select 1 from app.role_compensation_clarifications c where c.role_brain_version_id=(effective->>'roleBrainVersionId')::uuid and c.role_id=p_role_id and c.policy_json=effective) then
        raise exception 'A different role compensation clarification was confirmed.';
      end if;
    end if;
  end if;
  return query select requested.outcome,requested.run_id,requested.job_id,requested.run_number,requested.role_id,requested.company_id,requested.was_replayed,requested.outbox_event_id,requested.blocking_strategy_id;
end
$function$;

create or replace function private.load_sourcing_compensation_policy(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_run_id uuid)
returns table(outcome text,policy_json jsonb) language plpgsql stable security definer set search_path = '' as $function$
begin
  if not exists(select 1 from app.members m where m.id=p_actor_member_id and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text,null::jsonb; return;
  end if;
  if p_run_id is null then
    return query select 'loaded'::text,private.role_compensation_policy(b.latest_approved_version_id)
      from app.roles r join app.role_brains b on b.role_id=r.id join app.companies c on c.id=r.company_id
      where r.id=p_role_id and c.status='active'::app.company_status and b.latest_approved_version_id is not null
        and b.current_version_id=b.latest_approved_version_id;
  else
    return query select 'loaded'::text,r.compensation_policy_json from app.sourcing_runs r where r.id=p_run_id and r.role_id=p_role_id;
  end if;
  if not found then return query select 'not_found'::text,null::jsonb; end if;
end
$function$;

create function private.protect_role_compensation_clarification()
returns trigger language plpgsql set search_path = '' as $function$
begin
  raise exception 'A confirmed role compensation clarification is immutable.';
end
$function$;
comment on function private.protect_role_compensation_clarification() is 'Preserves the first confirmation and its member/brief provenance. A new approved role version starts a new default.';
revoke all on function private.protect_role_compensation_clarification()
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
create trigger protect_role_compensation_clarification before update or delete on app.role_compensation_clarifications for each row execute function private.protect_role_compensation_clarification();

do $check$
begin
  if pg_catalog.to_regprocedure('private.role_compensation_policy_from_brain(uuid)') is null
    or pg_catalog.to_regprocedure('private.request_sourcing_run_with_compensation(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid,text,bigint,integer,jsonb)') is null then
    raise exception 'Compensation clarification dependencies are missing.';
  end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261205095732','20261205093624',null);
reset search_path;
reset role;
commit;
