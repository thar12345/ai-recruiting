-- PRO-640. A Member pins, unpins, removes and restores a target company. The
-- doors compare and set the row's lock version, replay a finished request and write
-- one audit row of identifiers and flags. The order puts pins first by when they
-- were pinned and removed companies last, and the planner follows it. A removed
-- company is never looked up, planned or searched, the cycle claim never clears
-- its removal, and removing it settles only a search that has not been sent.
begin;
select plan(113);

create temporary table edit_doors (signature text primary key, runtime_role text) on commit drop;
insert into edit_doors (signature, runtime_role) values
  ('private.set_autonomous_sourcing_target_pin(uuid, uuid, uuid, uuid, boolean, bigint, uuid, uuid)', 'provena_web'),
  ('private.remove_autonomous_sourcing_target(uuid, uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.restore_autonomous_sourcing_target(uuid, uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.edit_autonomous_sourcing_target(text, uuid, uuid, uuid, uuid, boolean, bigint, uuid, uuid)', null),
  ('private.autonomous_sourcing_target_order(uuid)', null),
  ('private.claim_autonomous_sourcing_cycle(uuid)', 'provena_worker'),
  ('private.not_send_autonomous_sourcing_search(uuid, text)', null);
grant select on edit_doors to public;

-- Objects, ledger and grants.
select has_function('private', 'set_autonomous_sourcing_target_pin',
  array['uuid', 'uuid', 'uuid', 'uuid', 'boolean', 'bigint', 'uuid', 'uuid'],
  'the pin door exists');
select has_function('private', 'remove_autonomous_sourcing_target',
  array['uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'uuid'], 'the remove door exists');
select has_function('private', 'restore_autonomous_sourcing_target',
  array['uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'uuid'], 'the restore door exists');
select has_function('private', 'edit_autonomous_sourcing_target',
  array['text', 'uuid', 'uuid', 'uuid', 'uuid', 'boolean', 'bigint', 'uuid', 'uuid'],
  'the shared edit helper exists');
select is((select pg_catalog.count(*)::integer
  from edit_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the three edit doors run only as the web runtime, the helpers as no role and the claim only as the worker');
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261120180147'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor because the change is additive');
select is((select pg_catalog.string_agg(attribute.attname || ':' || pg_catalog.format_type(
      attribute.atttypid, attribute.atttypmod) || ':' || attribute.attnotnull::text,
    ',' order by attribute.attname)
  from pg_catalog.pg_attribute as attribute
  where attribute.attrelid = 'app.autonomous_sourcing_target_companies'::pg_catalog.regclass
    and attribute.attname in ('pinned_at', 'pinned_by_member_id', 'removed_at',
      'removed_by_member_id') and not attribute.attisdropped),
  'pinned_at:timestamp with time zone:false,pinned_by_member_id:uuid:false,'
  || 'removed_at:timestamp with time zone:false,removed_by_member_id:uuid:false',
  'the four new columns exist and are nullable');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_target_companies_pinned_by_fkey'),
  'FOREIGN KEY (pinned_by_member_id) REFERENCES app.members(id) ON DELETE RESTRICT',
  'the Member who pinned a company is a Member, and is never deleted under it');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_target_companies_removed_by_fkey'),
  'FOREIGN KEY (removed_by_member_id) REFERENCES app.members(id) ON DELETE RESTRICT',
  'the Member who removed a company is a Member, and is never deleted under it');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_target_companies'::pg_catalog.regclass
    and pg_catalog.char_length(constraint_row.conname) >= 63),
  0, 'no constraint name of the target company table was cut at 63 characters');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname like '%autonomous\_sourcing\_target%'
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name of the target edits was cut at 63 characters');

-- Fixtures: ids 3230xx. Auth users 01-03 (au), Members 11-13, Company 21, Company
-- Brain 41/51, policy 91, and a Role n has id 323(n*100).
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000032301'),
  ('00000000-0000-4000-8000-000000032302'),
  ('00000000-0000-4000-8000-000000032303');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000323' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000323' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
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
  (pg_temp.tid(11), pg_temp.au(1), 'edit-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'edit-revoked@example.test', 'Revoked Member', 'revoked',
   pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.au(3), 'edit-second@example.test', 'Second Member', 'active', null);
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
  (pg_temp.tid(21), 'Edit Alpha', 'edit-alpha', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'edit-fixture', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51)
where id = pg_temp.tid(41);
-- Four companies a cycle and twelve profiles a company. The search reserve is 9000
-- at twelve results.
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
values (pg_temp.tid(91), 2, 'migration', 75000000, 500000000, 12, 4);

-- A Role with an approved Role Brain and the given target companies.
create function pg_temp.mk_role(p_n integer, p_targets text[])
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Edit Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'edit-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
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
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[]) to public;

select pg_temp.mk_role(1, array['Aurora Pay', 'Borealis Bank', 'Cobalt Cards', 'Dune Data']);
select pg_temp.mk_role(2, array['Eagle Pay', 'Falcon Bank']);
select pg_temp.mk_role(3, array['Finch Pay', 'Gull Bank', 'Heron Cards', 'Ibis Data',
  'Jay Pay', 'Kestrel Bank']);
