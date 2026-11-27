-- PRO-639. A Role's target list: why each company is on it (one source row per
-- group), one order that both the persona-stage planner and the web door read,
-- and the web read that shows the list with each company's groups, reasons and
-- last search. The cycle claim records the mentioned sources; the planner takes
-- the first companies of the shared order.
begin;
select plan(82);

create temporary table list_doors (signature text primary key, runtime_role text) on commit drop;
insert into list_doors (signature, runtime_role) values
  ('private.load_autonomous_sourcing_target_list(uuid, uuid, uuid)', 'provena_web'),
  ('private.claim_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_persona_stage(uuid)', 'provena_worker'),
  ('private.autonomous_sourcing_target_order(uuid)', null),
  ('private.autonomous_sourcing_target_group_rank(text)', null),
  ('private.record_autonomous_sourcing_mentioned_sources(uuid, uuid)', null);
grant select on list_doors to public;

select has_function('private', 'load_autonomous_sourcing_target_list',
  array['uuid', 'uuid', 'uuid'], 'the target list read exists');
select has_function('private', 'autonomous_sourcing_target_order',
  array['uuid'], 'the order helper exists');
select has_function('private', 'autonomous_sourcing_target_group_rank',
  array['text'], 'the group rank helper exists');
select has_function('private', 'record_autonomous_sourcing_mentioned_sources',
  array['uuid', 'uuid'], 'the mentioned source helper exists');
select is((select pg_catalog.count(*)::integer
  from list_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the read runs only as the web runtime, the two claims only as the worker and the helpers as no role');

-- The table: no application login reaches it.
select has_table('app', 'autonomous_sourcing_target_company_sources',
  'the target company sources table exists');
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.autonomous_sourcing_target_company_sources'::pg_catalog.regclass),
  'row-level security is enabled on the sources table');
select is((
  select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_target_company_sources', privilege.privilege_name)),
  0, 'the web and worker runtimes hold no privilege on the sources table');
select ok(pg_catalog.has_table_privilege('provena_backup',
  'app.autonomous_sourcing_target_company_sources', 'select'),
  'the backup role can read the sources table');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname)
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.autonomous_sourcing_target_company_sources'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the sources table');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_target_company_sources'::pg_catalog.regclass
    and pg_catalog.char_length(constraint_row.conname) >= 63),
  0, 'no constraint name of the sources table was cut at 63 characters');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  where relation.relnamespace = 'app'::pg_catalog.regnamespace
    and relation.relname like 'autonomous\_sourcing\_target\_company\_sources%'
    and pg_catalog.char_length(relation.relname) >= 63),
  0, 'no relation name of the sources table was cut at 63 characters');
select is((select pg_catalog.string_agg(attribute.attname || ':' || attribute.attnotnull::text,
    ',' order by attribute.attnum)
  from pg_catalog.pg_attribute as attribute
  where attribute.attrelid = 'app.autonomous_sourcing_target_company_sources'::pg_catalog.regclass
    and attribute.attnum > 0 and not attribute.attisdropped),
  'id:true,role_id:true,target_company_id:true,source_group:true,reason:true,ordinal:true,'
  || 'role_brain_item_id:false,ai_run_id:false,first_seen_at:true,last_seen_at:true',
  'the sources table has its columns, and only the item and the AI run may be null');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_target_company_sources_target_fkey'),
  'FOREIGN KEY (target_company_id, role_id) REFERENCES app.autonomous_sourcing_target_companies(id, role_id) ON DELETE RESTRICT',
  'a source belongs to a target company of the same Role');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_target_company_sources_group_key'),
  'UNIQUE (target_company_id, source_group)', 'a company has one source row per group');
select has_index('app', 'autonomous_sourcing_target_company_sources',
  'autonomous_sourcing_target_company_sources_role_idx', array['role_id'],
  'the sources are indexed by Role');

-- Fixtures: ids 3220xx. 01-03 auth users, 11-12 Members, 21 Company, 41 Company
-- Brain, 51 its version, 31-39 Roles (a Role n has id 3220n), 101-109 and up
-- target companies.
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_backup to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000032201'),
  ('00000000-0000-4000-8000-000000032202'),
  ('00000000-0000-4000-8000-000000032203');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000322' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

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

select ok(pg_temp.q($q$select (exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261120142206'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null))::text$q$)::boolean,
  'the revision row keeps the ledger floor because the change is additive');

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000032201',
   'list-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000032202',
   'list-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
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
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'List Alpha', 'list-alpha', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'list-fixture', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51)
where id = pg_temp.tid(41);
-- Four companies per cycle, so the plan cap cuts the last of five.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
values (pg_temp.tid(91), 2, 'migration', 75000000, 500000000, 50, 4);

-- A Role with an approved Role Brain holding the given target companies.
create function pg_temp.mk_role(p_n integer, p_targets text[], p_enabled boolean default true)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n), pg_temp.tid(21), 'List Role ' || p_n::text, 'active',
    'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'list-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n), p_enabled, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[], boolean) to public;

select pg_temp.mk_role(31, array['Aurora Pay', 'Borealis Bank', '  aurora   PAY ', 'Cobalt Cards']);
select pg_temp.mk_role(32, array['Eagle Pay']);
select pg_temp.mk_role(33, array['Gale Pay'], false);
select pg_temp.mk_role(34, array['Iris Pay', 'Jade Bank', 'Kite Pay', 'Lark Bank']);
select pg_temp.mk_role(35, array['Alpha', 'Bravo', 'Charlie', 'Delta']);
select pg_temp.mk_role(36, array['Maple Pay']);
select pg_temp.mk_role(39, array['Umber Pay', 'Vale Bank']);
-- A Role that has never been switched on has no settings row at all.
insert into app.roles (id, company_id, title, status, time_zone, activated_at,
  created_by_member_id)
