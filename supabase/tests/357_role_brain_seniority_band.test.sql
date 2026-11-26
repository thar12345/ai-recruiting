-- PRO-671. A Role Brain version carries a seniority band, and autonomous sourcing cannot be
-- switched on while the current version has none. The band is a checked column of the
-- immutable version; the edit door writes it, the old edit door carries it forward, the
-- weekly diff keeps it (test 19), and the approval and home reads report it.
begin;
select plan(88);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261126163936'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor: only the web build depends on the new doors');

select has_function('private', 'role_brain_seniority_band_is_valid', array['jsonb'],
  'the band helper exists');
select has_function('private', 'edit_role_brain_v2',
  array['uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'jsonb', 'uuid', 'uuid'],
  'the edit door with a band exists');
select has_function('private', 'load_role_brain_approval_v2', array['uuid', 'uuid', 'uuid'],
  'the approval read with a band exists');
select has_function('private', 'load_autonomous_sourcing_home_v2', array['uuid', 'uuid'],
  'the home read with a readiness for the band exists');
select has_function('private', 'edit_role_brain',
  array['uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'uuid', 'uuid'],
  'the edit door a deployed build calls stays');
select has_function('private', 'load_role_brain_approval', array['uuid', 'uuid', 'uuid'],
  'the approval read a deployed build calls stays');
select has_function('private', 'load_autonomous_sourcing_home', array['uuid', 'uuid'],
  'the home read a deployed build calls stays');

select function_privs_are('private', 'edit_role_brain_v2',
  array['uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'jsonb', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can edit with a band');
select function_privs_are('private', 'load_role_brain_approval_v2',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read the approval with a band');
select function_privs_are('private', 'load_autonomous_sourcing_home_v2',
  array['uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read the home with the band readiness');
select ok(not exists (
  select 1
  from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('authenticated'), ('anon'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  cross join (values
    ('private.edit_role_brain_v2(uuid, uuid, uuid, bigint, uuid, jsonb, jsonb, uuid, uuid)'),
    ('private.load_role_brain_approval_v2(uuid, uuid, uuid)'),
    ('private.load_autonomous_sourcing_home_v2(uuid, uuid)')
  ) as door(signature)
  where pg_catalog.has_function_privilege(
    runtime_role.role_name, door.signature, 'EXECUTE')),
  'no role but the web runtime can call a version-2 door');
select ok(not exists (
  select 1
  from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('authenticated'), ('anon'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name,
    'private.role_brain_seniority_band_is_valid(jsonb)', 'EXECUTE')),
  'no runtime role can call the band helper');
select function_privs_are('private', 'edit_role_brain',
  array['uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can still call the old edit door');
select function_privs_are('private', 'edit_role_brain',
  array['uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'uuid', 'uuid'],
  'provena_worker', array[]::text[], 'the worker runtime cannot call the old edit door');

-- The helper and the column's check, as the owner.
set local role provena_migrator;
select ok(private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb),
  'a complete band is valid');
select ok(private.role_brain_seniority_band_is_valid(
  '{"levelMin": "junior", "levelMax": "executive", "yearsMin": 0, "yearsMax": 50}'::jsonb),
  'the whole ladder and the whole range of years are valid');
select ok(private.role_brain_seniority_band_is_valid(
  '{"levelMin": "lead", "levelMax": "lead", "yearsMin": 7, "yearsMax": 7}'::jsonb),
  'a single level and a single number of years are valid');
select ok(private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3.0, "yearsMax": 10}'::jsonb),
  'a whole number written with a decimal point is valid');
select ok(not private.role_brain_seniority_band_is_valid(null), 'null is not a band');
select ok(not private.role_brain_seniority_band_is_valid('null'::jsonb),
  'JSON null is not a band');
select ok(not private.role_brain_seniority_band_is_valid('[]'::jsonb),
  'an array is not a band');
select ok(not private.role_brain_seniority_band_is_valid('{}'::jsonb), 'an empty object is not a band');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3}'::jsonb),
  'a band missing a field is not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10, "extra": 1}'::jsonb),
  'a band with an extra field is not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "senior", "levelMax": "mid", "yearsMin": 3, "yearsMax": 10}'::jsonb),
  'a level range that runs backwards is not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "staff", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb),
  'a level off the ladder is not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 51}'::jsonb),
  'more than 50 years is not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": -1, "yearsMax": 10}'::jsonb),
  'negative years are not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 2.5, "yearsMax": 10}'::jsonb),
  'a fraction of a year is not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 11, "yearsMax": 10}'::jsonb),
  'a years range that runs backwards is not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": "3", "yearsMax": 10}'::jsonb),
  'years written as text are not valid');
