-- PRO-648. What the Members' decisions say about a target company changes what the
-- engine does with it: the order ranks the companies of a source group by a smoothed
-- approval score, the persona plan drops a company the Members keep turning away
-- and puts back one a pin or a recovered rate no longer leaves below the bar, and a
-- cluster of rejects of the agent's persona makes the plan write a new one. The
-- reject sample counts on neither side. The agents' new begin doors add the feedback
-- the active prompt reads, and the Companies read adds each company's approval.
begin;
select plan(200);

-- Migration 20261123132103 retires version 1 of the persona and target company prompts and
-- activates version 2 (suite 347). The story below starts from the lifecycle before it, so
-- both capabilities go back to version 1 active and version 2 as seeded, inside this suite's
-- own rolled-back transaction, as suites 344 and 345 do for the news prompt.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002');
update app.ai_prompt_versions set retired_at = null
where id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001');
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

create temporary table appr_objects (signature text primary key, runtime_role text) on commit drop;
insert into appr_objects (signature, runtime_role) values
  ('private.load_autonomous_sourcing_target_list_v2(uuid, uuid, uuid)', 'provena_web'),
  ('private.begin_autonomous_sourcing_persona_v2(uuid, uuid, uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_target_list_research_v2(uuid, uuid)', 'provena_worker'),
  ('private.autonomous_sourcing_company_approval_stats(uuid)', null),
  ('private.autonomous_sourcing_company_low_approval(integer, integer, integer, integer)', null),
  ('private.autonomous_sourcing_persona_reject_clusters(uuid, uuid, integer, integer)', null),
  ('private.autonomous_sourcing_prompt_reads_feedback(text)', null),
  ('private.apply_autonomous_sourcing_company_approval(uuid)', null),
  ('private.load_autonomous_sourcing_target_list(uuid, uuid, uuid)', 'provena_web'),
  ('private.begin_autonomous_sourcing_persona(uuid, uuid, uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_target_list_research(uuid, uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_persona_stage(uuid)', 'provena_worker'),
  ('private.set_autonomous_sourcing_target_pin(uuid, uuid, uuid, uuid, boolean, bigint, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_target_order(uuid)', null);
grant select on appr_objects to public;

-- Objects, ledger and grants.
select has_function('private', 'load_autonomous_sourcing_target_list_v2',
  array['uuid', 'uuid', 'uuid'], 'the Companies read of the second kind exists');
select has_function('private', 'begin_autonomous_sourcing_persona_v2',
  array['uuid', 'uuid', 'uuid'], 'the persona begin door of the second kind exists');
select has_function('private', 'begin_autonomous_sourcing_target_list_research_v2',
  array['uuid', 'uuid'], 'the research begin door of the second kind exists');
select has_function('private', 'autonomous_sourcing_company_approval_stats',
  array['uuid'], 'the approval stats helper exists');
select has_function('private', 'autonomous_sourcing_company_low_approval',
  array['integer', 'integer', 'integer', 'integer'], 'the drop rule helper exists');
select has_function('private', 'autonomous_sourcing_persona_reject_clusters',
  array['uuid', 'uuid', 'integer', 'integer'], 'the cluster helper exists');
select has_function('private', 'autonomous_sourcing_prompt_reads_feedback',
  array['text'], 'the prompt gate helper exists');
select has_function('private', 'apply_autonomous_sourcing_company_approval',
  array['uuid'], 'the drop and requeue helper exists');
select is((select pg_catalog.count(*)::integer
  from appr_objects as object
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object.signature, 'EXECUTE')
    is distinct from (object.runtime_role is not distinct from runtime_role.role_name)),
  0, 'each door runs only as its own runtime, the first doors as before and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('load_autonomous_sourcing_target_list_v2',
      'begin_autonomous_sourcing_persona_v2',
      'begin_autonomous_sourcing_target_list_research_v2',
      'autonomous_sourcing_company_approval_stats',
      'autonomous_sourcing_company_low_approval',
      'autonomous_sourcing_persona_reject_clusters',
      'autonomous_sourcing_prompt_reads_feedback',
      'apply_autonomous_sourcing_company_approval')
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name was cut at 63 characters');
select is((select pg_catalog.max(pg_catalog.char_length(constraint_row.conname))::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_policy_versions_approval_rules_check',
    'autonomous_sourcing_cycle_personas_rewrite_check',
    'autonomous_sourcing_target_companies_status_reason_check')), 56,
  'the longest new check name is 56 characters, under the 63 character cut');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_policy_versions_approval_rules_check',
    'autonomous_sourcing_cycle_personas_rewrite_check',
    'autonomous_sourcing_target_companies_status_reason_check')
    and constraint_row.convalidated),
  3, 'the three checks exist and are validated');
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261122023718'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || type_row.typname
    || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid),
    ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_type as type_row on type_row.oid = attribute_row.atttypid
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname in ('company_drop_min_decisions',
      'company_drop_max_approval_percent', 'persona_rewrite_min_rejects',
      'persona_rewrite_share_percent')),
  'company_drop_max_approval_percent:int2:10,company_drop_min_decisions:int2:10,'
  || 'persona_rewrite_min_rejects:int2:3,persona_rewrite_share_percent:int2:50',
  'the four thresholds are smallint columns defaulting to 10, 10, 3 and 50');
select is((select policy_row.company_drop_min_decisions || ':'
    || policy_row.company_drop_max_approval_percent || ':'
    || policy_row.persona_rewrite_min_rejects || ':' || policy_row.persona_rewrite_share_percent
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.version_number = 1),
  '10:10:3:50', 'policy version 1 reads the defaults with no new row');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions),
  1, 'and the migration added no policy version');
select is((select pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_cycle_personas'::pg_catalog.regclass
    and attribute_row.attname = 'rewrite_reason_codes' and not attribute_row.attnotnull),
  'text[]', 'the cycle persona records its rewrite reasons as a nullable text array');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_description as description_row
  where description_row.objoid = 'app.autonomous_sourcing_target_companies'::pg_catalog.regclass
    and description_row.objsubid in (
      select attribute_row.attnum from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_target_companies'::pg_catalog.regclass
        and attribute_row.attname in ('approved_count', 'rejected_count'))
    and description_row.description like '%Unused: no door writes it%'),
  2, 'the two counters nothing writes say so in their comments');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('autonomous_sourcing_target_order',
      'begin_autonomous_sourcing_persona', 'begin_autonomous_sourcing_target_list_research')
    and proc_row.oid in (
      'private.autonomous_sourcing_target_order(uuid)'::pg_catalog.regprocedure,
      'private.begin_autonomous_sourcing_persona(uuid,uuid,uuid)'::pg_catalog.regprocedure,
      'private.begin_autonomous_sourcing_target_list_research(uuid,uuid)'::pg_catalog.regprocedure)),
  3, 'the order and both first begin doors keep their signatures');
select is((select pg_catalog.pg_get_functiondef(
    'private.begin_autonomous_sourcing_persona_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure)
    ~ 'begin_autonomous_sourcing_persona\(\s*p_cycle_id'),
  true, 'the second persona door wraps the first, so its body is the first door''s');
select is((select pg_catalog.pg_get_functiondef(
    'private.begin_autonomous_sourcing_persona(uuid,uuid,uuid)'::pg_catalog.regprocedure)
    !~ 'feedback'), true, 'and the first persona door still knows no feedback');

-- Fixtures: ids 335xxxx. Auth users 01-03 (au), Members 11-13, Companies 21-22,
-- Company Brains 41-42/51-52, and a Role n has id 335(n*100).
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000033501'),
  ('00000000-0000-4000-8000-000000033502'),
  ('00000000-0000-4000-8000-000000033503');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000335' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000335' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer) to public;

-- Helpers read and write as the table owner role and hand the caller's role back.
create function pg_temp.q(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.x(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok
-- when it would have succeeded, else the violated constraint or the SQLSTATE.
create function pg_temp.trap(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text; violated text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      outcome := 'ok';
    when others then
      get stacked diagnostics violated = constraint_name;
      outcome := coalesce(nullif(violated, ''), sqlstate);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;
create function pg_temp.void(anyelement) returns void language sql as 'select';
grant execute on function pg_temp.void(anyelement) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'appr-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'appr-revoked@example.test', 'Revoked Member', 'revoked',
   pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.au(3), 'appr-second@example.test', 'Second Member', 'active', null);
-- A cycle needs the client's own stage and the stage rule reads the size of every company it plans, so each
-- Company gets a stage and each target company a smaller one, whichever way it is inserted.
create function pg_temp.seed_client_stage() returns trigger language plpgsql
as $function$
begin
  insert into app.client_company_stages (company_id, headcount, source)
  values (new.id, 50, 'provider')
  on conflict do nothing;
  return new;
end
$function$;
create trigger seed_client_stage after insert on app.companies
  for each row execute function pg_temp.seed_client_stage();
create function pg_temp.seed_target_stage() returns trigger language plpgsql
as $function$
begin
  if new.provider_company_id is not null then
    insert into app.autonomous_sourcing_company_stages (
      provider_company_id, lookup_status, headcount, facts_observed_at)
    values (new.provider_company_id, 'found', 10, pg_catalog.now())
    on conflict do nothing;
  end if;
  return new;
end
$function$;
create trigger seed_target_stage
  after insert or update of provider_company_id on app.autonomous_sourcing_target_companies
  for each row execute function pg_temp.seed_target_stage();
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Appr Alpha', 'appr-alpha', 'apprlalpha.example.test', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'appr-fixture-1', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
insert into app.company_brain_items (company_brain_version_id, section, display_text, ordinal)
values (pg_temp.tid(51), 'what_they_do', 'Appr Alpha sells payment software to retailers.', 0);

-- A Role with an approved Role Brain that lists the given target companies, and a
-- switched-on settings row written directly so no client exclusion exists for it. Its weekly
-- approval target is the maximum: the decisions below land in the current week, and a Role at its
-- target holds its next round, which would make the cycles these tests request depend on the day
-- they run.
create function pg_temp.mk_role(p_n integer, p_targets text[])
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id, weekly_approval_target)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Appr Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11), 50);
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'appr-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  values
    (new_version_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0,
      'human_authored', pg_temp.tid(11)),
    (new_version_id, 'must_have:2', 'must_have', 'Has led a team of engineers', 1,
      'human_authored', pg_temp.tid(11)),
    (new_version_id, 'anti_pattern:1', 'anti_pattern', 'Hops jobs every year', 0,
      'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[]) to public;

-- Roles: 1 the drop rule and the pin, 2 a policy that asks for fewer decisions, 3 the
-- order vectors, 4 the cluster vectors, 5 the groups, the pin and the removal in the
-- order, 6 the persona rewrite, 7 to 9 the research feedback: 7 asks the first door, 8
-- the second while the prompt is the first, 9 the second once it reads feedback.
select pg_temp.mk_role(1, array['Rule T1', 'Rule T2', 'Rule T3', 'Rule T4', 'Rule T5',
  'Rule T6', 'Rule T7', 'Rule T8']);
select pg_temp.mk_role(2, array['Low A', 'Low B']);
select pg_temp.mk_role(3, array['Ord 01', 'Ord 02', 'Ord 03', 'Ord 04', 'Ord 05', 'Ord 06',
  'Ord 07', 'Ord 08', 'Ord 09', 'Ord 10', 'Ord 11', 'Ord 12', 'Ord 13', 'Ord 14', 'Ord 15',
  'Ord 16', 'Ord 17', 'Ord 18', 'Ord 19']);
select pg_temp.mk_role(4, array['Clu 01', 'Clu 02', 'Clu 03', 'Clu 04', 'Clu 05', 'Clu 06',
  'Clu 07', 'Clu 08', 'Clu 09', 'Clu 10', 'Clu 11']);
select pg_temp.mk_role(5, array['Mix A', 'Mix B', 'Mix C']);
select pg_temp.mk_role(6, array['Per T1', 'Per T2', 'Per T3', 'Per T4', 'Per T5']);
select pg_temp.mk_role(7, array['Res A', 'Res B', 'Res C', 'Res D']);
select pg_temp.mk_role(8, array['Res A', 'Res B', 'Res C', 'Res D']);
select pg_temp.mk_role(9, array['Res A', 'Res B', 'Res C', 'Res D']);
reset role;

-- ---------------------------------------------------------------------------
-- Calls: the cycle, the plan and the order, as the runtimes make them.
-- ---------------------------------------------------------------------------

create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on cycle_tokens to public;
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select entry.claim_token from pg_temp.cycle_tokens as entry where entry.cycle_id = p_cycle
$function$;
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.tgn(p_role integer, p_name text) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.id::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.name = %L$q$,
    pg_temp.tid(p_role * 100), p_name))::uuid
