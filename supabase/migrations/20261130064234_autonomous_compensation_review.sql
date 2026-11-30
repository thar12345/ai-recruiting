begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- Keep the deployed queue doors available while the new web build opts into
-- compensation grouping. Patch the checked selection before its row limit so
-- suppressed people and above-budget people never distort the visible counts.
do $queue$
declare
  definition text;
  marker text;
  replacement text;
begin
  if pg_catalog.to_regprocedure('private.candidate_compensation_is_above_budget(uuid,jsonb)') is null then
    raise exception 'Compensation comparison helper is missing.';
  end if;
  definition := pg_catalog.pg_get_functiondef('private.load_autonomous_sourcing_review_queue_v3(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  definition := pg_catalog.replace(definition,
    'FUNCTION private.load_autonomous_sourcing_review_queue_v3(',
    'FUNCTION private.load_autonomous_sourcing_compensation_queue_base(');
  marker := 'p_role_id uuid)';
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, marker, ''))) / pg_catalog.length(marker) <> 1 then
    raise exception 'Review queue signature changed.';
  end if;
  definition := pg_catalog.replace(definition, marker, 'p_role_id uuid, p_include_above_budget boolean)');
  marker := 'snapshot_row.profile_json,';
  replacement := 'snapshot_row.profile_json,
      private.candidate_compensation_is_above_budget(snapshot_row.id,
        (select compensation_cycle.compensation_policy_json
         from app.autonomous_sourcing_cycles as compensation_cycle
         where compensation_cycle.id = judgement_row.cycle_id)) as compensation_above_budget,';
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, marker, ''))) / pg_catalog.length(marker) <> 1 then
    raise exception 'Review queue profile selection changed.';
  end if;
  definition := pg_catalog.replace(definition, marker, replacement);
  marker := 'where queued.visibility = ''listed''';
  replacement := 'where queued.visibility = ''listed''
      and (coalesce(p_include_above_budget, false) or not queued.compensation_above_budget)';
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, marker, ''))) / pg_catalog.length(marker) <> 1 then
    raise exception 'Review queue pagination selection changed.';
  end if;
  definition := pg_catalog.replace(definition, marker, replacement);
  marker := '''waitingCount'', (select pg_catalog.count(*) from ordered),';
  replacement := '''aboveBudgetCount'', (select pg_catalog.count(*) from queued where queued.visibility = ''listed'' and queued.compensation_above_budget),
      ''waitingCount'', (select pg_catalog.count(*) from ordered),';
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, marker, ''))) / pg_catalog.length(marker) <> 1 then
    raise exception 'Review queue count selection changed.';
  end if;
  definition := pg_catalog.replace(definition, marker, replacement);
  execute definition;
end
$queue$;

comment on function private.load_autonomous_sourcing_compensation_queue_base(uuid,uuid,uuid,boolean) is
  'Review queue selection with the original authorization and eligibility checks. Compensation grouping precedes the card limit and counts. Revealing above-budget people never reveals suppressed or excluded people. Internal helper.';

create function private.load_autonomous_sourcing_review_queue_v5(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_include_above_budget boolean
)
returns table (outcome text, summary_json jsonb, cards_json jsonb, decided_json jsonb)
language sql stable security definer set search_path = ''
as $function$
  select loaded.outcome, loaded.summary_json,
    case when loaded.cards_json is null then null else coalesce((
      select pg_catalog.jsonb_agg(
        card.value || pg_catalog.jsonb_build_object('compensationPolicy', latest.compensation_policy_json, 'seniority',
          pg_catalog.jsonb_build_object(
            'level', latest.seniority_level,
            'fit', latest.seniority_fit,
            'band', case when latest.seniority_fit is null then null else latest.seniority_band_json end))
        order by card.position)
      from pg_catalog.jsonb_array_elements(loaded.cards_json) with ordinality as card(value, position)
      left join lateral (
        select judgement_row.seniority_level, judgement_row.seniority_fit, version_row.seniority_band_json,
          (select cycle_row.compensation_policy_json from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = judgement_row.cycle_id) as compensation_policy_json
        from app.autonomous_sourcing_judgements as judgement_row
        join app.role_brain_versions as version_row on version_row.id = judgement_row.role_brain_version_id
        where judgement_row.result_id = (card.value ->> 'resultId')::uuid and judgement_row.status = 'judged'
        order by judgement_row.created_at desc, judgement_row.id desc limit 1
      ) as latest on true
    ), '[]'::jsonb) end,
    loaded.decided_json
  from private.load_autonomous_sourcing_compensation_queue_base(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_include_above_budget) as loaded;
$function$;

comment on function private.load_autonomous_sourcing_review_queue_v5(uuid,uuid,uuid,boolean) is
  'Role-scoped autonomous review queue with a count and explicit reveal of above-budget candidates. Seniority and decision history retain their existing meanings. Web only.';

revoke all privileges on function private.load_autonomous_sourcing_compensation_queue_base(uuid,uuid,uuid,boolean),
  private.load_autonomous_sourcing_review_queue_v5(uuid,uuid,uuid,boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_autonomous_sourcing_review_queue_v5(uuid,uuid,uuid,boolean) to provena_web;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261130064234','20261130063624',null);
reset search_path;
reset role;
commit;
