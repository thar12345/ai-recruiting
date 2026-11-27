-- PRO-641. Each Role keeps a list of companies the engine never searches: its own
-- Company, written when the engine is switched on, and any company a Member
-- excludes. The rule is read where money is first spent (the cycle claim,
-- begin-lookup, the persona and search plans, the judgement plan and the review
-- queue), never stored on a target row, and never writes the Member's removal flag.
begin;
select plan(246);

create temporary table excl_doors (signature text primary key, runtime_role text) on commit drop;
insert into excl_doors (signature, runtime_role) values
  ('private.load_autonomous_sourcing_exclusions(uuid, uuid, uuid)', 'provena_web'),
  ('private.add_autonomous_sourcing_exclusion(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid)', 'provena_web'),
  ('private.lift_autonomous_sourcing_exclusion(uuid, uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_company_text_words(text)', null),
  ('private.autonomous_sourcing_company_name_key(text)', null),
  ('private.autonomous_sourcing_company_domain_key(text)', null),
  ('private.autonomous_sourcing_exclusion_matches(uuid, text, text, text, uuid, text, text, text, text)', null),
  ('private.autonomous_sourcing_target_exclusions(uuid)', null),
  ('private.autonomous_sourcing_target_is_excluded(uuid, uuid)', null),
  ('private.autonomous_sourcing_listed_target_ids(uuid)', null),
  ('private.record_autonomous_sourcing_client_exclusion(uuid, uuid, uuid, uuid, uuid)', null),
  ('private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid)', 'provena_web'),
  ('private.claim_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_target_lookup(uuid, uuid, uuid, text)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_persona_stage(uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_search_stage(uuid)', 'provena_worker'),
  ('private.plan_autonomous_sourcing_judgement_batches(uuid, integer, integer)', null),
  ('private.load_autonomous_sourcing_review_queue(uuid, uuid, uuid)', 'provena_web'),
  ('private.approve_autonomous_sourcing_result(uuid, uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_result_profile(uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.record_autonomous_sourcing_result_shown(uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_target_order(uuid)', null);
grant select on excl_doors to public;

-- Objects, ledger and grants.
select has_table('app', 'autonomous_sourcing_exclusions', 'the exclusion table exists');
select has_function('private', 'load_autonomous_sourcing_exclusions',
  array['uuid', 'uuid', 'uuid'], 'the read door exists');
select has_function('private', 'add_autonomous_sourcing_exclusion',
  array['uuid', 'uuid', 'uuid', 'uuid', 'text', 'text', 'text', 'uuid', 'uuid'],
  'the add door exists');
select has_function('private', 'lift_autonomous_sourcing_exclusion',
  array['uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'uuid'], 'the lift door exists');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('autonomous_sourcing_company_text_words',
      'autonomous_sourcing_company_name_key', 'autonomous_sourcing_company_domain_key',
      'autonomous_sourcing_exclusion_matches', 'autonomous_sourcing_target_exclusions',
      'autonomous_sourcing_target_is_excluded', 'autonomous_sourcing_listed_target_ids',
      'record_autonomous_sourcing_client_exclusion')),
  8, 'the eight helpers exist');
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261120212413'
    and revision.minimum_runtime_revision = '20261117030958'),
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from excl_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the three doors run only as the web runtime, the worker doors only as the worker and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('anon'),
    ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('public')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'),
    ('references'), ('trigger')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_exclusions', privilege.privilege_name)),
  0, 'no application login reaches the exclusion table');
select ok(pg_catalog.has_table_privilege('provena_backup',
    'app.autonomous_sourcing_exclusions', 'select')
  and not pg_catalog.has_table_privilege('provena_backup',
    'app.autonomous_sourcing_exclusions', 'insert'),
  'the backup role reads the table and writes nothing');
select ok((select class_row.relrowsecurity from pg_catalog.pg_class as class_row
  where class_row.oid = 'app.autonomous_sourcing_exclusions'::pg_catalog.regclass),
  'row level security is on');
select is((select pg_catalog.string_agg(policy_row.policyname || ':' || policy_row.roles::text,
    ',' order by policy_row.policyname)
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app' and policy_row.tablename = 'autonomous_sourcing_exclusions'),
  'backup_select:{provena_backup}', 'the only policy is the backup read policy');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_exclusions'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id,role_id,kind,origin,display_name,name_key,domain,provider,provider_company_id,'
  || 'target_company_id,note,created_by_member_id,created_at,updated_at,lifted_at,'
  || 'lifted_by_member_id,lock_version',
  'the table holds company text, links, who and when, and no personal data');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname)
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_exclusions'),
  'autonomous_sourcing_exclusions_active_domain_key,autonomous_sourcing_exclusions_active_name_key,'
  || 'autonomous_sourcing_exclusions_client_self_key,autonomous_sourcing_exclusions_pkey,'
  || 'autonomous_sourcing_exclusions_role_active_idx',
  'the table has its key, its three partial unique indexes and the active index');
select is((select pg_catalog.string_agg(pg_catalog.pg_get_constraintdef(constraint_row.oid),
    '|' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_exclusions'::pg_catalog.regclass
    and constraint_row.contype = 'f'),
  'FOREIGN KEY (created_by_member_id) REFERENCES app.members(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (lifted_by_member_id) REFERENCES app.members(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (role_id) REFERENCES app.roles(id) ON DELETE RESTRICT|'
  || 'FOREIGN KEY (target_company_id, role_id) REFERENCES app.autonomous_sourcing_target_companies(id, role_id) ON DELETE RESTRICT',
  'every foreign key restricts deletion, and a linked company is one of the Role''s own');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_exclusions'::pg_catalog.regclass
    and pg_catalog.char_length(constraint_row.conname) >= 59),
  0, 'no constraint name of the exclusion table is near the 63 character cut');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname like '%autonomous\_sourcing\_%exclu%'
    and pg_catalog.char_length(proc_row.proname) >= 59),
  0, 'no function name of the exclusions is near the 63 character cut');
select is((select pg_catalog.count(*)::integer
  from excl_doors as door
  where pg_catalog.strpos((select pg_catalog.pg_get_functiondef(door.signature::pg_catalog.regprocedure)),
    'autonomous_sourcing_target_') = 0
    and door.signature ~ '^private\.(claim|begin|plan|load_autonomous_sourcing_review|approve|record_autonomous_sourcing_result_shown|load_autonomous_sourcing_result_profile)'),
  0, 'every enforcement point names the exclusion helpers');

-- Fixtures: ids 324xxxx. Auth users 01-03 (au), Members 11-13, Companies 21-23,
-- Company Brains 41-43/51-53, policy 91, and a Role n has id 324(n*100).
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000032401'),
  ('00000000-0000-4000-8000-000000032402'),
  ('00000000-0000-4000-8000-000000032403');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000324' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000324' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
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

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'excl-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'excl-revoked@example.test', 'Revoked Member', 'revoked',
   pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.au(3), 'excl-second@example.test', 'Second Member', 'active', null);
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
  (pg_temp.tid(21), 'Excl Alpha', 'excl-alpha', 'exclalpha.example.test', pg_temp.tid(11)),
  (pg_temp.tid(22), 'The Quark Group, Inc.', 'excl-quark', null, pg_temp.tid(11)),
  (pg_temp.tid(23), 'Excl Gamma', 'excl-gamma', 'localhost', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22)), (pg_temp.tid(43), pg_temp.tid(23));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'excl-fixture-1', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'excl-fixture-2', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(53), pg_temp.tid(43), 1, 'human_edit', 1, 'excl-fixture-3', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);
update app.company_brains set current_version_id = pg_temp.tid(53) where id = pg_temp.tid(43);
-- Four companies a cycle and twelve profiles a company.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
values (pg_temp.tid(91), 2, 'migration', 75000000, 500000000, 12, 4);

-- A Role with an approved Role Brain, the given target companies, and a settings row
-- written directly unless p_settings is false, so no client exclusion exists for it
-- until a test writes one.
create function pg_temp.mk_role(p_n integer, p_targets text[], p_company integer default 21,
  p_settings boolean default true)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Excl Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'excl-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  if p_settings then
    insert into app.autonomous_sourcing_settings (role_id, enabled,
      enabled_changed_by_member_id, enabled_changed_at)
    values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
  end if;
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[], integer, boolean) to public;

select pg_temp.mk_role(1, array['Aurora Pay'], 21, false);
select pg_temp.mk_role(2, array['Borealis Bank'], 22, false);
select pg_temp.mk_role(3, array['Cobalt Cards'], 23, false);
select pg_temp.mk_role(4, array['Acme Labs', 'Dune Data', 'Cobalt Cards (see cobalt.example.test)',
  'Eagle Pay', 'Falcon Bank', 'Gull Cards']);
select pg_temp.mk_role(5, array['Acme Labs', 'Heron Pay', 'Ibis Bank']);
select pg_temp.mk_role(6, array['Jay Pay', 'Kestrel Bank', 'Lark Cards', 'Mesa Data',
  'Nile Pay']);
select pg_temp.mk_role(7, array['Oak Pay', 'Pine Bank', 'Quill Cards', 'Reed Data', 'Slate Pay',
  'Tern Bank']);
select pg_temp.mk_role(8, array['Aurora Pay', 'Umber Bank']);
insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind, created_by_member_id)
select brain_row.latest_approved_version_id, extra.stable_key, extra.section, extra.display_text,
  extra.ordinal, 'human_authored', pg_temp.tid(11)
from app.role_brains as brain_row
cross join (values
  ('must_have:1', 'must_have', 'Five years running payment systems', 0),
  ('must_have:2', 'must_have', 'Has led a team of engineers', 1),
  ('anti_pattern:1', 'anti_pattern', 'Hops jobs every year', 0))
  as extra(stable_key, section, display_text, ordinal)
where brain_row.role_id = pg_temp.tid(800);
select pg_temp.mk_role(9, array['Vale Pay', 'Wren Bank', 'Yew Cards', 'Zinc Data']);
select pg_temp.mk_role(10, array['Aspen Pay', 'Birch Bank']);
select pg_temp.mk_role(11, array['Larch Pay', 'Maple Bank']);
reset role;

-- ---------------------------------------------------------------------------
-- The checks of the exclusion table. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

create function pg_temp.ins(p_override jsonb default '{}'::jsonb) returns text
language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions
    select * from pg_catalog.jsonb_populate_record(
      null::app.autonomous_sourcing_exclusions, %L::jsonb)$q$,
    (pg_catalog.jsonb_build_object(
      'id', pg_catalog.gen_random_uuid(), 'role_id', pg_temp.tid(1100),
      'kind', 'member_added', 'origin', 'member', 'display_name', 'Valid Name',
      'name_key', 'valid name', 'created_by_member_id', pg_temp.tid(11),
      'created_at', pg_catalog.now(), 'updated_at', pg_catalog.now(), 'lock_version', 0)
      || p_override)::text))
$function$;
grant execute on function pg_temp.ins(jsonb) to public;

select is(pg_temp.ins(), 'ok', 'a whole member exclusion is accepted');
select is(pg_temp.ins('{"kind": "made_up"}'), 'autonomous_sourcing_exclusions_kind_check',
  'the kinds are a closed list');
select is(pg_temp.ins('{"kind": "role_brain_anti_pattern", "origin": "made_up",
    "created_by_member_id": null}'),
  'autonomous_sourcing_exclusions_origin_check', 'the origins are a closed list');
select is(pg_temp.ins('{"display_name": "   "}'), 'autonomous_sourcing_exclusions_name_check',
  'a name needs a letter or digit to be seen');
select is(pg_temp.ins(pg_catalog.jsonb_build_object('display_name',
    pg_catalog.repeat('a', 301), 'name_key', pg_catalog.repeat('a', 301))),
  'autonomous_sourcing_exclusions_name_check', 'a name has at most 300 characters');