$function$;
-- A target's status, reason and lock version.
create function pg_temp.ts(p_target uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.status || ':'
    || coalesce(target_row.status_reason, '-') || ':' || target_row.lock_version::text
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
    p_target))
$function$;
-- The persona row a cycle holds for a target: status, reused, rewrite reasons.
create function pg_temp.cp(p_cycle uuid, p_target uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select persona_row.status || ':'
    || persona_row.persona_reused::text || ':'
    || coalesce(pg_catalog.array_to_string(persona_row.rewrite_reason_codes, '+'), '-')
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.cycle_id = %L and persona_row.target_company_id = %L$q$,
    p_cycle, p_target)), '-')
$function$;
grant execute on function pg_temp.tok(uuid), pg_temp.cyc(integer), pg_temp.tgn(integer, text),
  pg_temp.ts(uuid), pg_temp.cp(uuid, uuid) to public;

create function pg_temp.request_cycle(p_role integer) returns uuid language plpgsql
as $function$
declare caller text := current_user; requested record;
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
-- The target stage builds the list and lets go.
create function pg_temp.cclaim(p_cycle uuid) returns text
language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(p_cycle);
  if claimed.claim_token is not null then
    perform 1 from private.release_autonomous_sourcing_cycle(p_cycle, claimed.claim_token);
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome;
end
$function$;
-- Every company waiting for its lookup is identified and queued.
create function pg_temp.queue_targets(p_role integer) returns void language sql
as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
    as target_row set status = 'queued',
    provider_company_id = 'exa-' || target_row.id::text,
    domain = 'company-' || target_row.rank::text || '.example.test'
    where target_row.role_id = %L and target_row.status = 'pending_lookup'$q$,
    pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.end_cycle(p_cycle uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
    set status = 'completed', completed_at = pg_catalog.now() where id = %L$q$, p_cycle))
$function$;
-- A cycle the way production gets one to the persona stage: requested, its list
-- built, every company identified and queued.
create function pg_temp.open_cycle(p_role integer) returns uuid language plpgsql
as $function$
declare opened uuid;
begin
  opened := pg_temp.request_cycle(p_role);
  perform pg_temp.cclaim(opened);
  perform pg_temp.queue_targets(p_role);
  return opened;
end
$function$;
-- The persona stage claim, which plans the cycle's companies; the claim token is kept.
create function pg_temp.pclaim(p_cycle uuid) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_persona_stage(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome;
end
$function$;
-- The companies a cycle planned a persona for, by plan position.
create function pg_temp.plan(p_cycle uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.name, ','
      order by persona_row.rank)
    from app.autonomous_sourcing_cycle_personas as persona_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = persona_row.target_company_id
    where persona_row.cycle_id = %L$q$, p_cycle)), '-')
$function$;
-- The Role's companies in list order.
create function pg_temp.ord(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.name, ','
      order by ordered.list_position)
    from private.autonomous_sourcing_target_order(%L) as ordered
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = ordered.target_company_id$q$, pg_temp.tid(p_role * 100)))
$function$;
-- What the stats helper says of a Role: name=decided:approved, by name.
create function pg_temp.stats(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      target_row.name || '=' || stats.decided_count::text || ':' || stats.approved_count::text,
      ',' order by target_row.name)
    from private.autonomous_sourcing_company_approval_stats(%L) as stats
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = stats.target_company_id$q$, pg_temp.tid(p_role * 100))), '-')
$function$;
-- How many audit rows of an action name a target.
create function pg_temp.aud(p_target uuid, p_action text) returns integer
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.audit_events as audit_row
    where audit_row.action = %L and audit_row.resource_id = %L$q$, p_action, p_target))::integer
$function$;
grant execute on function pg_temp.request_cycle(integer), pg_temp.cclaim(uuid),
  pg_temp.queue_targets(integer), pg_temp.end_cycle(uuid), pg_temp.open_cycle(integer),
  pg_temp.pclaim(uuid), pg_temp.plan(uuid), pg_temp.ord(integer), pg_temp.stats(integer),
  pg_temp.aud(uuid, text) to public;

-- A persona version for a target, written the way the stage or a Member would: an
-- agent version needs its AI run and the cycle that wrote it.
create function pg_temp.persona(p_target uuid, p_origin text default 'human_edit',
  p_cycle uuid default null) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  new_id uuid := pg_catalog.gen_random_uuid();
  run_id uuid := pg_catalog.gen_random_uuid();
  target_row record;
  number_value integer;
begin
  set local role provena_migrator;
  select target_select.role_id, target_select.provider_company_id into target_row
  from app.autonomous_sourcing_target_companies as target_select where target_select.id = p_target;
  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1 into number_value
  from app.autonomous_sourcing_persona_versions as version_row
  where version_row.target_company_id = p_target;
  if p_origin = 'agent' then
    insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
      idempotency_key, input_manifest_json, started_at, completed_at)
    select run_id, 'autonomous_sourcing_persona', prompt_row.id, prompt_row.provider,
      prompt_row.model_default, 'succeeded'::app.work_status, 'appr-' || run_id::text,
      '{"schemaVersion":1}'::jsonb, pg_catalog.now(), pg_catalog.now()
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_persona'
      and prompt_row.activated_at is not null and prompt_row.retired_at is null;
  end if;
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, ai_run_id, cycle_id,
    created_by_member_id, role_brain_version_id)
  select new_id, target_row.role_id, p_target, number_value, p_origin, 1,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
        'providerCompanyId', target_row.provider_company_id),
      'employment', 'current',
      'titles', pg_catalog.jsonb_build_array('Staff Engineer', 'Engineering Manager'),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
      'minTenureMonths', 12,
      'education', null,
      'sourceGroup', 'mentioned',
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.',
    case when p_origin = 'agent' then run_id end,
    case when p_origin = 'agent' then p_cycle end,
    case when p_origin = 'human_edit' then pg_temp.tid(11) end,
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = target_row.role_id;
  execute pg_catalog.format('set local role %I', caller);
  return new_id;
end
$function$;
grant execute on function pg_temp.persona(uuid, text, uuid) to public;

-- Decisions of the Members on the results one persona version's search found for a
-- target, made through the review doors as a Member makes them. The search of the
-- cycle is written when it is missing; each decided result has its own person, its
-- profile snapshot and the judgement that queued it. A decision of the reject sample
-- is on a hidden, drawn result the judge said no to. The decision ids come back in the
-- order they were made, so a test can change a mind about one.
create function pg_temp.decide(p_target uuid, p_approved integer, p_rejected integer,
  p_picks text[] default '{}'::text[], p_persona uuid default null,
  p_sample boolean default false, p_cycle uuid default null, p_note text default null)
returns uuid[] language plpgsql as $function$
declare
  caller text := current_user;
  target_row record;
  cycle_ref uuid;
  persona_ref uuid;
  search_ref uuid;
  person_ref uuid;
  snapshot_ref uuid;
  result_ref uuid;
  batch_ref uuid;
  label text;
  answered record;
  decided_ids uuid[] := '{}'::uuid[];
  step integer;