values (pg_temp.tid(37), pg_temp.tid(21), 'List Role 37', 'active',
  'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
reset role;

-- A target company of a Role, written the way the engine would: a mentioned one
-- carries its item text and the Role Brain version, the others do not.
create function pg_temp.add_target(p_n integer, p_role integer, p_name text, p_group text,
  p_status text default 'queued', p_pinned boolean default false,
  p_excluded boolean default false) returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
    (id, role_id, name, source_group, source_text, source_key,
     mentioned_in_role_brain_version_id, rank, status, provider_company_id, domain,
     pinned, excluded, pinned_at, removed_at)
    select %L, %L, %L, %L,
      case when %L = 'mentioned' then %L end,
      case when %L = 'mentioned' then pg_catalog.encode(extensions.digest(
        pg_catalog.convert_to(pg_catalog.lower(%L), 'UTF8'), 'sha256'), 'hex') end,
      case when %L = 'mentioned' then brain_row.latest_approved_version_id end,
      %s, %L,
      case when %L in ('queued', 'searching', 'exhausted') then 'exa-' || %L end,
      case when %L in ('queued', 'searching', 'exhausted')
        then 'company-' || %L || '.example.test' end,
      %L, %L, case when %L then pg_catalog.now() end, case when %L then pg_catalog.now() end
    from app.role_brains as brain_row where brain_row.role_id = %L$q$,
    pg_temp.tid(p_n), pg_temp.tid(p_role), p_name, p_group, p_group, p_name, p_group, p_name,
    p_group, p_n, p_status, p_status, p_n::text, p_status, p_n::text, p_pinned, p_excluded,
    p_pinned, p_excluded, pg_temp.tid(p_role)));
end
$function$;
-- A source row of a target company; a mentioned one points at the Role's item.
create function pg_temp.add_source(p_target integer, p_group text, p_ordinal integer,
  p_item_key text default null, p_reason text default null) returns void language plpgsql
as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_company_sources
    (role_id, target_company_id, source_group, reason, ordinal, role_brain_item_id)
    select target_row.role_id, target_row.id, %L, coalesce(%L, %L || ' reason ' || %L), %s,
      (select item_row.id from app.role_brain_items as item_row
       join app.role_brains as brain_row
         on brain_row.latest_approved_version_id = item_row.role_brain_version_id
       where brain_row.role_id = target_row.role_id and item_row.stable_key = %L)
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
    p_group, p_reason, p_group, p_ordinal::text, p_ordinal, p_item_key, pg_temp.tid(p_target)));
end
$function$;
grant execute on function pg_temp.add_target(integer, integer, text, text, text, boolean, boolean),
  pg_temp.add_source(integer, text, integer, text, text) to public;

-- A cycle the way production gets one: the Member requests it, the worker's target
-- stage claims it and builds the target list, every identified company is queued,
-- and the claim is released so the persona stage can take it.
create function pg_temp.open_cycle(p_role integer, p_pin integer default null,
  p_exclude integer default null) returns uuid
language plpgsql as $function$
declare
  caller text := current_user;
  requested record;
  claimed record;
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000032201', pg_temp.tid(p_role),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(requested.cycle_id);
  perform 1 from private.release_autonomous_sourcing_cycle(requested.cycle_id,
    claimed.claim_token);
  set local role provena_migrator;
  update app.autonomous_sourcing_target_companies as target_row set
    status = 'queued',
    provider_company_id = 'exa-' || target_row.id::text,
    domain = 'company-' || target_row.rank::text || '.example.test'
  where target_row.role_id = pg_temp.tid(p_role) and target_row.status = 'pending_lookup';
  update app.autonomous_sourcing_target_companies as target_row set
    pinned = true, pinned_at = pg_catalog.now()
  where target_row.role_id = pg_temp.tid(p_role) and target_row.rank = p_pin
    and target_row.mentioned_in_role_brain_version_id is not null;
  update app.autonomous_sourcing_target_companies as target_row set
    excluded = true, removed_at = pg_catalog.now()
  where target_row.role_id = pg_temp.tid(p_role) and target_row.rank = p_exclude
    and target_row.mentioned_in_role_brain_version_id is not null;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
-- End a cycle the plain way, so the Role can open another.
create function pg_temp.end_cycle(p_cycle uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
    set status = 'completed', completed_at = pg_catalog.now() where id = %L$q$, p_cycle))
$function$;
-- Approve a second Role Brain version holding the given target companies.
create function pg_temp.next_brain_version(p_role integer, p_targets text[]) returns void
language plpgsql as $function$
declare new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$
    with new_version as (
      insert into app.role_brain_versions (id, role_brain_id, version_number, source,
        schema_version, content_checksum, section_coverage_json, created_by_member_id,
        seniority_band_json)
      select %L, brain_row.id, 2, 'human_edit', 1, 'list-fixture-next', '{}'::jsonb, %L,
        '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
      from app.role_brains as brain_row where brain_row.role_id = %L
      returning id)
    insert into app.role_brain_items (role_brain_version_id, stable_key, section,
      display_text, ordinal, origin_kind, created_by_member_id)
    select new_version.id, 'target-' || listed.position::text, 'target_company', listed.name,
      (listed.position - 1)::integer, 'human_authored', %L
    from new_version
    cross join pg_catalog.unnest(%L::text[]) with ordinality as listed(name, position)$q$,
    new_version_id, pg_temp.tid(11), pg_temp.tid(p_role), pg_temp.tid(11), p_targets::text));
  perform pg_temp.x(pg_catalog.format($q$update app.role_brains set
    current_version_id = %L, latest_approved_version_id = %L where role_id = %L$q$,
    new_version_id, new_version_id, pg_temp.tid(p_role)));
