begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.candidate_compensation_estimates') is null or pg_catalog.to_regclass('app.sourcing_runs') is null or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null then
    raise exception 'Compensation storage and sourcing state are required.';
  end if;
end
$check$;

create function private.sourcing_compensation_policy_is_valid(p_policy jsonb)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare budget jsonb; seen text[] := array[]::text[];
begin
  if p_policy is null then return true; end if;
  if pg_catalog.jsonb_typeof(p_policy)<>'object' then return false; end if;
  if pg_catalog.jsonb_typeof(p_policy->'budgets') is distinct from 'array' then return false; end if;
  if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_policy))<>3
    or not (p_policy ?& array['budgets','source','roleBrainVersionId'])
    or pg_catalog.jsonb_typeof(p_policy->'budgets')<>'array'
    or pg_catalog.jsonb_array_length(p_policy->'budgets')>2
    or pg_catalog.jsonb_typeof(p_policy->'source') is distinct from 'string'
    or p_policy->>'source' not in ('role_brain','role_clarification','search_override','unresolved','disabled')
    or (p_policy->'roleBrainVersionId'<>'null'::jsonb and
      (p_policy->>'roleBrainVersionId') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
    or ((p_policy->>'source' in ('unresolved','disabled')) <> (pg_catalog.jsonb_array_length(p_policy->'budgets')=0))
    or (p_policy->>'source' in ('role_brain','role_clarification') and p_policy->'roleBrainVersionId'='null'::jsonb)
  then return false; end if;
  for budget in select value from pg_catalog.jsonb_array_elements(p_policy->'budgets') loop
    if pg_catalog.jsonb_typeof(budget)<>'object' then return false; end if;
    if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(budget))<>5
      or not(budget ?& array['basis','currency','period','min','max'])
      or pg_catalog.jsonb_typeof(budget->'basis') is distinct from 'string'
      or pg_catalog.jsonb_typeof(budget->'currency') is distinct from 'string'
      or pg_catalog.jsonb_typeof(budget->'period') is distinct from 'string'
      or budget->>'basis' not in ('base','total')
      or budget->>'basis'=any(seen)
      or budget->>'currency' !~ '^[A-Z]{3}$'
      or budget->>'period'<>'annual'
      or (budget->'min'='null'::jsonb and budget->'max'='null'::jsonb)
    then return false; end if;
    seen := pg_catalog.array_append(seen,budget->>'basis');
    if budget->'min'<>'null'::jsonb and (pg_catalog.jsonb_typeof(budget->'min')<>'number' or budget->>'min' !~ '^[0-9]+$') then return false; end if;
    if budget->'max'<>'null'::jsonb and (pg_catalog.jsonb_typeof(budget->'max')<>'number' or budget->>'max' !~ '^[0-9]+$') then return false; end if;
    if coalesce((budget->>'min')::numeric,0)>100000000 or coalesce((budget->>'max')::numeric,0)>100000000
      or ((budget->>'min')::numeric>(budget->>'max')::numeric) then return false; end if;
  end loop;
  return true;
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end
$function$;
comment on function private.sourcing_compensation_policy_is_valid(jsonb) is 'Validates the confirmed annual pay budgets independently from the provider spending cap.';
revoke all on function private.sourcing_compensation_policy_is_valid(jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

alter table app.sourcing_runs add column compensation_policy_json jsonb,
  add constraint sourcing_runs_compensation_policy_check check(private.sourcing_compensation_policy_is_valid(compensation_policy_json));
alter table app.autonomous_sourcing_cycles add column compensation_policy_json jsonb,
  add constraint autonomous_cycles_compensation_policy_check check(private.sourcing_compensation_policy_is_valid(compensation_policy_json));
comment on column app.sourcing_runs.compensation_policy_json is 'Pay policy confirmed on the search proposal, inherited by continuation runs. Null marks a historical run.';
comment on column app.autonomous_sourcing_cycles.compensation_policy_json is 'Normalized annual role pay policy pinned to this cycle; unresolved wording keeps candidates visible.';

create function private.sourcing_compensation_units_from_text(p_text text)
returns jsonb language plpgsql immutable set search_path = '' as $function$
declare currencies text[]; total_named boolean; base_named boolean;
begin
  if p_text is null then return null; end if;
  select pg_catalog.array_agg(distinct m[1]) into currencies
  from pg_catalog.regexp_matches(p_text,'\m(USD|CAD|EUR|GBP|AUD|NZD|CHF|SGD|JPY|INR|HKD|SEK|NOK|DKK|PLN|AED|BRL|MXN|ZAR)\M','g') m;
  total_named:=p_text ~* '\m(total([[:space:]]+(compensation|comp))?|TC)\M';
  base_named:=p_text ~* '\mbase([[:space:]]+salary)?\M';
  if coalesce(pg_catalog.cardinality(currencies),0)<>1
    or not (p_text ~* '\m(annual(ly)?|per[[:space:]]+year|yearly)\M|/[[:space:]]*(yr|year)\M')
    or total_named=base_named then return null; end if;
  return pg_catalog.jsonb_build_object('basis',case when total_named then 'total' else 'base' end,'currency',currencies[1]);
end
$function$;
comment on function private.sourcing_compensation_units_from_text(text) is 'The one currency and pay basis named by annual pay wording, without reading amounts.';
revoke all on function private.sourcing_compensation_units_from_text(text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.sourcing_compensation_budget_from_text(p_text text)
returns jsonb language plpgsql immutable set search_path = '' as $function$
declare units jsonb; tokens text[]; amounts numeric[] := array[]::numeric[]; entry text; suffix text; value numeric; minimum_only boolean;
begin
  units:=private.sourcing_compensation_units_from_text(p_text);
  if units is null
    or p_text ~* '[0-9][0-9,]*(\.[0-9]+)?[[:space:]]*[km]?[[:space:]]*\+'
    or p_text ~ '[<>≥≤]'
    or p_text ~* '\m(starting[[:space:]]+at|or[[:space:]]+more|greater[[:space:]]+than|more[[:space:]]+than)\M' then return null; end if;
  select pg_catalog.array_agg(m[1]) into tokens from pg_catalog.regexp_matches(p_text,'([0-9][0-9,]*(\.[0-9]+)?[[:space:]]*[kKmM]?)\M','g') m;
  if coalesce(pg_catalog.cardinality(tokens),0)=0 then return null; end if;
  if pg_catalog.cardinality(tokens)>=2 and tokens[1] !~* '[km][[:space:]]*$'
    and pg_catalog.replace(pg_catalog.btrim(tokens[1]),',','')::numeric<1000 then
    suffix:=substring(tokens[2] from '[kKmM][[:space:]]*$');
    if suffix is not null then tokens[1]:=tokens[1]||suffix; end if;
  end if;
  -- A restated endpoint repeats an amount rather than adding a bound, so only
  -- distinct amounts count, in order of first appearance.
  foreach entry in array tokens loop
    value:=pg_catalog.regexp_replace(entry,'[,kKmM[:space:]]','','g')::numeric * case when entry ~* 'k[[:space:]]*$' then 1000 when entry ~* 'm[[:space:]]*$' then 1000000 else 1 end;
    if pg_catalog.array_position(amounts,value) is null then amounts:=pg_catalog.array_append(amounts,value); end if;
  end loop;
  if pg_catalog.cardinality(amounts)>2
    or exists(select 1 from pg_catalog.unnest(amounts) a where a<0 or a>100000000 or a<>pg_catalog.trunc(a))
    or (pg_catalog.cardinality(amounts)=2 and amounts[1]>amounts[2]) then return null; end if;
  minimum_only:=pg_catalog.cardinality(amounts)=1 and p_text ~* '\m(at least|minimum|min\.?|from)\M';
  return units||pg_catalog.jsonb_build_object('period','annual',
    'min',case when pg_catalog.cardinality(amounts)=2 or minimum_only then amounts[1] else null end,
    'max',case when minimum_only then null else amounts[pg_catalog.cardinality(amounts)] end);
exception when invalid_text_representation or numeric_value_out_of_range then return null;
end
$function$;
comment on function private.sourcing_compensation_budget_from_text(text) is 'Reads explicit currency, annual basis and base/total wording; ambiguous pay stays unresolved. Shares its vectors with readCompensationBudgetText.';
revoke all on function private.sourcing_compensation_budget_from_text(text) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.role_compensation_policy(p_version_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare item record; budget jsonb; budgets jsonb:='[]'::jsonb; policy jsonb;
begin
  for item in select display_text from app.role_brain_items where role_brain_version_id=p_version_id and section='salary_band' order by ordinal loop
    budget:=private.sourcing_compensation_budget_from_text(item.display_text);
    if budget is null then budgets:='[]'::jsonb; exit; end if;
    budgets:=budgets||pg_catalog.jsonb_build_array(budget);
  end loop;
  policy:=pg_catalog.jsonb_build_object('budgets',budgets,'source',case when budgets='[]'::jsonb then 'unresolved' else 'role_brain' end,'roleBrainVersionId',p_version_id);
  if not private.sourcing_compensation_policy_is_valid(policy) then
    policy:=pg_catalog.jsonb_build_object('budgets','[]'::jsonb,'source','unresolved','roleBrainVersionId',p_version_id);
  end if;
  return policy;
end
$function$;
comment on function private.role_compensation_policy(uuid) is 'Normalizes the supplied approved or cycle-pinned Role Brain salary items without guessing missing pay units.';
revoke all on function private.role_compensation_policy(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.pin_autonomous_compensation_policy()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  new.compensation_policy_json:=private.role_compensation_policy(new.role_brain_version_id);
  return new;
end
$function$;
create trigger pin_autonomous_compensation_policy before insert on app.autonomous_sourcing_cycles for each row execute function private.pin_autonomous_compensation_policy();
comment on function private.pin_autonomous_compensation_policy() is 'Pins pay from the same Role Brain version the autonomous cycle uses.';
revoke all on function private.pin_autonomous_compensation_policy() from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.candidate_compensation_is_above_budget(p_snapshot_id uuid,p_policy jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $function$
declare estimate jsonb; budget jsonb; component jsonb;
begin
  if p_policy is null or not private.sourcing_compensation_policy_is_valid(p_policy) then return false; end if;
  select e.estimate_json into estimate from app.candidate_compensation_estimates e
    join app.person_profile_snapshots s on s.id=e.profile_snapshot_id and s.profile_redacted_at is null
    where e.profile_snapshot_id=p_snapshot_id order by e.created_at desc,e.id desc limit 1;
  if estimate is null then return false; end if;
  for budget in select value from pg_catalog.jsonb_array_elements(p_policy->'budgets') loop
    component:=estimate->(budget->>'basis');
    if estimate->>'currency'=budget->>'currency' and component->>'status'='estimated'
      and (component->>'confidence')::integer>=4
      and budget->'max'<>'null'::jsonb
      and (component->'range'->>'min')::numeric>(budget->>'max')::numeric then return true; end if;
  end loop;
  return false;
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end
$function$;
comment on function private.candidate_compensation_is_above_budget(uuid,jsonb) is 'A strict lower-bound breach on matching annual currency/basis at confidence four; weak or incomparable estimates remain visible.';
revoke all on function private.candidate_compensation_is_above_budget(uuid,jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.request_sourcing_run_with_compensation(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_version_id uuid,p_lock_version bigint,p_batch_size integer,p_provider_query jsonb,p_idempotency_key text,p_correlation_id uuid,p_requested_match_count integer,p_credit_cap_milli bigint,p_parent_run_id uuid,p_pool_as_of_date date,p_strategy_id uuid,p_source text,p_cost_cap_micro_usd bigint,p_query_variant_cap integer,p_compensation_policy jsonb
)
returns table(outcome text,run_id uuid,job_id uuid,run_number integer,role_id uuid,company_id uuid,was_replayed boolean,outbox_event_id uuid,blocking_strategy_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare requested record; effective jsonb; pinned_version uuid;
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
  select * into requested from private.request_sourcing_run(p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date,p_strategy_id,p_source,p_cost_cap_micro_usd,p_query_variant_cap);
  if requested.run_id is not null and not requested.was_replayed then
    update app.sourcing_runs r set compensation_policy_json=effective where r.id=requested.run_id;
  end if;
  return query select requested.outcome,requested.run_id,requested.job_id,requested.run_number,requested.role_id,requested.company_id,requested.was_replayed,requested.outbox_event_id,requested.blocking_strategy_id;
end
$function$;
comment on function private.request_sourcing_run_with_compensation(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid,text,bigint,integer,jsonb) is 'Requests the authorized search and pins its confirmed pay policy atomically; continuations inherit the parent policy and replay preserves it.';
revoke all on function private.request_sourcing_run_with_compensation(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid,text,bigint,integer,jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.request_sourcing_run_with_compensation(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid,integer,bigint,uuid,date,uuid,text,bigint,integer,jsonb) to provena_web;

create function private.load_sourcing_compensation_policy(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_run_id uuid)
returns table(outcome text,policy_json jsonb) language plpgsql stable security definer set search_path = '' as $function$
begin
  if not exists(select 1 from app.members m where m.id=p_actor_member_id and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text,null::jsonb; return;
  end if;
  return query select 'loaded'::text,r.compensation_policy_json from app.sourcing_runs r where r.id=p_run_id and r.role_id=p_role_id;
  if not found then return query select 'not_found'::text,null::jsonb; end if;
end
$function$;
comment on function private.load_sourcing_compensation_policy(uuid,uuid,uuid,uuid) is 'Reads only the pay policy pinned on the Member-scoped role search, with no candidate data.';
revoke all on function private.load_sourcing_compensation_policy(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.load_sourcing_compensation_policy(uuid,uuid,uuid,uuid) to provena_web;

do $filter_compensation$
declare patch record; definition text; occurrences integer;
begin
  for patch in select * from (values
    ($m$p_review not in ('all','undecided','approved','rejected','previously_seen','decided')$m$,
     $r$p_review not in ('all','undecided','approved','rejected','previously_seen','decided','above_budget')$r$),
    ($m$select rr.id result_id, rr.match_rank, rr.eligibility, rr.band,$m$,
     $r$select rr.id result_id, private.candidate_compensation_is_above_budget(rr.profile_snapshot_id,run_record.compensation_policy_json) as compensation_above, rr.match_rank, rr.eligibility, rr.band,$r$),
    ($m$where (p_company is null or b.company_token=p_company)$m$,
     $r$where (p_company is null or b.company_token=p_company)
      and (p_review in ('approved','rejected','decided')
        or (p_review='above_budget' and b.compensation_above)
        or (p_review not in ('above_budget','approved','rejected','decided') and not b.compensation_above))$r$),
    ($m$or (p_review='undecided' and b.review_disposition in ('pending','skipped'))$m$,
     $r$or (p_review in ('undecided','above_budget') and b.review_disposition in ('pending','skipped'))$r$)
  ) as changes(marker,replacement) loop
    definition:=pg_catalog.pg_get_functiondef('private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid,text)'::pg_catalog.regprocedure);
    occurrences:=(pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,patch.marker,'')))/pg_catalog.length(patch.marker);
    if occurrences<>1 then raise exception 'Unexpected sourcing compensation filter marker count %.',occurrences; end if;
    execute pg_catalog.replace(definition,patch.marker,patch.replacement);
  end loop;
end
$filter_compensation$;

do $compensation_counts$
declare definition text; signature text; marker text; replacement text; occurrences integer;
begin
  definition:=pg_catalog.pg_get_functiondef('private.sourcing_exa_pack_counts(uuid)'::pg_catalog.regprocedure);
  definition:=pg_catalog.replace(definition,'private.sourcing_exa_pack_counts(', 'private.sourcing_compensation_pack_counts(');
  marker:='where rr.sourcing_run_id = p_run_id';
  occurrences:=(pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))/pg_catalog.length(marker);
  if occurrences<>1 then raise exception 'Unexpected compensation count helper source.'; end if;
  execute pg_catalog.replace(definition,marker,marker||' and not private.candidate_compensation_is_above_budget(rr.profile_snapshot_id,(select compensation_policy_json from app.sourcing_runs where id=p_run_id))');
  foreach signature in array array['private.load_agent_job_watches(uuid,uuid,uuid)','private.list_agent_waiting_jobs(uuid,uuid,integer)'] loop
    definition:=pg_catalog.pg_get_functiondef(signature::pg_catalog.regprocedure);
    marker:='private.sourcing_exa_pack_counts(';
    occurrences:=(pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))/pg_catalog.length(marker);
    if occurrences<>1 then raise exception 'Unexpected compensation presentation count source %.',signature; end if;
    execute pg_catalog.replace(definition,marker,'private.sourcing_compensation_pack_counts(');
  end loop;
  definition:=pg_catalog.pg_get_functiondef('private.load_agent_sourcing_packs(uuid,uuid,uuid,uuid,integer)'::pg_catalog.regprocedure);
  marker:='where result_row.sourcing_run_id = run_row.id';
  occurrences:=(pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))/pg_catalog.length(marker);
  if occurrences<>1 then raise exception 'Unexpected agent pack count source.'; end if;
  execute pg_catalog.replace(definition,marker,marker||' and not private.candidate_compensation_is_above_budget(result_row.profile_snapshot_id,run_row.compensation_policy_json)');
end
$compensation_counts$;
comment on function private.sourcing_compensation_pack_counts(uuid) is 'Presentation counts after compensation grouping. Provider retrieval limits retain sourcing_exa_pack_counts.';
revoke all on function private.sourcing_compensation_pack_counts(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261205094041','20261130133859',null);
reset search_path;
reset role;
commit;