begin
  set local role provena_migrator;
  select target_select.role_id into target_row
  from app.autonomous_sourcing_target_companies as target_select where target_select.id = p_target;
  cycle_ref := coalesce(p_cycle, (select cycle_row.id from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = target_row.role_id order by cycle_row.cycle_number desc limit 1));
  persona_ref := coalesce(p_persona, (select version_row.id
    from app.autonomous_sourcing_persona_versions as version_row
    where version_row.target_company_id = p_target
    order by version_row.version_number desc limit 1));
  select search_row.id into search_ref from app.autonomous_sourcing_searches as search_row
  where search_row.cycle_id = cycle_ref and search_row.target_company_id = p_target;
  if search_ref is null then
    search_ref := pg_catalog.gen_random_uuid();
    insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
      persona_version_id)
    values (search_ref, target_row.role_id, cycle_ref, p_target, persona_ref);
  end if;
  for step in 1 .. p_approved + p_rejected loop
    set local role provena_migrator;
    person_ref := pg_catalog.gen_random_uuid();
    snapshot_ref := pg_catalog.gen_random_uuid();
    result_ref := pg_catalog.gen_random_uuid();
    batch_ref := pg_catalog.gen_random_uuid();
    label := pg_catalog.replace(person_ref::text, '-', '');
    insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || label);
    insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
      current_headline, current_title, current_company_name, profile_json, content_checksum,
      observed_at)
    values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || label, null, null, null,
      pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
      'checksum-' || label, pg_catalog.now());
    insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
      first_cycle_id, search_id, target_company_id, status, reject_sample)
    values (result_ref, target_row.role_id, person_ref, snapshot_ref, cycle_ref, search_ref,
      p_target, 'awaiting_judgement', false);
    insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
      status, result_ids, attempt_count, settled_at)
    select batch_ref, target_row.role_id, cycle_ref,
      coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1, 'persisted',
      array[result_ref], 1, pg_catalog.now()
    from app.autonomous_sourcing_judgement_batches as batch_row
    where batch_row.cycle_id = cycle_ref;
    insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version)
    select target_row.role_id, result_ref, cycle_ref, batch_ref, 1, 'judged',
      case when p_sample then 'no' else 'strong' end,
      case when p_sample then 'no' else 'strong' end,
      case when p_sample then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
          'reading', 'not_met', 'evidence', 'Led card payment systems.'),
        pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
          'reading', 'cant_tell', 'evidence', null))
      else pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Led card payment systems.'),
        pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Managed a team of eight engineers.')) end,
      '[]'::jsonb, 'The profile fits the role as the Role Brain describes it.',
      (select prompt_row.id from app.ai_prompt_versions as prompt_row
        where prompt_row.capability = 'autonomous_sourcing_judgement'),
      brain_row.latest_approved_version_id, snapshot_ref, 1
    from app.role_brains as brain_row where brain_row.role_id = target_row.role_id;
    update app.autonomous_sourcing_results as result_update set
      status = case when p_sample then 'hidden' else 'queued' end,
      reject_sample = p_sample
    where result_update.id = result_ref;
    set local role provena_web;
    if step <= p_approved then
      select * into answered from private.approve_autonomous_sourcing_result(
        pg_temp.tid(11), pg_temp.au(1), target_row.role_id, result_ref, null::uuid,
        array[]::text[], null, 4200, pg_catalog.gen_random_uuid(),
        pg_catalog.gen_random_uuid());
    else
      select * into answered from private.reject_autonomous_sourcing_result(
        pg_temp.tid(11), pg_temp.au(1), target_row.role_id, result_ref, p_picks,
        case when pg_catalog.cardinality(p_picks) = 0 or 'other' = any (p_picks)
          then coalesce(p_note, 'A synthetic note about this person.') else p_note end,
        4200, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
    end if;
    if answered.decision_id is null then
      raise exception 'the decision was refused: %', answered.outcome;
    end if;
    decided_ids := decided_ids || answered.decision_id;
  end loop;
  execute pg_catalog.format('set local role %I', caller);
  return decided_ids;
end
$function$;
-- A changed mind: the Member approves a person they rejected, which supersedes the
-- rejection.
create function pg_temp.change_mind(p_decision uuid) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  decision_row record;
  answered record;
begin
  set local role provena_migrator;
  select selected.role_id, selected.result_id into decision_row
  from app.autonomous_sourcing_review_decisions as selected where selected.id = p_decision;
  set local role provena_web;
  select * into answered from private.approve_autonomous_sourcing_result(
    pg_temp.tid(11), pg_temp.au(1), decision_row.role_id, decision_row.result_id, p_decision,
    array[]::text[], null, 4200, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if answered.decision_id is null then
    raise exception 'the change of mind was refused: %', answered.outcome;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return answered.decision_id;
end
$function$;
grant execute on function pg_temp.decide(uuid, integer, integer, text[], uuid, boolean, uuid, text),
  pg_temp.change_mind(uuid) to public;

-- ---------------------------------------------------------------------------
-- The shared vectors: the drop rule, the order and the clusters run in SQL exactly
-- as the domain package's JSON runs them in TypeScript. A catalogue test in
-- scripts/database fails when either literal differs from its file.
-- ---------------------------------------------------------------------------

create temporary table appr_vectors (name text primary key, v jsonb not null) on commit drop;
grant select on appr_vectors to public;
insert into appr_vectors (name, v) values
  ('approval', $approval_vectors$
{
  "schemaVersion": 1,
  "lowApproval": [
    {
      "name": "0 of 10 is below the bar",
      "decided": 10,
      "approved": 0,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": true
    },
    {
      "name": "0 of 9 is too few decisions",
      "decided": 9,
      "approved": 0,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": false
    },
    {
      "name": "1 of 10 is exactly 10 percent and kept",
      "decided": 10,
      "approved": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": false
    },
    {
      "name": "1 of 11 is just under 10 percent",
      "decided": 11,
      "approved": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": true
    },
    {
      "name": "2 of 12 is kept",
      "decided": 12,
      "approved": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": false
    },
    {
      "name": "2 of 20 is exactly 10 percent and kept",
      "decided": 20,
      "approved": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": false
    },
    {
      "name": "1 of 20 is 5 percent",
      "decided": 20,
      "approved": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": true
    },
    {
      "name": "no decisions is never dropped",
      "decided": 0,
      "approved": 0,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": false
    },
    {
      "name": "a policy minimum of 3 drops 0 of 3",
      "decided": 3,
      "approved": 0,
      "minDecisions": 3,
      "maxApprovalPercent": 10,
      "expected": true
    },
    {
      "name": "a policy minimum of 3 keeps 0 of 2",
      "decided": 2,
      "approved": 0,
      "minDecisions": 3,
      "maxApprovalPercent": 10,
      "expected": false
    },
    {
      "name": "a bar of 0 percent never drops",
      "decided": 50,
      "approved": 0,
      "minDecisions": 10,
      "maxApprovalPercent": 0,
      "expected": false
    },
    {
      "name": "a bar of 100 percent drops anything under all approved",
      "decided": 5,
      "approved": 4,
      "minDecisions": 1,
      "maxApprovalPercent": 100,
      "expected": true
    },
    {
      "name": "a bar of 100 percent keeps all approved",
      "decided": 5,
      "approved": 5,
      "minDecisions": 1,
      "maxApprovalPercent": 100,
      "expected": false
    },
    {
      "name": "a large count drops at 9 of 100",
      "decided": 100,
      "approved": 9,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": true
    },
    {
      "name": "a large count keeps 10 of 100",
      "decided": 100,
      "approved": 10,
      "minDecisions": 10,
      "maxApprovalPercent": 10,
      "expected": false
    }
  ],
  "order": [
    {
      "name": "no decisions keeps the list order",
      "targets": [
        {
          "key": "a",
          "decided": 0,
          "approved": 0
        },
        {
          "key": "b",
          "decided": 0,
          "approved": 0
        },
        {
          "key": "c",
          "decided": 0,
          "approved": 0
        }
      ],
      "expected": ["a", "b", "c"]
    },
    {
      "name": "an approved company moves above an untried one",
      "targets": [
        {
          "key": "a",
          "decided": 0,
          "approved": 0
        },
        {
          "key": "b",
          "decided": 3,
          "approved": 3
        }
      ],
      "expected": ["b", "a"]
    },
    {
      "name": "a rejected company moves below an untried one",
      "targets": [
        {
          "key": "a",
          "decided": 2,
          "approved": 0
        },
        {
          "key": "b",
          "decided": 0,
          "approved": 0
        }
      ],
      "expected": ["b", "a"]
    },
    {
      "name": "untried sits between a good and a poor company",
      "targets": [
        {
          "key": "a",
          "decided": 4,
          "approved": 0
        },
        {
          "key": "b",
          "decided": 0,
          "approved": 0
        },
        {
          "key": "c",
          "decided": 4,
          "approved": 4
        }
      ],
      "expected": ["c", "b", "a"]
    },
    {
      "name": "equal scores keep the list order",
      "targets": [
        {
          "key": "a",
          "decided": 2,
          "approved": 1
        },
        {
          "key": "b",
          "decided": 0,
          "approved": 0
        },
        {
          "key": "c",
          "decided": 4,
          "approved": 2
        }
      ],
      "expected": ["a", "b", "c"]
    },
    {
      "name": "more evidence at a higher score wins",
      "targets": [
        {
          "key": "a",
          "decided": 1,
          "approved": 1
        },
        {
          "key": "b",
          "decided": 2,
          "approved": 2
        }
      ],
      "expected": ["b", "a"]
    },
    {
      "name": "1 of 10 ties with 0 of 4 and keeps the list order",
      "targets": [
        {
          "key": "a",
          "decided": 10,
          "approved": 1
        },
        {
          "key": "b",
          "decided": 4,
          "approved": 0
        }
      ],
      "expected": ["a", "b"]
    },
    {
      "name": "0 of 4 and 1 of 10 tie whichever is listed first",
      "targets": [
        {
          "key": "a",
          "decided": 4,
          "approved": 0
        },
        {
          "key": "b",
          "decided": 10,
          "approved": 1
        }
      ],
      "expected": ["a", "b"]
    }
  ]
}
$approval_vectors$::jsonb),
  ('cluster', $cluster_vectors$
{
  "schemaVersion": 1,
  "clusters": [
    {
      "name": "3 rejects with 2 job_hopper is a cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [["job_hopper"], ["job_hopper"], ["location"]],
      "expected": [
        {
          "code": "job_hopper",
          "rejects": 2,
          "ofRejects": 3
        }
      ]
    },
    {
      "name": "2 rejects are below the minimum",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [["job_hopper"], ["job_hopper"]],
      "expected": []
    },
    {
      "name": "4 rejects with 1 each share nothing",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [
        ["wrong_level"],
        ["wrong_background"],
        ["job_hopper"],
        ["location"]
      ],
      "expected": []
    },
    {
      "name": "3 other picks are no cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [["other"], ["other"], ["other"]],
      "expected": []
    },
    {
      "name": "a company type pick is no cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [
        ["wrong_company_type"],
        ["wrong_company_type"],
        ["wrong_company_type"]
      ],
      "expected": []
    },
    {
      "name": "exactly half is a cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [
        ["wrong_level", "job_hopper"],
        ["wrong_level"],
        ["job_hopper"],
        ["location"]
      ],
      "expected": [
        {
          "code": "wrong_level",
          "rejects": 2,
          "ofRejects": 4
        },
        {
          "code": "job_hopper",
          "rejects": 2,
          "ofRejects": 4
        }
      ]
    },
    {
      "name": "a reject with no pick counts in the total",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [["job_hopper"], [], []],
      "expected": []
    },
    {
      "name": "a reject with no pick can still sit beside a cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [["location"], ["location"], []],
      "expected": [
        {
          "code": "location",
          "rejects": 2,
          "ofRejects": 3
        }
      ]
    },
    {
      "name": "the most frequent code comes first",
      "minRejects": 3,
      "sharePercent": 30,
      "rejects": [
        ["location"],
        ["location"],
        ["location"],
        ["job_hopper"],
        ["job_hopper"]
      ],
      "expected": [
        {
          "code": "location",
          "rejects": 3,
          "ofRejects": 5
        },
        {
          "code": "job_hopper",
          "rejects": 2,
          "ofRejects": 5
        }
      ]
    },
    {
      "name": "a policy minimum of 1 clusters a single reject",
      "minRejects": 1,
      "sharePercent": 50,
      "rejects": [["location"]],
      "expected": [
        {
          "code": "location",
          "rejects": 1,
          "ofRejects": 1
        }
      ]
    },
    {
      "name": "no rejects is no cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "rejects": [],
      "expected": []
    }
  ],
  "tooStrong": [
    {
      "name": "3 rejects with 2 too strong is a cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [["company_too_strong"], ["company_too_strong"], ["location"]],
      "expected": true
    },
    {
      "name": "2 rejects are below the minimum",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [["company_too_strong"], ["company_too_strong"]],
      "expected": false
    },
    {
      "name": "3 rejects with 1 too strong is under half",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [["company_too_strong"], ["location"], ["other"]],
      "expected": false
    },
    {
      "name": "half of 4 is enough",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [
        ["company_too_strong"],
        ["company_too_strong"],
        ["location"],
        ["other"]
      ],
      "expected": true
    },
    {
      "name": "a pick that sits beside others still counts",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [
        ["company_too_strong", "wrong_level"],
        ["company_too_strong", "other"],
        ["job_hopper"]
      ],
      "expected": true
    },
    {
      "name": "rejects with no pick count in the total",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [[], [], ["company_too_strong"]],
      "expected": false
    },
    {
      "name": "3 of 3 is a cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [
        ["company_too_strong"],
        ["company_too_strong"],
        ["company_too_strong"]
      ],
      "expected": true
    },
    {
      "name": "a pinned company is never a cluster",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": true,
      "rejects": [
        ["company_too_strong"],
        ["company_too_strong"],
        ["company_too_strong"]
      ],
      "expected": false
    },
    {
      "name": "a policy minimum of 1 drops after one reject",
      "minRejects": 1,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [["company_too_strong"]],
      "expected": true
    },
    {
      "name": "a share of 100 needs every reject",
      "minRejects": 3,
      "sharePercent": 100,
      "pinned": false,
      "rejects": [["company_too_strong"], ["company_too_strong"], ["location"]],
      "expected": false
    },
    {
      "name": "no rejects is no cluster",
      "minRejects": 1,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [],
      "expected": false
    },
    {
      "name": "a company type pick is not too strong",
      "minRejects": 3,
      "sharePercent": 50,
      "pinned": false,
      "rejects": [
        ["wrong_company_type"],
        ["wrong_company_type"],
        ["wrong_company_type"]
      ],
      "expected": false
    }
  ]
}
$cluster_vectors$::jsonb);

select is((select pg_catalog.jsonb_array_length(v -> 'lowApproval') from appr_vectors where name = 'approval'),
  15, 'there are 15 shared drop vectors');