select ok(not private.role_brain_seniority_band_is_valid(
  '{"levelMin": 1, "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb),
  'a level written as a number is not valid');
select col_is_null('app', 'role_brain_versions', 'seniority_band_json',
  'a version may have no band');
reset role;

-- Fixtures: ids 357xxxx. tid(1) auth user, tid(11) Member, tid(900) Company, tid(901)
-- Company Brain, tid(902) its version. A Role r in 1..3 has tid(r00+1) the Role,
-- +2 its Role Brain, +3 transcript, +4 line, +5 version 1, +6 item, +7 version 2 of Role 2.
create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad('357' || pg_catalog.lpad(p_n::text, 4, '0'), 12, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values (pg_temp.tid(1));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), pg_temp.tid(1), 'band-member@example.test', 'Band Member', 'active');
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(900), 'Band Co', 'band-co', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(901), pg_temp.tid(900));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(902), pg_temp.tid(901), 1, 'human_edit', 1, 'band-fixture', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(902)
where id = pg_temp.tid(901);

create function pg_temp.mk_role(p_r integer, p_band jsonb) returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_r * 100 + 1), pg_temp.tid(900), 'Band Role ' || p_r::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id)
  values (pg_temp.tid(p_r * 100 + 2), pg_temp.tid(p_r * 100 + 1));
  insert into app.intake_transcripts (id, role_id, version_number, source_kind, raw_text,
    captured_at, content_checksum, created_by_member_id)
  values (pg_temp.tid(p_r * 100 + 3), pg_temp.tid(p_r * 100 + 1), 1, 'granola_paste',
    'Synthetic band evidence.', '2026-11-01 12:00:00+00', pg_catalog.repeat('a', 64),
    pg_temp.tid(11));
  insert into app.transcript_lines (id, transcript_id, line_number, text, content_checksum)
  values (pg_temp.tid(p_r * 100 + 4), pg_temp.tid(p_r * 100 + 3), 1,
    'Payments experience is required.', pg_catalog.repeat('b', 64));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, transcript_id,
    seniority_band_json)
  values (pg_temp.tid(p_r * 100 + 5), pg_temp.tid(p_r * 100 + 2), 1, 'ai', 1,
    pg_catalog.repeat('c', 64),
    '{"must_have":"covered","nice_to_have":"not_covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}'::jsonb,
    pg_temp.tid(p_r * 100 + 3), p_band);
  insert into app.role_brain_items (id, role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind)
  values (pg_temp.tid(p_r * 100 + 6), pg_temp.tid(p_r * 100 + 5), 'must_have:1',
    'must_have', 'Payments experience', 0, 'ai_extracted');
  insert into app.role_brain_item_evidence (role_brain_item_id, transcript_line_id,
    supporting_excerpt)
  values (pg_temp.tid(p_r * 100 + 6), pg_temp.tid(p_r * 100 + 4),
    'Payments experience is required.');
  update app.role_brains
  set current_version_id = pg_temp.tid(p_r * 100 + 5),
    latest_approved_version_id = pg_temp.tid(p_r * 100 + 5)
  where id = pg_temp.tid(p_r * 100 + 2);
end
$function$;
-- Role 1 has no band, Role 2 has one, Role 3 has none and is only edited through the old door.
select pg_temp.mk_role(1, null);
select pg_temp.mk_role(2,
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb);
select pg_temp.mk_role(3, null);

select throws_ok($$insert into app.role_brain_versions (id, role_brain_id, version_number,
    source, schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json) values (pg_temp.tid(991), pg_temp.tid(102), 2, 'human_edit', 1,
    'band-fixture-bad', '{}'::jsonb, pg_temp.tid(11),
    '{"levelMin": "senior", "levelMax": "mid", "yearsMin": 3, "yearsMax": 10}'::jsonb)$$,
  '23514', null, 'the table refuses a version whose band is not valid');
reset role;

-- The must-have item and its evidence line that a snapshot of a version names, by label.
create temporary table snap_items (label text primary key, item_id uuid not null,
  line_id uuid not null) on commit drop;
grant select, insert on snap_items to public;
insert into snap_items (label, item_id, line_id) values
  ('r1', pg_temp.tid(106), pg_temp.tid(104)),
  ('r2', pg_temp.tid(206), pg_temp.tid(204)),
  ('r3', pg_temp.tid(306), pg_temp.tid(304));