end
$function$;
-- The persona stage's claim; the outcome and how many companies it planned.
create function pg_temp.pclaim(p_cycle uuid) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_persona_stage(p_cycle);
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome || ':' || pg_catalog.jsonb_array_length(
    coalesce(claimed.pending_json, '[]'::jsonb))::text;
end
$function$;
-- A Role's cycle by its number, or the latest.
create function pg_temp.cyc(p_role integer, p_number integer default null) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = %L and (%L::integer is null or cycle_row.cycle_number = %L::integer)
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role), p_number, p_number))::uuid
$function$;
grant execute on function pg_temp.cyc(integer, integer) to public;
grant execute on function pg_temp.open_cycle(integer, integer, integer),
  pg_temp.end_cycle(uuid), pg_temp.next_brain_version(integer, text[]),
  pg_temp.pclaim(uuid) to public;

-- ---------------------------------------------------------------------------
-- The cycle claim records one mentioned source per target it lists.
-- ---------------------------------------------------------------------------

select pg_temp.open_cycle(31);
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000003220031'$q$), '3',
  'the first cycle lists three companies: a repeated item is one company');
select is(pg_temp.q($q$select pg_catalog.string_agg(
    source_row.source_group || ':' || source_row.reason || ':' || source_row.ordinal::text
    || ':' || (source_row.ai_run_id is null)::text, ',' order by source_row.ordinal)
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.role_id = '00000000-0000-4000-8000-000003220031'$q$),
  'mentioned:Aurora Pay:1:true,mentioned:Borealis Bank:2:true,mentioned:Cobalt Cards:3:true',
  'each target has one mentioned source holding its item text and its place');
select is(pg_temp.q($q$select pg_catalog.string_agg(item_row.stable_key, ',' order by source_row.ordinal)
  from app.autonomous_sourcing_target_company_sources as source_row
  join app.role_brain_items as item_row on item_row.id = source_row.role_brain_item_id
  where source_row.role_id = '00000000-0000-4000-8000-000003220031'$q$),
  'target-1,target-2,target-4',
  'each source points at the first item that named the company');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000003220031'
    and not exists (select 1 from app.autonomous_sourcing_target_company_sources as source_row
      where source_row.target_company_id = target_row.id)$q$), '0',
  'no target of the cycle is without a source');

-- The helper is idempotent: running it again changes no row count.
select is(pg_temp.q($q$select private.record_autonomous_sourcing_mentioned_sources(
    brain_row.role_id, brain_row.latest_approved_version_id)::text
  from app.role_brains as brain_row
  where brain_row.role_id = '00000000-0000-4000-8000-000003220031'$q$), '3',
  'the helper reports the three targets it covers');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.role_id = '00000000-0000-4000-8000-000003220031'$q$), '3',
  'running the helper again adds no source row');

-- A later cycle over a newer Role Brain version rewrites the rows it lists and
-- leaves the one it does not.
select pg_temp.x($q$update app.autonomous_sourcing_target_company_sources set
    first_seen_at = pg_catalog.now() - interval '2 days',
    last_seen_at = pg_catalog.now() - interval '2 days'
  where role_id = '00000000-0000-4000-8000-000003220031'$q$);
select pg_temp.end_cycle(pg_temp.cyc(31, 1));
select pg_temp.next_brain_version(31, array['Borealis Bank', 'Aurora Pay', 'Dune Data']);
select pg_temp.open_cycle(31);
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.role_id = '00000000-0000-4000-8000-000003220031'$q$), '4',
  'the second cycle adds one source for the new company and never a duplicate');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.name || ':' || source_row.ordinal::text,
    ',' order by target_row.name)
  from app.autonomous_sourcing_target_company_sources as source_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = source_row.target_company_id
  where source_row.role_id = '00000000-0000-4000-8000-000003220031'$q$),
  'Aurora Pay:2,Borealis Bank:1,Cobalt Cards:3,Dune Data:3',
  'a listed company takes its place in the newer version and an unlisted one keeps its old place');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.name, ',' order by target_row.name)
  from app.autonomous_sourcing_target_company_sources as source_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = source_row.target_company_id
  join app.role_brain_items as item_row on item_row.id = source_row.role_brain_item_id
  where source_row.role_id = '00000000-0000-4000-8000-000003220031'
    and item_row.role_brain_version_id = target_row.mentioned_in_role_brain_version_id
    and target_row.mentioned_in_role_brain_version_id = (
      select brain_row.latest_approved_version_id from app.role_brains as brain_row
      where brain_row.role_id = source_row.role_id)$q$),
  'Aurora Pay,Borealis Bank,Dune Data',
  'a listed company points at the newer version''s item');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.name || ':'
    || (source_row.last_seen_at > source_row.first_seen_at)::text, ',' order by target_row.name)
  from app.autonomous_sourcing_target_company_sources as source_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = source_row.target_company_id
  where source_row.role_id = '00000000-0000-4000-8000-000003220031'$q$),
  'Aurora Pay:true,Borealis Bank:true,Cobalt Cards:false,Dune Data:false',
  'a listed company is seen again, an unlisted one is not, and a new one is first seen now');