select is(pg_temp.ins('{"name_key": "other"}'), 'autonomous_sourcing_exclusions_name_key_check',
  'the name key is the key of the name');
select is(pg_temp.ins('{"domain": "WWW.Valid.com"}'), 'autonomous_sourcing_exclusions_domain_check',
  'a website is stored as its bare host');
select is(pg_temp.ins('{"domain": "valid.example.test"}'), 'ok', 'a bare host is accepted');
select is(pg_temp.ins('{"provider": "exa"}'), 'autonomous_sourcing_exclusions_provider_check',
  'a provider is stored with its company id');
select is(pg_temp.ins('{"provider_company_id": "exa-1"}'),
  'autonomous_sourcing_exclusions_provider_check', 'a provider company id names its provider');
select is(pg_temp.ins('{"provider": "other", "provider_company_id": "x-1"}'),
  'autonomous_sourcing_exclusions_provider_check', 'the only provider is exa');
select is(pg_temp.ins('{"provider": "exa", "provider_company_id": "exa-1"}'), 'ok',
  'a provider company is accepted');
select is(pg_temp.ins('{"note": " padded "}'), 'autonomous_sourcing_exclusions_note_check',
  'a note is stored trimmed');
select is(pg_temp.ins(pg_catalog.jsonb_build_object('note', pg_catalog.repeat('n', 501))),
  'autonomous_sourcing_exclusions_note_check', 'a note has at most 500 characters');
select is(pg_temp.ins('{"origin": "system", "created_by_member_id": null}'),
  'autonomous_sourcing_exclusions_member_added_check', 'a member exclusion is written by a Member');
select is(pg_temp.ins('{"created_by_member_id": null}'),
  'autonomous_sourcing_exclusions_member_check', 'a Member exclusion names the Member');
select is(pg_temp.ins('{"kind": "role_brain_anti_pattern", "origin": "system"}'),
  'autonomous_sourcing_exclusions_member_check', 'only a Member origin names a Member');
select is(pg_temp.ins('{"kind": "client_self", "origin": "agent", "created_by_member_id": null}'),
  'autonomous_sourcing_exclusions_client_self_check', 'the client company is written by the system');
select is(pg_temp.ins('{"kind": "client_affiliate", "origin": "system", "created_by_member_id": null}'),
  'autonomous_sourcing_exclusions_affiliate_check', 'an affiliate is written by the agent');
select is(pg_temp.ins(pg_catalog.format('{"lifted_at": "%s"}', pg_catalog.now())::jsonb),
  'autonomous_sourcing_exclusions_lifted_check', 'a lift names the Member who made it');
select is(pg_temp.ins(pg_catalog.format('{"lifted_by_member_id": "%s"}', pg_temp.tid(11))::jsonb),
  'autonomous_sourcing_exclusions_lifted_check', 'a Member lifts at a time');
select is(pg_temp.ins(pg_catalog.format('{"lifted_at": "%s", "lifted_by_member_id": "%s"}',
    pg_catalog.now(), pg_temp.tid(11))::jsonb), 'ok', 'a whole lift is accepted');
select is(pg_temp.ins(pg_catalog.format('{"kind": "client_self", "origin": "system",
    "created_by_member_id": null, "lifted_at": "%s", "lifted_by_member_id": "%s"}',
    pg_catalog.now(), pg_temp.tid(11))::jsonb),
  'autonomous_sourcing_exclusions_client_kept_check', 'the client company is never lifted');
select is(pg_temp.ins('{"lock_version": -1}'), 'autonomous_sourcing_exclusions_lock_version_check',
  'a lock version is never negative');
select is(pg_temp.ins(pg_catalog.jsonb_build_object('created_by_member_id',
    pg_catalog.gen_random_uuid())), 'autonomous_sourcing_exclusions_created_by_fkey',
  'the Member who excluded must exist');
select is(pg_temp.ins(pg_catalog.jsonb_build_object('target_company_id',
    pg_catalog.gen_random_uuid())), 'autonomous_sourcing_exclusions_target_fkey',
  'a linked company must be one of the Role''s');
select is(pg_temp.ins('{"kind": "client_self", "origin": "system", "created_by_member_id": null}'),
  'ok', 'a client exclusion is accepted before the Role has one');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions
  (role_id, kind, origin, display_name, name_key) values (%L, 'client_self', 'system',
  'Held Client', 'held client')$q$, pg_temp.tid(1100)));
select is(pg_temp.ins('{"kind": "client_self", "origin": "system", "created_by_member_id": null,
    "display_name": "Second Client", "name_key": "second client"}'),
  'autonomous_sourcing_exclusions_client_self_key', 'a Role has one client exclusion');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions
  (role_id, kind, origin, display_name, name_key, domain, created_by_member_id)
  values (%L, 'member_added', 'member', 'Held Name', 'held name', 'held.example.test', %L)$q$,
  pg_temp.tid(1100), pg_temp.tid(11)));
select is(pg_temp.ins('{"display_name": "HELD name", "name_key": "held name"}'),
  'autonomous_sourcing_exclusions_active_name_key',
  'an active exclusion takes a name key once, however the name is written');
select is(pg_temp.ins('{"domain": "held.example.test"}'),
  'autonomous_sourcing_exclusions_active_domain_key', 'and a host once');
select is(pg_temp.ins(pg_catalog.format('{"display_name": "Held Name", "name_key": "held name",
    "lifted_at": "%s", "lifted_by_member_id": "%s"}', pg_catalog.now(), pg_temp.tid(11))::jsonb),
  'ok', 'a lifted exclusion does not hold its name');

-- ---------------------------------------------------------------------------
-- The shared vectors: PostgreSQL and TypeScript read the same names, websites and
-- pairs, and scripts/database/autonomous-sourcing-exclusion-vectors.test.ts fails
-- when this block differs from the domain package's JSON.
-- ---------------------------------------------------------------------------

create temporary table exclusion_vectors (document jsonb not null) on commit drop;
grant select on exclusion_vectors to public;
insert into exclusion_vectors (document) values ($vectors$
{
  "schemaVersion": 1,
  "nameKeys": [
    {
      "text": "Acme",
      "key": "acme"
    },
    {
      "text": "ACME Inc.",
      "key": "acme"
    },
    {
      "text": "Acme, Inc.",
      "key": "acme"
    },
    {
      "text": "The Acme Company",
      "key": "acme"
    },
    {
      "text": "Acme & Sons Ltd",
      "key": "acme and sons"
    },
    {
      "text": "Café Münch",
      "key": "cafe munch"
    },
    {
      "text": "Acmé",
      "key": "acme"
    },
    {
      "text": "ＡＣＭＥ　Labs",
      "key": "acme labs"
    },
    {
      "text": "Acme-Labs, Inc",
      "key": "acme labs"
    },
    {
      "text": "  Acme   Labs  ",
      "key": "acme labs"
    },
    {
      "text": "AT&T Inc.",
      "key": "at and t"
    },
    {
      "text": "Ørsted A/S",
      "key": "ørsted a s"
    },
    {
      "text": "Straße Co",
      "key": "straße"
    },
    {
      "text": "3M Company",
      "key": "3m"
    },
    {
      "text": "7-Eleven",
      "key": "7 eleven"
    },
    {
      "text": "Meta",
      "key": "meta"
    },
    {
      "text": "The",
      "key": "the"
    },
    {
      "text": "Group Inc",
      "key": "group"
    },
    {
      "text": "Inc",
      "key": "inc"
    },
    {
      "text": "!!",
      "key": ""
    },
    {
      "text": "",
      "key": ""
    }
  ],
  "domainKeys": [
    {
      "value": "acme.com",
      "key": "acme.com"
    },
    {
      "value": "https://www.Acme.com/careers?x=1#y",
      "key": "acme.com"
    },
    {
      "value": "http://acme.com:8080/",
      "key": "acme.com"
    },
    {
      "value": "WWW.ACME.COM.",
      "key": "acme.com"
    },
    {
      "value": "eu.acme.com",
      "key": "eu.acme.com"
    },
    {
      "value": "acme",
      "key": null
    },
    {
      "value": "",
      "key": null
    },
    {
      "value": "   ",
      "key": null
    },
    {
      "value": "ftp://acme.com",
      "key": null
    },
    {
      "value": "user@acme.com",
      "key": null
    },
    {
      "value": "https://user:pw@acme.com",
      "key": null
    },
    {
      "value": "192.168.0.1",
      "key": null
    },
    {
      "value": "localhost",
      "key": null
    },
    {
      "value": "app.localhost",
      "key": null
    },
    {
      "value": "www.www.acme.com",
      "key": null
    },
    {
      "value": "-acme.com",
      "key": null
    },
    {
      "value": "acme..com",
      "key": null
    },
    {
      "value": "a b.com",
      "key": null
    }
  ],
  "matches": [
    {
      "label": "the row the exclusion was made from",
      "rule": {
        "targetCompanyId": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Rowname"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Different",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "another listed row",
      "rule": {
        "targetCompanyId": "00000000-0000-4000-8000-00000000a001",
        "providerCompanyId": null,
        "domain": null,
        "name": "Rowname"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Different",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "the same provider company",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": "exa-1",
        "domain": null,
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": "exa-1",
        "domain": null,
        "name": "Other",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "another provider company",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": "exa-1",
        "domain": null,
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": "exa-2",
        "domain": null,
        "name": "Other",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "no provider company on the company",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": "exa-1",
        "domain": null,
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Other",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "a subdomain of the excluded host",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": "eu.acme.com",
        "name": "Other",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "the excluded host reaches no parent",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "eu.acme.com",
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Other",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "a host that only ends the same",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": "notacme.com",
        "name": "Other",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "a website written with www and a path",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": "https://www.acme.com/careers",
        "name": "Other",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "the host written in the source text",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Zed",
        "sourceText": "Zed, spun out of acme.com."
      },
      "matches": true
    },
    {
      "label": "the host written as a subdomain in the source text",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Zed",
        "sourceText": "See eu.acme.com/careers"
      },
      "matches": true
    },
    {
      "label": "a longer host in the source text",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Zed",
        "sourceText": "see acme.com.au"
      },
      "matches": false
    },
    {
      "label": "a host inside another word",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Zzz"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Zed",
        "sourceText": "xacme.com"
      },
      "matches": false
    },
    {
      "label": "the name equals the company's",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "the company extends the name by whole words",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme Labs",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "a word that only starts the same",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Acmeco",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "the name is longer than the company's",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme Labs"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "a short name and a longer word",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Meta"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Metaview",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "a short name and a legal suffix",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Meta"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Meta Platforms, Inc.",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "legal suffixes are dropped on both sides",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme Inc."
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "ACME LLC",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "a one character name never matches",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "X"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "X",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "a one character name never extends",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "X"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "X Corp",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "a name without letters never matches by name",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "!!"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Anything",
        "sourceText": null
      },
      "matches": false
    },
    {
      "label": "a name without letters still matches by host",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "!!"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": "acme.com",
        "name": "Other",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "the name written in the source text",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Zed",
        "sourceText": "Zed, a rival of Acme, Inc."
      },
      "matches": true
    },
    {
      "label": "the name inside another word of the source text",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Zed",
        "sourceText": "Zed, formerly Acmeco"
      },
      "matches": false
    },
    {
      "label": "a longer name that the source text only starts",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme Labs"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Zed",
        "sourceText": "Acme Laboratories"
      },
      "matches": false
    },
    {
      "label": "a leading the is dropped",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "The Acme"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "accents are dropped",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "Café"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Cafe Roma",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "full width letters are read as plain ones",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "ＡＣＭＥ"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "Acme Labs",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "an ampersand is read as and",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "AT&T"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "AT&T Inc.",
        "sourceText": null
      },
      "matches": true
    },
    {
      "label": "an ampersand is not read as nothing",
      "rule": {
        "targetCompanyId": null,
        "providerCompanyId": null,
        "domain": null,
        "name": "AT&T"
      },
      "company": {
        "id": "00000000-0000-4000-8000-00000000b002",
        "providerCompanyId": null,
        "domain": null,
        "name": "AT Technologies",
        "sourceText": null
      },
      "matches": false
    }
  ]
}
$vectors$::jsonb);