-- A snapshot of a version's content, with an optional second must-have.
create function pg_temp.snap(p_label text, p_extra text) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('section', 'must_have', 'coverage', 'covered',
      'items', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'sourceItemId', listed.item_id, 'displayText', 'Payments experience',
        'evidenceLineIds', pg_catalog.jsonb_build_array(listed.line_id::text),
        'evidenceExemptionReason', null))
      || case when p_extra is null then '[]'::jsonb
        else pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'sourceItemId', null, 'displayText', p_extra,
          'evidenceLineIds', '[]'::jsonb,
          'evidenceExemptionReason', 'Said on a call outside the transcript')) end),
    pg_catalog.jsonb_build_object('section', 'nice_to_have', 'coverage', 'not_covered', 'items', '[]'::jsonb),
    pg_catalog.jsonb_build_object('section', 'anti_pattern', 'coverage', 'not_covered', 'items', '[]'::jsonb),
    pg_catalog.jsonb_build_object('section', 'target_company', 'coverage', 'not_covered', 'items', '[]'::jsonb),
    pg_catalog.jsonb_build_object('section', 'target_background', 'coverage', 'not_covered', 'items', '[]'::jsonb),
    pg_catalog.jsonb_build_object('section', 'salary_band', 'coverage', 'not_covered', 'items', '[]'::jsonb),
    pg_catalog.jsonb_build_object('section', 'location_rule', 'coverage', 'not_covered', 'items', '[]'::jsonb),
    pg_catalog.jsonb_build_object('section', 'seniority', 'coverage', 'not_covered', 'items', '[]'::jsonb),
    pg_catalog.jsonb_build_object('section', 'selling_point', 'coverage', 'not_covered', 'items', '[]'::jsonb))
  from snap_items as listed where listed.label = p_label
$function$;
grant execute on function pg_temp.snap(text, text) to public;

-- edit(Role, expected version, expected lock, snapshot, band, key) as the Member.
create function pg_temp.edit2(p_r integer, p_version uuid, p_lock bigint, p_snapshot jsonb,
  p_band jsonb, p_key uuid) returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.version_number::text, '-') || ':'
    || door.was_replayed::text
  from private.edit_role_brain_v2(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(p_r * 100 + 1),
    p_lock, p_version, p_snapshot, p_band, p_key, pg_catalog.gen_random_uuid()) as door
$function$;
grant execute on function pg_temp.edit2(integer, uuid, bigint, jsonb, jsonb, uuid) to public;

create function pg_temp.sw(p_r integer, p_enabled boolean, p_lock bigint, p_key uuid)
returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.enabled::text, 'null') || ':'
    || coalesce(door.lock_version::text, 'null')
  from private.set_autonomous_sourcing(pg_temp.tid(11), pg_temp.tid(1),
    pg_temp.tid(p_r * 100 + 1), p_enabled, p_lock, p_key, pg_catalog.gen_random_uuid()) as door
$function$;
grant execute on function pg_temp.sw(integer, boolean, bigint, uuid) to public;

create function pg_temp.readiness(p_r integer, p_version integer) returns text language sql as $function$
  select item.value ->> 'readiness'
  from (
    select home.roles_json from private.load_autonomous_sourcing_home_v2(
      pg_temp.tid(11), pg_temp.tid(1)) as home where p_version = 2
    union all
    select home.roles_json from private.load_autonomous_sourcing_home(
      pg_temp.tid(11), pg_temp.tid(1)) as home where p_version = 1
  ) as listed,
    pg_catalog.jsonb_array_elements(listed.roles_json) as item(value)
  where item.value ->> 'roleId' = pg_temp.tid(p_r * 100 + 1)::text
$function$;
grant execute on function pg_temp.readiness(integer, integer) to public;

set local role provena_web;

-- The approval read reports the band of the current version.
select is((select door.outcome || ':' || coalesce(door.seniority_band_json::text, 'none')
  from private.load_role_brain_approval_v2(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(101)) as door),
  'loaded:none', 'a Role Brain whose version has no band reads as having none');
select is((select door.seniority_band_json
  from private.load_role_brain_approval_v2(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(201)) as door),
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb,
  'a Role Brain whose version has a band reads it');