-- ---------------------------------------------------------------------------
-- The check constraints, probed on a target of another Role.
-- ---------------------------------------------------------------------------

select pg_temp.add_target(301, 39, 'Probe Pay', 'recommended');
create function pg_temp.try_src(p_group text, p_reason text, p_ordinal integer,
  p_item_key text, p_extra_cols text default '', p_extra_vals text default '',
  p_role integer default 39) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_target_company_sources
    (role_id, target_company_id, source_group, reason, ordinal, role_brain_item_id%s)
    values (%L, %L, %L, %L, %s,
      (select item_row.id from app.role_brain_items as item_row
       join app.role_brains as brain_row
         on brain_row.latest_approved_version_id = item_row.role_brain_version_id
       where brain_row.role_id = %L and item_row.stable_key = %L)%s)$q$,
    p_extra_cols, pg_temp.tid(p_role), pg_temp.tid(301), p_group, p_reason, p_ordinal,
    pg_temp.tid(39), p_item_key, p_extra_vals))
$function$;
grant execute on function pg_temp.try_src(text, text, integer, text, text, text, integer) to public;

select is(pg_temp.try_src('market', 'Named by the market signals', 1, null), 'ok',
  'a market source needs no item');
select is(pg_temp.try_src('recommended', 'The agent suggested it', 1, null,
  ', ai_run_id', ', null'), 'ok', 'a recommended source needs no item');
select is(pg_temp.try_src('mentioned', 'Named in the Role Brain', 1, 'target-1'), 'ok',
  'a mentioned source points at an item');
select is(pg_temp.try_src('mentioned', 'Named in the Role Brain', 1, null),
  'autonomous_sourcing_target_company_sources_mentioned_check',
  'a mentioned source without an item is refused');
select is(pg_temp.try_src('recommended', 'The agent suggested it', 1, 'target-1'),
  'autonomous_sourcing_target_company_sources_mentioned_check',
  'a source that is not mentioned cannot point at an item');
select is(pg_temp.try_src('mentioned', 'Named in the Role Brain', 1, 'target-1',
  ', ai_run_id', ', pg_catalog.gen_random_uuid()'),
  'autonomous_sourcing_target_company_sources_mentioned_check',
  'a mentioned source is never an AI recommendation');
select is(pg_temp.try_src('other', 'Added by someone', 1, null),
  'autonomous_sourcing_target_company_sources_group_check', 'an unknown group is refused');
select is(pg_temp.try_src('market', '   ', 1, null),
  'autonomous_sourcing_target_company_sources_reason_check', 'a blank reason is refused');
select is(pg_temp.try_src('market', pg_catalog.repeat('r', 1001), 1, null),
  'autonomous_sourcing_target_company_sources_reason_check', 'a reason over 1,000 characters is refused');
select is(pg_temp.try_src('market', pg_catalog.repeat('r', 1000), 1, null), 'ok',
  'a reason of exactly 1,000 characters is kept');
select is(pg_temp.try_src('market', 'Named by the market', 0, null),
  'autonomous_sourcing_target_company_sources_ordinal_check', 'a position starts at 1');
select is(pg_temp.try_src('market', 'Named by the market', 1, null,
  ', first_seen_at, last_seen_at', ', now(), now() - interval ''1 second'''),
  'autonomous_sourcing_target_company_sources_seen_check',
  'a company is never last seen before it was first seen');
select is(pg_temp.try_src('market', 'Named by the market', 1, null, '', '', 31),
  'autonomous_sourcing_target_company_sources_target_fkey',
  'a source cannot name a target company of another Role');
select pg_temp.add_source(301, 'market', 1);
select is(pg_temp.try_src('market', 'Named by the market again', 2, null),
  'autonomous_sourcing_target_company_sources_group_key',
  'a company has one source per group');

-- ---------------------------------------------------------------------------
-- The order: pinned, best group, place in the group, id.
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.string_agg(
    coalesce(private.autonomous_sourcing_target_group_rank(listed.source_group)::text, '-'),
    ',' order by listed.n)
  from (values (1, 'mentioned'), (2, 'member'), (3, 'recommended'), (4, 'market'), (5, 'other'))
    as listed(n, source_group)$q$),
  '1,2,3,4,-', 'the groups rank mentioned, member, recommended, market, and a group outside the list has no rank');

select pg_temp.add_target(101, 35, 'Alpha', 'mentioned');
select pg_temp.add_target(102, 35, 'Bravo', 'mentioned');
select pg_temp.add_target(103, 35, 'Rec One', 'recommended');
select pg_temp.add_target(104, 35, 'Mkt One', 'market');
select pg_temp.add_target(105, 35, 'No Source A', 'recommended');
select pg_temp.add_target(106, 35, 'Pinned Mkt', 'market', 'queued', true);
select pg_temp.add_target(107, 35, 'Delta', 'mentioned');
select pg_temp.add_target(108, 35, 'No Source B', 'recommended');
select pg_temp.add_source(101, 'mentioned', 2, 'target-1');
select pg_temp.add_source(102, 'mentioned', 1, 'target-2');
select pg_temp.add_source(103, 'recommended', 1);
select pg_temp.add_source(104, 'market', 1);
select pg_temp.add_source(106, 'market', 9);
select pg_temp.add_source(107, 'recommended', 1);
select pg_temp.add_source(107, 'mentioned', 5, 'target-4');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.name, ',' order by ordered.list_position)
  from private.autonomous_sourcing_target_order('00000000-0000-4000-8000-000003220035') as ordered
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = ordered.target_company_id$q$),
  'Pinned Mkt,Bravo,Alpha,Delta,Rec One,Mkt One,No Source A,No Source B',
  'a pinned company comes first, then mentioned by place, then recommended, then market, then those with no source by id');