set local role provena_migrator;
select is((select coalesce(pg_catalog.string_agg(entry.value ->> 'text', ' | '), '')
  from exclusion_vectors as vector,
    pg_catalog.jsonb_array_elements(vector.document -> 'nameKeys') as entry(value)
  where private.autonomous_sourcing_company_name_key(entry.value ->> 'text')
    is distinct from entry.value ->> 'key'),
  '', 'every name reads as the key the vectors give');
select is((select coalesce(pg_catalog.string_agg(entry.value ->> 'value', ' | '), '')
  from exclusion_vectors as vector,
    pg_catalog.jsonb_array_elements(vector.document -> 'domainKeys') as entry(value)
  where private.autonomous_sourcing_company_domain_key(entry.value ->> 'value')
    is distinct from entry.value ->> 'key'),
  '', 'every website reads as the host the vectors give');
select is((select coalesce(pg_catalog.string_agg(entry.value ->> 'label', ' | '), '')
  from exclusion_vectors as vector,
    pg_catalog.jsonb_array_elements(vector.document -> 'matches') as entry(value)
  where private.autonomous_sourcing_exclusion_matches(
      (entry.value -> 'rule' ->> 'targetCompanyId')::uuid,
      entry.value -> 'rule' ->> 'providerCompanyId',
      entry.value -> 'rule' ->> 'domain',
      private.autonomous_sourcing_company_name_key(entry.value -> 'rule' ->> 'name'),
      (entry.value -> 'company' ->> 'id')::uuid,
      entry.value -> 'company' ->> 'providerCompanyId',
      entry.value -> 'company' ->> 'domain',
      entry.value -> 'company' ->> 'name',
      entry.value -> 'company' ->> 'sourceText')
    is distinct from (entry.value ->> 'matches')::boolean),
  '', 'every pair matches or does not as the vectors say');
select ok((select pg_catalog.count(*) filter (where (entry.value ->> 'matches')::boolean) >= 10
    and pg_catalog.count(*) filter (where not (entry.value ->> 'matches')::boolean) >= 10
  from exclusion_vectors as vector,
    pg_catalog.jsonb_array_elements(vector.document -> 'matches') as entry(value)),
  'the vectors hold both answers, ten or more of each');
select is(private.autonomous_sourcing_company_name_key(null), '', 'no name has no key');
select is(private.autonomous_sourcing_company_domain_key(null), null, 'no website has no host');
select is(private.autonomous_sourcing_exclusion_matches(null, null, null, '', null, null, null,
    '', null), false, 'an empty rule matches an empty company by nothing');
reset role;

-- ---------------------------------------------------------------------------
-- Helpers for the doors and the readings of the tests below.
-- ---------------------------------------------------------------------------

create temporary table held (label text primary key, value text not null) on commit drop;
grant all on held to public;
create temporary table add_calls (n serial primary key, outcome text, exclusion_id uuid,
  lock_version bigint, matched_count integer, cancelled_count integer, was_replayed boolean)
  on commit drop;
grant all on add_calls to public;
grant usage on sequence add_calls_n_seq to public;

-- The door as the web calls it, as a readable result. The exclusion's id is kept.
create function pg_temp.add(p_role integer, p_target uuid, p_name text default null,
  p_domain text default null, p_note text default null, p_key uuid default null,
  p_member integer default 11, p_auth integer default null) returns text
language plpgsql as $function$
declare
  caller text := current_user;
  result record;
begin
  set local role provena_web;
  select * into result from private.add_autonomous_sourcing_exclusion(
    pg_temp.tid(p_member), pg_temp.au(coalesce(p_auth, p_member - 10)),
    pg_temp.tid(p_role * 100), p_target, p_name, p_domain, p_note,
    coalesce(p_key, pg_catalog.gen_random_uuid()), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  insert into add_calls (outcome, exclusion_id, lock_version, matched_count, cancelled_count,
    was_replayed)
  values (result.outcome, result.exclusion_id, result.lock_version, result.matched_count,
    result.cancelled_search_count, result.was_replayed);
  return result.outcome || ':' || coalesce(result.lock_version::text, '-') || ':'
    || coalesce(result.matched_count::text, '-') || ':'
    || coalesce(result.cancelled_search_count::text, '-') || ':' || result.was_replayed::text;
end
$function$;
create function pg_temp.last_ex() returns uuid language sql as $function$
  select exclusion_id from add_calls where exclusion_id is not null order by n desc limit 1
$function$;
create function pg_temp.lift(p_role integer, p_exclusion uuid, p_lock bigint,
  p_key uuid default null, p_member integer default 11, p_auth integer default null) returns text
language plpgsql as $function$
declare
  caller text := current_user;
  result record;
begin
  set local role provena_web;
  select * into result from private.lift_autonomous_sourcing_exclusion(
    pg_temp.tid(p_member), pg_temp.au(coalesce(p_auth, p_member - 10)),
    pg_temp.tid(p_role * 100), p_exclusion, p_lock,
    coalesce(p_key, pg_catalog.gen_random_uuid()), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || coalesce(result.lock_version::text, '-') || ':'
    || result.was_replayed::text;
end
$function$;
create function pg_temp.sw(p_role integer, p_enabled boolean, p_lock bigint,
  p_key uuid default null) returns text language plpgsql as $function$
declare
  caller text := current_user;
  result record;
begin
  set local role provena_web;
  select * into result from private.set_autonomous_sourcing(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100), p_enabled, p_lock,
    coalesce(p_key, pg_catalog.gen_random_uuid()), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || coalesce(result.enabled::text, '-') || ':'
    || coalesce(result.lock_version::text, '-') || ':' || result.was_replayed::text;
end
$function$;
-- The client exclusion of a Role: kind, origin, name, key, host, lock version, and
-- whether it names a Member.
create function pg_temp.cl(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      exclusion_row.kind || ':' || exclusion_row.origin || ':' || exclusion_row.display_name
      || ':' || exclusion_row.name_key || ':' || coalesce(exclusion_row.domain, '-') || ':'
      || exclusion_row.lock_version::text || ':'
      || (exclusion_row.created_by_member_id is not null)::text, '|')
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = %L and exclusion_row.kind = 'client_self'$q$,
    pg_temp.tid(p_role * 100))), '-')
$function$;
-- The active exclusions of a Role by name, the client's own first.
create function pg_temp.xs(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      exclusion_row.display_name || ':' || exclusion_row.kind, ','
      order by (exclusion_row.kind = 'client_self') desc,
        exclusion_row.display_name collate "C")
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = %L and exclusion_row.lifted_at is null$q$,
    pg_temp.tid(p_role * 100))), '-')
$function$;
-- Audit rows an exclusion wrote for a Role, by action.
create function pg_temp.aud(p_role integer, p_action text default null) returns integer
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.audit_events as audit_row
    where audit_row.resource_type = 'autonomous_sourcing_exclusion'
    and audit_row.after_json ->> 'roleId' = %L
    and (%L::text is null or audit_row.action = %L)$q$, pg_temp.tid(p_role * 100),
    p_action, p_action))::integer
$function$;
-- Rows of the tables a request must write nothing to, counted as the owner.
create function pg_temp.idem(p_role integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.idempotency_records as record_row
    where record_row.scope = 'autonomous_sourcing.exclusions:' || %L$q$,
    pg_temp.tid(p_role * 100)))::integer
$function$;
-- The target flags no exclusion writes: removed, who and when, for every company of
-- a Role, in a stable order.
create function pg_temp.flags(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      target_row.name || ':' || target_row.excluded::text || ':'
      || (target_row.removed_at is not null)::text || ':'
      || coalesce(target_row.removed_by_member_id::text, '-') || ':'
      || target_row.pinned::text, ',' order by target_row.name)
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L$q$, pg_temp.tid(p_role * 100))), '-')
$function$;
grant execute on function pg_temp.add(integer, uuid, text, text, text, uuid, integer, integer),
  pg_temp.last_ex(), pg_temp.lift(integer, uuid, bigint, uuid, integer, integer),
  pg_temp.sw(integer, boolean, bigint, uuid), pg_temp.cl(integer), pg_temp.xs(integer),
  pg_temp.aud(integer, text), pg_temp.idem(integer), pg_temp.flags(integer) to public;

-- The latest cycle of a Role, a target by rank or name, a search by cycle and target,
-- and the readings of both.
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
create function pg_temp.tgt(p_role integer, p_rank integer) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.id::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.rank = %s$q$,
    pg_temp.tid(p_role * 100), p_rank))::uuid
$function$;
create function pg_temp.tgn(p_role integer, p_name text) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.id::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.name = %L$q$,
    pg_temp.tid(p_role * 100), p_name))::uuid
$function$;
create function pg_temp.srch(p_cycle uuid, p_target uuid) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select search_row.id::text
    from app.autonomous_sourcing_searches as search_row
    where search_row.cycle_id = %L and search_row.target_company_id = %L$q$,
    p_cycle, p_target))::uuid
$function$;
create function pg_temp.sstate(p_search uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select search_row.status || ':'
    || coalesce(search_row.failure_reason, '-') || ':' || search_row.cost_micro_usd::text
    || ':' || search_row.lock_version::text
    from app.autonomous_sourcing_searches as search_row where search_row.id = %L$q$, p_search))
$function$;
create function pg_temp.pstate(p_cycle uuid, p_target uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select persona_row.status || ':'
    || (persona_row.settled_at is not null)::text
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.cycle_id = %L and persona_row.target_company_id = %L$q$,
    p_cycle, p_target)), '-')
$function$;
create function pg_temp.cstate(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.status || ':'
    || cycle_row.cost_micro_usd::text || ':' || cycle_row.searches_count::text || ':'
    || cycle_row.lock_version::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, p_cycle))
$function$;
grant execute on function pg_temp.tok(uuid), pg_temp.cyc(integer), pg_temp.tgt(integer, integer),
  pg_temp.tgn(integer, text), pg_temp.srch(uuid, uuid), pg_temp.sstate(uuid),
  pg_temp.pstate(uuid, uuid), pg_temp.cstate(uuid) to public;

-- The Member requests a cycle; the worker's target stage claims it, builds the target
-- list and lets go. The claim reports the lookups it would have run.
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
create function pg_temp.cclaim(p_cycle uuid, p_keep boolean default false) returns text
language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
    if not p_keep then
      perform 1 from private.release_autonomous_sourcing_cycle(p_cycle, claimed.claim_token);
    end if;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome || ':' || coalesce((select pg_catalog.string_agg(
      pending.value ->> 'queryText', ',' order by pending.ordinality)
    from pg_catalog.jsonb_array_elements(claimed.pending_lookups_json)
      with ordinality as pending(value, ordinality)), '-');
end
$function$;
create function pg_temp.begin_lookup(p_cycle uuid, p_target uuid) returns text
language plpgsql as $function$
declare caller text := current_user; begun record;
begin
  set local role provena_worker;
  select * into begun from private.begin_autonomous_sourcing_target_lookup(
    p_cycle, pg_temp.tok(p_cycle), p_target, null);
  execute pg_catalog.format('set local role %I', caller);
  return begun.outcome || ':' || (begun.lookup_id is not null)::text;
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
create function pg_temp.pclaim(p_cycle uuid) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_persona_stage(p_cycle);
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
grant execute on function pg_temp.request_cycle(integer), pg_temp.cclaim(uuid, boolean),
  pg_temp.begin_lookup(uuid, uuid), pg_temp.queue_targets(integer), pg_temp.end_cycle(uuid),
  pg_temp.pclaim(uuid), pg_temp.plan(uuid), pg_temp.ord(integer) to public;