create function pg_temp.low_mismatches(p_vectors jsonb) returns text language plpgsql
as $function$
declare caller text := current_user; found_value text;
begin
  set local role provena_migrator;
  select coalesce(pg_catalog.string_agg(vector.name, '; ' order by vector.name), '')
  into found_value
  from pg_catalog.jsonb_to_recordset(p_vectors -> 'lowApproval') as vector(name text,
    decided integer, approved integer, "minDecisions" integer, "maxApprovalPercent" integer,
    expected boolean)
  where private.autonomous_sourcing_company_low_approval(vector.decided, vector.approved,
    vector."minDecisions", vector."maxApprovalPercent") is distinct from vector.expected;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
grant execute on function pg_temp.low_mismatches(jsonb) to public;
select is(pg_temp.low_mismatches((select v from appr_vectors where name = 'approval')), '',
  'SQL reads every shared drop vector as TypeScript does');

-- The order vectors, each case's companies listed in turn in Role 3 and decided as the
-- case says. A company's name is its place in the Role Brain, so the list position of
-- the case's companies is the case's own order whatever the other cases hold.
create temporary table ord_map (target_name text primary key, case_name text not null,
  key text not null, ordinal integer not null) on commit drop;
grant all on ord_map to public;
create function pg_temp.seed_order(p_vectors jsonb) returns integer language plpgsql
as $function$
declare
  vector record;
  member record;
  position_value integer := 0;
  target_ref uuid;
begin
  for vector in
    select entry.value as value, entry.ordinal as ordinal
    from pg_catalog.jsonb_array_elements(p_vectors -> 'order') with ordinality as entry(value, ordinal)
    order by entry.ordinal
  loop
    for member in
      select element.value as value
      from pg_catalog.jsonb_array_elements(vector.value -> 'targets') with ordinality
        as element(value, ordinal)
      order by element.ordinal
    loop
      position_value := position_value + 1;
      target_ref := pg_temp.tgn(3, 'Ord ' || pg_catalog.lpad(position_value::text, 2, '0'));
      perform pg_temp.persona(target_ref);
      perform pg_temp.decide(target_ref,
        (member.value ->> 'approved')::integer,
        (member.value ->> 'decided')::integer - (member.value ->> 'approved')::integer);
      insert into pg_temp.ord_map (target_name, case_name, key, ordinal)
      values ('Ord ' || pg_catalog.lpad(position_value::text, 2, '0'),
        vector.value ->> 'name', member.value ->> 'key', position_value);
    end loop;
  end loop;
  return position_value;
end
$function$;
-- The cases whose companies the order did not list as the vector expects.
create function pg_temp.order_mismatches(p_vectors jsonb) returns text language plpgsql
as $function$
declare caller text := current_user; found_value text;
begin
  set local role provena_migrator;
  select coalesce(pg_catalog.string_agg(vector.name, '; ' order by vector.name), '')
  into found_value
  from pg_catalog.jsonb_to_recordset(p_vectors -> 'order') as vector(name text, expected jsonb)
  where (select pg_catalog.jsonb_agg(mapped.key order by ordered.list_position)
      from pg_temp.ord_map as mapped
      join app.autonomous_sourcing_target_companies as target_row
        on target_row.role_id = pg_temp.tid(300) and target_row.name = mapped.target_name
      join private.autonomous_sourcing_target_order(pg_temp.tid(300)) as ordered
        on ordered.target_company_id = target_row.id
      where mapped.case_name = vector.name) is distinct from vector.expected;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
grant execute on function pg_temp.seed_order(jsonb), pg_temp.order_mismatches(jsonb) to public;

select pg_temp.void(pg_temp.open_cycle(3));
select is(pg_temp.seed_order((select v from appr_vectors where name = 'approval')), 19,
  'the order vectors list nineteen companies, each decided as its case says');
select is(pg_temp.order_mismatches((select v from appr_vectors where name = 'approval')), '',
  'the order lists every shared case as TypeScript does');
select is((select pg_catalog.jsonb_array_length(v -> 'order') from appr_vectors where name = 'approval'),
  8, 'there are 8 shared order cases');

-- The cluster vectors: each case's rejects are the quick picks the vector lists, all on
-- the results found with one persona version of one company of Role 4.
create temporary table clu_map (case_name text primary key, persona_id uuid not null)
  on commit drop;
grant all on clu_map to public;
create function pg_temp.seed_clusters(p_vectors jsonb) returns integer language plpgsql
as $function$
declare
  vector record;
  reject record;
  target_ref uuid;
  persona_ref uuid;
begin
  for vector in
    select entry.value as value, entry.ordinal as ordinal
    from pg_catalog.jsonb_array_elements(p_vectors -> 'clusters') with ordinality as entry(value, ordinal)
    order by entry.ordinal
  loop
    target_ref := pg_temp.tgn(4, 'Clu ' || pg_catalog.lpad(vector.ordinal::text, 2, '0'));
    persona_ref := pg_temp.persona(target_ref);
    for reject in
      select element.value as value
      from pg_catalog.jsonb_array_elements(vector.value -> 'rejects') with ordinality
        as element(value, ordinal)
      order by element.ordinal
    loop
      perform pg_temp.decide(target_ref, 0, 1,
        array(select pg_catalog.jsonb_array_elements_text(reject.value)), persona_ref);
    end loop;
    insert into pg_temp.clu_map (case_name, persona_id)
    values (vector.value ->> 'name', persona_ref);
  end loop;
  return (select pg_catalog.count(*)::integer from pg_temp.clu_map);
end
$function$;
create function pg_temp.cluster_mismatches(p_vectors jsonb) returns text language plpgsql
as $function$
declare caller text := current_user; found_value text;
begin
  set local role provena_migrator;
  select coalesce(pg_catalog.string_agg(vector.name, '; ' order by vector.name), '')
  into found_value
  from pg_catalog.jsonb_to_recordset(p_vectors -> 'clusters') as vector(name text,
    "minRejects" integer, "sharePercent" integer, expected jsonb)
  join pg_temp.clu_map as mapped on mapped.case_name = vector.name
  where (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'code', cluster_row.reason_code, 'rejects', cluster_row.reject_count,
        'ofRejects', cluster_row.total_rejects)
        order by cluster_row.reject_count desc, cluster_row.code_position), '[]'::jsonb)
      from private.autonomous_sourcing_persona_reject_clusters(pg_temp.tid(400),
        mapped.persona_id, vector."minRejects", vector."sharePercent") as cluster_row)
    is distinct from vector.expected;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
grant execute on function pg_temp.seed_clusters(jsonb), pg_temp.cluster_mismatches(jsonb) to public;

select pg_temp.void(pg_temp.open_cycle(4));
select is(pg_temp.seed_clusters((select v from appr_vectors where name = 'cluster')), 11,
  'the cluster vectors give eleven personas their rejects');
select is(pg_temp.cluster_mismatches((select v from appr_vectors where name = 'cluster')), '',
  'the cluster helper reads every shared case as TypeScript does');
select is((select pg_catalog.jsonb_array_length(v -> 'clusters') from appr_vectors where name = 'cluster'),
  11, 'there are 11 shared cluster cases');

-- The company cluster vectors: the same rule over the quick picks of one company's current rejects,
-- already limited to the people who work at the searched company.
create function pg_temp.too_strong_mismatches(p_vectors jsonb) returns text language plpgsql
as $function$
declare caller text := current_user; found_value text;
begin
  set local role provena_migrator;
  select coalesce(pg_catalog.string_agg(vector.name, '; ' order by vector.name), '')
  into found_value
  from pg_catalog.jsonb_to_recordset(p_vectors -> 'tooStrong') as vector(name text,
    "minRejects" integer, "sharePercent" integer, pinned boolean, rejects jsonb, expected boolean)
  where private.autonomous_sourcing_company_too_strong(
      pg_catalog.jsonb_array_length(vector.rejects),
      (select pg_catalog.count(*)::integer
        from pg_catalog.jsonb_array_elements(vector.rejects) as reject(picks)
        where reject.picks ? 'company_too_strong'),
      vector."minRejects", vector."sharePercent", vector.pinned)
    is distinct from vector.expected;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
grant execute on function pg_temp.too_strong_mismatches(jsonb) to public;
select is(pg_temp.too_strong_mismatches((select v from appr_vectors where name = 'cluster')), '',
  'SQL reads every shared company too strong vector as TypeScript does');
select is((select pg_catalog.jsonb_array_length(v -> 'tooStrong') from appr_vectors where name = 'cluster'),
  12, 'there are 12 shared company too strong cases');

-- ---------------------------------------------------------------------------
-- Role 1: the drop rule, one company for each side of every edge.
-- ---------------------------------------------------------------------------

-- A Member pins or unpins a company through the web door.
create function pg_temp.pin(p_role integer, p_target uuid, p_pinned boolean, p_lock bigint,
  p_key uuid default null) returns text language plpgsql as $function$
declare caller text := current_user; edited record;
begin
  set local role provena_web;
  select * into edited from private.set_autonomous_sourcing_target_pin(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100), p_target, p_pinned, p_lock,
    coalesce(p_key, pg_catalog.gen_random_uuid()), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return edited.outcome || ':' || edited.pinned::text || ':' || edited.lock_version::text
    || ':' || edited.was_replayed::text;
end
$function$;
grant execute on function pg_temp.pin(integer, uuid, boolean, bigint, uuid) to public;

select pg_temp.void(pg_temp.open_cycle(1));
select pg_temp.void(pg_temp.persona(pg_temp.tgn(1, 'Rule T' || number::text)))
from pg_catalog.generate_series(1, 8) as numbers(number);
-- T1: 0 of 10. T2: 0 of 9. T3: 1 of 10. T4: 2 of 12. T5: 0 of 10 and pinned. T6: ten
-- rejects of the reject sample. T7: ten rejects, one of them since approved.
select pg_temp.void(pg_temp.decide(pg_temp.tgn(1, 'Rule T1'), 0, 10));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(1, 'Rule T2'), 0, 9));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(1, 'Rule T3'), 1, 9));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(1, 'Rule T4'), 2, 10));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(1, 'Rule T5'), 0, 10));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(1, 'Rule T6'), 0, 10, '{wrong_level}', null, true));
select pg_temp.void(pg_temp.change_mind((pg_temp.decide(pg_temp.tgn(1, 'Rule T7'), 0, 10))[1]));

select is(pg_temp.stats(1),
  'Rule T1=10:0,Rule T2=9:0,Rule T3=10:1,Rule T4=12:2,Rule T5=10:0,Rule T7=10:1',
  'the stats count current decisions: a rejection since approved counts once, as an approval, and the ten of the reject sample count for nothing');
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Rule T5'), true, 0), 'pinned:true:1:false',
  'a Member pins the company with 0 of 10');
select is(pg_temp.ord(1) ,
  'Rule T5,Rule T6,Rule T8,Rule T4,Rule T3,Rule T7,Rule T2,Rule T1',
  'before the plan, the order is pinned first, then by smoothed approval inside the group');
select is(pg_temp.pclaim(pg_temp.cyc(1)), 'claimed', 'the persona stage claims the Role 1 cycle');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T1')), 'dropped:low_approval:1',
  '0 of 10 is dropped for low approval and its lock version moves by one');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T2')), 'queued:-:0', '0 of 9 has too few decisions: kept');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T3')), 'queued:-:0', '1 of 10 is exactly 10 percent: kept');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T4')), 'queued:-:0', '2 of 12 is over the bar: kept');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T5')), 'queued:-:1', 'a pinned 0 of 10 is exempt');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T6')), 'queued:-:0',
  'ten rejections in the reject sample do not count against the company');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T7')), 'queued:-:0',
  'ten rejections one of which was changed to an approval make 1 of 10: kept');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T8')), 'queued:-:0', 'a company with no decision is kept');