select is(pg_temp.q($q$select pg_catalog.string_agg(ordered.list_position::text, ',' order by ordered.list_position)
  from private.autonomous_sourcing_target_order('00000000-0000-4000-8000-000003220035') as ordered$q$),
  '1,2,3,4,5,6,7,8', 'the positions run from 1 without a gap');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_target_order('00000000-0000-4000-8000-000003220036') as ordered$q$),
  '0', 'a Role with no target company has an empty order');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_target_order(pg_catalog.gen_random_uuid()) as ordered$q$),
  '0', 'an unknown Role has an empty order');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from private.autonomous_sourcing_target_order('00000000-0000-4000-8000-000003220035') as ordered
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = ordered.target_company_id
  where target_row.role_id <> '00000000-0000-4000-8000-000003220035'$q$),
  '0', 'the order holds only the Role''s own companies');

-- ---------------------------------------------------------------------------
-- The planner takes the first companies of the same order.
-- ---------------------------------------------------------------------------

-- Role 34: Kite pinned, Jade excluded, and three more companies written by other
-- groups. Five are eligible and the policy takes four.
select pg_temp.open_cycle(34, 3, 2);
select pg_temp.add_target(201, 34, 'Rec Plan', 'recommended');
select pg_temp.add_target(202, 34, 'Mkt Plan', 'market');
select pg_temp.add_target(203, 34, 'Rec Unqueued', 'recommended', 'pending_lookup');
select pg_temp.add_source(201, 'recommended', 1);
select pg_temp.add_source(202, 'market', 1);
select pg_temp.add_source(203, 'recommended', 2);
select is(pg_temp.pclaim(pg_temp.cyc(34)), 'claimed:4',
  'the persona stage plans four companies');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.name, ',' order by persona_row.rank)
  from app.autonomous_sourcing_cycle_personas as persona_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = persona_row.target_company_id
  where persona_row.role_id = '00000000-0000-4000-8000-000003220034'$q$),
  'Kite Pay,Iris Pay,Lark Bank,Rec Plan',
  'the plan holds the pinned company, the mentioned ones by place and then the recommended one, and the cap cuts the market one');
select is(pg_temp.q($q$select pg_catalog.string_agg(persona_row.rank::text, ',' order by persona_row.rank)
  from app.autonomous_sourcing_cycle_personas as persona_row
  where persona_row.role_id = '00000000-0000-4000-8000-000003220034'$q$),
  '1,2,3,4', 'the plan positions run from 1');
select is(pg_temp.q($q$select (
  (select pg_catalog.string_agg(target_row.name, ',' order by persona_row.rank)
   from app.autonomous_sourcing_cycle_personas as persona_row
   join app.autonomous_sourcing_target_companies as target_row
     on target_row.id = persona_row.target_company_id
   where persona_row.role_id = '00000000-0000-4000-8000-000003220034')
  = (select pg_catalog.string_agg(target_row.name, ',' order by ordered.list_position)
     from (select ordered_row.target_company_id, ordered_row.list_position
       from private.autonomous_sourcing_target_order('00000000-0000-4000-8000-000003220034') as ordered_row
       join app.autonomous_sourcing_target_companies as eligible
         on eligible.id = ordered_row.target_company_id
       where eligible.status = 'queued' and not eligible.excluded
         and (eligible.source_group <> 'mentioned' or eligible.mentioned_in_role_brain_version_id = (
           select cycle_row.role_brain_version_id from app.autonomous_sourcing_cycles as cycle_row
           where cycle_row.role_id = eligible.role_id
           order by cycle_row.cycle_number desc limit 1))
       order by ordered_row.list_position
       limit 4) as ordered
     join app.autonomous_sourcing_target_companies as target_row
       on target_row.id = ordered.target_company_id))::text$q$),
  'true', 'the plan is the first four of the shared order once it is filtered to the eligible companies');
select is(pg_temp.pclaim(pg_temp.cyc(34)), 'busy:0', 'a live lease is busy and plans nothing more');

-- ---------------------------------------------------------------------------
-- The web read.
-- ---------------------------------------------------------------------------

-- Role 31, latest cycle 2: Cobalt was last listed by version 1 and is out of scope.
set local role provena_web;
select is((select load.outcome || ':' || (load.list_json ->> 'enabled') || ':'
    || (load.list_json ->> 'cycleNumber') || ':' || pg_catalog.jsonb_array_length(load.companies_json)::text
    || ':' || load.truncated::text
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load),
  'loaded:true:2:3:false',
  'the list is the three companies the latest cycle read, and not the one only the older version named');
select is((select pg_catalog.string_agg(
    (company.value ->> 'position') || ':' || (company.value ->> 'name'), ',' order by company.ordinality)
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_array_elements(load.companies_json) with ordinality as company(value, ordinality)),
  '1:Borealis Bank,2:Aurora Pay,3:Dune Data',
  'the companies come in the order of the newer version');