-- ---------------------------------------------------------------------------
-- The client company is excluded when the engine is switched on, with no lookup.
-- ---------------------------------------------------------------------------

select is(pg_temp.cl(1), '-', 'a Role that was never switched on has no client exclusion');
select is(pg_temp.sw(1, true, 0, '00000000-0000-4000-8000-000000032498'), 'enabled:true:1:false',
  'a Member switches the engine on');
select is(pg_temp.cl(1),
  'client_self:system:Excl Alpha:excl alpha:exclalpha.example.test:0:false',
  'the Company''s name and website are the client exclusion, written by the system');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || pg_catalog.min(audit_row.action) || ':' || pg_catalog.min(audit_row.actor_kind::text)
    || ':' || (pg_catalog.min(audit_row.member_id::text) = %L)::text || ':'
    || (pg_catalog.min(audit_row.request_id::text) = '00000000-0000-4000-8000-000000032498')::text
    || ':' || (pg_catalog.min(audit_row.before_json::text) is null)::text
    from app.audit_events as audit_row
    where audit_row.resource_type = 'autonomous_sourcing_exclusion'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(11), pg_temp.tid(100))),
  '1:autonomous_sourcing.exclusion_added:member:true:true:true',
  'switching on wrote one audit row, by the switching Member and keyed by the request');
select is(pg_temp.q(pg_catalog.format($q$select
    (select pg_catalog.string_agg(key_name, ',' order by key_name)
     from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_name)
    from app.audit_events as audit_row
    where audit_row.resource_type = 'autonomous_sourcing_exclusion'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(100))),
  'exclusionId,kind,lockVersion,roleId', 'the audit row holds identifiers and the kind only');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.count(*) = 0)::text
    from app.audit_events as audit_row
    where audit_row.after_json ->> 'roleId' = %L
    and (audit_row.after_json::text) ~* 'alpha|exclalpha'$q$, pg_temp.tid(100))),
  'true', 'the audit row names no company');
select is(pg_temp.q(pg_catalog.format($q$select
    (select pg_catalog.count(*) from app.autonomous_sourcing_company_lookups
      where role_id = %1$L)::text || ':'
    || (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies
      where role_id = %1$L)::text || ':'
    || (select pg_catalog.count(*) from app.autonomous_sourcing_cycles
      where role_id = %1$L)::text || ':'
    || (select pg_catalog.count(*) from app.autonomous_sourcing_searches
      where role_id = %1$L)::text$q$, pg_temp.tid(100))),
  '0:0:0:0', 'switching on made no lookup, no company, no cycle and no search');
select is(pg_temp.sw(1, true, 0, '00000000-0000-4000-8000-000000032498'), 'replayed:true:1:true',
  'a retry replays the first answer');
select is(pg_temp.sw(1, true, 1), 'unchanged:true:1:false',
  'switching on an engine that is on changes nothing');
select is(pg_temp.aud(1), 1, 'neither the retry nor the repeat wrote another audit row');
select is(pg_temp.cl(1),
  'client_self:system:Excl Alpha:excl alpha:exclalpha.example.test:0:false',
  'and neither touched the client exclusion');
select is(pg_temp.sw(1, false, 1), 'disabled:false:2:false', 'the Member switches it off');
select is(pg_temp.cl(1),
  'client_self:system:Excl Alpha:excl alpha:exclalpha.example.test:0:false',
  'switching off leaves the client exclusion as it was');

-- The Company is renamed and moves, so switching on again refreshes the one row.
select pg_temp.x(pg_catalog.format($q$update app.companies
  set name = 'Excl Alpha Renamed', primary_domain = 'Renamed.Example.Test' where id = %L$q$,
  pg_temp.tid(21)));
select is(pg_temp.sw(1, true, 2), 'enabled:true:3:false', 'the Member switches it on again');
select is(pg_temp.cl(1),
  'client_self:system:Excl Alpha Renamed:excl alpha renamed:renamed.example.test:1:false',
  'the client exclusion follows the Company, as one row with a new lock version');
select is(pg_temp.aud(1, 'autonomous_sourcing.exclusion_added'), 2,
  'the refresh wrote one more audit row');
select is(pg_temp.sw(1, false, 3), 'disabled:false:4:false', 'switched off again');
select is(pg_temp.sw(1, true, 4), 'enabled:true:5:false', 'and on with nothing changed');
select is(pg_temp.cl(1),
  'client_self:system:Excl Alpha Renamed:excl alpha renamed:renamed.example.test:1:false',
  'an unchanged Company leaves the row as it was');
select is(pg_temp.aud(1), 2, 'and writes no audit row');
select pg_temp.x(pg_catalog.format($q$update app.companies
  set name = 'Excl Alpha', primary_domain = 'exclalpha.example.test' where id = %L$q$,
  pg_temp.tid(21)));

-- A primary domain that is not a host gives no host and never fails the switch.
select is(pg_temp.sw(3, true, 0), 'enabled:true:1:false',
  'a Company whose primary domain is not a host still switches on');
select is(pg_temp.cl(3), 'client_self:system:Excl Gamma:excl gamma:-:0:false',
  'its client exclusion has a name and no host');

-- Writing the client row for a Role that already has settings, as the backfill did.
select is(pg_temp.cl(10), '-', 'a Role with settings and no client exclusion has none');
select is(pg_temp.q(pg_catalog.format($q$select
    private.record_autonomous_sourcing_client_exclusion(%L, %L, null, null, null)::text
    is not null$q$, pg_temp.tid(1000), pg_temp.tid(21))), 'true',
  'the helper writes it');
select is(pg_temp.cl(10), 'client_self:system:Excl Alpha:excl alpha:exclalpha.example.test:0:false',
  'from the Company''s name and website');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':'
    || (audit_row.member_id is null)::text
    from app.audit_events as audit_row
    where audit_row.resource_type = 'autonomous_sourcing_exclusion'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(1000))),
  'system:true', 'with an audit row by the system');
select pg_temp.q(pg_catalog.format($q$select
    private.record_autonomous_sourcing_client_exclusion(%L, %L, null, null, null)::text$q$,
    pg_temp.tid(1000), pg_temp.tid(21)));
select is(pg_temp.aud(10), 1, 'writing it again changes nothing and audits nothing');

-- ---------------------------------------------------------------------------
-- Seeding for the planner and the search stage.
-- ---------------------------------------------------------------------------

create function pg_temp.pj(p_target uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', pg_catalog.jsonb_build_array('Staff Engineer', 'Engineering Manager'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
-- A persona version for a target, and a search of a cycle in the given state.
create function pg_temp.seed_persona(p_target uuid) returns uuid language plpgsql as $function$
declare new_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_persona_versions
    (id, role_id, target_company_id, version_number, origin, schema_version, persona_json,
     rationale, created_by_member_id, role_brain_version_id)
    select %L, target_row.role_id, target_row.id, 1, 'human_edit', 1, %L::jsonb,
      'Senior engineers who run payment systems at scale.', %L,
      brain_row.latest_approved_version_id
    from app.autonomous_sourcing_target_companies as target_row
    join app.role_brains as brain_row on brain_row.role_id = target_row.role_id
    where target_row.id = %L$q$, new_id, pg_temp.pj(p_target)::text, pg_temp.tid(11), p_target));
  return new_id;
end
$function$;
create function pg_temp.seed_search(p_cycle uuid, p_target uuid, p_persona uuid,
  p_status text, p_reason text default null) returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_searches
    (role_id, cycle_id, target_company_id, persona_version_id, status, failure_reason,
     query_text, num_results, dispatched_at, settled_at, cost_reported, returned_count,
     drop_counts_json, cost_micro_usd, profiles_found)
    select target_row.role_id, %1$L, target_row.id, %2$L, %3$L, %4$L,
      case when %3$L not in ('planned', 'not_sent') then 'Staff Engineer at ' || target_row.name end,
      case when %3$L = 'dispatched' then 12 end,
      case when %3$L not in ('planned', 'not_sent') then pg_catalog.now() end,
      case when %3$L not in ('planned', 'dispatched') then pg_catalog.now() end,
      case when %3$L in ('persisted', 'failed', 'ambiguous') then true end,
      case when %3$L = 'persisted' then 3 end,
      case when %3$L = 'persisted' then
        '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb end,
      case when %3$L = 'persisted' then 7000 else 0 end,
      case when %3$L = 'persisted' then 3 else 0 end
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %5$L$q$,
    p_cycle, p_persona, p_status, p_reason, p_target));
end
$function$;
-- A persona row of the cycle for a target.
create function pg_temp.seed_cycle_persona(p_cycle uuid, p_target uuid, p_rank integer,
  p_status text, p_persona uuid default null) returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
    (role_id, cycle_id, target_company_id, rank, status, persona_version_id, settled_at)
    select target_row.role_id, %L, target_row.id, %s, %L, %L,
      case when %L in ('ready', 'skipped', 'not_reached') then pg_catalog.now() end
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
    p_cycle, p_rank, p_status, p_persona, p_status, p_target));
end
$function$;
-- A cycle the way production gets one up to its search stage: the Member requests it,
-- the worker's target stage builds the list, every company is identified and has a
-- ready persona.
create function pg_temp.ready_cycle(p_role integer) returns uuid language plpgsql
as $function$
declare
  opened uuid;
  target_row record;
  new_version_id uuid;
  position_value integer := 0;
begin
  opened := pg_temp.request_cycle(p_role);
  perform pg_temp.cclaim(opened);
  perform pg_temp.queue_targets(p_role);
  perform pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
    set personas_planned_at = pg_catalog.now() where id = %L$q$, opened));
  for target_row in
    select target_select.id from app.autonomous_sourcing_target_companies as target_select
    where target_select.role_id = pg_temp.tid(p_role * 100) order by target_select.rank
  loop
    position_value := position_value + 1;
    new_version_id := pg_temp.seed_persona(target_row.id);
    perform pg_temp.seed_cycle_persona(opened, target_row.id, position_value, 'ready',
      new_version_id);
  end loop;
  return opened;
end
$function$;
create function pg_temp.sclaim(p_cycle uuid) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_search_stage(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome || ':' || coalesce(pg_catalog.jsonb_array_length(claimed.pending_json)::text, '-');
end
$function$;
create function pg_temp.sc(p_cycle uuid, p_search uuid) returns text language plpgsql
as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_search(p_cycle,
    pg_temp.tok(p_cycle), p_search, null);
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome;
end
$function$;
create function pg_temp.mk(p_cycle uuid, p_search uuid) returns text language plpgsql
as $function$
declare caller text := current_user; marked record;
begin
  set local role provena_worker;
  select * into marked from private.mark_autonomous_sourcing_search_dispatched(p_cycle,
    pg_temp.tok(p_cycle), p_search, 'Staff Engineer at Oak Pay', 12);
  execute pg_catalog.format('set local role %I', caller);
  return marked.outcome;
end
$function$;
grant execute on function pg_temp.pj(uuid), pg_temp.seed_persona(uuid),
  pg_temp.seed_search(uuid, uuid, uuid, text, text),
  pg_temp.seed_cycle_persona(uuid, uuid, integer, text, uuid), pg_temp.ready_cycle(integer),
  pg_temp.sclaim(uuid), pg_temp.sc(uuid, uuid), pg_temp.mk(uuid, uuid) to public;

-- ---------------------------------------------------------------------------
-- A company an exclusion covers is never looked up.
-- ---------------------------------------------------------------------------

-- Role 4: a company the Role Brain names by name, and one that carries its website.
select is(pg_temp.add(4, null, 'Acme'), 'excluded:0:0:0:false',
  'a Member excludes a name before any company is listed');
select is(pg_temp.add(4, null, 'Cobalt Holdings', 'cobalt.example.test'), 'excluded:0:0:0:false',
  'and a name with its website');
select is(pg_temp.cclaim(pg_temp.request_cycle(4)),
  'claimed:Dune Data,Eagle Pay,Falcon Bank,Gull Cards',
  'the cycle claim lists for lookup every company but the two the exclusions cover');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L$q$, pg_temp.tid(400))), '6',
  'the claim still lists all six, so the excluded ones stay visible');