select is(pg_temp.plan(pg_temp.cyc(1)),
  'Rule T5,Rule T6,Rule T8,Rule T4,Rule T3,Rule T7,Rule T2',
  'the plan holds the seven companies still queued, in the list order, with the dropped one left out');
select is(pg_temp.aud(pg_temp.tgn(1, 'Rule T1'), 'autonomous_sourcing.target_dropped'), 1,
  'the drop wrote one audit row');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(key_name, ',' order by key_name)
    from app.audit_events as audit_row,
      pg_catalog.jsonb_object_keys(audit_row.after_json) as key_name
    where audit_row.action = 'autonomous_sourcing.target_dropped'
      and audit_row.resource_id = %L$q$, pg_temp.tgn(1, 'Rule T1'))),
  'approvedCount,cycleId,decidedCount,policyVersionId,reason,roleId,targetCompanyId',
  'the audit row holds identifiers, the reason and two counts, and no name and no note');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':'
      || (audit_row.after_json ->> 'decidedCount') || ':' || (audit_row.after_json ->> 'approvedCount')
      || ':' || (audit_row.after_json ->> 'reason') || ':'
      || (audit_row.after_json ->> 'cycleId' = %2$L)::text || ':'
      || (audit_row.after_json ->> 'policyVersionId' = 'a5000000-0000-4000-8000-000000000001')::text
    from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.target_dropped' and audit_row.resource_id = %1$L$q$,
    pg_temp.tgn(1, 'Rule T1'), pg_temp.cyc(1))),
  'system:10:0:low_approval:true:true', 'by the system, with the counts, the cycle and its policy');
select is(pg_temp.aud(pg_temp.tgn(1, 'Rule T2'), 'autonomous_sourcing.target_dropped')
  + pg_temp.aud(pg_temp.tgn(1, 'Rule T5'), 'autonomous_sourcing.target_dropped')
  + pg_temp.aud(pg_temp.tgn(1, 'Rule T7'), 'autonomous_sourcing.target_dropped'), 0,
  'a kept company has no drop audit row');
select is(pg_temp.q(pg_catalog.format(
    'select private.apply_autonomous_sourcing_company_approval(%L)::text', pg_temp.cyc(1))),
  '0', 'applying the rule again drops nothing more');
select is(pg_temp.aud(pg_temp.tgn(1, 'Rule T1'), 'autonomous_sourcing.target_dropped'), 1,
  'and writes no second audit row');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycle_personas
    where cycle_id = %L and rewrite_reason_codes is not null$q$, pg_temp.cyc(1))), '0',
  'no company of the cycle has a rewrite reason: no prompt reads feedback');

-- ---------------------------------------------------------------------------
-- The Companies reads: the first door never says low_approval, the second does.
-- ---------------------------------------------------------------------------

create temporary table lst_result (outcome text, list_json jsonb, companies_json jsonb,
  truncated boolean) on commit drop;
grant all on lst_result to public;
create function pg_temp.lst(p_role integer, p_version integer, p_member integer default 11)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  if p_version = 1 then
    select * into r from private.load_autonomous_sourcing_target_list(pg_temp.tid(p_member),
      pg_temp.au(p_member - 10), pg_temp.tid(p_role * 100));
  else
    select * into r from private.load_autonomous_sourcing_target_list_v2(pg_temp.tid(p_member),
      pg_temp.au(p_member - 10), pg_temp.tid(p_role * 100));
  end if;
  execute pg_catalog.format('set local role %I', caller);
  delete from lst_result;
  insert into lst_result values (r.outcome, r.list_json, r.companies_json, r.truncated);
  return r.outcome;
end
$function$;
create function pg_temp.lst_company(p_name text) returns jsonb language sql as $function$
  select entry.value
  from lst_result, pg_catalog.jsonb_array_elements(lst_result.companies_json) as entry(value)
  where entry.value ->> 'name' = p_name
$function$;
create function pg_temp.lst_names() returns text language sql as $function$
  select pg_catalog.string_agg(entry.value ->> 'name', ',' order by (entry.value ->> 'position')::integer)
  from lst_result, pg_catalog.jsonb_array_elements(lst_result.companies_json) as entry(value)
$function$;
create function pg_temp.keys_of(p_value jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(key_name, ',' order by key_name)
  from pg_catalog.jsonb_object_keys(p_value) as key_name
$function$;
grant execute on function pg_temp.lst(integer, integer, integer), pg_temp.lst_company(text),
  pg_temp.lst_names(), pg_temp.keys_of(jsonb) to public;

select is(pg_temp.lst(1, 1), 'loaded', 'the first Companies read loads Role 1');
select is(pg_temp.keys_of(pg_temp.lst_company('Rule T1')),
  'domain,excluded,identified,lastSearch,lockVersion,name,pinned,position,sources,status,statusReason,targetCompanyId',
  'its companies carry the keys they always carried, and no approval');
select is(pg_temp.keys_of((select list_json from lst_result)), 'cycleNumber,enabled,pauseReason',
  'and its list carries no approval rule');
select is(pg_temp.lst_company('Rule T1') ->> 'status' || ':'
    || coalesce(pg_temp.lst_company('Rule T1') ->> 'statusReason', 'null'),
  'dropped:null', 'the dropped company reads as dropped with no reason: a deployed build never sees low_approval');
select is(pg_temp.lst_company('Rule T2') ->> 'statusReason', null,
  'a company that was not dropped still has no reason');
select is(pg_temp.lst_names(),
  'Rule T5,Rule T6,Rule T8,Rule T4,Rule T3,Rule T7,Rule T2,Rule T1',
  'the first read lists the companies in the planner''s order, the dropped one last');
select is(pg_temp.lst(1, 2), 'loaded', 'the second Companies read loads Role 1');
select is(pg_temp.keys_of(pg_temp.lst_company('Rule T1')),
  'approval,domain,excluded,identified,lastSearch,lockVersion,name,pinned,position,sources,status,statusReason,targetCompanyId',
  'its companies carry one more key, the approval');
select is(pg_temp.keys_of((select list_json from lst_result)),
  'approvalRule,cycleNumber,enabled,pauseReason', 'and its list carries the drop rule');
select is(pg_temp.lst_company('Rule T1') ->> 'status' || ':' || (pg_temp.lst_company('Rule T1') ->> 'statusReason'),
  'dropped:low_approval', 'it says why the company was dropped');
select is((pg_temp.lst_company('Rule T1') -> 'approval')::text,
  '{"decidedCount": 10, "approvedCount": 0}', 'with the company''s decided and approved counts');
select is((pg_temp.lst_company('Rule T4') -> 'approval')::text,
  '{"decidedCount": 12, "approvedCount": 2}', 'a company that was kept shows its own counts');
select is((pg_temp.lst_company('Rule T6') -> 'approval')::text,
  '{"decidedCount": 0, "approvedCount": 0}', 'a company whose decisions are all in the reject sample shows none');
select is((select list_json -> 'approvalRule' from lst_result)::text,
  '{"minDecisions": 10, "maxApprovalPercent": 10}', 'the rule is the current policy''s');
select is(pg_temp.lst_names(), 'Rule T5,Rule T6,Rule T8,Rule T4,Rule T3,Rule T7,Rule T2,Rule T1',
  'the second read lists the companies in the same order');
select is((select pg_catalog.jsonb_array_length(companies_json) from lst_result), 8,
  'and the same eight companies');
select is(pg_temp.lst(1, 2, 12), 'actor_forbidden', 'a revoked Member is refused by the second read');
select is(pg_temp.lst(1, 1, 12), 'actor_forbidden', 'and by the first');

create temporary table role_result (outcome text, targets_json jsonb) on commit drop;
grant all on role_result to public;
create function pg_temp.role_read(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_role(pg_temp.tid(11), pg_temp.au(1),
    pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  delete from role_result;
  insert into role_result values (r.outcome, r.targets_json);
  return r.outcome;
end
$function$;
grant execute on function pg_temp.role_read(integer) to public;
select is(pg_temp.role_read(1), 'loaded', 'the Role read loads Role 1');
select is((select entry.value ->> 'status' || ':' || coalesce(entry.value ->> 'statusReason', 'null')
  from role_result, pg_catalog.jsonb_array_elements(role_result.targets_json) as entry(value)
  where entry.value ->> 'name' = 'Rule T1'), 'dropped:null',
  'the Role read never returns low_approval either');

-- ---------------------------------------------------------------------------
-- A pin puts a dropped company back at once; a plan puts one back when its rate
-- recovers, and drops it again when it falls.
-- ---------------------------------------------------------------------------

select is(pg_temp.pin(1, pg_temp.tgn(1, 'Rule T1'), true, 0), 'state_conflict:false:1:false',
  'a pin made on a page that predates the drop is refused as stale');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T1')), 'dropped:low_approval:1',
  'and the company is still dropped');
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Rule T1'), true, 1,
    '00000000-0000-4000-8000-000000335901'), 'pinned:true:2:false',
  'a pin of the dropped company on a current page is accepted');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T1')), 'queued:-:2',
  'and the company is queued again in the same write');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'requeued')
    from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.target_pinned' and audit_row.resource_id = %L$q$,
    pg_temp.tgn(1, 'Rule T1'))), 'true', 'the pin''s audit row says the pin requeued it');
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Rule T1'), true, 1,
    '00000000-0000-4000-8000-000000335901'), 'replayed:true:2:true',
  'a retry of the pin replays the first answer and changes nothing');
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Rule T2'), true, 0), 'pinned:true:1:false',
  'a pin of a company that was not dropped changes only the pin');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'requeued')
    from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.target_pinned' and audit_row.resource_id = %L$q$,
    pg_temp.tgn(1, 'Rule T2'))), 'false', 'and its audit row says nothing was requeued');
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Rule T2'), false, 1), 'unpinned:false:2:false',
  'the Member unpins it');
select is(pg_temp.pin(1, pg_temp.tgn(1, 'Rule T1'), false, 2), 'unpinned:false:3:false',
  'and unpins the company that was dropped');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T1')), 'queued:-:3',
  'unpinning does not drop it: only a plan does');

select pg_temp.end_cycle(pg_temp.cyc(1));
select pg_temp.void(pg_temp.open_cycle(1));
select is(pg_temp.pclaim(pg_temp.cyc(1)), 'claimed', 'the next cycle claims its personas');
-- Each cycle's claim re-lists the Role Brain companies and moves their lock versions.
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T1')), 'dropped:low_approval:5',
  'an unpinned company still at 0 of 10 is dropped again, one version past the claim''s');
select is(pg_temp.aud(pg_temp.tgn(1, 'Rule T1'), 'autonomous_sourcing.target_dropped'), 2,
  'with a second audit row');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T2')), 'queued:-:3',
  'the company that was only pinned and unpinned is untouched but for the claim');

-- Four of the ten rejections of the dropped company become approvals.
create function pg_temp.recover(p_target uuid, p_count integer) returns integer
language plpgsql as $function$
declare caller text := current_user; ids uuid[]; one uuid;
begin
  set local role provena_migrator;
  select coalesce(pg_catalog.array_agg(picked.id order by picked.id), '{}'::uuid[]) into ids
  from (select decision_row.id
    from app.autonomous_sourcing_review_decisions as decision_row
    join app.autonomous_sourcing_results as result_row on result_row.id = decision_row.result_id
    where result_row.target_company_id = p_target and decision_row.decision = 'rejected'
      and not exists (select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
    order by decision_row.id
    limit p_count) as picked;
  execute pg_catalog.format('set local role %I', caller);
  foreach one in array ids loop
    perform pg_temp.change_mind(one);
  end loop;
  return pg_catalog.cardinality(ids);
end
$function$;
grant execute on function pg_temp.recover(uuid, integer) to public;

select is(pg_temp.recover(pg_temp.tgn(1, 'Rule T1'), 4), 4,
  'the Members approve four of the people they rejected for the dropped company');
select is(pg_temp.stats(1),
  'Rule T1=10:4,Rule T2=9:0,Rule T3=10:1,Rule T4=12:2,Rule T5=10:0,Rule T7=10:1',
  'its stats now count the four approvals and the six rejections that stand, ten decisions');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T1')), 'dropped:low_approval:5',
  'the company stays dropped until a plan reads the new rate');