select is((select pg_catalog.string_agg(key_name.key, ',' order by key_name.key)
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_object_keys(load.companies_json -> 0) as key_name(key)),
  'domain,excluded,identified,lastSearch,lockVersion,name,pinned,position,sources,status,statusReason,targetCompanyId',
  'each company holds exactly the keys the screen and the edit actions read');
select is((select pg_catalog.string_agg(key_name.key, ',' order by key_name.key)
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_object_keys(load.list_json) as key_name(key)),
  'cycleNumber,enabled,pauseReason', 'the list holds exactly its three keys');
select is((select (load.companies_json -> 0 -> 'sources') ::text
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load) like
  '[{"group": "mentioned", "reason": "Borealis Bank", "lastSeenAt": "%"}]',
  true, 'a source holds its group, its reason and when it was last seen');
reset role;

-- A not found, an excluded and a pinned company are listed, with their reasons.
select pg_temp.x($q$update app.autonomous_sourcing_target_companies set
    status = 'not_found', status_reason = 'no_match', provider_company_id = null, domain = null
  where role_id = '00000000-0000-4000-8000-000003220031' and name = 'Dune Data'$q$);
select pg_temp.x($q$update app.autonomous_sourcing_target_companies set
    excluded = true, removed_at = pg_catalog.now()
  where role_id = '00000000-0000-4000-8000-000003220031' and name = 'Borealis Bank'$q$);
select pg_temp.x($q$update app.autonomous_sourcing_target_companies set
    pinned = true, pinned_at = pg_catalog.now()
  where role_id = '00000000-0000-4000-8000-000003220031' and name = 'Aurora Pay'$q$);
select pg_temp.x($q$insert into app.autonomous_sourcing_target_company_sources
    (role_id, target_company_id, source_group, reason, ordinal)
  select target_row.role_id, target_row.id, 'recommended', 'Recommended for payments depth', 1
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000003220031' and target_row.name = 'Aurora Pay'$q$);
set local role provena_web;
select is((select pg_catalog.string_agg(
    (company.value ->> 'position') || ':' || (company.value ->> 'name') || ':'
    || (company.value ->> 'status') || ':' || coalesce(company.value ->> 'statusReason', '-') || ':'
    || (company.value ->> 'identified') || ':' || (company.value ->> 'excluded') || ':'
    || (company.value ->> 'pinned'), ',' order by company.ordinality)
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_array_elements(load.companies_json) with ordinality as company(value, ordinality)),
  '1:Aurora Pay:queued:-:true:false:true,2:Dune Data:not_found:no_match:false:false:false,3:Borealis Bank:queued:-:true:true:false',
  'a pinned company leads, a not identified company stays in its place, and an excluded one is listed last with its state');
select is((select pg_catalog.string_agg(source.value ->> 'group', ',' order by source.ordinality)
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_array_elements(load.companies_json -> 0 -> 'sources')
      with ordinality as source(value, ordinality)),
  'mentioned,recommended', 'a company listed by two groups shows both, best group first');
reset role;

-- The version an edit compares and sets: a number, the row's own lock version.
select pg_temp.x($q$update app.autonomous_sourcing_target_companies set lock_version = 7
  where role_id = '00000000-0000-4000-8000-000003220031' and name = 'Aurora Pay'$q$);
set local role provena_web;
select is((select pg_catalog.string_agg(
    (company.value ->> 'name') || ':' || pg_catalog.jsonb_typeof(company.value -> 'lockVersion')
    || ':' || (company.value ->> 'lockVersion'), ',' order by company.ordinality)
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_array_elements(load.companies_json) with ordinality as company(value, ordinality)),
  'Aurora Pay:number:7,Dune Data:number:0,Borealis Bank:number:1',
  'each company carries its lock version as a number: the claim bumps a re-listed row, a new one starts at 0');
reset role;

-- The last search of each company.
create function pg_temp.seed_persona(p_name text, p_role integer) returns uuid language plpgsql
as $function$
declare new_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_versions
    (id, role_id, target_company_id, version_number, origin, schema_version, persona_json,
     rationale, created_by_member_id, role_brain_version_id)
    select %L, target_row.role_id, target_row.id, 1, 'human_edit', 1,
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'company', pg_catalog.jsonb_build_object('targetCompanyId', target_row.id,
          'providerCompanyId', target_row.provider_company_id),
        'employment', 'current',
        'titles', pg_catalog.jsonb_build_array('Staff Engineer', 'Engineering Manager'),
        'locations', pg_catalog.jsonb_build_array('London'),
        'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
        'minTenureMonths', 12,
        'education', null,
        'sourceGroup', 'mentioned',
        'rationale', 'Senior engineers who run payment systems at scale.'),
      'Senior engineers who run payment systems at scale.', %L,
      brain_row.latest_approved_version_id
    from app.autonomous_sourcing_target_companies as target_row
    join app.role_brains as brain_row on brain_row.role_id = target_row.role_id
    where target_row.role_id = %L and target_row.name = %L$q$, new_id, pg_temp.tid(11),
    pg_temp.tid(p_role), p_name));
  return new_id;