select pg_temp.mk_role(4, array['Kite Pay', 'Lark Bank']);
select pg_temp.mk_role(5, array['Mesa Pay', 'Nile Bank']);
select pg_temp.mk_role(6, array['Oak Pay', 'Pine Bank']);
select pg_temp.mk_role(7, array['Quill Pay', 'Reed Bank', 'Slate Cards']);
reset role;

-- The latest cycle of a Role, a target by rank, a search by cycle and target, and
-- the lock version of a target.
create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on cycle_tokens to public;
create temporary table stage_pending (cycle_id uuid primary key, pending jsonb not null)
  on commit drop;
grant all on stage_pending to public;
create temporary table held (label text primary key, value text not null) on commit drop;
grant all on held to public;
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select entry.claim_token from pg_temp.cycle_tokens as entry where entry.cycle_id = p_cycle
$function$;
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.cycn(p_role integer, p_number integer) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    and cycle_row.cycle_number = %s$q$, pg_temp.tid(p_role * 100), p_number))::uuid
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
create function pg_temp.lv(p_target uuid) returns bigint language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.lock_version::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.id = %L$q$, p_target))::bigint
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
    from app.autonomous_sourcing_searches as search_row where search_row.id = %L$q$, p_search))
$function$;
create function pg_temp.cstate(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.status || ':'
    || cycle_row.cost_micro_usd::text || ':' || cycle_row.searches_count::text || ':'
    || cycle_row.lock_version::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, p_cycle))
$function$;
-- The state of a target: flag, flag, who and when as booleans, lock version.
create function pg_temp.tstate(p_target uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.pinned::text || ':'
    || (target_row.pinned_at is not null)::text || ':'
    || coalesce(target_row.pinned_by_member_id::text, '-') || ':'
    || target_row.excluded::text || ':' || (target_row.removed_at is not null)::text || ':'
    || coalesce(target_row.removed_by_member_id::text, '-') || ':'
    || target_row.lock_version::text
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
    p_target))
$function$;
-- The searches of a target that were sent or settled before any removal, with their lock
-- versions.
create function pg_temp.sent(p_target uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(search_row.id::text || ':'
      || search_row.status || ':' || search_row.lock_version::text, ',' order by search_row.id)
    from app.autonomous_sourcing_searches as search_row
    where search_row.target_company_id = %L and search_row.status <> 'planned'
    and search_row.failure_reason is distinct from 'target_removed'$q$, p_target))
$function$;
-- The Role's companies in list order.
create function pg_temp.ord(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.name, ','
      order by ordered.list_position)
    from private.autonomous_sourcing_target_order(%L) as ordered
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = ordered.target_company_id$q$, pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.tok(uuid), pg_temp.cyc(integer),
  pg_temp.cycn(integer, integer), pg_temp.tgt(integer, integer),
  pg_temp.tgn(integer, text), pg_temp.lv(uuid), pg_temp.srch(uuid, uuid),
  pg_temp.sstate(uuid), pg_temp.cstate(uuid), pg_temp.tstate(uuid), pg_temp.ord(integer),
  pg_temp.sent(uuid)
  to public;

-- The doors as the web calls them, with a readable result.
create function pg_temp.ed(p_command text, p_role integer, p_target uuid, p_pinned boolean,
  p_lock bigint, p_key uuid default null, p_member integer default 11,
  p_auth integer default 1) returns text language plpgsql as $function$
declare
  result record;
  used_key uuid := coalesce(p_key, pg_catalog.gen_random_uuid());
begin
  if p_command = 'pin' then
    select * into result from private.set_autonomous_sourcing_target_pin(
      pg_temp.tid(p_member), pg_temp.au(p_auth), pg_temp.tid(p_role * 100), p_target,
      p_pinned, p_lock, used_key, pg_catalog.gen_random_uuid());
  elsif p_command = 'remove' then
    select * into result from private.remove_autonomous_sourcing_target(
      pg_temp.tid(p_member), pg_temp.au(p_auth), pg_temp.tid(p_role * 100), p_target,
      p_lock, used_key, pg_catalog.gen_random_uuid());
  else
    select * into result from private.restore_autonomous_sourcing_target(
      pg_temp.tid(p_member), pg_temp.au(p_auth), pg_temp.tid(p_role * 100), p_target,
      p_lock, used_key, pg_catalog.gen_random_uuid());
  end if;
  return result.outcome || ':' || coalesce(result.pinned::text, '-') || ':'
    || coalesce(result.removed::text, '-') || ':' || coalesce(result.lock_version::text, '-')
    || ':' || coalesce(result.cancelled_search_count::text, '-') || ':'
    || result.was_replayed::text;