select pg_temp.end_cycle(pg_temp.cyc(1));
select pg_temp.void(pg_temp.open_cycle(1));
select is(pg_temp.pclaim(pg_temp.cyc(1)), 'claimed', 'the third cycle claims its personas');
select is(pg_temp.ts(pg_temp.tgn(1, 'Rule T1')), 'queued:-:7',
  'a company whose rate recovered is queued again, one version past the claim''s');
select is(pg_temp.aud(pg_temp.tgn(1, 'Rule T1'), 'autonomous_sourcing.target_requeued'), 1,
  'with one audit row for the requeue');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(key_name, ',' order by key_name)
    from app.audit_events as audit_row,
      pg_catalog.jsonb_object_keys(audit_row.after_json) as key_name
    where audit_row.action = 'autonomous_sourcing.target_requeued'
      and audit_row.resource_id = %L$q$, pg_temp.tgn(1, 'Rule T1'))),
  'approvedCount,cycleId,decidedCount,policyVersionId,reason,roleId,targetCompanyId',
  'that holds the same keys as the drop''s');
select is(pg_temp.plan(pg_temp.cyc(1)),
  'Rule T5,Rule T6,Rule T8,Rule T1,Rule T4,Rule T3,Rule T7,Rule T2',
  'and the company is planned again, ranked by its new approval');
select is(pg_temp.aud(pg_temp.tgn(1, 'Rule T1'), 'autonomous_sourcing.target_dropped'), 2,
  'it was not dropped a third time');

-- ---------------------------------------------------------------------------
-- The order: the group first, a pin and a removal over the score, and one order for
-- the planner and the screen.
-- ---------------------------------------------------------------------------

create function pg_temp.rm(p_role integer, p_target uuid, p_lock bigint) returns text
language plpgsql as $function$
declare caller text := current_user; edited record;
begin
  set local role provena_web;
  select * into edited from private.remove_autonomous_sourcing_target(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100), p_target, p_lock,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return edited.outcome || ':' || edited.lock_version::text;
end
$function$;
grant execute on function pg_temp.rm(integer, uuid, bigint) to public;

select pg_temp.end_cycle(pg_temp.open_cycle(7));
select is(pg_temp.ord(7), 'Res A,Res B,Res C,Res D',
  'with no decision anywhere the order is the Role Brain''s own: position in the group');
select pg_temp.void(pg_temp.open_cycle(5));
-- A company a Member added is the only one of its group, listed by no Role Brain item.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
  (id, role_id, name, domain, source_group, status, provider_company_id)
  values (%L, %L, 'Rec X', 'recx.example.test', 'recommended', 'queued', 'exa-recx')$q$,
  pg_temp.tid(551), pg_temp.tid(500)));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_company_sources
  (role_id, target_company_id, source_group, reason, ordinal)
  values (%L, %L, 'recommended', 'Recommended for payments depth', 1)$q$,
  pg_temp.tid(500), pg_temp.tid(551)));
select pg_temp.void(pg_temp.persona(pg_temp.tgn(5, name)))
from pg_catalog.unnest(array['Mix A', 'Mix B', 'Mix C', 'Rec X']) as listed(name);
select pg_temp.void(pg_temp.decide(pg_temp.tgn(5, 'Mix A'), 0, 5));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(5, 'Mix B'), 5, 0));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(5, 'Rec X'), 5, 0));
select is(pg_temp.ord(5), 'Mix B,Mix C,Mix A,Rec X',
  'inside a group the company the Members approved comes first and the one they rejected last, an untried one between');
select is(pg_temp.ts(pg_temp.tgn(5, 'Rec X')), 'queued:-:0', 'the added company is queued');
select is(pg_temp.pin(5, pg_temp.tgn(5, 'Mix A'), true, 0), 'pinned:true:1:false',
  'a Member pins the company they rejected most');
select is(pg_temp.ord(5), 'Mix A,Mix B,Mix C,Rec X', 'a pinned company is first whatever its approval');
select is(pg_temp.rm(5, pg_temp.tgn(5, 'Mix B'), 0), 'removed:1', 'a Member removes the best received company');
select is(pg_temp.ord(5), 'Mix A,Mix C,Rec X,Mix B', 'a removed company is last whatever its approval');
select is(pg_temp.pclaim(pg_temp.cyc(5)), 'claimed', 'the persona stage claims the Role 5 cycle');
select is(pg_temp.plan(pg_temp.cyc(5)), 'Mix A,Mix C,Rec X',
  'the plan takes the order without the removed company');
select is(pg_temp.lst(5, 2), 'loaded', 'the second Companies read loads Role 5');
select is(pg_temp.lst_names(), 'Mix A,Mix C,Rec X,Mix B', 'and shows the planner''s own order');
select is((pg_temp.lst_company('Rec X') -> 'approval')::text,
  '{"decidedCount": 5, "approvedCount": 5}',
  'a company of a later group with five approvals is still after a pinned one with none');

-- ---------------------------------------------------------------------------
-- The persona rewrite: a cluster of rejects of the agent's own persona makes the plan
-- write a new one, once the active prompt reads feedback and never before.
-- ---------------------------------------------------------------------------

-- The capability's active prompt, as it is while a version that reads feedback is active
-- (version 7) or as the migrations left it (version 1). The prompt lifecycle trigger
-- is switched off inside this rolled-back transaction, as the activation suites do.
create function pg_temp.reads_feedback(p_capability text, p_on boolean) returns void
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
  update app.ai_prompt_versions
  set version_number = case when p_on then 7 else 1 end
  where capability = p_capability and activated_at is not null and retired_at is null;
  alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.reads_feedback(text, boolean) to public;

-- A Member's learnings for a Role: one version, one human line each.
create function pg_temp.learn(p_role integer, p_lines text[]) returns uuid
language plpgsql as $function$
declare
  caller text := current_user;
  version_ref uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_learnings (role_id) values (pg_temp.tid(p_role * 100))
  on conflict (role_id) do nothing;
  insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
    policy_version_id, created_by_member_id, line_count)
  values (version_ref, pg_temp.tid(p_role * 100), 1, 'human_edit',
    'a5000000-0000-4000-8000-000000000001', pg_temp.tid(11), pg_catalog.cardinality(p_lines));
  insert into app.autonomous_sourcing_learning_lines (role_id, learnings_version_id, ordinal,
    stable_key, display_text, origin_kind, created_by_member_id)
  select pg_temp.tid(p_role * 100), version_ref, (listed.position - 1)::smallint,
    'human:' || listed.position::text, listed.line, 'human', pg_temp.tid(11)
  from pg_catalog.unnest(p_lines) with ordinality as listed(line, position);
  update app.autonomous_sourcing_learnings
  set current_version_id = version_ref, lock_version = 1
  where role_id = pg_temp.tid(p_role * 100);
  execute pg_catalog.format('set local role %I', caller);
  return version_ref;
end
$function$;
grant execute on function pg_temp.learn(integer, text[]) to public;

-- A persona attempt begun through the first door (1) or the second (2), as the worker
-- makes it, and what the door said.
create temporary table bgn_result (outcome text, ai_run_id uuid, input_json jsonb)
  on commit drop;
grant all on bgn_result to public;
create function pg_temp.cpid(p_cycle uuid, p_target uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select persona_row.id::text
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.cycle_id = %L and persona_row.target_company_id = %L$q$,
    p_cycle, p_target))::uuid
$function$;
create function pg_temp.bgn(p_version integer, p_cycle uuid, p_target uuid) returns text
language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  if p_version = 1 then
    select * into r from private.begin_autonomous_sourcing_persona(p_cycle,
      pg_temp.tok(p_cycle), pg_temp.cpid(p_cycle, p_target));
  else
    select * into r from private.begin_autonomous_sourcing_persona_v2(p_cycle,
      pg_temp.tok(p_cycle), pg_temp.cpid(p_cycle, p_target));
  end if;
  execute pg_catalog.format('set local role %I', caller);
  delete from bgn_result;
  insert into bgn_result values (r.outcome, r.ai_run_id, r.input_json);
  return r.outcome;
end
$function$;
-- The attempt's AI run manifest: its keys, or one value.
create function pg_temp.manifest() returns jsonb language sql as $function$
  select pg_temp.q(pg_catalog.format(
    'select input_manifest_json::text from app.ai_runs where id = %L',
    (select ai_run_id from bgn_result)))::jsonb
$function$;
create function pg_temp.pj(p_target uuid, p_titles jsonb, p_tenure integer) returns jsonb
language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', p_titles,
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', p_tenure,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
-- The agent's answer settled: succeeded with a persona, or a failed output.
create function pg_temp.cmpl(p_outcome text, p_persona jsonb default null) returns text
language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  select * into r from private.complete_autonomous_sourcing_persona(
    (select ai_run_id from bgn_result), p_outcome, p_persona, null, 100, 50, 1000, 'calculated');
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || coalesce(r.version_number::text, '-') || ':'
    || coalesce(r.row_status, '-');
end
$function$;
grant execute on function pg_temp.cpid(uuid, uuid), pg_temp.bgn(integer, uuid, uuid),
  pg_temp.manifest(), pg_temp.pj(uuid, jsonb, integer), pg_temp.cmpl(text, jsonb) to public;

select pg_temp.void(pg_temp.open_cycle(6));
select pg_temp.void(pg_temp.persona(pg_temp.tgn(6, 'Per T1'), 'agent', pg_temp.cyc(6)));
select pg_temp.void(pg_temp.persona(pg_temp.tgn(6, 'Per T2')));
select pg_temp.void(pg_temp.persona(pg_temp.tgn(6, 'Per T5'), 'agent', pg_temp.cyc(6)));
-- T1's agent persona: four rejects, two of them for the tenure. T2's persona is a
-- Member's, with three rejects for the tenure. T5's is the agent's with three. Every
-- reject carries a Member's note, which must reach no agent.
select pg_temp.void(pg_temp.decide(pg_temp.tgn(6, 'Per T1'), 0, 1, '{job_hopper}', null, false, null, 'Canary note about Quillfeather one'));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(6, 'Per T1'), 0, 1, '{job_hopper}', null, false, null, 'Canary note about Quillfeather two'));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(6, 'Per T1'), 0, 1, '{location}', null, false, null, 'Canary note about Quillfeather three'));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(6, 'Per T1'), 0, 1, '{other}', null, false, null, 'Canary note about Quillfeather four'));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(6, 'Per T2'), 0, 3, '{job_hopper}', null, false, null, 'Canary note about Quillfeather five'));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(6, 'Per T5'), 0, 3, '{job_hopper}', null, false, null, 'Canary note about Quillfeather six'));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from private.autonomous_sourcing_persona_reject_clusters(%L,
      (select version_row.id from app.autonomous_sourcing_persona_versions as version_row
        where version_row.target_company_id = %L), 3, 50)$q$,
    pg_temp.tid(600), pg_temp.tgn(6, 'Per T1'))), '1',
  'the agent''s persona of company 1 has one cluster: the tenure, two of four');