select is(pg_temp.ord(4),
  'Dune Data,Eagle Pay,Falcon Bank,Gull Cards,Acme Labs,Cobalt Cards (see cobalt.example.test)',
  'excluded companies sort after the others, each group in its own order');
select is(pg_temp.flags(4),
  'Acme Labs:false:false:-:false,Cobalt Cards (see cobalt.example.test):false:false:-:false,'
  || 'Dune Data:false:false:-:false,Eagle Pay:false:false:-:false,Falcon Bank:false:false:-:false,'
  || 'Gull Cards:false:false:-:false',
  'no company was marked removed: an exclusion never writes the Member''s removal flag');

-- Role 5: the claim handed the worker a lookup, and the Member excludes it before it is paid.
select is(pg_temp.cclaim(pg_temp.request_cycle(5), true), 'claimed:Acme Labs,Heron Pay,Ibis Bank',
  'a Role''s target stage lists three companies for lookup');
select is(pg_temp.add(5, null, 'Acme'), 'excluded:0:1:0:false',
  'a Member excludes one of them, and the answer counts the listed company it covers');
select is(pg_temp.begin_lookup(pg_temp.cyc(5), pg_temp.tgt(5, 1)), 'not_found:false',
  'the worker is refused the lookup at the company, and no lookup is written');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.target_company_id = %L$q$, pg_temp.tgt(5, 1))), '0',
  'the company has no lookup row');
select is(pg_temp.begin_lookup(pg_temp.cyc(5), pg_temp.tgt(5, 2)), 'admitted:true',
  'the lookup of a company no exclusion covers is admitted');
select is(pg_temp.lift(5, pg_temp.last_ex(), 0), 'lifted:1:false', 'the Member stops excluding it');
select is(pg_temp.begin_lookup(pg_temp.cyc(5), pg_temp.tgt(5, 1)), 'admitted:true',
  'and the company is admitted for lookup again');
select is(pg_temp.flags(5),
  'Acme Labs:false:false:-:false,Heron Pay:false:false:-:false,Ibis Bank:false:false:-:false',
  'no company was marked removed by the exclusion or by its lift');

-- Role 6: a company confirmed later by the provider as one an earlier exclusion covers.
select is(pg_temp.cclaim(pg_temp.request_cycle(6)),
  'claimed:Jay Pay,Kestrel Bank,Lark Cards,Mesa Data,Nile Pay',
  'a Role''s target stage lists five companies for lookup');
select is(pg_temp.add(6, null, 'Acme', 'acme.example.test'), 'excluded:0:0:0:false',
  'a Member excludes a name and website no listed company has');
select pg_temp.queue_targets(6);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set name = 'Acme Labs', domain = 'eu.acme.example.test' where id = %L$q$, pg_temp.tgt(6, 3)));
select is(pg_temp.pclaim(pg_temp.cyc(6)), 'claimed',
  'the persona stage claims the cycle after the lookups confirmed the companies');
select is(pg_temp.plan(pg_temp.cyc(6)), 'Jay Pay,Kestrel Bank,Mesa Data,Nile Pay',
  'the company confirmed as Acme Labs is left out and the next company takes its slot');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.target_company_id = %L$q$, pg_temp.tgt(6, 3))), '0',
  'it has no persona row');
select pg_temp.end_cycle(pg_temp.cyc(6));
select is(pg_temp.lift(6, pg_temp.last_ex(), 0), 'lifted:1:false', 'the Member stops excluding it');
select pg_temp.cclaim(pg_temp.request_cycle(6));
select is(pg_temp.pclaim(pg_temp.cyc(6)), 'claimed', 'the next cycle claims its personas');
select is(pg_temp.plan(pg_temp.cyc(6)), 'Jay Pay,Kestrel Bank,Acme Labs,Mesa Data',
  'the company comes back at its place in the next cycle');
select is(pg_temp.ord(6), 'Jay Pay,Kestrel Bank,Acme Labs,Mesa Data,Nile Pay',
  'and the list has no excluded company left to sort last');

-- Role 9: a company excluded after its persona was ready gets no search.
select pg_temp.ready_cycle(9);
select is(pg_temp.add(9, null, 'Wren'), 'excluded:0:1:0:false',
  'a Member excludes a company whose persona is ready and whose search is not planned');
select is(pg_temp.pstate(pg_temp.cyc(9), pg_temp.tgt(9, 2)), 'ready:true',
  'its ready persona is left as it was');
select is(pg_temp.sclaim(pg_temp.cyc(9)), 'claimed:3',
  'the search stage plans a search for the three other companies');
select is(pg_temp.srch(pg_temp.cyc(9), pg_temp.tgt(9, 2)), null,
  'the excluded company has no search');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_searches as search_row
    where search_row.cycle_id = %L$q$, pg_temp.cyc(9))), '3', 'three searches exist in all');

-- ---------------------------------------------------------------------------
-- Excluding a company mid-cycle settles what has not been paid for, and nothing else.
-- ---------------------------------------------------------------------------

create function pg_temp.exid(p_role integer, p_name text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select exclusion_row.id::text
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = %L and exclusion_row.display_name = %L
    and exclusion_row.lifted_at is null
    order by exclusion_row.created_at desc, exclusion_row.id limit 1$q$,
    pg_temp.tid(p_role * 100), p_name))::uuid
$function$;
-- The audit row of an exclusion, by action and what it holds.
create function pg_temp.audit_keys(p_exclusion uuid, p_column text) returns text
language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(key_name, ','
      order by key_name)
    from app.audit_events as audit_row,
      pg_catalog.jsonb_object_keys(audit_row.%I) as key_name
    where audit_row.resource_id = %L$q$, p_column, p_exclusion)), '-')
$function$;
create function pg_temp.exid_any(p_role integer, p_name text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select exclusion_row.id::text
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = %L and exclusion_row.display_name = %L
    order by exclusion_row.created_at, exclusion_row.id limit 1$q$,
    pg_temp.tid(p_role * 100), p_name))::uuid
$function$;
create function pg_temp.client_ex(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select exclusion_row.id::text
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = %L and exclusion_row.kind = 'client_self'$q$,
    pg_temp.tid(p_role * 100)))::uuid
$function$;
grant execute on function pg_temp.exid(integer, text), pg_temp.exid_any(integer, text),
  pg_temp.client_ex(integer),
  pg_temp.audit_keys(uuid, text) to public;

-- Role 7: six companies in six states of one open cycle.
select pg_temp.cclaim(pg_temp.request_cycle(7));
select pg_temp.queue_targets(7);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set personas_planned_at = pg_catalog.now() where id = %L$q$, pg_temp.cyc(7)));
select pg_temp.seed_cycle_persona(pg_temp.cyc(7), pg_temp.tgt(7, 1), 1, 'pending');
insert into held values ('persona2', pg_temp.seed_persona(pg_temp.tgt(7, 2))::text),
  ('persona3', pg_temp.seed_persona(pg_temp.tgt(7, 3))::text),
  ('persona4', pg_temp.seed_persona(pg_temp.tgt(7, 4))::text),
  ('persona5', pg_temp.seed_persona(pg_temp.tgt(7, 5))::text),
  ('persona6', pg_temp.seed_persona(pg_temp.tgt(7, 6))::text);
select pg_temp.seed_cycle_persona(pg_temp.cyc(7), pg_temp.tgt(7, n.rank), n.rank, 'ready',
    (select value::uuid from held where label = 'persona' || n.rank::text)),
  pg_temp.seed_search(pg_temp.cyc(7), pg_temp.tgt(7, n.rank),
    (select value::uuid from held where label = 'persona' || n.rank::text), n.status, n.reason)
from (values (2, 'planned', null), (3, 'dispatched', null), (4, 'persisted', null),
  (5, 'failed', 'provider_timeout'), (6, 'ambiguous', 'search_outcome_unknown'))
  as n(rank, status, reason);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 7000, searches_count = 1 where id = %L$q$, pg_temp.cyc(7)));
insert into held values ('flags7', pg_temp.flags(7));

-- The persona the worker has not started is settled when its company is excluded.
select is(pg_temp.pstate(pg_temp.cyc(7), pg_temp.tgt(7, 1)), 'pending:false',
  'the first company has a persona nobody has started');
select is(pg_temp.add(7, pg_temp.tgt(7, 1), null, null, 'No poaching agreement',
    '00000000-0000-4000-8000-000000032497'), 'excluded:0:1:0:false',
  'a Member excludes a listed company from its row');
select is(pg_temp.pstate(pg_temp.cyc(7), pg_temp.tgt(7, 1)), 'not_reached:true',
  'its persona that was not started is settled as not reached');
select is(pg_temp.q(pg_catalog.format($q$select exclusion_row.kind || ':' || exclusion_row.origin
    || ':' || exclusion_row.display_name || ':' || exclusion_row.name_key || ':'
    || coalesce(exclusion_row.domain, '-') || ':' || exclusion_row.provider || ':'
    || (exclusion_row.provider_company_id = target_row.provider_company_id)::text || ':'
    || (exclusion_row.target_company_id = target_row.id)::text || ':'
    || coalesce(exclusion_row.note, '-') || ':'
    || (exclusion_row.created_by_member_id = %L)::text || ':' || exclusion_row.lock_version::text
    from app.autonomous_sourcing_exclusions as exclusion_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = exclusion_row.target_company_id
    where exclusion_row.id = %L$q$, pg_temp.tid(11), pg_temp.last_ex())),
  'member_added:member:Oak Pay:oak pay:company-1.example.test:exa:true:true:No poaching agreement:true:0',
  'the exclusion copies the company''s name, website and provider company, links the row and keeps the reason');
select is(pg_temp.audit_keys(pg_temp.last_ex(), 'after_json'),
  'cancelledSearchIds,exclusionId,kind,matchedTargetIds,notReachedPersonaIds,roleId,targetCompanyId',
  'the audit row holds identifiers and the kind only');
select is(pg_temp.audit_keys(pg_temp.last_ex(), 'before_json'), '-',
  'a new exclusion has no state before it');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json::text ~* 'oak|pine|poach|exa-|company-')::text
    from app.audit_events as audit_row where audit_row.resource_id = %L$q$, pg_temp.last_ex())),
  'false', 'the audit row names no company, website or reason');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || pg_catalog.min(audit_row.action) || ':' || pg_catalog.min(audit_row.actor_kind::text)
    || ':' || (pg_catalog.min(audit_row.member_id::text) = %L)::text || ':'
    || (pg_catalog.min(audit_row.request_id::text) = '00000000-0000-4000-8000-000000032497')::text
    from app.audit_events as audit_row where audit_row.resource_id = %L$q$,
    pg_temp.tid(11), pg_temp.last_ex())),
  '1:autonomous_sourcing.exclusion_added:member:true:true',
  'one audit row, by the Member, keyed by the request');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || pg_catalog.min(record_row.status) || ':' || pg_catalog.min(record_row.resource_type)
    || ':' || (pg_catalog.min(record_row.expires_at) > pg_catalog.now())::text
    || ':' || (pg_catalog.min(record_row.resource_id::text) = %L)::text
    from app.idempotency_records as record_row
    where record_row.scope = 'autonomous_sourcing.exclusions:' || %L
    and record_row.idempotency_key = '00000000-0000-4000-8000-000000032497'$q$,
    pg_temp.last_ex(), pg_temp.tid(700))),
  '1:completed:autonomous_sourcing_exclusion:true:true',
  'one completed idempotency record for the exclusion');