end
$function$;
grant execute on function pg_temp.ed(text, integer, uuid, boolean, bigint, uuid, integer,
  integer) to public;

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
create function pg_temp.cclaim(p_cycle uuid) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
    perform 1 from private.release_autonomous_sourcing_cycle(p_cycle, claimed.claim_token);
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome || ':' || coalesce((select pg_catalog.string_agg(
      pending.value ->> 'queryText', ',' order by pending.ordinality)
    from pg_catalog.jsonb_array_elements(claimed.pending_lookups_json)
      with ordinality as pending(value, ordinality)), '-');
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
grant execute on function pg_temp.request_cycle(integer), pg_temp.cclaim(uuid),
  pg_temp.queue_targets(integer), pg_temp.end_cycle(uuid), pg_temp.pclaim(uuid),
  pg_temp.plan(uuid) to public;

-- ---------------------------------------------------------------------------
-- The checks of the target company table. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

select pg_temp.cclaim(pg_temp.request_cycle(1));
select pg_temp.queue_targets(1);

select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned = true where id = %L$q$, pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_pinned_at_check',
  'a pinned company has a pin time');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned_at = pg_catalog.now() where id = %L$q$, pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_pinned_at_check',
  'a company that is not pinned has no pin time');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned_by_member_id = %L where id = %L$q$, pg_temp.tid(11), pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_pinned_by_check',
  'only a pinned company names who pinned it');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set excluded = true where id = %L$q$, pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_removed_at_check',
  'a removed company has a removal time');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set removed_at = pg_catalog.now() where id = %L$q$, pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_removed_at_check',
  'a company that is not removed has no removal time');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set removed_by_member_id = %L where id = %L$q$, pg_temp.tid(11), pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_removed_by_check',
  'only a removed company names who removed it');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned = true, pinned_at = pg_catalog.now(), excluded = true,
    removed_at = pg_catalog.now() where id = %L$q$, pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_removed_unpinned_check',
  'a removed company is never pinned');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned = true, pinned_at = pg_catalog.now(), pinned_by_member_id = %L
  where id = %L$q$, pg_catalog.gen_random_uuid(), pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_pinned_by_fkey',
  'the Member who pinned a company must exist');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set excluded = true, removed_at = pg_catalog.now(), removed_by_member_id = %L
  where id = %L$q$, pg_catalog.gen_random_uuid(), pg_temp.tgt(1, 4))),
  'autonomous_sourcing_target_companies_removed_by_fkey',
  'the Member who removed a company must exist');
select is(array[
    pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
      set pinned = true, pinned_at = pg_catalog.now(), pinned_by_member_id = %L
      where id = %L$q$, pg_temp.tid(11), pg_temp.tgt(1, 4))),
    pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
      set excluded = true, removed_at = pg_catalog.now(), removed_by_member_id = %L
      where id = %L$q$, pg_temp.tid(11), pg_temp.tgt(1, 4)))],
  array['ok', 'ok'], 'a whole pin and a whole removal are accepted');

-- ---------------------------------------------------------------------------
-- The doors, as the Member who has the page open.
-- ---------------------------------------------------------------------------

-- Role 1: Aurora 1, Borealis 2, Cobalt 3, Dune 4, all at lock version 0.
set local role provena_web;
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 3), true, 0,
  '00000000-0000-4000-8000-000000032399'), 'pinned:true:false:1:0:false',
  'a pin is accepted at the lock version the page showed');
select is(pg_temp.tstate(pg_temp.tgt(1, 3)),
  'true:true:' || pg_temp.tid(11)::text || ':false:false:-:1',
  'the company is pinned, with the time and the Member who pinned it');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || pg_catalog.min(audit_row.action) || ':' || pg_catalog.min(audit_row.actor_kind::text)
    || ':' || (pg_catalog.min(audit_row.member_id::text) = %L)::text || ':'
    || (pg_catalog.min(audit_row.request_id::text) = '00000000-0000-4000-8000-000000032399')::text
    from app.audit_events as audit_row where audit_row.resource_id = %L
    and audit_row.resource_type = 'autonomous_sourcing_target_company'$q$,
    pg_temp.tid(11), pg_temp.tgt(1, 3))),
  '1:autonomous_sourcing.target_pinned:member:true:true',
  'the pin wrote one audit row by the Member, keyed by the request');
select is(pg_temp.q(pg_catalog.format($q$select
    (select pg_catalog.string_agg(key_name, ',' order by key_name)
     from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_name) || '|'
    || (select pg_catalog.string_agg(key_name, ',' order by key_name)
     from pg_catalog.jsonb_object_keys(audit_row.before_json) as key_name)
    from app.audit_events as audit_row where audit_row.resource_id = %L
    and audit_row.action = 'autonomous_sourcing.target_pinned'$q$, pg_temp.tgt(1, 3))),
  'cancelledSearchIds,lockVersion,pinned,removed,requeued,roleId,targetCompanyId|lockVersion,pinned,removed',
  'the audit row holds identifiers and flags only, with no company text');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.count(*) = 0)::text
    from app.audit_events as audit_row where audit_row.resource_id = %L
    and (audit_row.before_json::text || audit_row.after_json::text) ~* 'cobalt|name'$q$,
    pg_temp.tgt(1, 3))), 'true', 'the audit row names no company');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || pg_catalog.min(record_row.status) || ':' || pg_catalog.min(record_row.resource_type)
    || ':' || (pg_catalog.min(record_row.expires_at) > pg_catalog.now())::text
    from app.idempotency_records as record_row
    where record_row.scope = 'autonomous_sourcing.target_list:' || %L
    and record_row.idempotency_key = '00000000-0000-4000-8000-000000032399'$q$,
    pg_temp.tid(100))),
  '1:completed:autonomous_sourcing_target_company:true',
  'the pin stored one completed idempotency record');