select is((select door.outcome || ':' || coalesce(door.seniority_band_json::text, 'none')
  from private.load_role_brain_approval_v2(pg_temp.tid(11), pg_temp.tid(2), pg_temp.tid(101)) as door),
  'actor_forbidden:none', 'a mismatched Member pair is forbidden and sees no band');
select is((select door.outcome || ':' || coalesce(door.seniority_band_json::text, 'none')
  from private.load_role_brain_approval_v2(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(999)) as door),
  'role_not_found:none', 'an unknown Role is not found and has no band');
select is((select door.outcome from private.load_role_brain_approval(
    pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(101)) as door),
  'loaded', 'the old approval read still answers');

-- The switch refuses a Role whose Role Brain has no band, and writes nothing.
select is(pg_temp.sw(1, true, 0, pg_temp.tid(7001)), 'seniority_band_missing:false:0',
  'a ready Role with no band is refused');
select is(pg_temp.sw(3, true, 0, pg_temp.tid(7002)), 'seniority_band_missing:false:0',
  'a second Role with no band is refused');
select is(pg_temp.readiness(1, 2), 'seniority_band_missing',
  'the version-2 home reports the missing band');
select is(pg_temp.readiness(2, 2), 'ready', 'the version-2 home reports a banded Role as ready');
select is(pg_temp.readiness(1, 1), 'ready',
  'the deployed home keeps its closed set and still reads the Role as ready');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_settings
  where role_id in (pg_temp.tid(101), pg_temp.tid(301))), 0,
  'the refusals wrote no settings row');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope like 'autonomous_sourcing.set:%'), 0, 'the refusals wrote no idempotency record');
set local role provena_web;

-- The refusal comes after the Company Brain: a Role with neither names the Company Brain first.
set local role provena_migrator;
update app.company_brains set current_version_id = null where id = pg_temp.tid(901);
set local role provena_web;
select is(pg_temp.sw(1, true, 0, pg_temp.tid(7003)), 'company_brain_missing:false:0',
  'a missing Company Brain is named before a missing band');
select is(pg_temp.readiness(1, 2), 'company_brain_missing',
  'the version-2 home names the Company Brain before the band');
set local role provena_migrator;
update app.company_brains set current_version_id = pg_temp.tid(902) where id = pg_temp.tid(901);
set local role provena_web;

-- Role 2 has a band and switches on.
select is(pg_temp.sw(2, true, 0, pg_temp.tid(7004)), 'enabled:true:1',
  'a Role whose approved Role Brain has a band switches on');
select is(pg_temp.sw(2, false, 1, pg_temp.tid(7005)), 'disabled:false:2',
  'it switches off again');

-- A band-only edit creates a version.
select is(pg_temp.edit2(1, pg_temp.tid(105), 0, pg_temp.snap('r1', null),
    '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb,
    pg_temp.tid(8001)),
  'created:2:false', 'a change of the band alone creates a version');
select is(pg_temp.edit2(1, pg_temp.tid(105), 0, pg_temp.snap('r1', null),
    '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb,
    pg_temp.tid(8001)),
  'replayed:2:true', 'the same request again replays');
select is((select door.outcome from private.load_role_brain_approval_v2(
    pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(101)) as door),
  'loaded', 'the approval read answers after the edit');

set local role provena_migrator;
create temporary table band_version on commit drop as
select version_row.* from app.role_brain_versions as version_row
where version_row.role_brain_id = pg_temp.tid(102) and version_row.version_number = 2;
grant select on band_version to provena_web;
insert into snap_items (label, item_id, line_id)
select 'r1b', item_row.id, pg_temp.tid(104)
from app.role_brain_items as item_row
where item_row.role_brain_version_id = (select band.id from band_version as band)
  and item_row.section = 'must_have';
select is((select band.seniority_band_json from band_version as band),
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb,
  'the new version stores the band');
select is((select band.parent_version_id from band_version as band), pg_temp.tid(105),
  'and points at the version it edited');
select is((select band.content_checksum from band_version as band),
  pg_catalog.encode(extensions.digest(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'seniorityBand', '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb,
    'snapshot', pg_temp.snap('r1', null))::text, 'UTF8'), 'sha256'), 'hex'),
  'its checksum covers the band and the snapshot');
select is((select audit.after_json -> 'changedSections' || '[]'::jsonb
    || pg_catalog.jsonb_build_array(audit.after_json -> 'seniorityBandChanged')
  from app.audit_events as audit
  where audit.action = 'role_brain.edited'
    and audit.resource_id = (select band.id from band_version as band)),
  '[true]'::jsonb,
  'the audit row records no changed section and a changed band');