-- A retry and a request that reuses the key.
insert into held values ('audit7', pg_temp.aud(7)::text), ('idem7', pg_temp.idem(7)::text);
select is(pg_temp.add(7, pg_temp.tgt(7, 1), null, null, 'No poaching agreement',
    '00000000-0000-4000-8000-000000032497'), 'replayed:0:1:0:true',
  'a retry with the same key and request replays the first answer');
select is(pg_temp.last_ex(), pg_temp.exid(7, 'Oak Pay'), 'and names the same exclusion');
select is(pg_temp.add(7, pg_temp.tgt(7, 2), null, null, 'No poaching agreement',
    '00000000-0000-4000-8000-000000032497'), 'idempotency_conflict:-:-:-:false',
  'the same key for another request is refused');
select is(pg_temp.aud(7)::text || ':' || pg_temp.idem(7)::text,
  (select value from held where label = 'audit7') || ':'
  || (select value from held where label = 'idem7'),
  'neither wrote an audit row or an idempotency record');

-- The worker holds the cycle's search stage, with the second company's search planned.
select is(pg_temp.sclaim(pg_temp.cyc(7)), 'claimed:1',
  'the worker claims the search stage and is handed the one planned search');
insert into held values ('cycle7', pg_temp.cstate(pg_temp.cyc(7))),
  ('s3', pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 3)))),
  ('s4', pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 4)))),
  ('s5', pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 5)))),
  ('s6', pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 6))));
select is(pg_temp.add(7, pg_temp.tgt(7, 2)), 'excluded:0:1:1:false',
  'the Member excludes the company whose search is planned and reports the search it settled');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 2))),
  'not_sent:company_excluded:0:1', 'the planned search is settled as not sent for the exclusion, at no cost');
select is(pg_temp.pstate(pg_temp.cyc(7), pg_temp.tgt(7, 2)), 'ready:true',
  'its ready persona is not touched');
select is(pg_temp.audit_keys(pg_temp.last_ex(), 'after_json'),
  'cancelledSearchIds,exclusionId,kind,matchedTargetIds,notReachedPersonaIds,roleId,targetCompanyId',
  'the audit row has the same keys');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json -> 'cancelledSearchIds')::text
    from app.audit_events as audit_row where audit_row.resource_id = %L$q$, pg_temp.last_ex())),
  '["' || pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 2))::text || '"]',
  'and names the search it settled');
select is(pg_temp.sc(pg_temp.cyc(7), pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 2))),
  'already_settled', 'the worker''s claim of that search finds it settled');
select is(pg_temp.mk(pg_temp.cyc(7), pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 2))),
  'already_settled', 'the worker cannot mark it dispatched either');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 2))),
  'not_sent:company_excluded:0:1', 'so the search is never paid for');

-- Paid work is left alone, however the exclusion reaches the company.
select is(pg_temp.add(7, pg_temp.tgt(7, 3)), 'excluded:0:1:0:false',
  'excluding the company whose search was dispatched settles nothing');
select is(pg_temp.add(7, null, 'Reed'), 'excluded:0:1:0:false',
  'a typed name that covers the company with a persisted search settles nothing');
select is(pg_temp.add(7, null, 'Slate Pay'), 'excluded:0:1:0:false',
  'nor does one that covers the company with a failed search');
select is(pg_temp.add(7, null, 'Tern'), 'excluded:0:1:0:false',
  'nor one that covers the company with an ambiguous search');
select is(array[pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 3))),
    pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 4))),
    pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 5))),
    pg_temp.sstate(pg_temp.srch(pg_temp.cyc(7), pg_temp.tgt(7, 6)))],
  array[(select value from held where label = 's3'), (select value from held where label = 's4'),
    (select value from held where label = 's5'), (select value from held where label = 's6')],
  'the dispatched, persisted, failed and ambiguous searches are as they were, lock versions included');
select is(pg_temp.cstate(pg_temp.cyc(7)), (select value from held where label = 'cycle7'),
  'the cycle''s cost and search count are unchanged');

-- The refusals.
select is(pg_temp.add(7, null, 'Zed Co', null, null, null, 12), 'actor_forbidden:-:-:-:false',
  'a revoked Member is refused');
select is(pg_temp.add(7, null, 'Zed Co', null, null, null, 11, 3), 'actor_forbidden:-:-:-:false',
  'a Member signed in as another login is refused');
select is(pg_temp.add(7, pg_temp.tgt(7, 5), 'Zed Co'), 'invalid_request:-:-:-:false',
  'a row and a name together are refused');
select is(pg_temp.add(7, null, null), 'invalid_request:-:-:-:false', 'neither a row nor a name is refused');
select is(pg_temp.add(7, null, '   '), 'invalid_request:-:-:-:false', 'a blank name is refused');
select is(pg_temp.add(7, null, pg_catalog.repeat('z', 301)), 'invalid_request:-:-:-:false',
  'a name over 300 characters is refused');
select is(pg_temp.add(7, null, 'Zed Co', 'WWW.zed.example.test'), 'invalid_request:-:-:-:false',
  'a website that is not already a bare host is refused');
select is(pg_temp.add(7, pg_temp.tgt(7, 5), null, 'zed.example.test'), 'invalid_request:-:-:-:false',
  'a website with a listed row is refused');
select is(pg_temp.add(7, null, 'Zed Co', null, pg_catalog.repeat('n', 501)),
  'invalid_request:-:-:-:false', 'a reason over 500 characters is refused');
select is(pg_temp.add(7, pg_temp.tgt(9, 1)), 'not_found:-:-:-:false',
  'another Role''s company is not found');
select is(pg_temp.add(7, null, '!!'), 'name_invalid:-:-:-:false',
  'a name with no letter or digit and no website is refused');
select is(pg_temp.add(7, null, '!!', 'zed.example.test'), 'excluded:0:0:0:false',
  'but is accepted with a website to go by');
select is(pg_temp.add(7, null, 'oak  PAY.'), 'already_excluded:0:0:0:false',
  'the same name written another way is already excluded');
select is(pg_temp.add(7, null, 'Other Name', 'zed.example.test'), 'already_excluded:0:0:0:false',
  'so is the same website under another name');
select is(pg_temp.add(7, pg_temp.tgt(7, 1)), 'already_excluded:0:0:0:false',
  'a listed company that an exclusion covers is already excluded');
select is(pg_temp.add(7, pg_temp.tgt(7, 5)), 'already_excluded:0:0:0:false',
  'also when the exclusion that covers it has another name');
set local role provena_web;
select is((select door.outcome from private.add_autonomous_sourcing_exclusion(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(700), null, 'Zed Co', null, null, null,
    pg_catalog.gen_random_uuid()) as door), 'invalid_request', 'a request with no key is refused');
select is((select door.outcome from private.add_autonomous_sourcing_exclusion(
    pg_temp.tid(11), pg_temp.au(1), pg_catalog.gen_random_uuid(), null, 'Zed Co', null, null,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as door), 'role_not_found',
  'a Role that does not exist is not found');
reset role;
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions
  (role_id, kind, origin, display_name, name_key, created_by_member_id)
  values (%L, 'member_added', 'member', 'Oak Pay', 'oak pay', %L)$q$,
  pg_temp.tid(700), pg_temp.tid(11))), 'autonomous_sourcing_exclusions_active_name_key',
  'two Members excluding the same name at once reach the unique key, which the door reads as already excluded');
select is(pg_temp.flags(7), (select value from held where label = 'flags7'),
  'no exclusion marked a company removed or changed its pin');
select is(pg_temp.xs(7),
  '!!:member_added,Oak Pay:member_added,Pine Bank:member_added,Quill Cards:member_added,'
  || 'Reed:member_added,Slate Pay:member_added,Tern:member_added',
  'the Role''s active exclusions are the seven the Member made');

-- Stopping to exclude.
select is(pg_temp.lift(7, pg_temp.exid(7, 'Reed'), 0, '00000000-0000-4000-8000-000000032496'),
  'lifted:1:false', 'a Member stops excluding a company');
select is(pg_temp.xs(7),
  '!!:member_added,Oak Pay:member_added,Pine Bank:member_added,Quill Cards:member_added,'
  || 'Slate Pay:member_added,Tern:member_added',
  'it is no longer an active exclusion');
select is(pg_temp.q(pg_catalog.format($q$select (exclusion_row.lifted_at is not null)::text || ':'
    || (exclusion_row.lifted_by_member_id = %L)::text || ':' || exclusion_row.lock_version::text
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = %L and exclusion_row.display_name = 'Reed'$q$,
    pg_temp.tid(11), pg_temp.tid(700))), 'true:true:1',
  'the row stays, with the time and the Member who lifted it');
select is(pg_temp.aud(7, 'autonomous_sourcing.exclusion_lifted'), 1, 'the lift wrote one audit row');
select is(pg_temp.q(pg_catalog.format($q$select
    (select pg_catalog.string_agg(key_name, ',' order by key_name)
      from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_name) || '|'
    || (select pg_catalog.string_agg(key_name, ',' order by key_name)
      from pg_catalog.jsonb_object_keys(audit_row.before_json) as key_name)
    from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.exclusion_lifted'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(700))),
  'exclusionId,kind,lifted,lockVersion,roleId|lifted,lockVersion',
  'the lift''s audit row holds identifiers, the kind and the flag only');
select is(pg_temp.lift(7, pg_temp.exid(7, 'Pine Bank'), 0, '00000000-0000-4000-8000-000000032496'),
  'idempotency_conflict:0:false', 'the lift''s key reused for another exclusion is refused');
select is(pg_temp.lift(7, pg_temp.exid_any(7, 'Reed'),
  0, '00000000-0000-4000-8000-000000032496'), 'replayed:1:true',
  'a retry of the lift replays the first answer');
select is(pg_temp.lift(7, pg_temp.exid_any(7, 'Reed'),
  0), 'unchanged:1:false', 'a stale page that lifts it again finds it unchanged');
select is(pg_temp.lift(7, pg_temp.exid(7, 'Pine Bank'), 5), 'state_conflict:0:false',
  'a stale page that lifts an exclusion that has changed is told the list changed');
select is(pg_temp.aud(7, 'autonomous_sourcing.exclusion_lifted'), 1,
  'none of these wrote another audit row');
select is(pg_temp.lift(1, pg_temp.client_ex(1),
  1), 'exclusion_locked:1:false', 'the client company''s own exclusion cannot be lifted');
select is(pg_temp.lift(1, pg_temp.client_ex(1),
  0), 'exclusion_locked:1:false', 'not even from a stale page');
select is(pg_temp.lift(7, pg_temp.client_ex(1), 0), 'not_found:-:false',
  'another Role''s exclusion is not found');
select is(pg_temp.lift(7, pg_catalog.gen_random_uuid(), 0), 'not_found:-:false',
  'an exclusion that does not exist is not found');
select is(pg_temp.lift(7, pg_temp.exid(7, 'Pine Bank'), 0, null, 12), 'actor_forbidden:-:false',
  'a revoked Member is refused');
select is(pg_temp.lift(7, pg_temp.exid(7, 'Pine Bank'), -1), 'invalid_request:-:false',
  'a negative lock version is refused');
set local role provena_web;
select is((select door.outcome from private.lift_autonomous_sourcing_exclusion(
    pg_temp.tid(11), pg_temp.au(1), pg_catalog.gen_random_uuid(), pg_temp.exid(7, 'Pine Bank'),
    0, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as door), 'role_not_found',
  'a Role that does not exist is not found');
reset role;
select is(pg_temp.add(7, null, 'Reed'), 'excluded:0:1:0:false',
  'a name that was lifted can be excluded again, as a new exclusion');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = %L and exclusion_row.display_name = 'Reed'$q$, pg_temp.tid(700))),
  '2', 'and the lifted one is kept as history');