select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 3), true, 0), 'unchanged:true:false:1:0:false',
  'asking for the state the company already has is unchanged, even from a stale page');
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 3), true, 0,
  '00000000-0000-4000-8000-000000032399'), 'replayed:true:false:1:0:true',
  'a retry with the same key and request replays the first answer');
select is(pg_temp.ed('remove', 1, pg_temp.tgt(1, 3), null, 0,
  '00000000-0000-4000-8000-000000032399'), 'idempotency_conflict:true:false:1:0:false',
  'the same key for another request is refused and changes nothing');
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 3), false, 0), 'state_conflict:true:false:1:0:false',
  'a stale page that wants a different state is told the list changed');
select is(pg_temp.tstate(pg_temp.tgt(1, 3)),
  'true:true:' || pg_temp.tid(11)::text || ':false:false:-:1',
  'a refused edit leaves the company as it was');

select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 1), true, 0), 'pinned:true:false:1:0:false',
  'a second company is pinned');
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 3), false, 1), 'unpinned:false:false:2:0:false',
  'an unpin is accepted at the current lock version');
select is(pg_temp.tstate(pg_temp.tgt(1, 3)), 'false:false:-:false:false:-:2',
  'an unpinned company has no pin time and no Member');
select is(pg_temp.ed('remove', 1, pg_temp.tgt(1, 1), null, 1), 'removed:false:true:2:0:false',
  'removing a pinned company is accepted');
select is(pg_temp.tstate(pg_temp.tgt(1, 1)),
  'false:false:-:true:true:' || pg_temp.tid(11)::text || ':2',
  'a removed company is no longer pinned, and records when and by whom');
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 1), true, 2), 'target_removed:false:true:2:0:false',
  'a removed company cannot be pinned');
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 1), true, 0), 'state_conflict:false:true:2:0:false',
  'a stale page that pins a removed company is told the list changed');
select is(pg_temp.ed('remove', 1, pg_temp.tgt(1, 1), null, 0), 'unchanged:false:true:2:0:false',
  'removing a removed company is unchanged');
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 1), false, 0), 'unchanged:false:true:2:0:false',
  'unpinning a company that is not pinned is unchanged');
select is(pg_temp.ed('restore', 1, pg_temp.tgt(1, 1), null, 2), 'restored:false:false:3:0:false',
  'a removed company is restored');
select is(pg_temp.tstate(pg_temp.tgt(1, 1)), 'false:false:-:false:false:-:3',
  'a restored company is not pinned again and keeps no removal');
select is(pg_temp.ed('restore', 1, pg_temp.tgt(1, 1), null, 0), 'unchanged:false:false:3:0:false',
  'restoring a company that is not removed is unchanged');
select is(pg_temp.ed('restore', 1, pg_temp.tgt(1, 2), null, 9), 'unchanged:false:false:0:0:false',
  'a restore of an untouched company is unchanged before the lock version is compared');

-- Every refusal.
select is(pg_temp.ed('pin', 1, pg_catalog.gen_random_uuid(), true, 0), 'not_found:-:-:-:-:false',
  'a company that does not exist is not found');
select is(pg_temp.ed('pin', 2, pg_temp.tgt(1, 2), true, 0), 'not_found:-:-:-:-:false',
  'a company of another Role is not found');
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 2), true, 0, null, 12, 2),
  'actor_forbidden:-:-:-:-:false', 'a revoked Member is refused');
select is(pg_temp.ed('pin', 1, pg_temp.tgt(1, 2), true, 0, null, 11, 3),
  'actor_forbidden:-:-:-:-:false', 'a Member with another Member''s auth user is refused');
select is(pg_temp.ed('remove', 1, pg_temp.tgt(1, 2), null, 0, null, 11, 3),
  'actor_forbidden:-:-:-:-:false', 'the remove door refuses a wrong pair too');
select is(pg_temp.ed('restore', 1, pg_temp.tgt(1, 2), null, 0, null, 12, 2),
  'actor_forbidden:-:-:-:-:false', 'the restore door refuses a revoked Member too');