select is((select pg_catalog.count(*)::integer from app.role_brain_items
  where role_brain_version_id = (select band.id from band_version as band)), 1,
  'the band-only version keeps the items');
set local role provena_web;

-- Nothing changed, an invalid band, a stale version, a stale lock and a wrong actor.
select is(pg_temp.edit2(1, (select band.id from band_version as band), 1, pg_temp.snap('r1b', null),
    '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb,
    pg_temp.tid(8002)),
  'invalid_request:-:false', 'the same snapshot and the same band is not a change');
select is(pg_temp.edit2(1, (select band.id from band_version as band), 1, pg_temp.snap('r1b', null),
    '{"levelMin": "senior", "levelMax": "mid", "yearsMin": 3, "yearsMax": 10}'::jsonb,
    pg_temp.tid(8003)),
  'invalid_request:-:false', 'a band whose levels run backwards is refused');
select is(pg_temp.edit2(1, (select band.id from band_version as band), 1, pg_temp.snap('r1b', null),
    '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 51}'::jsonb,
    pg_temp.tid(8004)),
  'invalid_request:-:false', 'a band over 50 years is refused');
select is(pg_temp.edit2(1, (select band.id from band_version as band), 1, pg_temp.snap('r1b', null),
    '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3}'::jsonb,
    pg_temp.tid(8005)),
  'invalid_request:-:false', 'a band missing a field is refused');
select is(pg_temp.edit2(1, (select band.id from band_version as band), 1, pg_temp.snap('r1b', null),
    '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10, "extra": 1}'::jsonb,
    pg_temp.tid(8006)),
  'invalid_request:-:false', 'a band with an extra field is refused');
select is(pg_temp.edit2(1, (select band.id from band_version as band), 1, pg_temp.snap('r1b', null),
    '"mid"'::jsonb, pg_temp.tid(8007)),
  'invalid_request:-:false', 'a band that is not an object is refused');
select is(pg_temp.edit2(1, pg_temp.tid(105), 1, pg_temp.snap('r1', null),
    '{"levelMin": "junior", "levelMax": "mid", "yearsMin": 0, "yearsMax": 4}'::jsonb,
    pg_temp.tid(8008)),
  'stale:-:false', 'an edit of a version that is no longer current is stale');
select is(pg_temp.edit2(1, (select band.id from band_version as band), 0, pg_temp.snap('r1b', null),
    '{"levelMin": "junior", "levelMax": "mid", "yearsMin": 0, "yearsMax": 4}'::jsonb,
    pg_temp.tid(8009)),
  'stale:-:false', 'an edit with a stale lock version is stale');
select is((select door.outcome from private.edit_role_brain_v2(pg_temp.tid(11), pg_temp.tid(2),
    pg_temp.tid(101), 1, (select band.id from band_version as band), pg_temp.snap('r1b', null),
    '{"levelMin": "junior", "levelMax": "mid", "yearsMin": 0, "yearsMax": 4}'::jsonb,
    pg_temp.tid(8010), pg_catalog.gen_random_uuid()) as door),
  'actor_forbidden', 'a mismatched Member pair is forbidden');
select is((select door.outcome from private.edit_role_brain_v2(pg_temp.tid(11), pg_temp.tid(1),
    pg_temp.tid(999), 1, (select band.id from band_version as band), pg_temp.snap('r1b', null),
    '{"levelMin": "junior", "levelMax": "mid", "yearsMin": 0, "yearsMax": 4}'::jsonb,
    pg_temp.tid(8011), pg_catalog.gen_random_uuid()) as door),
  'role_not_found', 'an unknown Role is not found');
select is(pg_temp.edit2(1, (select band.id from band_version as band), 1, pg_temp.snap('r1b', null),
    '{"levelMin": "junior", "levelMax": "mid", "yearsMin": 0, "yearsMax": 4}'::jsonb,
    pg_temp.tid(8001)),
  'idempotency_conflict:-:false', 'a used key with a different band is a conflict');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.role_brain_versions
  where role_brain_id = pg_temp.tid(102)), 2, 'no refusal wrote a version');
set local role provena_web;

-- The band follows approval: an unapproved version blocks the switch, an approved one opens it.
select is(pg_temp.sw(1, true, 0, pg_temp.tid(7006)), 'role_brain_not_approved:false:0',
  'a banded version that is not approved still blocks the switch');