select is(pg_temp.flags(7), (select value from held where label = 'flags7'),
  'no door of this suite changed a company''s removal flag, who removed it or its pin');

-- ---------------------------------------------------------------------------
-- A Member's exclusion with the client's name does not block switching on, and the
-- screen's read.
-- ---------------------------------------------------------------------------

-- Role 2: the Company is "The Quark Group, Inc.", whose key is "quark".
select is(pg_temp.add(2, null, 'Quark'), 'excluded:0:0:0:false',
  'a Member excludes the client''s own name before the engine was ever switched on');
select is(pg_temp.sw(2, true, 0), 'enabled:true:1:false', 'the engine still switches on');
select is(pg_temp.xs(2), 'The Quark Group, Inc.:client_self,Quark:member_added',
  'the Role has both: the client''s own and the Member''s');
select is(pg_temp.cl(2), 'client_self:system:The Quark Group, Inc.:quark:-:0:false',
  'the client exclusion drops the leading word and the legal words from its key');
select is(pg_temp.add(2, null, 'quark'), 'already_excluded:0:0:0:false',
  'excluding the client''s name again is already excluded');

create temporary table xres (outcome text, exclusions jsonb, matches jsonb, truncated boolean)
  on commit drop;
grant all on xres to public;
create function pg_temp.xl(p_role integer, p_member integer default 11, p_auth integer default null)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_exclusions(pg_temp.tid(p_member),
    pg_temp.au(coalesce(p_auth, p_member - 10)), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  delete from xres;
  insert into xres values (r.outcome, r.exclusions_json, r.matches_json, r.truncated);
  return r.outcome;
end
$function$;
-- What the read gave, as the screen would draw it.
-- In the read's own order, or, when the order of two exclusions made in one transaction
-- would be a tie, with the client's own first and the rest by name.
create function pg_temp.xl_names(p_sorted boolean default false) returns text language sql
as $function$
  select coalesce(pg_catalog.string_agg(entry.value ->> 'displayName' || ':' || (entry.value ->> 'kind')
    || ':' || (entry.value ->> 'liftable') || ':' || (entry.value ->> 'matchedCount') || ':'
    || coalesce(entry.value ->> 'createdByName', '-'), ',' order by
      case when p_sorted then (entry.value ->> 'kind' = 'client_self')::text else '' end desc,
      case when p_sorted then (entry.value ->> 'displayName') collate "C" else '' end,
      entry.position), '-')
  from xres, pg_catalog.jsonb_array_elements(xres.exclusions) with ordinality as entry(value, position)
$function$;
create function pg_temp.xl_matches() returns text language sql as $function$
  select pg_temp.q($q$select coalesce(pg_catalog.string_agg(target_row.name || '>'
      || exclusion_row.display_name, ',' order by target_row.name), '-')
    from pg_temp.xres as result_row,
      pg_catalog.jsonb_array_elements(result_row.matches) as match_row(value)
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = (match_row.value ->> 'targetCompanyId')::uuid
    join app.autonomous_sourcing_exclusions as exclusion_row
      on exclusion_row.id = (match_row.value ->> 'exclusionId')::uuid$q$)
$function$;
grant execute on function pg_temp.xl(integer, integer, integer), pg_temp.xl_names(boolean),
  pg_temp.xl_matches() to public;

select is(pg_temp.xl(2), 'loaded', 'the Member reads the Role''s exclusions');
select is(pg_temp.xl_names(),
  'The Quark Group, Inc.:client_self:false:0:-,Quark:member_added:true:0:Active Member',
  'the client''s own comes first and cannot be lifted; the Member''s can, and names who added it');
select is((select pg_catalog.string_agg(key_name, ',' order by key_name)
  from xres, pg_catalog.jsonb_array_elements(xres.exclusions) with ordinality as entry(value, position),
    pg_catalog.jsonb_object_keys(entry.value) as key_name where entry.position = 2),
  'createdAt,createdByName,displayName,domain,exclusionId,kind,liftable,lockVersion,matchedCount,note,origin',
  'an exclusion has exactly these keys');
select is((select xres.truncated from xres), false, 'a short list is not truncated');
select is(pg_temp.xl_matches(), '-', 'a Role with no listed company matches none');
select is(pg_temp.xl(7), 'loaded', 'the read of a Role with a cycle');
select is(pg_temp.xl_names(true),
  '!!:member_added:true:0:Active Member,Oak Pay:member_added:true:1:Active Member,'
  || 'Pine Bank:member_added:true:1:Active Member,Quill Cards:member_added:true:1:Active Member,'
  || 'Reed:member_added:true:1:Active Member,Slate Pay:member_added:true:1:Active Member,'
  || 'Tern:member_added:true:1:Active Member',
  'it lists only active exclusions, each with how many listed companies it covers');
select is(pg_temp.xl_matches(),
  'Oak Pay>Oak Pay,Pine Bank>Pine Bank,Quill Cards>Quill Cards,Reed Data>Reed,'
  || 'Slate Pay>Slate Pay,Tern Bank>Tern',
  'and names the exclusion that covers each listed company, and none for the others');
select is((select pg_catalog.string_agg(key_name, ',' order by key_name)
  from xres, pg_catalog.jsonb_array_elements(xres.matches) with ordinality as entry(value, position),
    pg_catalog.jsonb_object_keys(entry.value) as key_name where entry.position = 1),
  'exclusionId,targetCompanyId', 'a match has exactly these keys');
select is(pg_temp.xl(7, 12), 'actor_forbidden', 'a revoked Member is refused the read');
select is(pg_temp.xl(7, 11, 3), 'actor_forbidden', 'so is a Member signed in as another login');
set local role provena_web;
select is((select door.outcome from private.load_autonomous_sourcing_exclusions(
    pg_temp.tid(11), pg_temp.au(1), pg_catalog.gen_random_uuid()) as door), 'role_not_found',
  'a Role that does not exist is not found');
reset role;

-- The persona stage plans the first four companies of the shared order that no
-- exclusion covers.
select pg_temp.queue_targets(4);
select is(pg_temp.pclaim(pg_temp.cyc(4)), 'claimed', 'the persona stage claims the Role 4 cycle');
select is(pg_temp.plan(pg_temp.cyc(4)), 'Dune Data,Eagle Pay,Falcon Bank,Gull Cards',
  'it plans the companies no exclusion covers');
select ok(pg_temp.ord(4) like pg_temp.plan(pg_temp.cyc(4)) || ',%',
  'in the order the screen shows them, which then lists the excluded ones');
select is(pg_temp.ord(9), 'Vale Pay,Yew Cards,Zinc Data,Wren Bank',
  'a company an exclusion covers is listed last');

-- ---------------------------------------------------------------------------
-- Review: an undecided candidate of an excluded company leaves the queue.
-- ---------------------------------------------------------------------------

create function pg_temp.mk_cycle(p_role integer) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  opened uuid;
  target_id uuid;
  version_id uuid := pg_catalog.gen_random_uuid();
begin
  opened := pg_temp.request_cycle(p_role);
  perform pg_temp.cclaim(opened);
  perform pg_temp.queue_targets(p_role);
  target_id := pg_temp.tgt(p_role, 1);
  set local role provena_migrator;
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select version_id, brain_row.role_id, target_id, 1, 'human_edit', 1, pg_temp.pj(target_id),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  insert into app.autonomous_sourcing_searches (role_id, cycle_id, target_company_id,
    persona_version_id)
  values (pg_temp.tid(p_role * 100), opened, target_id, version_id);
  update app.autonomous_sourcing_cycles set personas_planned_at = pg_catalog.now(),
    searches_planned_at = pg_catalog.now(), status = 'searching'
  where id = opened;
  execute pg_catalog.format('set local role %I', caller);
  return opened;
end
$function$;
-- A person with a profile snapshot, a result a search of the target found, and, unless
-- the result waits to be judged, the judgement that queued it.
create function pg_temp.judged(p_role integer, p_label text, p_target uuid,
  p_verdict text default 'strong', p_status text default null) returns uuid
language plpgsql as $function$
declare
  caller text := current_user;
  cycle_ref uuid := pg_temp.cyc(p_role);
  person_ref uuid := pg_catalog.gen_random_uuid();
  snapshot_ref uuid := pg_catalog.gen_random_uuid();
  result_ref uuid := pg_catalog.gen_random_uuid();
  batch_ref uuid := pg_catalog.gen_random_uuid();
  readings jsonb;
  search_ref uuid := pg_temp.srch(cycle_ref, p_target);
begin
  readings := case p_verdict
    when 'strong' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Managed a team of eight engineers.'))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
  end;
  set local role provena_migrator;
  insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || p_label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum,
    observed_at)
  values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || p_label, null, 'Engineer',
    'Aurora Pay',
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status)
  values (result_ref, pg_temp.tid(p_role * 100), person_ref, snapshot_ref, cycle_ref,
    search_ref, p_target, 'awaiting_judgement');
  if p_status is distinct from 'awaiting_judgement' then
    insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
      status, result_ids, attempt_count, settled_at)
    select batch_ref, pg_temp.tid(p_role * 100), cycle_ref,
      coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1, 'persisted',
      array[result_ref], 1, pg_catalog.now()
    from app.autonomous_sourcing_judgement_batches as batch_row
    where batch_row.cycle_id = cycle_ref;
    insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
      created_at)
    select pg_temp.tid(p_role * 100), result_ref, cycle_ref, batch_ref, 1, 'judged', p_verdict,
      p_verdict, readings, '[]'::jsonb,
      'The profile fits the role as the Role Brain describes it.',
      (select prompt_row.id from app.ai_prompt_versions as prompt_row
        where prompt_row.capability = 'autonomous_sourcing_judgement'),
      brain_row.latest_approved_version_id, snapshot_ref, 1, pg_catalog.now()
    from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
    update app.autonomous_sourcing_results as result_update
    set status = coalesce(p_status, 'queued') where result_update.id = result_ref;
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return result_ref;
end
$function$;
grant execute on function pg_temp.mk_cycle(integer),
  pg_temp.judged(integer, text, uuid, text, text) to public;

create temporary table qres (outcome text, summary jsonb, cards jsonb, decided jsonb)
  on commit drop;
create temporary table pres (outcome text) on commit drop;
grant all on qres, pres to public;
create function pg_temp.qload(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_review_queue(pg_temp.tid(11),
    pg_temp.au(1), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  delete from qres;
  insert into qres values (r.outcome, r.summary_json, r.cards_json, r.decided_json);
  return r.outcome;
end
$function$;
-- The queue as the Member reads it: waiting, strong, maybe, then the result ids of the
-- cards, and what the decided list says about approving again.
create function pg_temp.qshape() returns text language sql as $function$
  select (qres.summary ->> 'waitingCount') || ':' || (qres.summary ->> 'strongCount') || ':'
    || (qres.summary ->> 'maybeCount') || ':' || pg_catalog.jsonb_array_length(qres.cards)::text
    from qres
$function$;
create function pg_temp.qcards() returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(card.entry ->> 'resultId', ',' order by card.position), '')
  from qres, pg_catalog.jsonb_array_elements(qres.cards) with ordinality as card(entry, position)
$function$;
create function pg_temp.can_approve(p_result uuid) returns text language sql as $function$
  select coalesce((select (entry.value ->> 'canApprove')
    from qres, pg_catalog.jsonb_array_elements(qres.decided) as entry(value)
    where (entry.value ->> 'resultId')::uuid = p_result), '-')
$function$;
create function pg_temp.approve(p_role integer, p_result uuid, p_expected uuid default null)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.approve_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.au(1),
    pg_temp.tid(p_role * 100), p_result, p_expected, '{}', null, 4200,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  if r.decision_id is not null then
    insert into held values ('decision', r.decision_id::text) on conflict (label)
      do update set value = excluded.value;
  end if;
  return r.outcome;
end
$function$;
create function pg_temp.reject(p_role integer, p_result uuid) returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.reject_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.au(1),
    pg_temp.tid(p_role * 100), p_result, array['wrong_level'], null, 4200,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  if r.decision_id is not null then
    insert into held values ('decision', r.decision_id::text) on conflict (label)
      do update set value = excluded.value;
  end if;
  return r.outcome;
end
$function$;
create function pg_temp.pload(p_role integer, p_result uuid) returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_result_profile(pg_temp.tid(11),
    pg_temp.au(1), pg_temp.tid(p_role * 100), p_result);
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome;
end
$function$;
create function pg_temp.shown(p_role integer, p_result uuid) returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.record_autonomous_sourcing_result_shown(pg_temp.tid(11),
    pg_temp.au(1), pg_temp.tid(p_role * 100), p_result);
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome;
end
$function$;
create function pg_temp.candidacies(p_role integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.candidacies as candidacy_row where candidacy_row.role_id = %L$q$,
    pg_temp.tid(p_role * 100)))::integer