select is((select edited.outcome from private.set_autonomous_sourcing_target_pin(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(100), pg_temp.tgt(1, 2), null, 0,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as edited),
  'invalid_request', 'a pin that says neither pin nor unpin is invalid');
select is((select edited.outcome from private.set_autonomous_sourcing_target_pin(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(100), null, true, 0,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as edited),
  'invalid_request', 'a pin without a company is invalid');
select is((select edited.outcome from private.set_autonomous_sourcing_target_pin(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(100), pg_temp.tgt(1, 2), true, -1,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as edited),
  'invalid_request', 'a negative lock version is invalid');
select is((select edited.outcome from private.remove_autonomous_sourcing_target(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(100), pg_temp.tgt(1, 2), null,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as edited),
  'invalid_request', 'a remove without a lock version is invalid');
select is((select edited.outcome from private.remove_autonomous_sourcing_target(
    pg_temp.tid(11), pg_temp.au(1), null, pg_temp.tgt(1, 2), 0,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as edited),
  'invalid_request', 'a remove without a Role is invalid');
select is((select edited.outcome from private.restore_autonomous_sourcing_target(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(100), pg_temp.tgt(1, 2), 0,
    null, pg_catalog.gen_random_uuid()) as edited),
  'invalid_request', 'a restore without an idempotency key is invalid');
select is((select edited.outcome from private.restore_autonomous_sourcing_target(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(100), pg_temp.tgt(1, 2), 0,
    pg_catalog.gen_random_uuid(), null) as edited),
  'invalid_request', 'a restore without a correlation id is invalid');
reset role;

-- The helper checks the command itself; no runtime reaches it, so it is called as its owner.
set local role provena_migrator;
select is((select edited.outcome from private.edit_autonomous_sourcing_target(
    'bogus', pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(100), pg_temp.tgt(1, 2), null, 0,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as edited),
  'invalid_request', 'a command that is not pin, remove or restore is invalid');
select is((select edited.outcome from private.edit_autonomous_sourcing_target(
    'remove', pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(100), pg_temp.tgt(1, 2), true, 0,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as edited),
  'invalid_request', 'a remove that carries a pin flag is invalid');
reset role;

-- A role that runs only the worker, or the web on a helper, is refused outright.
set local role provena_worker;
select throws_ok($q$select * from private.remove_autonomous_sourcing_target(
    '00000000-0000-4000-8000-000000032311', '00000000-0000-4000-8000-000000032301',
    '00000000-0000-4000-8000-000003230100', '00000000-0000-4000-8000-000003230100', 0,
    '00000000-0000-4000-8000-000000032398', '00000000-0000-4000-8000-000000032398')$q$,
  '42501', null, 'the worker cannot call a web door');
set local role provena_web;
select throws_ok($q$select * from private.edit_autonomous_sourcing_target('remove',
    '00000000-0000-4000-8000-000003230011', '00000000-0000-4000-8000-000000032301',
    '00000000-0000-4000-8000-000003230100', '00000000-0000-4000-8000-000003230100', null, 0,
    '00000000-0000-4000-8000-000000032398', '00000000-0000-4000-8000-000000032398')$q$,
  '42501', null, 'the web runtime cannot call the helper');
reset role;

-- The accepted edits left exactly one audit row and one idempotency record each, and
-- no refusal left anything.
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    summary.action || '=' || summary.total::text, ',' order by summary.action)
  from (select audit_row.action, pg_catalog.count(*) as total
    from app.audit_events as audit_row
    where audit_row.resource_type = 'autonomous_sourcing_target_company'
    and audit_row.after_json ->> 'roleId' = %L group by audit_row.action) as summary$q$,
    pg_temp.tid(100))),
  'autonomous_sourcing.target_pinned=2,autonomous_sourcing.target_removed=1,'
  || 'autonomous_sourcing.target_restored=1,autonomous_sourcing.target_unpinned=1',
  'each accepted edit wrote one audit row and no refusal or repeat wrote another');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.idempotency_records as record_row
  where record_row.scope = 'autonomous_sourcing.target_list:' || %L$q$, pg_temp.tid(100))),
  '5', 'each accepted edit stored one idempotency record');

-- A Role with no open cycle: a removal has nothing else to lock.
select pg_temp.end_cycle(pg_temp.cyc(1));
select pg_temp.cclaim(pg_temp.request_cycle(2));
select pg_temp.end_cycle(pg_temp.cyc(2));
set local role provena_web;
select is(pg_temp.ed('remove', 2, pg_temp.tgt(2, 1), null, 0), 'removed:false:true:1:0:false',
  'a company is removed when its Role has no open cycle');
reset role;

-- ---------------------------------------------------------------------------
-- The order and the planner.
-- ---------------------------------------------------------------------------

-- Role 3: six companies in the Role Brain's order.
select pg_temp.cclaim(pg_temp.request_cycle(3));
select pg_temp.queue_targets(3);
select is(pg_temp.ord(3), 'Finch Pay,Gull Bank,Heron Cards,Ibis Data,Jay Pay,Kestrel Bank',
  'without a pin or a removal the list is in the Role Brain''s order');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned = true, pinned_at = pg_catalog.now() - interval '2 hours'
  where id = %L$q$, pg_temp.tgn(3, 'Heron Cards')));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned = true, pinned_at = pg_catalog.now() - interval '1 hour'
  where id = %L$q$, pg_temp.tgn(3, 'Ibis Data')));