end
$function$;
create function pg_temp.seed_search(p_name text, p_role integer, p_cycle_number integer,
  p_persona uuid, p_status text) returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_searches
    (role_id, cycle_id, target_company_id, persona_version_id, status, profiles_found,
     failure_reason, query_text, dispatched_at, settled_at, cost_reported, returned_count,
     drop_counts_json)
    select target_row.role_id, cycle_row.id, target_row.id, %L, %L,
      case when %L = 'persisted' then 12 else 0 end,
      case when %L = 'failed' then 'provider_unavailable' end,
      case when %L in ('persisted', 'failed') then 'Staff Engineer at ' || target_row.name end,
      case when %L in ('persisted', 'failed') then pg_catalog.now() end,
      case when %L in ('persisted', 'failed') then pg_catalog.now() end,
      case when %L in ('persisted', 'failed') then %L = 'persisted' end,
      case when %L = 'persisted' then 12 end,
      case when %L = 'persisted' then '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb end
    from app.autonomous_sourcing_target_companies as target_row
    join app.autonomous_sourcing_cycles as cycle_row
      on cycle_row.role_id = target_row.role_id and cycle_row.cycle_number = %s
    where target_row.role_id = %L and target_row.name = %L$q$, p_persona, p_status,
    p_status, p_status, p_status, p_status, p_status, p_status, p_status, p_status, p_status,
    p_cycle_number, pg_temp.tid(p_role), p_name));
end
$function$;
grant execute on function pg_temp.seed_persona(text, integer),
  pg_temp.seed_search(text, integer, integer, uuid, text) to public;

select pg_temp.seed_search('Aurora Pay', 31, 1, pg_temp.seed_persona('Aurora Pay', 31), 'failed');
select pg_temp.seed_search('Borealis Bank', 31, 2, pg_temp.seed_persona('Borealis Bank', 31), 'planned');
select pg_temp.x($q$insert into app.autonomous_sourcing_searches
    (role_id, cycle_id, target_company_id, persona_version_id, status, profiles_found,
     query_text, dispatched_at, settled_at, cost_reported, returned_count, drop_counts_json)
  select old_search.role_id, cycle_row.id, old_search.target_company_id,
    old_search.persona_version_id, 'persisted', 12, 'Staff Engineer at Aurora Pay',
    pg_catalog.now(), pg_catalog.now(), true, 12,
    '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb
  from app.autonomous_sourcing_searches as old_search
  join app.autonomous_sourcing_cycles as cycle_row
    on cycle_row.role_id = old_search.role_id and cycle_row.cycle_number = 2
  where old_search.role_id = '00000000-0000-4000-8000-000003220031'
    and old_search.status = 'failed'$q$);
set local role provena_web;
select is((select pg_catalog.string_agg(
    (company.value ->> 'name') || ':' || coalesce((company.value -> 'lastSearch' ->> 'status'), '-')
    || ':' || coalesce((company.value -> 'lastSearch' ->> 'profilesFound'), '-')
    || ':' || coalesce((company.value -> 'lastSearch' ->> 'cycleNumber'), '-'),
    ',' order by company.ordinality)
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_array_elements(load.companies_json) with ordinality as company(value, ordinality)),
  'Aurora Pay:persisted:12:2,Dune Data:-:-:-,Borealis Bank:planned:0:2',
  'the last search is the newest cycle''s, and a company never searched has none');
select is((select (company.value -> 'lastSearch' ->> 'settledAt') is not null
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_array_elements(load.companies_json) with ordinality as company(value, ordinality)
  where company.ordinality = 1), true, 'a settled search carries its settle time');
select is((select company.value -> 'lastSearch'
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load,
    pg_catalog.jsonb_array_elements(load.companies_json) with ordinality as company(value, ordinality)
  where company.ordinality = 2), 'null'::jsonb, 'a company never searched reads null, not a missing key');
reset role;

-- A Role with no cycle, a Role switched off and a Role never switched on.
set local role provena_web;
select is((select load.outcome || ':' || (load.list_json ->> 'enabled') || ':'
    || coalesce(load.list_json ->> 'cycleNumber', '-') || ':'
    || pg_catalog.jsonb_array_length(load.companies_json)::text || ':' || load.truncated::text
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(32)) as load),
  'loaded:true:-:0:false', 'a switched-on Role with no cycle has an empty list');
select is((select load.outcome || ':' || (load.list_json ->> 'enabled') || ':'
    || pg_catalog.jsonb_array_length(load.companies_json)::text
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(33)) as load),
  'loaded:false:0', 'a switched-off Role reads as off');
select is((select load.outcome || ':' || (load.list_json ->> 'enabled') || ':'
    || (load.list_json -> 'pauseReason')::text
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(37)) as load),
  'loaded:false:null', 'a Role with no settings row reads as off, not as an error');
reset role;

-- A paused Role names its pause reason.
select pg_temp.x($q$update app.autonomous_sourcing_settings set
    pause_reason = 'queue_full', paused_at = pg_catalog.now()
  where role_id = '00000000-0000-4000-8000-000003220032'$q$);
set local role provena_web;
select is((select load.list_json ->> 'pauseReason'
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(32)) as load),
  'queue_full', 'a paused Role names why');

-- Refusals carry no payload.
select is((select load.outcome || ':' || (load.list_json is null)::text || ':'
    || (load.companies_json is null)::text || ':' || (load.truncated is null)::text
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(12),
    '00000000-0000-4000-8000-000000032202', pg_temp.tid(31)) as load),
  'actor_forbidden:true:true:true', 'a revoked Member is forbidden');