$function$;
create function pg_temp.rstatus(p_result uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result_row.status
    from app.autonomous_sourcing_results as result_row where result_row.id = %L$q$, p_result))
$function$;
-- What the judgement plan would batch for the cycle, by result.
create function pg_temp.jplan(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      planned.result_id::text, ',' order by planned.result_id)
    from private.plan_autonomous_sourcing_judgement_batches(%L, 32000, 8) as planned$q$,
    pg_temp.cyc(p_role))), '-')
$function$;
grant execute on function pg_temp.qload(integer), pg_temp.qshape(), pg_temp.qcards(),
  pg_temp.can_approve(uuid), pg_temp.approve(integer, uuid, uuid),
  pg_temp.reject(integer, uuid), pg_temp.pload(integer, uuid), pg_temp.shown(integer, uuid),
  pg_temp.candidacies(integer), pg_temp.rstatus(uuid), pg_temp.jplan(integer) to public;

-- Role 8: Aurora Pay has a search the cycle has planned and three judged candidates, one of
-- them rejected; Umber Bank has a search that has been run.
select pg_temp.mk_cycle(8);
insert into held values ('persona_umber', pg_temp.seed_persona(pg_temp.tgt(8, 2))::text);
select pg_temp.seed_search(pg_temp.cyc(8), pg_temp.tgt(8, 2),
  (select value::uuid from held where label = 'persona_umber'), 'persisted');
insert into held values
  ('r1', pg_temp.judged(8, 'one', pg_temp.tgt(8, 1), 'strong')::text),
  ('r2', pg_temp.judged(8, 'two', pg_temp.tgt(8, 1), 'maybe')::text),
  ('r3', pg_temp.judged(8, 'three', pg_temp.tgt(8, 1), 'strong')::text),
  ('r4', pg_temp.judged(8, 'four', pg_temp.tgt(8, 2), 'strong')::text);
select is(pg_temp.reject(8, (select value::uuid from held where label = 'r3')), 'rejected',
  'a Member rejects one candidate of the first company');
insert into held values ('rejection3', (select value from held where label = 'decision'));
select is(pg_temp.qload(8), 'loaded', 'the Member opens the Review queue');
select is(pg_temp.qshape(), '3:2:1:3', 'three candidates wait: two strong and one maybe');
select is(pg_temp.can_approve((select value::uuid from held where label = 'r3')), 'true',
  'the rejected candidate can be approved from the decided list');
select is(pg_temp.jplan(8), '-', 'no result of the Role waits to be judged');

-- Two results wait to be judged: one of each company.
insert into held values
  ('wa', pg_temp.judged(8, 'waits aurora', pg_temp.tgt(8, 1), 'strong', 'awaiting_judgement')::text),
  ('wu', pg_temp.judged(8, 'waits umber', pg_temp.tgt(8, 2), 'strong', 'awaiting_judgement')::text);
select is(pg_temp.jplan(8),
  (select pg_catalog.string_agg(value, ',' order by value::uuid)
   from held where label in ('wa', 'wu')),
  'the judgement plan batches both while neither company is excluded');

select is(pg_temp.add(8, null, 'Aurora Pay'), 'excluded:0:1:1:false',
  'the Member excludes the first company, which settles its planned search');
select is(pg_temp.qload(8), 'loaded', 'the queue is read again');
select is(pg_temp.qshape(), '1:1:0:1', 'only the second company''s candidate is left waiting');
select is(pg_temp.qcards(), (select value from held where label = 'r4'),
  'and the card that is left is that one');
select is((select pg_catalog.string_agg(key_name, ',' order by key_name)
  from qres, pg_catalog.jsonb_object_keys(qres.summary) as key_name),
  'inPipelineCount,maybeCount,strongCount,suppressedCount,truncated,waitingCount',
  'the summary has the keys it always had');
select is(pg_temp.can_approve((select value::uuid from held where label = 'r3')), 'false',
  'a rejected candidate of an excluded company can no longer be approved');
select is(pg_temp.approve(8, (select value::uuid from held where label = 'r1')), 'not_reviewable',
  'approving an undecided candidate of the excluded company is refused');
select is(pg_temp.approve(8, (select value::uuid from held where label = 'r3'),
    (select value::uuid from held where label = 'rejection3')), 'not_reviewable',
  'so is approving the rejected one again');
select is(pg_temp.candidacies(8), 0, 'neither opened a candidacy');
select is(pg_temp.pload(8, (select value::uuid from held where label = 'r1')), 'not_found',
  'the profile of an undecided candidate of the excluded company is not read');
select is(pg_temp.pload(8, (select value::uuid from held where label = 'r3')), 'loaded',
  'the profile of a decided one still is');
select is(pg_temp.shown(8, (select value::uuid from held where label = 'r1')), 'not_reviewable',
  'it is not recorded as shown');
select is(pg_temp.rstatus((select value::uuid from held where label = 'r1')), 'queued',
  'the result itself is untouched');
select is(pg_temp.jplan(8), (select value from held where label = 'wu'),
  'the judgement plan leaves out the excluded company''s result and batches the other');
select is(pg_temp.rstatus((select value::uuid from held where label = 'wa')), 'awaiting_judgement',
  'the result left out stays awaiting judgement');
select is(pg_temp.reject(8, (select value::uuid from held where label = 'r1')), 'rejected',
  'rejecting a candidate of the excluded company still records the Member''s answer');

-- Stopping to exclude brings the candidates back.
select is(pg_temp.lift(8, pg_temp.exid(8, 'Aurora Pay'), 0), 'lifted:1:false',
  'the Member stops excluding the company');
select is(pg_temp.qload(8), 'loaded', 'the queue is read once more');
select is(pg_temp.qshape(), '2:1:1:2', 'its undecided candidate is waiting again');
select is(pg_temp.can_approve((select value::uuid from held where label = 'r3')), 'true',
  'the rejected candidate can be approved again');
select is(pg_temp.jplan(8),
  (select pg_catalog.string_agg(value, ',' order by value::uuid)
   from held where label in ('wa', 'wu')),
  'and the judgement plan batches both results again');
select is(pg_temp.approve(8, (select value::uuid from held where label = 'r2')), 'approved',
  'the candidate can be approved');
select is(pg_temp.candidacies(8), 1, 'and opens one candidacy');

-- ---------------------------------------------------------------------------
-- One direction, kept apart from Remove, and the runtimes that may not call.
-- ---------------------------------------------------------------------------

-- Role 10: a longer name does not cover a shorter company.
select is(pg_temp.add(10, null, 'Aspen Pay Labs'), 'excluded:0:0:0:false',
  'a Member excludes a name that is longer than a company the Role Brain lists');
select is(pg_temp.cclaim(pg_temp.request_cycle(10)), 'claimed:Aspen Pay,Birch Bank',
  'the shorter company is still looked up');
select is(pg_temp.add(10, null, 'Aspen'), 'excluded:0:1:0:false',
  'while a shorter name covers the longer one');

-- Role 4: Remove and Exclude are two rules. A company can be both, and restoring it
-- from a removal leaves the exclusion in force.
create function pg_temp.remove_company(p_role integer, p_target uuid) returns text
language plpgsql as $function$
declare
  caller text := current_user;
  result record;
  current_lock bigint := pg_temp.q(pg_catalog.format(
    'select lock_version::text from app.autonomous_sourcing_target_companies where id = %L',
    p_target))::bigint;
begin
  set local role provena_web;
  select * into result from private.remove_autonomous_sourcing_target(pg_temp.tid(11),
    pg_temp.au(1), pg_temp.tid(p_role * 100), p_target, current_lock,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.restore_company(p_role integer, p_target uuid) returns text
language plpgsql as $function$
declare
  caller text := current_user;
  result record;
  current_lock bigint := pg_temp.q(pg_catalog.format(
    'select lock_version::text from app.autonomous_sourcing_target_companies where id = %L',
    p_target))::bigint;
begin
  set local role provena_web;
  select * into result from private.restore_autonomous_sourcing_target(pg_temp.tid(11),
    pg_temp.au(1), pg_temp.tid(p_role * 100), p_target, current_lock,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
grant execute on function pg_temp.remove_company(integer, uuid),
  pg_temp.restore_company(integer, uuid) to public;
select is(pg_temp.remove_company(4, pg_temp.tgt(4, 1)), 'removed',
  'a Member removes a company an exclusion covers');
select is(pg_temp.flags(4) like '%Acme Labs:true:true:%', true,
  'the removal is recorded on the company');
select is(pg_temp.restore_company(4, pg_temp.tgt(4, 1)), 'restored', 'and restores it');
select is(pg_temp.flags(4) like '%Acme Labs:false:false:-:false%', true,
  'the company is no longer removed');
select is(pg_temp.xl(4), 'loaded', 'the Member reads Role 4''s exclusions');
select ok(pg_temp.xl_matches() like '%Acme Labs>Acme%',
  'the exclusion still covers the restored company');
select ok(pg_temp.ord(4) like '%,Acme Labs,%', 'which is still listed among the excluded');
select is(pg_temp.ord(4),
  'Dune Data,Eagle Pay,Falcon Bank,Gull Cards,Acme Labs,Cobalt Cards (see cobalt.example.test)',
  'and last');

-- Only the web build calls the doors.
set local role provena_worker;
select throws_ok(pg_catalog.format($q$select * from private.add_autonomous_sourcing_exclusion(
    %L, %L, %L, null, 'Zed Co', null, null, %L, %L)$q$, pg_temp.tid(11), pg_temp.au(1),
    pg_temp.tid(700), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()),
  '42501', null, 'the worker cannot add an exclusion');
select throws_ok(pg_catalog.format($q$select * from private.lift_autonomous_sourcing_exclusion(
    %L, %L, %L, %L, 0, %L, %L)$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(700),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()),
  '42501', null, 'the worker cannot lift one');
select throws_ok(pg_catalog.format($q$select * from private.load_autonomous_sourcing_exclusions(
    %L, %L, %L)$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(700)),
  '42501', null, 'the worker cannot read them');
select throws_ok($q$select * from app.autonomous_sourcing_exclusions$q$, '42501', null,
  'the worker cannot read the table');
set local role provena_web;
select throws_ok($q$select * from app.autonomous_sourcing_exclusions$q$, '42501', null,
  'the web runtime cannot read the table');
select throws_ok(pg_catalog.format($q$select private.autonomous_sourcing_target_is_excluded(%L, %L)$q$,
    pg_temp.tid(700), pg_temp.tgt(7, 1)), '42501', null,
  'the web runtime cannot call a helper');
reset role;

select * from finish();
rollback;