select is(pg_temp.ord(3), 'Heron Cards,Ibis Data,Finch Pay,Gull Bank,Jay Pay,Kestrel Bank',
  'pinned companies come first, the oldest pin leading');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set pinned_at = pg_catalog.now() where id = %L$q$, pg_temp.tgn(3, 'Heron Cards')));
select is(pg_temp.ord(3), 'Ibis Data,Heron Cards,Finch Pay,Gull Bank,Jay Pay,Kestrel Bank',
  'the order follows when each company was pinned, not its place in the list');
set local role provena_web;
select is(pg_temp.ed('pin', 3, pg_temp.tgn(3, 'Ibis Data'), false, 0), 'unpinned:false:false:1:0:false',
  'a pinned company is unpinned');
select is(pg_temp.ed('remove', 3, pg_temp.tgn(3, 'Gull Bank'), null, 0), 'removed:false:true:1:0:false',
  'a company is removed');
reset role;
select is(pg_temp.ord(3), 'Heron Cards,Finch Pay,Ibis Data,Jay Pay,Kestrel Bank,Gull Bank',
  'an unpinned company returns to its place and a removed one is last');

-- The persona stage plans four of the five eligible companies from that order.
select is(pg_temp.pclaim(pg_temp.cyc(3)), 'claimed', 'the persona stage claims the cycle');
select is(pg_temp.plan(pg_temp.cyc(3)), 'Heron Cards,Finch Pay,Ibis Data,Jay Pay',
  'the plan is the first four of the shared order, without the removed company');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_cycle_personas as persona_row
  where persona_row.target_company_id = %L$q$, pg_temp.tgn(3, 'Gull Bank'))),
  '0', 'a removed company has no persona row in the cycle');

-- A restored company is planned by the next cycle, at its place in the order.
select pg_temp.end_cycle(pg_temp.cyc(3));
set local role provena_web;
select is(pg_temp.ed('restore', 3, pg_temp.tgn(3, 'Gull Bank'), null, 1), 'restored:false:false:2:0:false',
  'the removed company is restored');
reset role;
select is(pg_temp.ord(3), 'Heron Cards,Finch Pay,Gull Bank,Ibis Data,Jay Pay,Kestrel Bank',
  'a restored company returns to its place and is not pinned');
select pg_temp.cclaim(pg_temp.request_cycle(3));
select is(pg_temp.pclaim(pg_temp.cyc(3)), 'claimed', 'the persona stage claims the next cycle');
select is(pg_temp.plan(pg_temp.cyc(3)), 'Heron Cards,Finch Pay,Gull Bank,Ibis Data',
  'the next cycle plans the restored company');

-- ---------------------------------------------------------------------------
-- A removed company stays removed, and is never looked up.
-- ---------------------------------------------------------------------------

-- Role 7: three companies waiting for their lookup.
select is(pg_temp.cclaim(pg_temp.request_cycle(7)), 'claimed:Quill Pay,Reed Bank,Slate Cards',
  'the target stage lists every new company for lookup');
set local role provena_web;
select is(pg_temp.ed('remove', 7, pg_temp.tgt(7, 2), null, 0), 'removed:false:true:1:0:false',
  'a company is removed before it was looked up');
reset role;
select is(pg_temp.cclaim(pg_temp.cyc(7)), 'claimed:Quill Pay,Slate Cards',
  'a claim again leaves the removed company out of the lookups');
select pg_temp.end_cycle(pg_temp.cyc(7));
select is(pg_temp.cclaim(pg_temp.request_cycle(7)), 'claimed:Quill Pay,Slate Cards',
  'a new cycle over a Role Brain that still lists the company does not look it up');
select is(pg_temp.tstate(pg_temp.tgt(7, 2)),
  'false:false:-:true:true:' || pg_temp.tid(11)::text || ':2',
  'the cycle claim kept the removal and who made it');
select is(pg_temp.q(pg_catalog.format($q$select target_row.status
  from app.autonomous_sourcing_target_companies as target_row where target_row.id = %L$q$,
  pg_temp.tgt(7, 2))), 'pending_lookup', 'the removed company was never looked up');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000003230700'$q$),
  '3', 'the claim did not add the removed company again');
select pg_temp.end_cycle(pg_temp.cyc(7));
set local role provena_web;
select is(pg_temp.ed('restore', 7, pg_temp.tgt(7, 2), null, 2), 'restored:false:false:3:0:false',
  'the company is restored');
reset role;
select is(pg_temp.cclaim(pg_temp.request_cycle(7)), 'claimed:Quill Pay,Reed Bank,Slate Cards',
  'a restored company is looked up by the next cycle');

-- ---------------------------------------------------------------------------
-- Removing a company settles a search that has not been sent, and no other.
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
-- A persona version for a target and a search of a cycle in the given state.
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
grant execute on function pg_temp.pj(uuid), pg_temp.seed_persona(uuid),
  pg_temp.seed_search(uuid, uuid, uuid, text, text) to public;