select is((select load.outcome
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032202', pg_temp.tid(31)) as load),
  'actor_forbidden', 'an auth user that is not the Member''s is forbidden');
select is((select load.outcome
  from private.load_autonomous_sourcing_target_list(pg_catalog.gen_random_uuid(),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(31)) as load),
  'actor_forbidden', 'an unknown Member is forbidden');
select is((select load.outcome
  from private.load_autonomous_sourcing_target_list(null, null, pg_temp.tid(31)) as load),
  'actor_forbidden', 'a missing actor is forbidden');
select is((select load.outcome || ':' || (load.list_json is null)::text || ':'
    || (load.companies_json is null)::text || ':' || (load.truncated is null)::text
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_catalog.gen_random_uuid()) as load),
  'role_not_found:true:true:true', 'a Role that does not exist is not found');
select is((select load.outcome
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', null) as load),
  'role_not_found', 'a missing Role id is not found');
reset role;

-- The cap: 201 companies in scope list 200 and say they were cut.
select pg_temp.x($q$insert into app.job_runs (id, job_type, workload_lane, subject_type,
    subject_id, status, attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values ('00000000-0000-4000-8000-000000322901', 'fixture-cycle-job', 'bulk',
    'autonomous_sourcing_cycle', pg_catalog.gen_random_uuid(), 'succeeded', 1,
    'list-cap-fixture', '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_catalog.now())$q$);
select pg_temp.x($q$insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status,
    trigger, policy_version_id, role_brain_version_id, job_run_id, completed_at)
  select brain_row.role_id, 1, 'completed', 'manual',
    'a5000000-0000-4000-8000-000000000001', brain_row.latest_approved_version_id,
    '00000000-0000-4000-8000-000000322901', pg_catalog.now()
  from app.role_brains as brain_row
  where brain_row.role_id = '00000000-0000-4000-8000-000003220036'$q$);
select pg_temp.x($q$insert into app.autonomous_sourcing_target_companies (id, role_id, name,
    source_group, rank, status)
  select pg_temp.tid(1000 + listed.n), '00000000-0000-4000-8000-000003220036',
    'Market Company ' || listed.n::text, 'market', listed.n, 'pending_lookup'
  from pg_catalog.generate_series(1, 201) as listed(n)$q$);
select pg_temp.x($q$insert into app.autonomous_sourcing_target_company_sources
    (role_id, target_company_id, source_group, reason, ordinal)
  select target_row.role_id, target_row.id, 'market', 'Market signal ' || target_row.rank::text,
    target_row.rank
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000003220036'$q$);
set local role provena_web;
select is((select pg_catalog.jsonb_array_length(load.companies_json)::text || ':' || load.truncated::text
    || ':' || (load.companies_json -> 0 ->> 'name') || ':' || (load.companies_json -> 199 ->> 'position')
  from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000032201', pg_temp.tid(36)) as load),
  '200:true:Market Company 1:200', 'more than 200 companies list the first 200 and say so');
reset role;

-- The read writes nothing.
create function pg_temp.row_counts() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_target_company_sources)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_searches)::text
    || ':' || (select pg_catalog.count(*) from app.audit_events)::text
    || ':' || (select pg_catalog.count(*) from app.outbox_events)::text$q$)
$function$;
grant execute on function pg_temp.row_counts() to public;
create temporary table before_counts (counts text) on commit drop;
grant all on before_counts to public;
insert into before_counts select pg_temp.row_counts();
set local role provena_web;
select pg_catalog.count(*) from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
  '00000000-0000-4000-8000-000000032201', pg_temp.tid(31));
select pg_catalog.count(*) from private.load_autonomous_sourcing_target_list(pg_temp.tid(11),
  '00000000-0000-4000-8000-000000032201', pg_temp.tid(36));
reset role;
select is(pg_temp.row_counts(), (select counts from before_counts),
  'reading the list writes no target, source, cycle, search, audit or outbox row');

-- The doors refuse every other runtime.
set local role provena_worker;
select throws_ok($$select * from private.load_autonomous_sourcing_target_list(
  '00000000-0000-4000-8000-000003220011', '00000000-0000-4000-8000-000000032201',
  '00000000-0000-4000-8000-000003220031')$$, '42501', null,
  'the worker runtime cannot read the list');
select throws_ok($$select * from private.autonomous_sourcing_target_order(
  '00000000-0000-4000-8000-000003220031')$$, '42501', null,
  'the worker runtime cannot call the order helper');
reset role;
set local role provena_web;
select throws_ok($$select * from private.autonomous_sourcing_target_order(
  '00000000-0000-4000-8000-000003220031')$$, '42501', null,
  'the web runtime cannot call the order helper');
select throws_ok($$select private.record_autonomous_sourcing_mentioned_sources(
  '00000000-0000-4000-8000-000003220031', pg_catalog.gen_random_uuid())$$, '42501', null,
  'the web runtime cannot write sources');
select throws_ok($$select * from app.autonomous_sourcing_target_company_sources$$, '42501', null,
  'the web runtime cannot read the sources table');
reset role;
set local role provena_backup;
select throws_ok($$select * from private.load_autonomous_sourcing_target_list(
  '00000000-0000-4000-8000-000003220011', '00000000-0000-4000-8000-000000032201',
  '00000000-0000-4000-8000-000003220031')$$, '42501', null,
  'the backup role cannot read the list');
select ok((select pg_catalog.count(*) > 0 from app.autonomous_sourcing_target_company_sources),
  'the backup role reads the sources table');
reset role;

select * from finish();
rollback;