select is((select door.outcome from private.approve_role_brain(pg_temp.tid(11), pg_temp.tid(1),
    pg_temp.tid(101), 1, (select band.id from band_version as band),
    pg_catalog.gen_random_uuid()) as door),
  'approved', 'the banded version is approved');
select is(pg_temp.readiness(1, 2), 'ready', 'the version-2 home now reads the Role as ready');
select is(pg_temp.sw(1, true, 0, pg_temp.tid(7007)), 'enabled:true:1',
  'the Role switches on once its approved version has a band');

-- Clearing the band: switching off stays allowed, switching on is refused again.
select is(pg_temp.edit2(1, (select band.id from band_version as band), 2, pg_temp.snap('r1b', null),
    null, pg_temp.tid(8012)),
  'created:3:false', 'an edit with no band clears it');
select is((select door.seniority_band_json
  from private.load_role_brain_approval_v2(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(101)) as door),
  null::jsonb, 'the approval read reports no band again');
select is(pg_temp.sw(1, false, 1, pg_temp.tid(7008)), 'disabled:false:2',
  'switching off is allowed while the current version has no band');
set local role provena_migrator;
create temporary table cleared_version on commit drop as
select version_row.id from app.role_brain_versions as version_row
where version_row.role_brain_id = pg_temp.tid(102) and version_row.version_number = 3;
grant select on cleared_version to provena_web;
insert into snap_items (label, item_id, line_id)
select 'r1c', item_row.id, pg_temp.tid(104)
from app.role_brain_items as item_row
where item_row.role_brain_version_id = (select id from cleared_version)
  and item_row.section = 'must_have';
select is((select version_row.content_checksum from app.role_brain_versions as version_row
    where version_row.id = (select id from cleared_version)),
  pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_temp.snap('r1b', null)::text, 'UTF8'), 'sha256'), 'hex'),
  'a version with no band keeps the checksum of its snapshot alone');
set local role provena_web;
select is((select door.outcome from private.approve_role_brain(pg_temp.tid(11), pg_temp.tid(1),
    pg_temp.tid(101), 3, (select id from cleared_version),
    pg_catalog.gen_random_uuid()) as door),
  'approved', 'the version with no band is approved');
select is(pg_temp.sw(1, true, 2, pg_temp.tid(7009)), 'seniority_band_missing:false:2',
  'the Role cannot switch on again until a band is set');
select is(pg_temp.edit2(1, (select id from cleared_version), 4, pg_temp.snap('r1c', null),
    'null'::jsonb, pg_temp.tid(8013)),
  'invalid_request:-:false', 'JSON null counts as no band, so clearing a cleared band changes nothing');

-- The old edit door carries the band of the version being edited.
select is((select door.outcome || ':' || door.version_number::text
  from private.edit_role_brain(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(201), 0,
    pg_temp.tid(205), pg_temp.snap('r2', 'Fintech background'), pg_temp.tid(8101),
    pg_catalog.gen_random_uuid()) as door),
  'created:2', 'the old door still edits sections');
select is((select door.seniority_band_json
  from private.load_role_brain_approval_v2(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(201)) as door),
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb,
  'and the new version keeps the band of the one it edited');
select is((select door.outcome from private.edit_role_brain(pg_temp.tid(11), pg_temp.tid(1),
    pg_temp.tid(201), 1, pg_temp.tid(205), pg_temp.snap('r2', 'Fintech background'),
    pg_temp.tid(8102), pg_catalog.gen_random_uuid()) as door),
  'stale', 'the old door answers stale for a version that is no longer current');
select is((select door.outcome || ':' || door.version_number::text
  from private.edit_role_brain(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(301), 0,
    pg_temp.tid(305), pg_temp.snap('r3', 'Fintech background'), pg_temp.tid(8103),
    pg_catalog.gen_random_uuid()) as door),
  'created:2', 'the old door edits a Role Brain that has no band');
select is((select door.seniority_band_json
  from private.load_role_brain_approval_v2(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(301)) as door),
  null::jsonb, 'and its new version has none');
select is((select door.outcome from private.edit_role_brain(pg_temp.tid(11), pg_temp.tid(2),
    pg_temp.tid(201), 1, pg_temp.tid(205), pg_temp.snap('r2', 'Fintech background'),
    pg_temp.tid(8104), pg_catalog.gen_random_uuid()) as door),
  'actor_forbidden', 'the old door refuses a mismatched Member pair');

select * from finish();
rollback;