-- A completed cycle with a cost, as 316 seeds one, so a Role has history.
create function pg_temp.seed_cycle(p_role integer, p_number integer) returns uuid
language plpgsql as $function$
declare
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_cycle_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.job_runs (id, job_type,
      workload_lane, subject_type, subject_id, status, attempt_number, idempotency_key,
      input_json, correlation_id, completed_at)
    values (%L, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
      pg_catalog.gen_random_uuid(), 'succeeded', 1, %L, '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_catalog.now())$q$,
    new_job_id, new_job_id::text));
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_cycles (id,
      role_id, cycle_number, status, trigger, policy_version_id, role_brain_version_id,
      job_run_id, cost_micro_usd, completed_at)
    select %L, %L, %s, 'completed', 'manual', %L, brain_row.latest_approved_version_id,
      %L, 0, pg_catalog.now()
    from app.role_brains as brain_row where brain_row.role_id = %L$q$,
    new_cycle_id, pg_temp.tid(p_role * 100), p_number, pg_temp.tid(91), new_job_id,
    pg_temp.tid(p_role * 100)));
  return new_cycle_id;
end
$function$;
grant execute on function pg_temp.seed_cycle(integer, integer) to public;

-- Role 4: Kite has one search in each state, across six cycles, and Lark has a
-- planned search in the open one.
select pg_temp.cclaim(pg_temp.request_cycle(4));
select pg_temp.queue_targets(4);
select pg_temp.end_cycle(pg_temp.cyc(4));
select pg_temp.seed_cycle(4, n) from pg_catalog.generate_series(2, 5) as cycle_number(n);
select pg_temp.cclaim(pg_temp.request_cycle(4));
select is((select cycle_row.cycle_number::text
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = pg_temp.cyc(4)), '6', 'the open cycle is the sixth');
insert into held values
  ('persona_kite', pg_temp.seed_persona(pg_temp.tgt(4, 1))::text),
  ('persona_lark', pg_temp.seed_persona(pg_temp.tgt(4, 2))::text);
select pg_temp.seed_search(pg_temp.cycn(4, state.n), pg_temp.tgt(4, 1),
    (select value::uuid from held where label = 'persona_kite'), state.status, state.reason)
from (values (1, 'persisted', null), (2, 'failed', 'provider_timeout'),
  (3, 'ambiguous', 'search_outcome_unknown'), (4, 'not_sent', 'not_enabled'),
  (5, 'dispatched', null), (6, 'planned', null)) as state(n, status, reason);
select pg_temp.seed_search(pg_temp.cycn(4, 6), pg_temp.tgt(4, 2),
  (select value::uuid from held where label = 'persona_lark'), 'planned');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles
  set cost_micro_usd = 7000, searches_count = 1 where id = %L$q$, pg_temp.cyc(4)));

select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_searches
  set status = 'not_sent', failure_reason = 'target_removed', cost_micro_usd = 0,
    settled_at = pg_catalog.now() where id = %L$q$,
  pg_temp.srch(pg_temp.cycn(4, 6), pg_temp.tgt(4, 1)))), 'ok',
  'the search table accepts target_removed as a reason');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_searches
  set status = 'not_sent', failure_reason = 'made_up', cost_micro_usd = 0,
    settled_at = pg_catalog.now() where id = %L$q$,
  pg_temp.srch(pg_temp.cycn(4, 6), pg_temp.tgt(4, 1)))),
  'autonomous_sourcing_searches_failure_reason_check',
  'the reasons stay a closed list');

select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    search_row.status || ':' || coalesce(search_row.failure_reason, '-'), ','
    order by cycle_row.cycle_number)
  from app.autonomous_sourcing_searches as search_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = search_row.cycle_id
  where search_row.target_company_id = %L$q$, pg_temp.tgt(4, 1))),
  'persisted:-,failed:provider_timeout,ambiguous:search_outcome_unknown,not_sent:not_enabled,dispatched:-,planned:-',
  'the company has one search in each state before its removal');
insert into held values
  ('kite_sent', pg_temp.sent(pg_temp.tgt(4, 1))),
  ('cycle4', pg_temp.cstate(pg_temp.cyc(4)));

set local role provena_web;
select is(pg_temp.ed('remove', 4, pg_temp.tgt(4, 1), null, 1), 'removed:false:true:2:1:false',
  'removing the company reports the one search it settled');
reset role;
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    search_row.status || ':' || coalesce(search_row.failure_reason, '-') || ':'
    || search_row.cost_micro_usd::text, ',' order by cycle_row.cycle_number)
  from app.autonomous_sourcing_searches as search_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = search_row.cycle_id
  where search_row.target_company_id = %L$q$, pg_temp.tgt(4, 1))),
  'persisted:-:7000,failed:provider_timeout:0,ambiguous:search_outcome_unknown:0,'
  || 'not_sent:not_enabled:0,dispatched:-:0,not_sent:target_removed:0',
  'only the planned search was settled, as not sent for the removal at no cost');
select is(pg_temp.sent(pg_temp.tgt(4, 1)), (select value from held where label = 'kite_sent'),
  'the five searches that were sent or settled before were not touched, lock versions included');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cycn(4, 6), pg_temp.tgt(4, 2))), 'planned:-:0',
  'another company''s planned search is left alone');