select pg_temp.end_cycle(pg_temp.cyc(6));
select pg_temp.void(pg_temp.learn(6,
  array['Prefer people who ran an on-call rota.', 'Favour payments infrastructure experience.']));

select is(pg_temp.q($q$select private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_persona')::text$q$),
  'false', 'the active persona prompt is version 1, which reads no feedback');
select is(pg_temp.q($q$select private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_target_companies')::text$q$),
  'false', 'and so is the target company prompt');
select is(pg_temp.q($q$select private.autonomous_sourcing_prompt_reads_feedback('no_such_capability')::text$q$),
  'false', 'a capability with no active prompt reads none');

-- Before a prompt reads feedback the clustered persona is reused as it always was.
select pg_temp.void(pg_temp.open_cycle(6));
select is(pg_temp.pclaim(pg_temp.cyc(6)), 'claimed', 'the persona stage claims the cycle');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T1')), 'ready:true:-',
  'the agent''s persona with a cluster of rejects is reused while the prompt is version 1');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T2')), 'ready:true:-',
  'and so is the Member''s');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T3')), 'pending:false:-',
  'a company with no persona has one written');
select is(pg_temp.bgn(1, pg_temp.cyc(6), pg_temp.tgn(6, 'Per T3')), 'admitted',
  'the first begin door admits the attempt');
select is(pg_temp.keys_of((select input_json from bgn_result)), 'roleBrain,roleTitle,targetCompany',
  'and returns the input it always returned, with no feedback');
select is(pg_temp.bgn(2, pg_temp.cyc(6), pg_temp.tgn(6, 'Per T4')), 'admitted',
  'the second begin door admits an attempt too');
select is(pg_temp.keys_of((select input_json from bgn_result)), 'feedback,roleBrain,roleTitle,targetCompany',
  'and returns one more key');
select is((select input_json -> 'feedback' from bgn_result),
  '{"learnings": [], "previousPersona": null, "rejectClusters": []}'::jsonb,
  'which is empty while the prompt is version 1, though the Role has learnings and rejects');
select is(pg_temp.keys_of(pg_temp.manifest()),
  'attemptNumber,cycleId,cyclePersonaId,promptVersionId,roleBrainItemIds,roleBrainVersionId,schemaVersion,targetCompanyId',
  'and its AI run manifest is the first door''s: no learnings version, no clusters');
select is(pg_temp.bgn(2, pg_temp.cyc(6), pg_temp.tgn(6, 'Per T1')), 'already_settled',
  'the second door answers as the first for a company already settled');
select is((select input_json from bgn_result)::text, null,
  'with nothing returned');
select is(pg_temp.bgn(2, pg_catalog.gen_random_uuid(), pg_temp.tgn(6, 'Per T1')), 'invalid_request',
  'and for a cycle it holds no claim of, as the first door does');

-- Once the prompt reads feedback the next cycle rewrites what the Members keep rejecting.
select pg_temp.end_cycle(pg_temp.cyc(6));
select pg_temp.reads_feedback('autonomous_sourcing_persona', true);
select is(pg_temp.q($q$select private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_persona')::text$q$),
  'true', 'the persona prompt now reads feedback');
select pg_temp.void(pg_temp.open_cycle(6));
select is(pg_temp.pclaim(pg_temp.cyc(6)), 'claimed', 'the next cycle claims its personas');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T1')), 'pending:false:job_hopper',
  'the agent''s persona with a cluster is not reused: a new one is written, for the tenure');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T2')), 'ready:true:-',
  'a Member''s persona is never rewritten, whatever its rejects say');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T5')), 'pending:false:job_hopper',
  'another company''s cluster is read on its own persona');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_persona_versions where target_company_id = %L$q$,
    pg_temp.tgn(6, 'Per T1'))), '1', 'the old version is all the company has so far');
select is(pg_temp.bgn(2, pg_temp.cyc(6), pg_temp.tgn(6, 'Per T1')), 'admitted',
  'the second door admits the rewrite attempt');
select is((select input_json -> 'feedback' from bgn_result),
  ('{"learnings": ["Prefer people who ran an on-call rota.", "Favour payments infrastructure experience."], '
  || '"previousPersona": {"titles": ["Staff Engineer", "Engineering Manager"], "education": null, '
  || '"employment": "current", "locations": ["London"], "experienceYears": {"max": 12, "min": 5}, '
  || '"minTenureMonths": 12}, '
  || '"rejectClusters": [{"reason": "job_hopper", "rejects": 2, "ofRejects": 4}]}')::jsonb,
  'its feedback holds the previous persona, the cluster with its counts and the learnings the cycle pinned');
select is(pg_temp.keys_of((select input_json -> 'feedback' from bgn_result)),
  'learnings,previousPersona,rejectClusters', 'under exactly those three keys');
select is(((select input_json from bgn_result)::text ~* 'canary|quillfeather'), false,
  'no note and no name of a person is anywhere in the input');
select is(pg_temp.keys_of(pg_temp.manifest()),
  'attemptNumber,cycleId,cyclePersonaId,learningsVersionId,previousPersonaVersionId,promptVersionId,rejectClusterCodes,roleBrainItemIds,roleBrainVersionId,schemaVersion,targetCompanyId',
  'its manifest records the learnings version, the previous persona version and the cluster codes');
select is((pg_temp.manifest() -> 'rejectClusterCodes')::text, '["job_hopper"]',
  'the codes are the cluster''s');
select is((pg_temp.manifest() ->> 'previousPersonaVersionId') = (pg_temp.q(pg_catalog.format(
    'select id::text from app.autonomous_sourcing_persona_versions where target_company_id = %L',
    pg_temp.tgn(6, 'Per T1')))), true, 'and the previous persona is the company''s only version');
select is((pg_temp.manifest() ->> 'learningsVersionId') = pg_temp.q(pg_catalog.format(
    'select learnings_version_id::text from app.autonomous_sourcing_cycles where id = %L',
    pg_temp.cyc(6))), true, 'and the learnings version is the one the cycle pinned');
select is(((pg_temp.manifest())::text ~* 'canary|quillfeather'), false, 'the manifest holds no note either');
select is(pg_temp.cmpl('succeeded', pg_temp.pj(pg_temp.tgn(6, 'Per T1'),
    '["Senior Engineer"]'::jsonb, 24)), 'recorded:2:ready',
  'the attempt writes the company''s second persona version');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(version_row.version_number::text
    || ':' || version_row.origin || ':' || (version_row.persona_json ->> 'minTenureMonths'), ',' order by version_row.version_number)
    from app.autonomous_sourcing_persona_versions as version_row
    where version_row.target_company_id = %L$q$, pg_temp.tgn(6, 'Per T1'))),
  '1:agent:12,2:agent:24', 'the old version stands untouched beside a new agent version');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_persona_versions
    set rationale = 'changed' where target_company_id = %L and version_number = 1$q$,
    pg_temp.tgn(6, 'Per T1'))), '55000', 'and a version cannot be changed');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T1')), 'ready:false:job_hopper',
  'the company''s row is ready with the new version, and still records why it was written');

-- A rewrite that fails twice skips the company for the cycle and reuses nothing.
select is(pg_temp.bgn(2, pg_temp.cyc(6), pg_temp.tgn(6, 'Per T5')), 'admitted',
  'the second door admits the first attempt of the other company''s rewrite');
select is(pg_temp.cmpl('output_invalid'), 'recorded:-:pending', 'it returns an answer the persona shape refuses');
select is(pg_temp.bgn(2, pg_temp.cyc(6), pg_temp.tgn(6, 'Per T5')), 'admitted', 'and gets a second attempt');
select is(pg_temp.cmpl('output_invalid'), 'recorded:-:skipped', 'which fails too');
select is(pg_temp.q(pg_catalog.format($q$select persona_row.status || ':' || persona_row.skip_reason || ':'
      || persona_row.persona_reused::text || ':' || (persona_row.persona_version_id is null)::text
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.cycle_id = %L and persona_row.target_company_id = %L$q$,
    pg_temp.cyc(6), pg_temp.tgn(6, 'Per T5'))), 'skipped:output_invalid:false:true',
  'the company is skipped this cycle with the existing reason, and the clustered persona is not reused');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_persona_versions where target_company_id = %L$q$,
    pg_temp.tgn(6, 'Per T5'))), '1', 'no new version was written for it');

-- The next cycle reads the rewritten persona's own rejects, not the old one's.
select pg_temp.end_cycle(pg_temp.cyc(6));
select pg_temp.void(pg_temp.open_cycle(6));
select is(pg_temp.pclaim(pg_temp.cyc(6)), 'claimed', 'the cycle after the rewrite claims its personas');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T1')), 'ready:true:-',
  'the rewritten persona has no rejects of its own, so it is reused');
select is(pg_temp.cp(pg_temp.cyc(6), pg_temp.tgn(6, 'Per T5')), 'pending:false:job_hopper',
  'while the company whose rewrite failed is tried again');
select pg_temp.reads_feedback('autonomous_sourcing_persona', false);

-- ---------------------------------------------------------------------------
-- The target company agent's feedback: the companies a Member liked, and the learnings.
-- ---------------------------------------------------------------------------

create temporary table bd_tokens (build_id uuid primary key, claim_token uuid not null)
  on commit drop;
create temporary table bd_context (build_id uuid primary key, ai_run_id uuid not null,
  context_json jsonb not null) on commit drop;