select is(pg_temp.cstate(pg_temp.cyc(4)), (select value from held where label = 'cycle4'),
  'the cycle''s cost and search count are unchanged');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json -> 'cancelledSearchIds')::text
  from app.audit_events as audit_row where audit_row.resource_id = %L
  and audit_row.action = 'autonomous_sourcing.target_removed'$q$, pg_temp.tgt(4, 1))),
  '["' || pg_temp.srch(pg_temp.cycn(4, 6), pg_temp.tgt(4, 1))::text || '"]',
  'the audit row names the search it settled');
set local role provena_web;
select is(pg_temp.ed('restore', 4, pg_temp.tgt(4, 1), null, 2), 'restored:false:false:3:0:false',
  'the company is restored');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cycn(4, 6), pg_temp.tgt(4, 1))),
  'not_sent:target_removed:0', 'a restore does not bring back the search the removal settled');

-- Role 5: the worker holds a planned search the Member then removes.
create function pg_temp.ready_cycle(p_role integer) returns uuid language plpgsql
as $function$
declare
  caller text := current_user;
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
    perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_cycle_personas
      (role_id, cycle_id, target_company_id, rank, status, persona_version_id, settled_at)
      values (%L, %L, %L, %s, 'ready', %L, pg_catalog.now())$q$, pg_temp.tid(p_role * 100),
      opened, target_row.id, position_value, new_version_id));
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
  return claimed.outcome || ':' || coalesce(claimed.num_results::text, '-') || ':'
    || coalesce(claimed.reserve_micro_usd::text, '-');
end
$function$;
create function pg_temp.mk(p_cycle uuid, p_search uuid) returns text language plpgsql
as $function$
declare caller text := current_user; marked record;
begin
  set local role provena_worker;
  select * into marked from private.mark_autonomous_sourcing_search_dispatched(p_cycle,
    pg_temp.tok(p_cycle), p_search, 'Staff Engineer at Mesa Pay', 12);
  execute pg_catalog.format('set local role %I', caller);
  return marked.outcome;
end
$function$;
grant execute on function pg_temp.ready_cycle(integer), pg_temp.sclaim(uuid),
  pg_temp.sc(uuid, uuid), pg_temp.mk(uuid, uuid) to public;

select pg_temp.ready_cycle(5);
select is(pg_temp.sclaim(pg_temp.cyc(5)), 'claimed:2', 'the search stage plans a search for each company');
insert into held values ('cycle5', pg_temp.cstate(pg_temp.cyc(5)));
set local role provena_web;
select is(pg_temp.ed('remove', 5, pg_temp.tgt(5, 1), null, 0), 'removed:false:true:1:1:false',
  'the Member removes a company whose search is planned and not yet sent');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(5), pg_temp.tgt(5, 1))), 'not_sent:target_removed:0',
  'its planned search is settled as not sent');
select is(pg_temp.sc(pg_temp.cyc(5), pg_temp.srch(pg_temp.cyc(5), pg_temp.tgt(5, 1))),
  'already_settled:-:-', 'the worker''s claim of that search finds it settled');
select is(pg_temp.mk(pg_temp.cyc(5), pg_temp.srch(pg_temp.cyc(5), pg_temp.tgt(5, 1))),
  'already_settled', 'the worker cannot mark it dispatched either');
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(5), pg_temp.tgt(5, 1))), 'not_sent:target_removed:0',
  'so the search is never paid for');
select is(pg_temp.sc(pg_temp.cyc(5), pg_temp.srch(pg_temp.cyc(5), pg_temp.tgt(5, 2))),
  'claimed:12:9000', 'the other company''s search is still claimed');
select is(pg_temp.mk(pg_temp.cyc(5), pg_temp.srch(pg_temp.cyc(5), pg_temp.tgt(5, 2))),
  'dispatched', 'and dispatched');
-- A search already marked dispatched is paid for: a removal after that leaves it be.
set local role provena_web;
select is(pg_temp.ed('remove', 5, pg_temp.tgt(5, 2), null, 0), 'removed:false:true:1:0:false',
  'removing a company whose search was dispatched settles nothing');
reset role;
select is(pg_temp.sstate(pg_temp.srch(pg_temp.cyc(5), pg_temp.tgt(5, 2))), 'dispatched:-:0',
  'the dispatched search is still dispatched');
select is(pg_temp.cstate(pg_temp.cyc(5)), (select value from held where label = 'cycle5'),
  'the cycle''s cost and search count are unchanged');

-- Role 6: a company removed after its persona was ready gets no planned search.
select pg_temp.ready_cycle(6);
set local role provena_web;
select is(pg_temp.ed('remove', 6, pg_temp.tgt(6, 1), null, 0), 'removed:false:true:1:0:false',
  'a company is removed before any search was planned');
reset role;
select is(pg_temp.sclaim(pg_temp.cyc(6)), 'claimed:1',
  'the search stage plans only the company that was not removed');
select is(pg_temp.srch(pg_temp.cyc(6), pg_temp.tgt(6, 1)), null,
  'the removed company has no search');

select * from finish();
rollback;