grant all on bd_tokens, bd_context to public;
create function pg_temp.bld(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select build_row.id::text
    from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.role_id = %L order by build_row.created_at desc, build_row.id desc
    limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.req(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.request_autonomous_sourcing_target_list_build(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100), pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.claim(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.claim_autonomous_sourcing_target_list_build(p_build);
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'claimed' then
    insert into bd_tokens (build_id, claim_token) values (p_build, result.claim_token);
  end if;
  return result.outcome;
end
$function$;
create function pg_temp.beginr(p_version integer, p_build uuid) returns text
language plpgsql as $function$
declare caller text := current_user; result record; token uuid;
begin
  select claim_token into token from bd_tokens where build_id = p_build;
  set local role provena_worker;
  if p_version = 1 then
    select * into result from private.begin_autonomous_sourcing_target_list_research(p_build, token);
  else
    select * into result from private.begin_autonomous_sourcing_target_list_research_v2(p_build, token);
  end if;
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'admitted' then
    insert into bd_context (build_id, ai_run_id, context_json)
    values (p_build, result.ai_run_id, result.context_json);
  end if;
  return result.outcome;
end
$function$;
create function pg_temp.bd_context(p_build uuid) returns jsonb language sql as $function$
  select context_json from bd_context where build_id = p_build
$function$;
create function pg_temp.bd_manifest(p_build uuid) returns jsonb language sql as $function$
  select pg_temp.q(pg_catalog.format(
    'select input_manifest_json::text from app.ai_runs where id = %L',
    (select ai_run_id from bd_context where build_id = p_build)))::jsonb
$function$;
-- A Role the Members have decided on: company A has three approvals and a rejection, B one
-- approval, C two approvals that are in the reject sample, D two approvals and a removal.
create function pg_temp.seed_research(p_role integer) returns void language plpgsql
as $function$
declare lock_value bigint;
begin
  perform pg_temp.open_cycle(p_role);
  perform pg_temp.persona(pg_temp.tgn(p_role, name))
  from pg_catalog.unnest(array['Res A', 'Res B', 'Res C', 'Res D']) as listed(name);
  perform pg_temp.decide(pg_temp.tgn(p_role, 'Res A'), 3, 1);
  perform pg_temp.decide(pg_temp.tgn(p_role, 'Res B'), 1, 0);
  perform pg_temp.decide(pg_temp.tgn(p_role, 'Res C'), 2, 0, '{}'::text[], null, true);
  perform pg_temp.decide(pg_temp.tgn(p_role, 'Res D'), 2, 0);
  lock_value := pg_temp.q(pg_catalog.format(
    'select lock_version::text from app.autonomous_sourcing_target_companies where id = %L',
    pg_temp.tgn(p_role, 'Res D')))::bigint;
  perform pg_temp.rm(p_role, pg_temp.tgn(p_role, 'Res D'), lock_value);
  perform pg_temp.end_cycle(pg_temp.cyc(p_role));
  perform pg_temp.learn(p_role, array['Prefer fintechs that hire from payments infrastructure.']);
end
$function$;
grant execute on function pg_temp.bld(integer), pg_temp.req(integer), pg_temp.claim(uuid),
  pg_temp.beginr(integer, uuid), pg_temp.bd_context(uuid), pg_temp.bd_manifest(uuid),
  pg_temp.seed_research(integer) to public;

select is(pg_temp.req(7), 'running', 'a Member asks for a build of Role 7 and is told of the one the cycle claim queued');
select is(pg_temp.claim(pg_temp.bld(7)), 'claimed', 'the worker claims it');
select is(pg_temp.beginr(1, pg_temp.bld(7)), 'admitted', 'the first begin door admits the research');
select is(pg_temp.keys_of(pg_temp.bd_context(pg_temp.bld(7))),
  'client,companyBrain,jobDescription,roleBrain,roleTitle',
  'and hands over the context it always handed over');

select pg_temp.seed_research(8);
select is(pg_temp.stats(8), 'Res A=4:3,Res B=1:1,Res D=2:2',
  'Role 8''s stats: the approvals in the reject sample count for nothing');
select is(pg_temp.req(8), 'running', 'a Member asks for a build of Role 8 and is told of the one the cycle claim queued');
select is(pg_temp.claim(pg_temp.bld(8)), 'claimed', 'the worker claims it');
select is(pg_temp.beginr(2, pg_temp.bld(8)), 'admitted',
  'the second begin door admits the research while the prompt is version 1');
select is(pg_temp.keys_of(pg_temp.bd_context(pg_temp.bld(8))),
  'approvedCompanies,client,companyBrain,jobDescription,learnings,roleBrain,roleTitle',
  'and hands over two keys more');
select is((pg_temp.bd_context(pg_temp.bld(8)) -> 'approvedCompanies')::text || (pg_temp.bd_context(pg_temp.bld(8)) -> 'learnings')::text,
  '[][]', 'both empty, though the Role has approvals and learnings: the prompt does not read them yet');
select is(pg_temp.keys_of(pg_temp.bd_manifest(pg_temp.bld(8))),
  'buildId,companyBrainVersionId,jobDescriptionVersionId,promptVersionId,roleBrainVersionId,roleId,schemaVersion',
  'and the AI run manifest is the first door''s');

select pg_temp.seed_research(9);
select pg_temp.reads_feedback('autonomous_sourcing_target_companies', true);
select is(pg_temp.q($q$select private.autonomous_sourcing_prompt_reads_feedback('autonomous_sourcing_target_companies')::text$q$),
  'true', 'the target company prompt now reads feedback');
select is(pg_temp.req(9), 'running', 'a Member asks for a build of Role 9 and is told of the one the cycle claim queued');
select is(pg_temp.claim(pg_temp.bld(9)), 'claimed', 'the worker claims it');
select is(pg_temp.beginr(2, pg_temp.bld(9)), 'admitted', 'the second begin door admits the research');
select is((select pg_catalog.string_agg(entry.value ->> 'name' || ':' || (entry.value ->> 'approvedCount'), ',')
    from pg_catalog.jsonb_array_elements(pg_temp.bd_context(pg_temp.bld(9)) -> 'approvedCompanies')
      with ordinality as entry(value, ordinal)),
  'Res A:3,Res B:1',
  'it hands over the companies a Member liked, the best received first, with no company a Member removed and none liked only in the reject sample');
select is(pg_temp.keys_of(pg_temp.bd_context(pg_temp.bld(9)) -> 'approvedCompanies' -> 0),
  'approvedCount,domain,name', 'each as a name, a website and a count');
select is((pg_temp.bd_context(pg_temp.bld(9)) -> 'learnings')::text,
  '["Prefer fintechs that hire from payments infrastructure."]',
  'and the learnings of the version in force');
select is(((pg_temp.bd_context(pg_temp.bld(9)))::text ~* 'canary|quillfeather'), false,
  'no note and no name of a person is in the context');
select is(pg_temp.keys_of(pg_temp.bd_manifest(pg_temp.bld(9))),
  'approvedTargetCompanyIds,buildId,companyBrainVersionId,jobDescriptionVersionId,learningsVersionId,promptVersionId,roleBrainVersionId,roleId,schemaVersion',
  'the manifest records the learnings version and the companies sent');
select is((pg_temp.bd_manifest(pg_temp.bld(9)) -> 'approvedTargetCompanyIds')
  = pg_catalog.jsonb_build_array(pg_temp.tgn(9, 'Res A'), pg_temp.tgn(9, 'Res B')), true,
  'as their ids, in that order');
select is(pg_temp.beginr(2, pg_temp.bld(9)), 'already_begun',
  'the second door answers as the first for research already begun');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.ai_runs
      where capability = 'autonomous_sourcing_target_companies'
        and input_manifest_json ->> 'roleId' = %L)::text$q$, pg_temp.tid(900))), '1',
  'and wrote one AI run for the Role');
select pg_temp.reads_feedback('autonomous_sourcing_target_companies', false);

-- ---------------------------------------------------------------------------
-- A policy that asks for fewer decisions drops a company that the first does not.
-- ---------------------------------------------------------------------------

select is(pg_temp.lst(2, 2), 'loaded', 'the second Companies read loads Role 2');
select is((select list_json -> 'approvalRule' from lst_result)::text,
  '{"minDecisions": 10, "maxApprovalPercent": 10}', 'the rule on the screen is policy version 1''s');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions (id,
    version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
    profiles_per_company, companies_per_cycle, company_drop_min_decisions)
  values (%L, 2, 'migration', 75000000, 500000000, 50, 15, 3)$q$, pg_temp.tid(91)));
select is(pg_temp.lst(2, 2), 'loaded', 'the second Companies read loads Role 2 again');
select is((select list_json -> 'approvalRule' from lst_result)::text,
  '{"minDecisions": 3, "maxApprovalPercent": 10}', 'and the rule is policy version 2''s once it is the current one');
select pg_temp.void(pg_temp.open_cycle(2));
select pg_temp.void(pg_temp.persona(pg_temp.tgn(2, 'Low A')));
select pg_temp.void(pg_temp.persona(pg_temp.tgn(2, 'Low B')));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(2, 'Low A'), 0, 3));
select pg_temp.void(pg_temp.decide(pg_temp.tgn(2, 'Low B'), 0, 2));
select is(pg_temp.pclaim(pg_temp.cyc(2)), 'claimed', 'the persona stage claims the Role 2 cycle');
select is(pg_temp.ts(pg_temp.tgn(2, 'Low A')), 'dropped:low_approval:1',
  'under a minimum of 3 decisions, 0 of 3 is dropped');
select is(pg_temp.ts(pg_temp.tgn(2, 'Low B')), 'queued:-:0', 'and 0 of 2 is kept');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'policyVersionId' = %L)::text
    from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.target_dropped' and audit_row.resource_id = %L$q$,
    pg_temp.tid(91), pg_temp.tgn(2, 'Low A'))), 'true',
  'the audit row names the policy version the cycle ran under');
select is(pg_temp.plan(pg_temp.cyc(2)), 'Low B', 'the plan holds the company that was kept');

-- ---------------------------------------------------------------------------
-- Checks that refuse what no door writes, and the counters nothing writes.
-- ---------------------------------------------------------------------------

select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    company_drop_min_decisions) values (90, 'migration', 1, 1, 1, 1, 0)$$),
  'autonomous_sourcing_policy_versions_approval_rules_check', 'a minimum of no decisions is refused');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    company_drop_min_decisions) values (90, 'migration', 1, 1, 1, 1, 1001)$$),
  'autonomous_sourcing_policy_versions_approval_rules_check', 'a minimum over 1,000 is refused');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    company_drop_max_approval_percent) values (90, 'migration', 1, 1, 1, 1, 101)$$),
  'autonomous_sourcing_policy_versions_approval_rules_check', 'a bar over 100 percent is refused');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    company_drop_max_approval_percent) values (90, 'migration', 1, 1, 1, 1, 0)$$),
  'ok', 'a bar of 0 percent is valid: it never drops a company');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    persona_rewrite_min_rejects) values (90, 'migration', 1, 1, 1, 1, 0)$$),
  'autonomous_sourcing_policy_versions_approval_rules_check', 'a rewrite minimum of no rejects is refused');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    persona_rewrite_share_percent) values (90, 'migration', 1, 1, 1, 1, 0)$$),
  'autonomous_sourcing_policy_versions_approval_rules_check', 'a rewrite share of 0 percent is refused');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
    values (90, 'migration', 1, 1, 1, 1)$$),
  'ok', 'an insert that names no threshold takes the defaults');

select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
    set status_reason = 'low_approval' where id = %L$q$, pg_temp.tgn(2, 'Low B'))),
  'autonomous_sourcing_target_companies_reason_status_check',
  'a queued company cannot carry a reason');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
    set status = 'not_found', status_reason = 'low_approval' where id = %L$q$, pg_temp.tgn(2, 'Low B'))),
  'ok', 'the table allows the reason on a company that is not found; the read refuses it');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
    set status = 'dropped', status_reason = 'low_approval' where id = %L$q$, pg_temp.tgn(2, 'Low B'))),
  'ok', 'a dropped company can carry it');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
    set status = 'dropped', status_reason = 'tired' where id = %L$q$, pg_temp.tgn(2, 'Low B'))),
  'autonomous_sourcing_target_companies_status_reason_check', 'and no reason outside the closed list');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycle_personas
    set rewrite_reason_codes = array['other'] where cycle_id = %L and target_company_id = %L$q$,
    pg_temp.cyc(6), pg_temp.tgn(6, 'Per T5'))),
  'autonomous_sourcing_cycle_personas_rewrite_check', 'a rewrite reason outside the four picks is refused');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycle_personas
    set rewrite_reason_codes = '{}'::text[] where cycle_id = %L and target_company_id = %L$q$,
    pg_temp.cyc(6), pg_temp.tgn(6, 'Per T5'))),
  'autonomous_sourcing_cycle_personas_rewrite_check', 'and so is an empty list');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycle_personas
    set rewrite_reason_codes = array['location', 'wrong_level'] where cycle_id = %L and target_company_id = %L$q$,
    pg_temp.cyc(6), pg_temp.tgn(6, 'Per T5'))),
  'ok', 'two of the four are valid');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_cycle_personas
    set rewrite_reason_codes = array['job_hopper'] where cycle_id = %L and target_company_id = %L$q$,
    pg_temp.cyc(6), pg_temp.tgn(6, 'Per T1'))),
  'autonomous_sourcing_cycle_personas_rewrite_check', 'a reused persona cannot say it was rewritten');
select is(pg_temp.q($q$select (sum(approved_count) + sum(rejected_count))::text
    from app.autonomous_sourcing_target_companies$q$), '0',
  'no door wrote the two counters of any company in all of this');

select * from finish();
rollback;
