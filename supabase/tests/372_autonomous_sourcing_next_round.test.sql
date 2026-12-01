-- PRO-800. The next round of a Role is held by a weekly approval target and by a Member's pause.
-- Two holds kept apart from pause_reason (a Member's pause is a settings column pair; the target is
-- computed from the review decisions of the week); helpers for the week, the hold, the displayed pause
-- and what happens next; a trigger that refuses a cycle row while a Member's pause is on; the cycle
-- gate learning both holds; three worker doors of the persona sweep and seven web doors. Every
-- scenario below runs in a subtransaction that is undone unless it says it commits, so a few
-- fixtures serve many attempts.
begin;
select plan(158);

create temporary table next_round_objects (signature text primary key, runtime_role text) on commit drop;
insert into next_round_objects (signature, runtime_role) values
  ('private.list_autonomous_sourcing_persona_roles_to_advance(integer)', 'provena_worker'),
  ('private.advance_autonomous_sourcing_persona_role(uuid, uuid)', 'provena_worker'),
  ('private.open_autonomous_sourcing_next_persona_cycle(uuid, uuid, text, uuid, uuid)', 'provena_worker'),
  ('private.pause_autonomous_sourcing_by_member(uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.resume_autonomous_sourcing_v2(uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.request_autonomous_sourcing_extra_round(uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.update_role_weekly_approval_target(uuid, uuid, uuid, smallint, smallint, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_role_summary(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_advance_v3(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_week_rule(uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_week_time_zone()', null),
  ('private.autonomous_sourcing_week_start(timestamp with time zone, text)', null),
  ('private.autonomous_sourcing_week_resets_at(date, text)', null),
  ('private.autonomous_sourcing_week_approvals(uuid, date, text)', null),
  ('private.autonomous_sourcing_hold_decision(boolean, integer, integer, boolean)', null),
  ('private.autonomous_sourcing_displayed_pause(text, text)', null),
  ('private.autonomous_sourcing_next_round_kind(boolean, text, text)', null),
  ('private.autonomous_sourcing_next_round_hold(uuid)', null),
  ('private.request_autonomous_sourcing_persona_advance(uuid, uuid, uuid)', null),
  ('private.refuse_member_paused_autonomous_sourcing_cycle()', null);
grant select on next_round_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from next_round_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  20, 'the ten doors, the nine helpers and the trigger function exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130041901'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from next_round_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'three doors run only as the worker, seven only as the web and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join next_round_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proconfig is distinct from array['search_path=""']::text[] or not proc_row.prosecdef)),
  0, 'every object is security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join next_round_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'advance_autonomous_sourcing_persona_role:v,autonomous_sourcing_displayed_pause:i,'
  || 'autonomous_sourcing_hold_decision:i,autonomous_sourcing_next_round_hold:s,'
  || 'autonomous_sourcing_next_round_kind:i,autonomous_sourcing_week_approvals:s,'
  || 'autonomous_sourcing_week_resets_at:s,autonomous_sourcing_week_start:s,'
  || 'autonomous_sourcing_week_time_zone:s,list_autonomous_sourcing_persona_roles_to_advance:s,'
  || 'load_autonomous_sourcing_advance_v3:s,load_autonomous_sourcing_role_summary:s,'
  || 'load_autonomous_sourcing_week_rule:s,open_autonomous_sourcing_next_persona_cycle:v,'
  || 'pause_autonomous_sourcing_by_member:v,refuse_member_paused_autonomous_sourcing_cycle:v,'
  || 'request_autonomous_sourcing_extra_round:v,request_autonomous_sourcing_persona_advance:v,'
  || 'resume_autonomous_sourcing_v2:v,update_role_weekly_approval_target:v',
  'the reads and the pure helpers are stable or immutable and every function that writes is volatile');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('pause_autonomous_sourcing_by_member', 'resume_autonomous_sourcing_v2',
      'request_autonomous_sourcing_extra_round')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'from app.autonomous_sourcing_settings as setting_row') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update')),
  3, 'the three Member doors that write the settings row take the Company for share, then the Role, then the settings');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'advance_autonomous_sourcing_persona_role'
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'skip locked') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'private.open_autonomous_sourcing_persona_cycle(') = 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'insert into app.outbox_events') = 0),
  1, 'the persona visit skips locked rows and opens nothing and writes no outbox row');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'open_autonomous_sourcing_next_persona_cycle'
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'private.open_autonomous_sourcing_persona_cycle(') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'skip locked') = 0),
  1, 'the next-round door waits for the settings row after the Role and opens through the persona open door');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid in (
      select pg_catalog.to_regprocedure(object_row.signature) from next_round_objects as object_row)
    and description_row.description like '%PRO-800%'), 20,
  'every door, helper and the trigger function names this change in its comment');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'enqueue_due_autonomous_sourcing_learning_runs'
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'pause_reason is null') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'member_paused') = 0),
  1, 'the learning sweep still lists by the stored pause only, so a hold never stops a lesson');

-- The settings columns, checks, index and trigger.
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || pg_catalog.format_type(attribute_row.atttypid, null),
    ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped and attribute_row.attnum >= (
      select position_row.attnum from pg_catalog.pg_attribute as position_row
      where position_row.attrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
        and position_row.attname = 'persona_mode')),
  'persona_mode:text,member_paused_at:timestamp with time zone,member_paused_by_member_id:uuid,'
  || 'extra_round_week_start:date,extra_round_requested_at:timestamp with time zone,'
  || 'extra_round_requested_by_member_id:uuid',
  'the settings table gains the five hold columns after the persona mode');
select is((select pg_catalog.string_agg(constraint_row.conname::text, ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
    and (constraint_row.conname like '%member_pause%' or constraint_row.conname like '%extra_round%')),
  'autonomous_sourcing_settings_extra_round_by_fkey,autonomous_sourcing_settings_extra_round_check,'
  || 'autonomous_sourcing_settings_member_pause_pair_check,autonomous_sourcing_settings_member_paused_by_fkey',
  'the new columns have these named constraints');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype <> 'r'), 0,
  'every foreign key of the settings table restricts deletes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
    and description_row.objsubid > 0 and description_row.description like 'PRO-800.%'), 5,
  'each of the five new columns has a comment naming this change');
select is((select pg_catalog.pg_get_indexdef(index_row.indexrelid) from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.autonomous_sourcing_review_decisions_role_decided_idx'::pg_catalog.regclass),
  'CREATE INDEX autonomous_sourcing_review_decisions_role_decided_idx ON app.autonomous_sourcing_review_decisions USING btree (role_id, decided_at)',
  'the decisions index counts a Role''s approvals by time');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
    and trigger_row.tgname = 'autonomous_sourcing_cycles_member_pause_guard'
    and trigger_row.tgenabled = 'O' and (trigger_row.tgtype & 2) = 2 and (trigger_row.tgtype & 4) = 4
    and (trigger_row.tgtype & 1) = 1),
  1, 'the guard is an enabled before-insert row trigger on the cycles');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.refuse_member_paused_autonomous_sourcing_cycle()'::pg_catalog.regprocedure
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'member_paused_at') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for share') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'weekly_approval_target') = 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'new.trigger') = 0),
  1, 'the guard reads only the Member''s pause under a share lock and ignores the target and the trigger');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'private.autonomous_sourcing_next_round_hold(') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'settings_record.pause_reason is not null')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'private.client_company_stage_known(') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'seniority_band_missing') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'sourcing_search_active') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'no_target_companies') > 0),
  1, 'the cycle gate reads the hold after the stored pause and keeps every earlier term');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid in (
      'private.list_autonomous_sourcing_roles_to_advance(integer)'::pg_catalog.regprocedure,
      'private.list_autonomous_sourcing_role_starts_to_open(integer)'::pg_catalog.regprocedure)
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'next_round_hold') = 0),
  2, 'the cron''s list and the start list are left as the earlier layers made them');


grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000037201');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000372' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The request key and the correlation id of attempt n.
create function pg_temp.rk(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(900 + p_n) $function$;
create function pg_temp.corr() returns uuid language sql immutable as $function$
  select pg_temp.tid(999) $function$;
grant execute on function pg_temp.tid(integer), pg_temp.rk(integer), pg_temp.corr() to public;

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
create function pg_temp.scene_as(p_role text, p_setup text, p_calls text[], p_after text default null)
returns text language plpgsql
as $function$
declare
  caller text := current_user;
  answers text[] := array[]::text[];
  call_sql text;
  one_answer text;
  joined text;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    execute pg_catalog.format('set local role %I', p_role);
    foreach call_sql in array p_calls loop
      execute call_sql into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end loop;
    set local role provena_migrator;
    if p_after is not null then
      execute p_after into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end if;
    joined := pg_catalog.array_to_string(answers, ' | ');
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
    when others then
      joined := pg_catalog.array_to_string(answers, ' | ') || ' | raised ' || sqlstate;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return joined;
end
$function$;
create function pg_temp.scene(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_worker', p_setup, p_calls, p_after) $function$;
create function pg_temp.scene_web(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_web', p_setup, p_calls, p_after) $function$;
create function pg_temp.scene_owner(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_migrator', p_setup, p_calls, p_after) $function$;
create function pg_temp.x(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text),
  pg_temp.scene_as(text, text, text[], text), pg_temp.scene(text, text[], text),
  pg_temp.scene_web(text, text[], text), pg_temp.scene_owner(text, text[], text) to public;



insert into auth.users (id) values ('00000000-0000-4000-8000-000000037202');
set local role provena_migrator;
update app.sending_policy set send_time_zone = 'UTC' where id;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000037201', 'nr-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000037202', 'nr-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Next Round Client', 'next-round-client', 'https://www.nextround.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'nr-fixture-21', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- Role p_n of a company. p_brain is ready (approved, a band, two target companies), unapproved (a
-- newer version is current), noband or notargets.
create function pg_temp.mk_role(p_n integer, p_company integer, p_created timestamptz, p_status text,
  p_brain text default 'ready') returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at, created_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Next Round Role ' || p_n::text,
    p_status::app.role_status, 'America/Toronto',
    case when p_status = 'draft' then null else p_created end,
    case when p_status = 'archived' then p_created end, p_created, pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'nr-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11),
    case when p_brain = 'noband' then null
      else '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb end);
  if p_brain <> 'notargets' then
    insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
      origin_kind, created_by_member_id)
    values (approved_id, 'target-1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'target-2', 'target_company', 'Brightwell', 1, 'human_authored', pg_temp.tid(11));
  end if;
  if p_brain = 'unapproved' then
    insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
      content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
    values (pg_temp.tid(p_n * 100 + 2), new_brain_id, 2, 'human_edit', 1, 'nr-v2-' || p_n::text,
      '{}'::jsonb, pg_temp.tid(11),
      '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
    update app.role_brains set current_version_id = pg_temp.tid(p_n * 100 + 2),
      latest_approved_version_id = approved_id where id = new_brain_id;
  else
    update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
    where id = new_brain_id;
  end if;
  -- A brief of the sources as they stand, for a Role whose Company has a stage and a Brain.
  if p_company = 21 and p_brain = 'ready' then
    insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
      company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
    values (pg_temp.tid(p_n * 100 + 71), pg_temp.tid(p_n * 100), 'role_brain', approved_id, pg_temp.tid(51),
      (select stage_row.lock_version from app.client_company_stages as stage_row
        where stage_row.company_id = pg_temp.tid(21)), 1,
      pg_catalog.jsonb_build_object('schemaVersion', 1,
        'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_n * 100), 'companyId', pg_temp.tid(21),
          'title', 'Next Round Role ' || p_n::text),
        'mustHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems')),
        'niceToHaves', '[]'::jsonb, 'antiPatterns', '[]'::jsonb, 'targetBackgrounds', '[]'::jsonb,
        'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
        'seniority', pg_catalog.jsonb_build_object(
          'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
          'texts', '[]'::jsonb),
        'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
          'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
          'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
            'fundingTotalUsd', null, 'growthBasisPoints', null))),
      pg_catalog.md5('nr-brief-' || p_n::text) || pg_catalog.md5('nr-brief-x-' || p_n::text));
  end if;
end
$function$;
create function pg_temp.mk_settings(p_n integer, p_mode text, p_enabled boolean, p_lock bigint default 1)
returns void language sql as $function$
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode, lock_version)
  values (pg_temp.tid(p_n * 100), p_enabled, pg_temp.tid(11), pg_catalog.now(), p_mode, p_lock)
$function$;



-- Role 1 is per_company and on; 2 is role_personas and on; 3 has no settings; 4 is a switched-off
-- role_personas Role a Member starts below; 5 is archived; 6 is per_company and on, kept for the
-- stored pauses.
select pg_temp.mk_role(1, 21, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(2, 21, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(3, 21, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(4, 21, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(5, 21, '2026-07-15 12:00:00+00', 'archived');
select pg_temp.mk_role(6, 21, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_settings(1, 'per_company', true);
select pg_temp.mk_settings(2, 'role_personas', true);
select pg_temp.mk_settings(4, 'role_personas', false, 3);
select pg_temp.mk_settings(6, 'per_company', true);
reset role;

-- ---------------------------------------------------------------------------
-- Helpers of the test
-- ---------------------------------------------------------------------------

create temporary table vector_input (v jsonb not null) on commit drop;
grant select on vector_input to public;

-- The Monday 00:00 UTC of this week, as an instant.
create function pg_temp.wk() returns timestamptz language sql as $function$
  select pg_temp.q($q$select pg_catalog.timezone('UTC', private.autonomous_sourcing_week_start(
    pg_catalog.transaction_timestamp(), 'UTC')::pg_catalog.timestamp)::text$q$)::timestamptz
$function$;
-- The hold read of Role n as hold:approved:target:extra round open, or none.
create function pg_temp.hold(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce((select coalesce(held.hold, '-') || ':' || held.approved::text
      || ':' || held.target::text || ':' || held.extra_round_open::text
    from private.autonomous_sourcing_next_round_hold(%L) as held), 'none')$q$, pg_temp.tid(p_role * 100)))
$function$;
-- The cycle gate's answer for Role n.
create function pg_temp.blk(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(private.autonomous_sourcing_cycle_blocker(%L), 'none')$q$,
    pg_temp.tid(p_role * 100)))
$function$;
-- The week's approvals of Role n.
create function pg_temp.wapp(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_week_approvals(%L,
    private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'), 'UTC')::text$q$,
    pg_temp.tid(p_role * 100)))
$function$;
-- The settings of Role n as paused:by:lock:reason:extra week:extra by.
create function pg_temp.sett(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce((select (setting_row.member_paused_at is not null)::text
      || ':' || (setting_row.member_paused_by_member_id is not distinct from %L)::text
      || ':' || setting_row.lock_version::text
      || ':' || coalesce(setting_row.pause_reason, '-')
      || ':' || coalesce(setting_row.extra_round_week_start::text, '-')
      || ':' || (setting_row.extra_round_requested_by_member_id is not distinct from %L)::text
      from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = %L), 'none')$q$,
    pg_temp.tid(11), pg_temp.tid(11), pg_temp.tid(p_role * 100)))
$function$;
-- The count of audit rows of an action for Role n.
create function pg_temp.aud(p_role integer, p_action text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
    where audit_row.action = %L and audit_row.resource_id = %L$q$, p_action, pg_temp.tid(p_role * 100)))
$function$;
-- The persona advance outbox rows of Role n.
create function pg_temp.obx(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.outbox_events as event_row
    where event_row.event_type = 'provena/autonomous-sourcing-persona-advance.requested.v1'
      and event_row.aggregate_id = %L$q$, pg_temp.tid(p_role * 100)))
$function$;
-- The newest cycle of Role n, and how many cycles it has.
create function pg_temp.cy(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = %L order by cycle_row.cycle_number desc limit 1$q$,
    pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.ncy(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles where role_id = %L',
    pg_temp.tid(p_role * 100)))
$function$;
-- A cycle of a per_company Role that a door did not open: an ended one by default.
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_status text default 'completed',
  p_trigger text default 'manual') returns uuid language plpgsql as $function$
declare
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_cycle_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_job_id, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    new_cycle_id, 'succeeded', 1, new_job_id::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, completed_at, reject_sample_drawn_at)
  select new_cycle_id, pg_temp.tid(p_role * 100), p_number, p_status, p_trigger,
    (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      order by policy_row.version_number desc limit 1),
    brain_row.latest_approved_version_id, new_job_id,
    case when p_status in ('completed', 'failed') then pg_catalog.now() end,
    case when p_status in ('completed', 'failed') then pg_catalog.now() end
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  return new_cycle_id;
end
$function$;
-- Opens a persona round of Role n for a request key by the persona round's own door, as the owner.
create function pg_temp.open_for(p_role integer, p_key uuid, p_trigger text default 'threshold')
returns text language sql as $function$
  select opened.outcome from private.open_autonomous_sourcing_persona_cycle(
    pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100 + 71), p_trigger, null, p_key, pg_temp.corr()) as opened
$function$;
-- Ends Role n's open cycle with its sample drawn.
create function pg_temp.end_cycle(p_role integer) returns text language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set status = 'completed',
    completed_at = pg_catalog.now(), reject_sample_drawn_at = pg_catalog.now()
    where role_id = %L and status not in ('completed', 'failed')$q$, pg_temp.tid(p_role * 100)))
$function$;
-- Ends the active build of Role n.
create function pg_temp.end_build(p_role integer) returns text language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
    set status = 'completed', completed_at = pg_catalog.now() where role_id = %L
      and status in ('queued', 'researching', 'confirming')$q$, pg_temp.tid(p_role * 100)))
$function$;

-- A persona for a target, the way the persona stage stores one.
create function pg_temp.pj(p_target uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'recommended',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
-- A target company, a persona and a planned search of one cycle: where results can be found.
create function pg_temp.mk_search(p_role integer, p_cycle uuid) returns uuid language plpgsql as $function$
declare
  target_id uuid := pg_catalog.gen_random_uuid();
  version_id uuid := pg_catalog.gen_random_uuid();
  search_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider_company_id, name, domain,
    source_group, rank, status)
  values (target_id, pg_temp.tid(p_role * 100), 'nr-' || p_role::text || '-' || target_id::text, 'Fixture Company',
    'fixture-' || p_role::text || '-' || pg_catalog.substr(target_id::text, 1, 8) || '.example.test',
    'recommended', 90, 'queued');
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select version_id, brain_row.role_id, target_id, 1, 'human_edit', 1, pg_temp.pj(target_id),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
    persona_version_id)
  values (search_id, pg_temp.tid(p_role * 100), p_cycle, target_id, version_id);
  return search_id;
end
$function$;
-- One judged, queued result of the cycle's search, which a Member can decide.
create function pg_temp.mk_result(p_role integer, p_cycle uuid, p_search uuid, p_label text,
  p_sample boolean default false)
returns uuid language plpgsql as $function$
declare
  person_ref uuid := pg_catalog.gen_random_uuid();
  snapshot_ref uuid := pg_catalog.gen_random_uuid();
  result_ref uuid := pg_catalog.gen_random_uuid();
  batch_ref uuid := pg_catalog.gen_random_uuid();
  search_row app.autonomous_sourcing_searches%rowtype;
  readings jsonb := case when p_sample then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
        'reading', 'not_met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null)) end;
begin
  select * into search_row from app.autonomous_sourcing_searches where id = p_search;
  insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || p_label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    profile_json, content_checksum, observed_at)
  values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || p_label,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status)
  values (result_ref, search_row.role_id, person_ref, snapshot_ref, p_cycle, p_search,
    search_row.target_company_id, 'awaiting_judgement');
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
    status, result_ids, attempt_count, settled_at)
  select batch_ref, search_row.role_id, p_cycle,
    coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1, 'persisted', array[result_ref], 1,
    pg_catalog.now()
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = p_cycle;
  insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id,
    attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
    reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version)
  select search_row.role_id, result_ref, p_cycle, batch_ref, 1, 'judged',
    case when p_sample then 'no' else 'maybe' end, case when p_sample then 'no' else 'maybe' end,
    readings, '[]'::jsonb, 'The profile fits the role as the Role Brain describes it.',
    (select prompt_row.id from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_judgement'),
    brain_row.latest_approved_version_id, snapshot_ref, 1
  from app.role_brains as brain_row where brain_row.role_id = search_row.role_id;
  update app.autonomous_sourcing_results set
    status = case when p_sample then 'hidden' else 'queued' end, reject_sample = p_sample
  where id = result_ref;
  return result_ref;
end
$function$;
-- A Member approves (or, with p_reject, rejects) a result by the review doors.
create function pg_temp.decide(p_role integer, p_result uuid, p_reject boolean default false,
  p_expected uuid default null) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  if p_reject then
    select * into r from private.reject_autonomous_sourcing_result(pg_temp.tid(11),
      '00000000-0000-4000-8000-000000037201', pg_temp.tid(p_role * 100), p_result,
      array['wrong_level'], null, 4200, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  else
    select * into r from private.approve_autonomous_sourcing_result(pg_temp.tid(11),
      '00000000-0000-4000-8000-000000037201', pg_temp.tid(p_role * 100), p_result, p_expected,
      '{}'::text[], null, 4200, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome;
end
$function$;
-- p_n results of a cycle, each decided by a Member (approved, or rejected with p_reject, and with
-- p_sample taken from the rejected sample); the outcomes joined.
create function pg_temp.approvals(p_role integer, p_cycle uuid, p_n integer, p_label text default 'a',
  p_reject boolean default false, p_sample boolean default false)
returns text language plpgsql as $function$
declare
  caller text := current_user;
  search_ref uuid;
  outcomes text[] := array[]::text[];
  index_value integer;
begin
  set local role provena_migrator;
  search_ref := pg_temp.mk_search(p_role, p_cycle);
  for index_value in 1..p_n loop
    outcomes := outcomes || pg_temp.decide(p_role, pg_temp.mk_result(p_role, p_cycle, search_ref,
      p_label || index_value::text, p_sample), p_reject);
  end loop;
  execute pg_catalog.format('set local role %I', caller);
  return pg_catalog.array_to_string(outcomes, ',');
end
$function$;
-- Sets the decided_at of the decision on the n-th result of Role n (the results of a call are named
-- label 1, label 2 and so on, and sorted by that name).
create function pg_temp.set_decided(p_role integer, p_position integer, p_at timestamptz)
returns text language plpgsql as $function$
declare
  caller text := current_user;
  target_id uuid;
begin
  set local role provena_migrator;
  select ordered.decision_id into target_id from (
    select decision_row.id as decision_id,
      pg_catalog.row_number() over (order by person_row.full_name, decision_row.id) as position
    from app.autonomous_sourcing_review_decisions as decision_row
    join app.people as person_row on person_row.id = decision_row.person_id
    where decision_row.role_id = pg_temp.tid(p_role * 100) and decision_row.supersedes_decision_id is null
  ) as ordered where ordered.position = p_position;
  alter table app.autonomous_sourcing_review_decisions disable trigger autonomous_sourcing_review_decisions_immutable;
  update app.autonomous_sourcing_review_decisions set decided_at = p_at where id = target_id;
  alter table app.autonomous_sourcing_review_decisions enable trigger autonomous_sourcing_review_decisions_immutable;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- The newest start of Role n, which is also the request key of its first round.
create function pg_temp.sid(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select start_row.id::text from app.autonomous_sourcing_role_starts as start_row
    where start_row.role_id = %L order by start_row.created_at desc, start_row.id desc limit 1$q$,
    pg_temp.tid(p_role * 100)))::uuid
$function$;
-- A later decision of a Member replaces the n-th approval of Role n (a rejection that supersedes it).
create function pg_temp.supersede(p_role integer, p_position integer) returns text language plpgsql as $function$
declare
  caller text := current_user;
  approved_row app.autonomous_sourcing_review_decisions%rowtype;
begin
  set local role provena_migrator;
  select ordered.* into approved_row from (
    select d.*, pg_catalog.row_number() over (order by d.decided_at, d.id) as position
    from app.autonomous_sourcing_review_decisions as d
    where d.role_id = pg_temp.tid(p_role * 100) and d.decision = 'approved') as ordered
  where ordered.position = p_position;
  insert into app.autonomous_sourcing_review_decisions (role_id, result_id, person_id, cycle_id, decision,
    quick_picks, judge_verdict, reject_sample, supersedes_decision_id, decided_by_member_id, judgement_id)
  values (approved_row.role_id, approved_row.result_id, approved_row.person_id, approved_row.cycle_id,
    'rejected', array['wrong_level'], approved_row.judge_verdict, approved_row.reject_sample,
    approved_row.id, pg_temp.tid(11), approved_row.judgement_id);
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- The Member-door wrappers: outcome and lock version and whether it replayed.
create function pg_temp.pause(p_role integer, p_lock bigint, p_key integer default 1,
  p_member integer default 11, p_auth uuid default '00000000-0000-4000-8000-000000037201')
returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.lock_version::text, '-') || ':' || door.was_replayed::text
  from private.pause_autonomous_sourcing_by_member(pg_temp.tid(p_member), p_auth, pg_temp.tid(p_role * 100),
    p_lock, pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
create function pg_temp.resume(p_role integer, p_lock bigint, p_key integer default 1,
  p_member integer default 11, p_auth uuid default '00000000-0000-4000-8000-000000037201')
returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.lifted, '-') || ':' || coalesce(door.lock_version::text, '-')
    || ':' || door.was_replayed::text
  from private.resume_autonomous_sourcing_v2(pg_temp.tid(p_member), p_auth, pg_temp.tid(p_role * 100),
    p_lock, pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
create function pg_temp.extra(p_role integer, p_lock bigint, p_key integer default 1,
  p_member integer default 11, p_auth uuid default '00000000-0000-4000-8000-000000037201')
returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.lock_version::text, '-') || ':' || door.was_replayed::text
  from private.request_autonomous_sourcing_extra_round(pg_temp.tid(p_member), p_auth, pg_temp.tid(p_role * 100),
    p_lock, pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
create function pg_temp.target(p_role integer, p_expected smallint, p_target smallint,
  p_member integer default 11, p_auth uuid default '00000000-0000-4000-8000-000000037201')
returns text language sql as $function$
  select door.outcome from private.update_role_weekly_approval_target(pg_temp.tid(p_member), p_auth,
    pg_temp.tid(p_role * 100), p_expected, p_target, pg_temp.corr()) as door
$function$;
-- The summary as one json document, and the advance v3 read, for Member 11.
create function pg_temp.summary(p_role integer) returns jsonb language sql as $function$
  select coalesce(door.summary_json, pg_catalog.to_jsonb(door.outcome))
  from private.load_autonomous_sourcing_role_summary(pg_temp.tid(11), '00000000-0000-4000-8000-000000037201',
    pg_temp.tid(p_role * 100)) as door
$function$;
create function pg_temp.adv3(p_role integer) returns jsonb language sql as $function$
  select coalesce(door.advance_json, pg_catalog.to_jsonb(door.outcome))
  from private.load_autonomous_sourcing_advance_v3(pg_temp.tid(11), '00000000-0000-4000-8000-000000037201',
    pg_temp.tid(p_role * 100)) as door
$function$;
-- The persona visit of Role n as outcome:state:hold:trigger.
create function pg_temp.visit(p_role integer) returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.state, '-') || ':' || coalesce(door.hold, '-')
    || ':' || coalesce(door.start_trigger, '-')
  from private.advance_autonomous_sourcing_persona_role(pg_temp.tid(p_role * 100), pg_temp.corr()) as door
$function$;
-- The next-round door for Role n and a request key as outcome:cycle opened.
create function pg_temp.nextc(p_role integer, p_key integer, p_trigger text default 'threshold')
returns text language sql as $function$
  select door.outcome || ':' || (door.cycle_id is not null)::text
  from private.open_autonomous_sourcing_next_persona_cycle(pg_temp.tid(p_role * 100),
    pg_temp.tid(p_role * 100 + 71), p_trigger, pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
-- The Roles the persona sweep lists, joined.
create function pg_temp.plist() returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(listed.role_id::text, ',' order by listed.role_id), '-')
  from private.list_autonomous_sourcing_persona_roles_to_advance(500) as listed
$function$;
-- Member 11 starts Role n by the Member's start door.
create function pg_temp.mstart(p_role integer, p_lock bigint, p_key integer default 1) returns text
language sql as $function$
  select door.outcome from private.start_autonomous_sourcing_role_personas(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000037201', pg_temp.tid(p_role * 100), p_lock, pg_temp.rk(p_key),
    pg_temp.corr()) as door
$function$;
grant execute on function pg_temp.wk(), pg_temp.hold(integer), pg_temp.blk(integer), pg_temp.wapp(integer),
  pg_temp.sett(integer), pg_temp.aud(integer, text), pg_temp.obx(integer), pg_temp.cy(integer),
  pg_temp.ncy(integer), pg_temp.mk_cycle(integer, integer, text, text), pg_temp.open_for(integer, uuid, text),
  pg_temp.end_cycle(integer), pg_temp.end_build(integer), pg_temp.pj(uuid), pg_temp.mk_search(integer, uuid),
  pg_temp.mk_result(integer, uuid, uuid, text, boolean), pg_temp.decide(integer, uuid, boolean, uuid),
  pg_temp.approvals(integer, uuid, integer, text, boolean, boolean), pg_temp.supersede(integer, integer), pg_temp.set_decided(integer, integer, timestamptz),
  pg_temp.pause(integer, bigint, integer, integer, uuid), pg_temp.resume(integer, bigint, integer, integer, uuid),
  pg_temp.extra(integer, bigint, integer, integer, uuid),
  pg_temp.target(integer, smallint, smallint, integer, uuid), pg_temp.summary(integer),
  pg_temp.adv3(integer), pg_temp.visit(integer), pg_temp.nextc(integer, integer, text), pg_temp.plist(),
  pg_temp.mstart(integer, bigint, integer), pg_temp.sid(integer) to public;


-- ---------------------------------------------------------------------------
-- The shared vectors, run through the SQL helpers exactly as the domain tests run them
-- ---------------------------------------------------------------------------

insert into vector_input (v) values ($next_round_vectors$
{
  "schemaVersion": 1,
  "weekStart": [
    {
      "name": "a Wednesday in UTC",
      "at": "2026-11-25T12:00:00Z",
      "timeZone": "UTC",
      "expected": "2026-11-23"
    },
    {
      "name": "Monday 00:00:00 UTC starts its own week",
      "at": "2026-11-23T00:00:00Z",
      "timeZone": "UTC",
      "expected": "2026-11-23"
    },
    {
      "name": "Sunday 23:59:59 UTC belongs to the week before",
      "at": "2026-11-22T23:59:59Z",
      "timeZone": "UTC",
      "expected": "2026-11-16"
    },
    {
      "name": "Sunday 23:59:59 in Chicago (CST) is still the old week",
      "at": "2026-11-23T05:59:59Z",
      "timeZone": "America/Chicago",
      "expected": "2026-11-16"
    },
    {
      "name": "Monday 00:00:00 in Chicago (CST) starts the new week",
      "at": "2026-11-23T06:00:00Z",
      "timeZone": "America/Chicago",
      "expected": "2026-11-23"
    },
    {
      "name": "the hour before the spring change in Chicago, a Sunday",
      "at": "2026-03-08T07:59:59Z",
      "timeZone": "America/Chicago",
      "expected": "2026-03-02"
    },
    {
      "name": "Sunday 23:59:59 in Chicago (CDT) the night after the spring change",
      "at": "2026-03-09T04:59:59Z",
      "timeZone": "America/Chicago",
      "expected": "2026-03-02"
    },
    {
      "name": "Monday 00:00:00 in Chicago (CDT) after the spring change",
      "at": "2026-03-09T05:00:00Z",
      "timeZone": "America/Chicago",
      "expected": "2026-03-09"
    },
    {
      "name": "Sunday 23:59:59 in Chicago (CST) after the fall change",
      "at": "2026-11-02T05:59:59Z",
      "timeZone": "America/Chicago",
      "expected": "2026-10-26"
    },
    {
      "name": "Monday 00:00:00 in Chicago (CST) after the fall change",
      "at": "2026-11-02T06:00:00Z",
      "timeZone": "America/Chicago",
      "expected": "2026-11-02"
    },
    {
      "name": "Auckland is already Monday while UTC is still Sunday",
      "at": "2026-11-22T11:30:00Z",
      "timeZone": "Pacific/Auckland",
      "expected": "2026-11-23"
    },
    {
      "name": "the same instant in UTC is the week before",
      "at": "2026-11-22T11:30:00Z",
      "timeZone": "UTC",
      "expected": "2026-11-16"
    },
    {
      "name": "a Friday on New Year's Day starts in December",
      "at": "2027-01-01T12:00:00Z",
      "timeZone": "UTC",
      "expected": "2026-12-28"
    },
    {
      "name": "the last Sunday of the year 2026 stays in the week of December 28",
      "at": "2027-01-03T23:00:00Z",
      "timeZone": "UTC",
      "expected": "2026-12-28"
    },
    {
      "name": "a leap day in 2028",
      "at": "2028-02-29T00:00:00Z",
      "timeZone": "UTC",
      "expected": "2028-02-28"
    }
  ],
  "hold": [
    {
      "name": "a pause wins at the target",
      "memberPaused": true,
      "approved": 3,
      "target": 3,
      "extraRoundOpen": false,
      "expected": "member_paused"
    },
    {
      "name": "a pause wins with nothing approved",
      "memberPaused": true,
      "approved": 0,
      "target": 3,
      "extraRoundOpen": false,
      "expected": "member_paused"
    },
    {
      "name": "a pause wins over an open extra round",
      "memberPaused": true,
      "approved": 3,
      "target": 3,
      "extraRoundOpen": true,
      "expected": "member_paused"
    },
    {
      "name": "two of three does not hold",
      "memberPaused": false,
      "approved": 2,
      "target": 3,
      "extraRoundOpen": false,
      "expected": null
    },
    {
      "name": "three of three holds",
      "memberPaused": false,
      "approved": 3,
      "target": 3,
      "extraRoundOpen": false,
      "expected": "weekly_target_met"
    },
    {
      "name": "four of three holds",
      "memberPaused": false,
      "approved": 4,
      "target": 3,
      "extraRoundOpen": false,
      "expected": "weekly_target_met"
    },
    {
      "name": "an open extra round lifts the target hold",
      "memberPaused": false,
      "approved": 3,
      "target": 3,
      "extraRoundOpen": true,
      "expected": null
    },
    {
      "name": "target one with none approved does not hold",
      "memberPaused": false,
      "approved": 0,
      "target": 1,
      "extraRoundOpen": false,
      "expected": null
    },
    {
      "name": "target one with one approved holds",
      "memberPaused": false,
      "approved": 1,
      "target": 1,
      "extraRoundOpen": false,
      "expected": "weekly_target_met"
    },
    {
      "name": "target fifty with forty-nine does not hold",
      "memberPaused": false,
      "approved": 49,
      "target": 50,
      "extraRoundOpen": false,
      "expected": null
    },
    {
      "name": "target fifty with fifty holds",
      "memberPaused": false,
      "approved": 50,
      "target": 50,
      "extraRoundOpen": false,
      "expected": "weekly_target_met"
    }
  ],
  "displayedPause": [
    {
      "name": "queue_full yields to the weekly target",
      "stored": "queue_full",
      "hold": "weekly_target_met",
      "expected": "weekly_target_met"
    },
    {
      "name": "low_approval yields to the weekly target",
      "stored": "low_approval",
      "hold": "weekly_target_met",
      "expected": "weekly_target_met"
    },
    {
      "name": "targets_exhausted yields to the weekly target",
      "stored": "targets_exhausted",
      "hold": "weekly_target_met",
      "expected": "weekly_target_met"
    },
    {
      "name": "monthly_cap_reached outranks the weekly target",
      "stored": "monthly_cap_reached",
      "hold": "weekly_target_met",
      "expected": "monthly_cap_reached"
    },
    {
      "name": "role_inactive outranks a Member pause",
      "stored": "role_inactive",
      "hold": "member_paused",
      "expected": "role_inactive"
    },
    {
      "name": "role_brain_not_approved outranks a Member pause",
      "stored": "role_brain_not_approved",
      "hold": "member_paused",
      "expected": "role_brain_not_approved"
    },
    {
      "name": "a Member pause outranks monthly_cap_reached",
      "stored": "monthly_cap_reached",
      "hold": "member_paused",
      "expected": "member_paused"
    },
    {
      "name": "a Member pause outranks queue_full",
      "stored": "queue_full",
      "hold": "member_paused",
      "expected": "member_paused"
    },
    {
      "name": "no stored reason shows a Member pause",
      "stored": null,
      "hold": "member_paused",
      "expected": "member_paused"
    },
    {
      "name": "no stored reason shows the weekly target",
      "stored": null,
      "hold": "weekly_target_met",
      "expected": "weekly_target_met"
    },
    {
      "name": "a stored reason with no hold stays",
      "stored": "queue_full",
      "hold": null,
      "expected": "queue_full"
    },
    {
      "name": "nothing stored and no hold shows nothing",
      "stored": null,
      "hold": null,
      "expected": null
    }
  ],
  "nextRound": [
    {
      "name": "a Role that is off is not scheduled",
      "enabled": false,
      "pauseReason": null,
      "state": "not_enabled",
      "expected": "not_scheduled"
    },
    {
      "name": "a Role that is off is not scheduled whatever else holds",
      "enabled": false,
      "pauseReason": "weekly_target_met",
      "state": "waiting_for_cycle",
      "expected": "not_scheduled"
    },
    {
      "name": "the weekly target holds until next week while a round runs",
      "enabled": true,
      "pauseReason": "weekly_target_met",
      "state": "waiting_for_cycle",
      "expected": "held_until_next_week"
    },
    {
      "name": "the weekly target holds until next week when paused",
      "enabled": true,
      "pauseReason": "weekly_target_met",
      "state": "paused",
      "expected": "held_until_next_week"
    },
    {
      "name": "a Member pause is paused",
      "enabled": true,
      "pauseReason": "member_paused",
      "state": "starting",
      "expected": "paused"
    },
    {
      "name": "a stored pause is paused",
      "enabled": true,
      "pauseReason": "queue_full",
      "state": "paused",
      "expected": "paused"
    },
    {
      "name": "a paused state with no reason is paused",
      "enabled": true,
      "pauseReason": null,
      "state": "paused",
      "expected": "paused"
    },
    {
      "name": "a round in flight waits for review",
      "enabled": true,
      "pauseReason": null,
      "state": "waiting_for_cycle",
      "expected": "when_reviewed"
    },
    {
      "name": "a round that is not decided enough waits for review",
      "enabled": true,
      "pauseReason": null,
      "state": "waiting_for_decisions",
      "expected": "when_reviewed"
    },
    {
      "name": "a Role ready to start starts shortly",
      "enabled": true,
      "pauseReason": null,
      "state": "starting",
      "expected": "starting_shortly"
    },
    {
      "name": "a learning run in flight starts shortly",
      "enabled": true,
      "pauseReason": null,
      "state": "waiting_for_learning",
      "expected": "starting_shortly"
    },
    {
      "name": "a target list build in flight starts shortly",
      "enabled": true,
      "pauseReason": null,
      "state": "waiting_for_target_list_build",
      "expected": "starting_shortly"
    },
    {
      "name": "a sourcing run in flight starts shortly",
      "enabled": true,
      "pauseReason": null,
      "state": "waiting_for_sourcing_run",
      "expected": "starting_shortly"
    },
    {
      "name": "a missing Company Brain is not scheduled",
      "enabled": true,
      "pauseReason": null,
      "state": "company_brain_missing",
      "expected": "not_scheduled"
    },
    {
      "name": "an unknown client stage is not scheduled",
      "enabled": true,
      "pauseReason": null,
      "state": "client_stage_unknown",
      "expected": "not_scheduled"
    },
    {
      "name": "a missing seniority band is not scheduled",
      "enabled": true,
      "pauseReason": null,
      "state": "seniority_band_missing",
      "expected": "not_scheduled"
    }
  ]
}
$next_round_vectors$::jsonb);

select is((select pg_catalog.jsonb_array_length(v -> 'weekStart') from vector_input), 15,
  'fifteen week start vectors are carried');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from vector_input, pg_catalog.jsonb_array_elements(v -> 'weekStart') as vec(entry)
  where private.autonomous_sourcing_week_start((vec.entry ->> 'at')::timestamptz, vec.entry ->> 'timeZone')::text
    is distinct from vec.entry ->> 'expected'$q$), '0',
  'every week start vector gives its Monday, across both daylight saving changes, the zone whose date differs and the year end');
select is((select pg_catalog.jsonb_array_length(v -> 'hold') from vector_input), 11,
  'eleven hold vectors are carried');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from vector_input, pg_catalog.jsonb_array_elements(v -> 'hold') as vec(entry)
  where private.autonomous_sourcing_hold_decision((vec.entry ->> 'memberPaused')::boolean,
      (vec.entry ->> 'approved')::integer, (vec.entry ->> 'target')::integer,
      (vec.entry ->> 'extraRoundOpen')::boolean)
    is distinct from vec.entry ->> 'expected'$q$), '0',
  'every hold vector gives its hold');
select is((select pg_catalog.jsonb_array_length(v -> 'displayedPause') from vector_input), 12,
  'twelve displayed pause vectors are carried');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from vector_input, pg_catalog.jsonb_array_elements(v -> 'displayedPause') as vec(entry)
  where private.autonomous_sourcing_displayed_pause(vec.entry ->> 'stored', vec.entry ->> 'hold')
    is distinct from vec.entry ->> 'expected'$q$), '0',
  'every displayed pause vector gives its pause');
select is((select pg_catalog.jsonb_array_length(v -> 'nextRound') from vector_input), 16,
  'sixteen next round vectors are carried');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from vector_input, pg_catalog.jsonb_array_elements(v -> 'nextRound') as vec(entry)
  where private.autonomous_sourcing_next_round_kind((vec.entry ->> 'enabled')::boolean,
      vec.entry ->> 'pauseReason', vec.entry ->> 'state')
    is distinct from vec.entry ->> 'expected'$q$), '0',
  'every next round vector gives its kind');
select is((select pg_catalog.count(distinct vec.entry ->> 'expected')::integer
  from vector_input, pg_catalog.jsonb_array_elements(v -> 'nextRound') as vec(entry)), 5,
  'the next round vectors give each of the five kinds');
select is(pg_temp.q($q$select private.autonomous_sourcing_week_start('2026-11-23T05:59:59Z'::timestamptz, 'America/Chicago')::text$q$), '2026-11-16',
  'the helper itself puts Sunday 23:59:59 in Chicago in the week before');
select is(pg_temp.q($q$select private.autonomous_sourcing_week_resets_at('2026-11-02'::date, 'America/Chicago')::text$q$),
  '2026-11-09 06:00:00+00', 'the reset is midnight of the next Monday on the local clock');
select is(pg_temp.q($q$select private.autonomous_sourcing_week_resets_at('2026-03-02'::date, 'America/Chicago')::text$q$),
  '2026-03-09 05:00:00+00', 'the reset follows the spring change, so the week is one hour short');
select is(pg_temp.q($q$select private.autonomous_sourcing_week_resets_at('2026-10-26'::date, 'America/Chicago')::text$q$),
  '2026-11-02 06:00:00+00', 'the reset follows the fall change, so the week is one hour long');
select is(pg_temp.q($q$select private.autonomous_sourcing_week_time_zone()$q$), 'UTC',
  'the week runs on the sending policy''s time zone');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.sending_policy where id$q$), '1',
  'the sending policy is a singleton row');


-- The base state: Role 1 (per_company) has an ended cycle; Role 2 (role_personas) has an ended round
-- opened by the persona round's own door. Both are decided enough, so each is ready for a threshold
-- round.
set local role provena_migrator;
do $base$
declare
  role_number integer;
begin
  -- Each Role has a company on its list that is still to be searched, so no Role is out of targets.
  foreach role_number in array array[1, 2, 4, 6] loop
    insert into app.autonomous_sourcing_target_companies (role_id, provider_company_id, name, domain,
      source_group, rank, status)
    values (pg_temp.tid(role_number * 100), 'nr-base-' || role_number::text, 'Base Company ' || role_number::text,
      'base-' || role_number::text || '.example.test', 'recommended', 1, 'queued');
  end loop;
  perform pg_temp.mk_cycle(1, 1);
  perform pg_temp.open_for(2, pg_temp.rk(2), 'auto_start');
  perform pg_temp.end_cycle(2);
  -- Both rounds are a day old, so a request made a minute ago comes after them.
  update app.autonomous_sourcing_cycles set created_at = created_at - interval '1 day'
  where role_id in (pg_temp.tid(100), pg_temp.tid(200));
  update app.autonomous_sourcing_settings set enabled_changed_at = enabled_changed_at - interval '2 days'
  where role_id in (pg_temp.tid(100), pg_temp.tid(200), pg_temp.tid(600));
end
$base$;
reset role;

-- ---------------------------------------------------------------------------
-- The week's approvals
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$, array[$q$select pg_temp.wapp(1)$q$]),
  '3', 'three approvals made now count three');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 2, 'a'); select pg_temp.approvals(1, pg_temp.cy(1), 3, 'r', true)$q$,
    array[$q$select pg_temp.wapp(1)$q$]),
  '2', 'rejections do not count');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3); select pg_temp.supersede(1, 2)$q$,
    array[$q$select pg_temp.wapp(1)$q$]),
  '2', 'an approval that a later decision replaced does not count');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 4);
    select pg_temp.set_decided(1, 1, pg_temp.wk() - interval '1 second');
    select pg_temp.set_decided(1, 2, pg_temp.wk());
    select pg_temp.set_decided(1, 3, pg_temp.wk() + interval '7 days' - interval '1 second');
    select pg_temp.set_decided(1, 4, pg_temp.wk() + interval '7 days')$q$,
    array[$q$select pg_temp.wapp(1)$q$]),
  '2', 'the week holds Monday 00:00:00 and stops one second before the next Monday: last week''s and next week''s approvals do not count');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 1, 's', false, true); select pg_temp.approvals(1, pg_temp.cy(1), 1, 'n')$q$,
    array[$q$select pg_temp.wapp(1)$q$,
      $q$select pg_catalog.count(*)::text from app.autonomous_sourcing_review_decisions where role_id = pg_temp.tid(100) and reject_sample and decision = 'approved'$q$]),
  '2 | 1', 'an approval of a rejected sample counts');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 2)$q$, array[$q$select pg_temp.wapp(6)$q$]),
  '0', 'another Role''s approvals are not counted');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(2, pg_temp.cy(2), 1, 'p')$q$, array[$q$select pg_temp.wapp(2)$q$]),
  '1', 'an approval of a persona Role counts the same');

-- ---------------------------------------------------------------------------
-- The hold
-- ---------------------------------------------------------------------------

select is(pg_temp.hold(1), '-:0:3:false', 'a Role with no approvals is not held');
select is(pg_temp.hold(3), 'none', 'a Role with no settings has no hold row');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 2)$q$, array[$q$select pg_temp.hold(1)$q$]),
  '-:2:3:false', 'two of three is not held');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$, array[$q$select pg_temp.hold(1)$q$]),
  'weekly_target_met:3:3:false', 'three of three holds the Role for the week');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    select pg_temp.set_decided(1, 1, pg_temp.wk() + interval '1 hour');
    select pg_temp.set_decided(1, 2, pg_temp.wk() + interval '2 hours');
    select pg_temp.set_decided(1, 3, pg_temp.wk() + interval '5 hours')$q$,
    array[$q$select (select held.held_since = pg_temp.wk() + interval '5 hours' from private.autonomous_sourcing_next_round_hold(pg_temp.tid(100)) as held)::text$q$]),
  'true', 'the hold dates from the approval that reached the target');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 4);
    select pg_temp.set_decided(1, 1, pg_temp.wk() + interval '1 hour');
    select pg_temp.set_decided(1, 2, pg_temp.wk() + interval '2 hours');
    select pg_temp.set_decided(1, 3, pg_temp.wk() + interval '5 hours');
    select pg_temp.set_decided(1, 4, pg_temp.wk() + interval '9 hours')$q$,
    array[$q$select (select held.held_since = pg_temp.wk() + interval '5 hours' from private.autonomous_sourcing_next_round_hold(pg_temp.tid(100)) as held)::text$q$]),
  'true', 'with more approvals than the target it still dates from the one that reached it');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    select pg_temp.set_decided(1, 1, pg_temp.wk() - interval '3 days');
    select pg_temp.set_decided(1, 2, pg_temp.wk() - interval '2 days');
    select pg_temp.set_decided(1, 3, pg_temp.wk() - interval '1 second')$q$,
    array[$q$select pg_temp.hold(1)$q$]),
  '-:0:3:false', 'a new week clears the hold by itself');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.roles set weekly_approval_target = 4 where id = pg_temp.tid(100)$q$,
    array[$q$select pg_temp.hold(1)$q$],
    $q$update app.roles set weekly_approval_target = 2 where id = pg_temp.tid(100); select pg_temp.hold(1)$q$),
  '-:3:4:false | weekly_target_met:3:2:false', 'raising the target releases the hold and lowering it holds');
select is(pg_temp.scene_owner(pg_catalog.format($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'),
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '1 minute', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(100)$q$, pg_temp.tid(11)),
    array[$q$select pg_temp.hold(1)$q$],
    $q$select pg_temp.mk_cycle(1, 2, 'queued', 'threshold'); select pg_temp.hold(1)$q$),
  '-:3:3:true | weekly_target_met:3:3:false', 'an extra round lifts the hold until a cycle is created after it');
select is(pg_temp.scene_owner(pg_catalog.format($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC') - 7,
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '8 days', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(100)$q$, pg_temp.tid(11)),
    array[$q$select pg_temp.hold(1)$q$]),
  'weekly_target_met:3:3:false', 'an extra round asked for in an earlier week lifts nothing');
select is(pg_temp.scene_owner(pg_catalog.format($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'),
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '1 minute', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(100);
    select pg_temp.mk_cycle(1, 2, 'completed', 'threshold')$q$, pg_temp.tid(11)),
    array[$q$select pg_temp.hold(1)$q$]),
  'weekly_target_met:3:3:false', 'a cycle created after the request uses it up');
select is(pg_temp.scene_owner(pg_catalog.format($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now() - interval '1 hour', member_paused_by_member_id = %L,
      extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'),
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '1 minute', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(100)$q$, pg_temp.tid(11), pg_temp.tid(11)),
    array[$q$select pg_temp.hold(1)$q$,
      $q$select (select held.held_since = setting_row.member_paused_at from private.autonomous_sourcing_next_round_hold(pg_temp.tid(100)) as held,
        app.autonomous_sourcing_settings as setting_row where setting_row.role_id = pg_temp.tid(100))::text$q$]),
  'member_paused:3:3:true | true', 'a Member''s pause outranks the target and an open extra round, and is held since it was set');

-- ---------------------------------------------------------------------------
-- The cycle gate and the guard
-- ---------------------------------------------------------------------------

select is(pg_temp.blk(1), 'none', 'a ready Role with no hold passes the gate');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.blk(1)$q$, $q$select pg_temp.sett(1)$q$]),
  'paused | false:false:1:-:-:false', 'the weekly target makes the gate answer paused and writes no pause reason');
select is(pg_temp.scene_owner($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select pg_temp.blk(1)$q$, $q$select pg_temp.sett(1)$q$]),
  'paused | true:true:1:-:-:false', 'a Member''s pause makes the gate answer paused and writes no pause reason');
select is(pg_temp.scene_owner(pg_catalog.format($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'),
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '1 minute', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(100)$q$, pg_temp.tid(11)),
    array[$q$select pg_temp.blk(1)$q$],
    $q$select pg_temp.mk_cycle(1, 2, 'completed', 'threshold'); select pg_temp.blk(1)$q$),
  'none | paused', 'an open extra round lets exactly one round past the gate');
select is(pg_temp.scene_owner($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now()
    where role_id = pg_temp.tid(100); select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.blk(1)$q$]),
  'paused', 'a stored pause is still the first answer');
select is(pg_temp.scene_owner($q$update app.autonomous_sourcing_settings set enabled = false where role_id = pg_temp.tid(100);
    select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.blk(1)$q$]),
  'not_enabled', 'a Role that is off still answers not_enabled before any hold');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.ncy(1)$q$, $q$select pg_temp.mk_cycle(1, 2, 'completed', 'manual') is not null$q$, $q$select pg_temp.ncy(1)$q$]),
  '1 | true | 2', 'a cycle row can still be written while the target holds, since the guard never looks at the target');
select is(pg_temp.scene_owner($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select pg_temp.trap($t$select pg_temp.mk_cycle(1, 2, 'queued', 'switch_on')$t$)$q$,
      $q$select pg_temp.trap($t$select pg_temp.mk_cycle(1, 2, 'queued', 'threshold')$t$)$q$,
      $q$select pg_temp.trap($t$select pg_temp.mk_cycle(1, 2, 'queued', 'manual')$t$)$q$,
      $q$select pg_temp.trap($t$select pg_temp.mk_cycle(1, 2, 'queued', 'auto_start')$t$)$q$]),
  '55000 | 55000 | 55000 | 55000', 'no cycle row of any trigger can be inserted while a Member''s pause is on');
select is(pg_temp.trap($t$select pg_temp.mk_cycle(1, 2, 'queued', 'threshold')$t$), 'ok',
  'the same insert passes when no pause is on');
select is(pg_temp.scene_owner($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select pg_temp.trap($t$select pg_temp.mk_cycle(6, 1, 'queued', 'threshold')$t$)$q$]),
  'ok', 'the guard reads the Role''s own row: another Role is not stopped');
select is(pg_temp.scene_owner($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select opened.outcome || ':' || (opened.opened_cycle_id is not null)::text from private.open_autonomous_sourcing_cycle(pg_temp.tid(100), pg_temp.corr(), 'threshold') as opened$q$,
      $q$select pg_temp.ncy(1)$q$]),
  'paused:false | 1', 'the per-company open door refuses a paused Role by its answer, without raising and without a cycle');
select is(pg_temp.scene_owner($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select opened.outcome || ':' || (opened.opened_cycle_id is not null)::text from private.open_autonomous_sourcing_cycle(pg_temp.tid(100), pg_temp.corr(), 'threshold') as opened$q$,
      $q$select pg_temp.ncy(1)$q$]),
  'paused:false | 1', 'the per-company open door also refuses a Role held by its weekly target');
select is(pg_temp.scene_owner(pg_catalog.format($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'),
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '1 minute', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(100)$q$, pg_temp.tid(11)),
    array[$q$select opened.outcome || ':' || (opened.opened_cycle_id is not null)::text from private.open_autonomous_sourcing_cycle(pg_temp.tid(100), pg_temp.corr(), 'threshold') as opened$q$,
      $q$select pg_temp.ncy(1)$q$,
      $q$select opened.outcome from private.open_autonomous_sourcing_cycle(pg_temp.tid(100), pg_temp.corr(), 'threshold') as opened$q$]),
  'opened:true | 2 | paused', 'with an extra round open the door opens one round, and the next call is held again');
select is(pg_temp.scene_owner($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles where role_id = pg_temp.tid(100) and status not in ('completed', 'failed')$q$,
      $q$select pg_temp.decide(1, pg_temp.mk_result(1, pg_temp.cy(1), pg_temp.mk_search(1, pg_temp.cy(1)), 'paused-review'))$q$,
      $q$select pg_temp.sett(1)$q$]),
  '0 | approved | true:true:1:-:-:false', 'a Member can still decide a result of a paused Role, and the pause is no stored reason');
select is(pg_temp.scene_owner($q$select pg_temp.mk_cycle(1, 2, 'searching', 'threshold');
    update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select status from app.autonomous_sourcing_cycles where role_id = pg_temp.tid(100) and cycle_number = 2$q$]),
  'searching', 'a pause leaves a round in flight alone');


-- ---------------------------------------------------------------------------
-- The persona sweep's doors
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select 1', array[$q$select pg_temp.plist() = pg_temp.tid(200)::text$q$]), 'true',
  'the persona sweep lists the Roles that are on in the persona mode, and no other');
select is(pg_temp.scene(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled = true where role_id = %L$q$, pg_temp.tid(400)),
    array[$q$select pg_temp.plist() = pg_temp.tid(200)::text || ',' || pg_temp.tid(400)::text$q$]), 'true',
  'a Role switched on joins the list in id order');
select is(pg_temp.scene(pg_catalog.format($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = %L
    where role_id = %L$q$, pg_temp.tid(11), pg_temp.tid(200)),
    array[$q$select pg_temp.plist() = pg_temp.tid(200)::text$q$]), 'true',
  'a Role held by a Member''s pause is still listed, so its stored pause is kept up to date');
select is(pg_temp.scene('select 1', array[$q$select pg_temp.trap($t$select * from private.list_autonomous_sourcing_persona_roles_to_advance(0)$t$)$q$,
    $q$select pg_temp.trap($t$select * from private.list_autonomous_sourcing_persona_roles_to_advance(501)$t$)$q$,
    $q$select pg_temp.trap($t$select * from private.list_autonomous_sourcing_persona_roles_to_advance(null)$t$)$q$]),
  '22023 | 22023 | 22023', 'a limit outside 1 to 500 is refused');

select is(pg_temp.scene('select 1', array[$q$select pg_temp.visit(2)$q$]), 'ready:starting:-:threshold',
  'a Role whose newest round ended and was decided enough is ready for a threshold round');
select is(pg_temp.scene('select 1', array[
    $q$select door.outcome || ':' || coalesce(door.state, '-') from private.advance_autonomous_sourcing_persona_role(pg_catalog.gen_random_uuid(), pg_temp.corr()) as door$q$,
    $q$select pg_temp.visit(3)$q$, $q$select pg_temp.visit(1)$q$, $q$select pg_temp.visit(4)$q$]),
  'not_found:- | not_enabled:not_enabled:-:- | not_role_personas:-:-:- | not_enabled:not_enabled:-:-',
  'a missing Role, a Role with no settings, a per-company Role and a Role that is off answer with their own words');
select is(pg_temp.scene('select 1', array[$q$select pg_temp.trap($t$select * from private.advance_autonomous_sourcing_persona_role(null, pg_temp.corr())$t$)$q$]),
  '22023', 'a null argument is refused');
select is(pg_temp.scene('select pg_temp.open_for(2, pg_temp.rk(30), $t$threshold$t$)',
    array[$q$select pg_temp.visit(2)$q$]), 'waiting:waiting_for_cycle:-:-',
  'a Role with a round in flight waits for it');
select is(pg_temp.scene($q$update app.roles set status = 'paused'::app.role_status where id = pg_temp.tid(200)$q$,
    array[$q$select pg_temp.visit(2)$q$, $q$select pg_temp.sett(2)$q$]),
  'paused:paused:-:- | false:false:2:role_inactive:-:false',
  'a pause condition is written as the stored pause, as the per-company visit writes it');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set pause_reason = 'role_inactive', paused_at = pg_catalog.now()
    where role_id = pg_temp.tid(200)$q$,
    array[$q$select pg_temp.visit(2)$q$, $q$select pg_temp.sett(2)$q$, $q$select pg_temp.aud(2, 'autonomous_sourcing.unpaused')$q$]),
  'ready:starting:-:threshold | false:false:2:-:-:false | 1',
  'a stored pause whose cause has gone is cleared with an audit row, and the visit goes on');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(200)$q$,
    array[$q$select pg_temp.visit(2)$q$, $q$select pg_temp.ncy(2)$q$, $q$select pg_temp.obx(2)$q$]),
  'held:starting:member_paused:threshold | 1 | 0', 'a Member''s pause makes the visit answer held and open nothing');
select is(pg_temp.scene($q$select pg_temp.approvals(2, pg_temp.cy(2), 3, 'p')$q$,
    array[$q$select pg_temp.visit(2)$q$, $q$select pg_temp.ncy(2)$q$, $q$select pg_temp.sett(2)$q$]),
  'held:starting:weekly_target_met:threshold | 1 | false:false:1:-:-:false',
  'the weekly target makes the visit answer held and writes no pause reason');
select is(pg_temp.scene(pg_catalog.format($q$select pg_temp.approvals(2, pg_temp.cy(2), 3, 'p');
    update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = %L
    where role_id = pg_temp.tid(200)$q$, pg_temp.tid(11)),
    array[$q$select pg_temp.visit(2)$q$]),
  'held:starting:member_paused:threshold', 'a pause is named before the target when both hold');
select is(pg_temp.scene(pg_catalog.format($q$select pg_temp.approvals(2, pg_temp.cy(2), 3, 'p');
    update app.autonomous_sourcing_settings set extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'),
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '1 minute', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(200)$q$, pg_temp.tid(11)),
    array[$q$select pg_temp.visit(2)$q$]),
  'ready:starting:-:threshold', 'an open extra round lets a held Role be ready again');
-- Waiting for the 80 percent: results of the ended round still undecided.
select is(pg_temp.scene($q$select pg_temp.mk_result(2, pg_temp.cy(2), pg_temp.mk_search(2, pg_temp.cy(2)), 'w1');
    select pg_temp.mk_result(2, pg_temp.cy(2), pg_temp.mk_search(2, pg_temp.cy(2)), 'w2')$q$,
    array[$q$select pg_temp.visit(2)$q$, $q$select pg_temp.ncy(2)$q$]),
  'waiting:waiting_for_decisions:-:- | 1', 'a round whose results are not decided enough is waited for, with or without a hold');
select is(pg_temp.scene($q$select pg_temp.mk_result(2, pg_temp.cy(2), pg_temp.mk_search(2, pg_temp.cy(2)), 'w1');
    update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(200)$q$,
    array[$q$select pg_temp.visit(2)$q$]),
  'waiting:waiting_for_decisions:-:-', 'a hold does not hide what the Role waits for');

-- A Member's start of Role 4 leaves a pending first round that belongs to the start, not to the sweep.
select is(pg_temp.scene_owner($q$select pg_temp.mstart(4, 3); select pg_temp.end_build(4)$q$,
    array[$q$select pg_temp.visit(4)$q$, $q$select pg_temp.ncy(4)$q$]),
  'waiting:starting:-:switch_on | 0', 'a Role whose first round has not ended since the switch waits for its start');
select is(pg_temp.scene_owner(pg_catalog.format($q$select pg_temp.mstart(4, 3); select pg_temp.end_build(4);
    select pg_temp.open_for(4, pg_temp.sid(4), 'switch_on'); select pg_temp.end_cycle(4)$q$),
    array[$q$select pg_temp.visit(4)$q$, $q$select pg_temp.ncy(4)$q$]),
  'waiting:starting:-:threshold | 1', 'a Role with a pending start waits even when a round has ended, so the sweep opens no round beside the start');
select is(pg_temp.scene_owner($q$select pg_temp.mstart(4, 3); select pg_temp.end_build(4);
    select pg_temp.open_for(4, pg_temp.sid(4), 'switch_on'); select pg_temp.end_cycle(4);
    update app.autonomous_sourcing_role_starts set status = 'cancelled', end_reason = 'restarted', ended_at = pg_catalog.now()
    where role_id = pg_temp.tid(400)$q$,
    array[$q$select pg_temp.visit(4)$q$]),
  'ready:starting:-:threshold', 'once the start is settled the same Role is ready for a threshold round');
select is(pg_temp.scene_owner($q$select pg_temp.mstart(4, 3); select pg_temp.end_build(4)$q$,
    array[$q$select pg_temp.pause(4, 4, 1)$q$,
      $q$select pg_temp.open_for(4, pg_temp.sid(4), 'switch_on')$q$,
      $q$select door.outcome || ':' || door.status from private.record_autonomous_sourcing_role_start_attempt(pg_temp.sid(4), 'paused', null, null, pg_temp.corr()) as door$q$,
      $q$select pg_temp.resume(4, 5, 2)$q$,
      $q$select pg_temp.open_for(4, pg_temp.sid(4), 'switch_on')$q$,
      $q$select door.outcome || ':' || door.status from private.record_autonomous_sourcing_role_start_attempt(pg_temp.sid(4), 'opened', pg_temp.cy(4), null, pg_temp.corr()) as door$q$]),
  'paused:5:false | paused | recorded:pending | resumed:member_paused:6:false | opened | recorded:opened',
  'a pending first round stays pending while a Member''s pause is on and opens on the first attempt after the Resume');
select is(pg_temp.scene_owner($q$select pg_temp.mstart(4, 3); select pg_temp.end_build(4);
    update app.roles set weekly_approval_target = 1 where id = pg_temp.tid(400)$q$,
    array[$q$select pg_temp.open_for(4, pg_temp.sid(4), 'switch_on')$q$]),
  'opened', 'a start''s first round is not held by an approval target nothing has reached');

-- The next-round door.
select is(pg_temp.scene('select 1', array[
    $q$select pg_temp.nextc(2, 40, 'manual')$q$, $q$select pg_temp.nextc(2, 40, 'switch_on')$q$,
    $q$select door.outcome from private.open_autonomous_sourcing_next_persona_cycle(pg_catalog.gen_random_uuid(), pg_temp.tid(271), 'threshold', pg_temp.rk(40), pg_temp.corr()) as door$q$,
    $q$select pg_temp.nextc(1, 40)$q$, $q$select pg_temp.nextc(3, 40)$q$, $q$select pg_temp.nextc(4, 40)$q$]),
  'invalid_request:false | invalid_request:false | role_not_found | not_role_personas:false | not_role_personas:false | not_enabled:false',
  'the next-round door refuses a trigger but threshold, a missing Role, another mode, a Role with no settings and a Role that is off');
select is(pg_temp.scene('select 1', array[
    $q$select pg_temp.trap($t$select * from private.open_autonomous_sourcing_next_persona_cycle(null, pg_temp.tid(271), 'threshold', pg_temp.rk(40), pg_temp.corr())$t$)$q$]),
  'ok', 'a null argument answers invalid_request and raises nothing');
select is(pg_temp.scene('select 1', array[$q$select pg_temp.nextc(2, 41)$q$, $q$select pg_temp.ncy(2)$q$,
    $q$select pg_temp.q($t$select cycle_row.trigger || ':' || cycle_row.persona_mode || ':' || (cycle_row.requested_by_member_id = pg_temp.tid(11))::text
      from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = pg_temp.tid(200) order by cycle_row.cycle_number desc limit 1$t$)$q$,
    $q$select pg_temp.q($t$select (job_row.idempotency_key = pg_temp.rk(41)::text)::text from app.job_runs as job_row where job_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1' and job_row.idempotency_key = pg_temp.rk(41)::text$t$)$q$]),
  'opened:true | 2 | threshold:role_personas:true | true',
  'the next-round door opens a threshold round through the persona open door, keyed by the request');
select is(pg_temp.scene('select 1', array[$q$select pg_temp.nextc(2, 41)$q$, $q$select pg_temp.nextc(2, 41)$q$, $q$select pg_temp.ncy(2)$q$,
    $q$select pg_temp.nextc(2, 42)$q$, $q$select pg_temp.ncy(2)$q$]),
  'opened:true | replayed:true | 2 | not_starting:false | 2',
  'a repeat of the request key replays the round, and a second round while one is open is not a threshold start');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(200)$q$, array[$q$select pg_temp.nextc(2, 43)$q$, $q$select pg_temp.ncy(2)$q$]),
  'held:false | 1', 'a Member''s pause makes the next-round door answer held and open nothing');
select is(pg_temp.scene($q$select pg_temp.approvals(2, pg_temp.cy(2), 3, 'p')$q$, array[$q$select pg_temp.nextc(2, 43)$q$, $q$select pg_temp.ncy(2)$q$]),
  'held:false | 1', 'so does the weekly target');
select is(pg_temp.scene(pg_catalog.format($q$select pg_temp.approvals(2, pg_temp.cy(2), 3, 'p');
    update app.autonomous_sourcing_settings set extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'),
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '1 minute', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(200)$q$, pg_temp.tid(11)),
    array[$q$select pg_temp.nextc(2, 43)$q$, $q$select pg_temp.visit(2)$q$]),
  'opened:true | waiting:waiting_for_cycle:-:-', 'with an extra round open the held Role opens one round, and is then waiting for it');
select is(pg_temp.scene($q$select pg_temp.mk_result(2, pg_temp.cy(2), pg_temp.mk_search(2, pg_temp.cy(2)), 'w1');
    select pg_temp.mk_result(2, pg_temp.cy(2), pg_temp.mk_search(2, pg_temp.cy(2)), 'w2')$q$,
    array[$q$select pg_temp.nextc(2, 44)$q$]),
  'not_starting:false', 'a round whose results are not decided enough is not a threshold start');
select is(pg_temp.scene('select 1', array[
    $q$select door.outcome || ':' || (door.cycle_id is not null)::text from private.open_autonomous_sourcing_next_persona_cycle(pg_temp.tid(200), pg_temp.tid(299), 'threshold', pg_temp.rk(45), pg_temp.corr()) as door$q$,
    $q$select pg_temp.ncy(2)$q$]),
  'brief_stale:false | 1', 'a refusal of the persona open door passes through the next-round door');
select is(pg_temp.scene($q$update app.roles set status = 'paused'::app.role_status where id = pg_temp.tid(200)$q$,
    array[$q$select pg_temp.nextc(2, 46)$q$]),
  'not_starting:false', 'a Role whose state is a pause is not a threshold start');


-- ---------------------------------------------------------------------------
-- A Member's pause
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 1)$q$, $q$select pg_temp.sett(1)$q$,
    $q$select pg_temp.aud(1, 'autonomous_sourcing.member_paused')$q$, $q$select pg_temp.blk(1)$q$]),
  'paused:2:false | true:true:2:-:-:false | 1 | paused',
  'a Member pauses a Role: the columns are set, the lock version moves, one audit row is written and no pause reason');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 1)$q$, $q$select pg_temp.pause(1, 1)$q$,
    $q$select pg_temp.aud(1, 'autonomous_sourcing.member_paused')$q$]),
  'paused:2:false | replayed:2:true | 1', 'a repeat of the finished request replays and writes nothing more');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 1)$q$, $q$select pg_temp.pause(1, 2)$q$,
    $q$select pg_temp.pause(1, 2, 2)$q$]),
  'paused:2:false | idempotency_conflict:2:false | already_paused:2:false',
  'the same key for another request conflicts, and a new key on a paused Role is already_paused');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 9)$q$, $q$select pg_temp.sett(1)$q$]),
  'state_conflict:1:false | false:false:1:-:-:false', 'another lock version is a state conflict and changes nothing');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(3, 0)$q$, $q$select pg_temp.pause(4, 3)$q$,
    $q$select pg_temp.pause(99, 1)$q$]),
  'not_enabled:-:false | not_enabled:3:false | role_not_found:-:false',
  'a Role with no settings or switched off cannot be paused, and a Role that does not exist is not found');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 1, 1, 12, '00000000-0000-4000-8000-000000037202')$q$,
    $q$select pg_temp.pause(1, 1, 1, 11, '00000000-0000-4000-8000-000000037202')$q$,
    $q$select pg_temp.pause(1, -1)$q$, $q$select pg_temp.sett(1)$q$]),
  'actor_forbidden:-:false | actor_forbidden:-:false | invalid_request:-:false | false:false:1:-:-:false',
  'a revoked Member, a wrong pair and a negative lock version are refused and write nothing');
select is(pg_temp.scene_web($q$select pg_temp.mk_cycle(1, 2, 'searching', 'threshold')$q$,
    array[$q$select pg_temp.pause(1, 1)$q$, $q$select pg_temp.q($t$select status from app.autonomous_sourcing_cycles where role_id = pg_temp.tid(100) and cycle_number = 2$t$)$q$]),
  'paused:2:false | searching', 'a round in flight keeps running');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 1)$q$, $q$select pg_temp.pause(2, 1, 2)$q$,
    $q$select pg_temp.q($t$select pg_temp.visit(2)$t$)$q$]),
  'paused:2:false | paused:2:false | held:starting:member_paused:threshold',
  'a Member pauses a persona Role, and its next visit is held');

-- ---------------------------------------------------------------------------
-- Resume
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 1)$q$, $q$select pg_temp.resume(1, 2, 2)$q$,
    $q$select pg_temp.sett(1)$q$, $q$select pg_temp.aud(1, 'autonomous_sourcing.member_resumed')$q$, $q$select pg_temp.obx(1)$q$,
    $q$select pg_temp.blk(1)$q$]),
  'paused:2:false | resumed:member_paused:3:false | false:false:3:-:-:false | 1 | 0 | none',
  'Resume lifts a Member''s pause, with one audit row and no event for a per-company Role');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(2, 1)$q$, $q$select pg_temp.resume(2, 2, 2)$q$,
    $q$select pg_temp.obx(2)$q$,
    $q$select pg_temp.q($t$select (select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(event_row.payload_json) as key)::text
      from app.outbox_events as event_row where event_row.event_type = 'provena/autonomous-sourcing-persona-advance.requested.v1' and event_row.aggregate_id = pg_temp.tid(200)$t$)$q$,
    $q$select pg_temp.q($t$select (event_row.payload_json ->> 'roleId' = pg_temp.tid(200)::text and event_row.payload_json ->> 'recordId' = pg_temp.tid(200)::text
        and event_row.payload_json ->> 'companyId' = pg_temp.tid(21)::text and event_row.payload_schema_version = 1
        and event_row.aggregate_type = 'autonomous_sourcing_settings'
        and event_row.idempotency_key = 'autonomous-sourcing-persona-advance.requested.v1:' || (event_row.payload_json ->> 'outboxEventId'))::text
      from app.outbox_events as event_row where event_row.event_type = 'provena/autonomous-sourcing-persona-advance.requested.v1' and event_row.aggregate_id = pg_temp.tid(200)$t$)$q$]),
  'paused:2:false | resumed:member_paused:3:false | 1 | {candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion} | true',
  'Resume of a persona Role writes one event with the envelope''s keys and ids only');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 1)$q$, $q$select pg_temp.resume(1, 2, 2)$q$,
    $q$select pg_temp.resume(1, 2, 2)$q$, $q$select pg_temp.aud(1, 'autonomous_sourcing.member_resumed')$q$,
    $q$select pg_temp.resume(1, 5, 2)$q$]),
  'paused:2:false | resumed:member_paused:3:false | replayed:member_paused:3:true | 1 | idempotency_conflict:-:3:false',
  'a repeat of the finished request replays with the pause it lifted, and the same key for another lock version conflicts');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.pause(1, 1)$q$, $q$select pg_temp.resume(1, 1, 2)$q$,
    $q$select pg_temp.sett(1)$q$]),
  'paused:2:false | state_conflict:-:2:false | true:true:2:-:-:false',
  'a stale lock version cannot lift a pause');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.resume(1, 1)$q$, $q$select pg_temp.resume(3, 0, 2)$q$,
    $q$select pg_temp.resume(4, 3, 3)$q$, $q$select pg_temp.resume(99, 1, 4)$q$,
    $q$select pg_temp.resume(1, 1, 5, 12, '00000000-0000-4000-8000-000000037202')$q$, $q$select pg_temp.resume(1, -1, 6)$q$]),
  'not_paused:-:1:false | not_enabled:-:-:false | not_enabled:-:3:false | role_not_found:-:-:false | actor_forbidden:-:-:false | invalid_request:-:-:false',
  'nothing to lift, no settings, a Role that is off, no Role, a revoked Member and a bad lock version');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now()
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select pg_temp.resume(1, 1)$q$, $q$select pg_temp.q($t$select setting_row.pause_override_reason || ':' || setting_row.pause_override_cycle_number::text
      from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = pg_temp.tid(100)$t$)$q$,
      $q$select pg_temp.aud(1, 'autonomous_sourcing.resumed')$q$, $q$select pg_temp.obx(1)$q$]),
  'resumed:queue_full:2:false | queue_full:1 | 1 | 0', 'a stored queue_full pause is lifted through the existing Resume, which writes its own audit row');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'low_approval', paused_at = pg_catalog.now()
    where role_id = pg_temp.tid(200)$q$,
    array[$q$select pg_temp.resume(2, 1)$q$, $q$select pg_temp.obx(2)$q$]),
  'resumed:low_approval:2:false | 1', 'a lifted stored pause of a persona Role also asks the sweep to visit it');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'monthly_cap_reached', paused_at = pg_catalog.now()
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select pg_temp.resume(1, 1)$q$, $q$select pg_temp.sett(1)$q$, $q$select pg_temp.obx(1)$q$]),
  'not_overridable:-:1:false | false:false:1:monthly_cap_reached:-:false | 0',
  'a pause only a change of state clears is not overridable');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now()
    where role_id = pg_temp.tid(200)$q$,
    array[$q$select pg_temp.pause(2, 1)$q$, $q$select pg_temp.resume(2, 2, 2)$q$, $q$select pg_temp.sett(2)$q$,
      $q$select pg_temp.resume(2, 3, 3)$q$, $q$select pg_temp.sett(2)$q$, $q$select pg_temp.obx(2)$q$]),
  'paused:2:false | resumed:member_paused:3:false | false:false:3:queue_full:-:false | resumed:queue_full:4:false | false:false:4:-:-:false | 2',
  'with both, the first Resume lifts the Member''s pause and the second the stored pause');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now()
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select pg_temp.resume(1, 1, 7)$q$, $q$select pg_temp.resume(1, 1, 7)$q$]),
  'resumed:queue_full:2:false | replayed:-:2:true', 'a repeat of the stored pause''s Resume is answered by the existing door');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now()
    where role_id = pg_temp.tid(100)$q$,
    array[$q$select pg_temp.resume(1, 1, 7)$q$, $q$select pg_temp.pause(1, 2, 8)$q$, $q$select pg_temp.resume(1, 1, 7)$q$,
      $q$select pg_temp.sett(1)$q$]),
  'resumed:queue_full:2:false | paused:3:false | replayed:-:2:true | true:true:3:-:-:false',
  'a retry of a finished Resume never lifts a pause a Member set in between');

-- ---------------------------------------------------------------------------
-- One more round
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 2)$q$,
    array[$q$select pg_temp.extra(1, 1)$q$, $q$select pg_temp.sett(1)$q$]),
  'not_held:1:false | false:false:1:-:-:false', 'with the target not reached there is nothing to lift');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.blk(1)$q$, $q$select pg_temp.extra(1, 1)$q$, $q$select pg_temp.hold(1)$q$, $q$select pg_temp.blk(1)$q$,
      $q$select pg_temp.sett(1)$q$, $q$select pg_temp.aud(1, 'autonomous_sourcing.extra_round_requested')$q$, $q$select pg_temp.obx(1)$q$]),
  'paused | requested:2:false | -:3:3:true | none | false:false:2:-:' || (select pg_catalog.date_trunc('week', pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::date::text) || ':true | 1 | 0',
  'a Member asks for one more round: the hold lifts, the week and the Member are recorded and one audit row is written');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.extra(1, 1)$q$, $q$select pg_temp.extra(1, 1)$q$, $q$select pg_temp.extra(1, 2, 2)$q$,
      $q$select pg_temp.extra(1, 5)$q$, $q$select pg_temp.aud(1, 'autonomous_sourcing.extra_round_requested')$q$]),
  'requested:2:false | replayed:2:true | already_requested:2:false | idempotency_conflict:2:false | 1',
  'a repeat replays, a second request while one is unused is already_requested, and the same key for another request conflicts');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.extra(1, 9)$q$, $q$select pg_temp.sett(1)$q$]),
  'state_conflict:1:false | false:false:1:-:-:false', 'another lock version is a state conflict');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.extra(1, 1)$q$,
      $q$select pg_temp.x($t$update app.autonomous_sourcing_settings set extra_round_requested_at = extra_round_requested_at - interval '3 hours'
        where role_id = pg_temp.tid(100)$t$)$q$,
      $q$select pg_temp.q($t$select (pg_temp.mk_cycle(1, 2, 'completed', 'threshold') is not null)::text$t$)$q$,
      $q$select pg_temp.x($t$update app.autonomous_sourcing_cycles set created_at = created_at - interval '1 hour' where role_id = pg_temp.tid(100) and cycle_number = 2$t$)$q$,
      $q$select pg_temp.hold(1)$q$, $q$select pg_temp.extra(1, 2, 2)$q$, $q$select pg_temp.hold(1)$q$]),
  'requested:2:false | done | true | done | weekly_target_met:3:3:false | requested:3:false | -:3:3:true',
  'a request is used up by the next round, and the Member may ask again');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3); select pg_temp.pause(1, 1)$q$,
    array[$q$select pg_temp.extra(1, 2)$q$]),
  'member_paused:2:false', 'a Member''s pause refuses the request');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.extra(3, 0)$q$, $q$select pg_temp.extra(4, 3, 2)$q$, $q$select pg_temp.extra(99, 1, 3)$q$,
    $q$select pg_temp.extra(1, 1, 4, 12, '00000000-0000-4000-8000-000000037202')$q$, $q$select pg_temp.extra(1, -1, 5)$q$]),
  'not_enabled:-:false | not_enabled:3:false | role_not_found:-:false | actor_forbidden:-:false | invalid_request:-:false',
  'no settings, a Role that is off, no Role, a revoked Member and a bad lock version');
select is(pg_temp.scene_web($q$select pg_temp.approvals(2, pg_temp.cy(2), 3, 'p')$q$,
    array[$q$select pg_temp.q($t$select pg_temp.visit(2)$t$)$q$, $q$select pg_temp.extra(2, 1)$q$, $q$select pg_temp.obx(2)$q$,
      $q$select pg_temp.q($t$select pg_temp.visit(2)$t$)$q$]),
  'held:starting:weekly_target_met:threshold | requested:2:false | 1 | ready:starting:-:threshold',
  'a request for a persona Role writes the event and lets the sweep''s next visit find it ready');

-- ---------------------------------------------------------------------------
-- The weekly approval target
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.target(1, 3::smallint, 5::smallint)$q$,
    $q$select pg_temp.q($t$select role_row.weekly_approval_target::text || ':' || role_row.lock_version::text from app.roles as role_row where role_row.id = pg_temp.tid(100)$t$)$q$,
    $q$select pg_temp.q($t$select audit_row.before_json::text || audit_row.after_json::text from app.audit_events as audit_row where audit_row.action = 'role.weekly_approval_target_updated' and audit_row.resource_id = pg_temp.tid(100)$t$)$q$]),
  'updated | 5:1 | {"weeklyApprovalTarget": 3}{"weeklyApprovalTarget": 5}',
  'a Member sets the target: the Role''s number and lock version move and one audit row holds the old and new numbers');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.target(1, 3::smallint, 3::smallint)$q$, $q$select pg_temp.aud(1, 'role.weekly_approval_target_updated')$q$,
    $q$select pg_temp.target(1, 4::smallint, 5::smallint)$q$, $q$select pg_temp.target(1, 3::smallint, 50::smallint)$q$, $q$select pg_temp.target(1, 50::smallint, 1::smallint)$q$]),
  'unchanged | 0 | conflict | updated | updated', 'an unchanged target writes nothing, a stale expected target conflicts, and 1 and 50 are valid');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.target(1, 3::smallint, 0::smallint)$q$, $q$select pg_temp.target(1, 3::smallint, 51::smallint)$q$,
    $q$select pg_temp.target(1, 3::smallint, null)$q$, $q$select pg_temp.target(1, null, 4::smallint)$q$, $q$select pg_temp.target(1, 0::smallint, 4::smallint)$q$,
    $q$select pg_temp.q($t$select weekly_approval_target::text from app.roles where id = pg_temp.tid(100)$t$)$q$]),
  'invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | 3',
  'a target outside 1 to 50 and a missing value are refused and write nothing');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.target(5, 3::smallint, 4::smallint)$q$, $q$select pg_temp.target(99, 3::smallint, 4::smallint)$q$,
    $q$select pg_temp.target(1, 3::smallint, 4::smallint, 12, '00000000-0000-4000-8000-000000037202')$q$,
    $q$select pg_temp.target(1, 3::smallint, 4::smallint, 11, '00000000-0000-4000-8000-000000037202')$q$,
    $q$select pg_temp.aud(1, 'role.weekly_approval_target_updated')$q$]),
  'not_found | not_found | actor_forbidden | actor_forbidden | 0',
  'an archived Role, no Role, a revoked Member and a wrong pair are refused and write nothing');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$,
    array[$q$select pg_temp.hold(1)$q$, $q$select pg_temp.target(1, 3::smallint, 4::smallint)$q$, $q$select pg_temp.hold(1)$q$,
      $q$select pg_temp.blk(1)$q$]),
  'weekly_target_met:3:3:false | updated | -:3:4:false | none', 'raising the target releases the hold at once');


-- ---------------------------------------------------------------------------
-- The summary read
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web('select 1', array[
    $q$select (select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(pg_temp.summary(1)) as key)::text$q$,
    $q$select (select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(pg_temp.summary(1) -> 'week') as key)::text$q$,
    $q$select (select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(pg_temp.summary(1) -> 'spend') as key)::text$q$,
    $q$select (select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(pg_temp.summary(1) -> 'cycle') as key)::text$q$]),
  '{awaitingReview,cycle,enabled,lockVersion,next,pause,personaMode,roleId,spend,state,week} | {approved,extraRound,resetsAt,startsOn,target,timeZone} | {capIsPolicyDefault,capMicroUsd,monthMicroUsd,monthResetsAt} | {completedAt,cycleNumber,startedAt,status,stopReason,trigger}',
  'the summary has exactly these keys');
select is(pg_temp.scene_web('select 1', array[
    $q$select (pg_temp.summary(1) -> 'next')::text || ' ' || (pg_temp.summary(1) -> 'state')::text || ' ' || (pg_temp.summary(1) -> 'pause')::text$q$,
    $q$select (pg_temp.summary(1) -> 'enabled')::text || ' ' || (pg_temp.summary(1) -> 'personaMode')::text || ' ' || (pg_temp.summary(1) -> 'lockVersion')::text$q$,
    $q$select (pg_temp.summary(1) -> 'cycle' -> 'cycleNumber')::text || ' ' || (pg_temp.summary(1) -> 'cycle' -> 'status')::text || ' ' || (pg_temp.summary(1) -> 'awaitingReview')::text$q$,
    $q$select (pg_temp.summary(1) -> 'week' -> 'approved')::text || '/' || (pg_temp.summary(1) -> 'week' -> 'target')::text || ' ' || (pg_temp.summary(1) -> 'week' -> 'timeZone')::text || ' ' || (pg_temp.summary(1) -> 'week' -> 'extraRound')::text$q$,
    $q$select ((pg_temp.summary(1) -> 'week' ->> 'startsOn')::date = (pg_temp.wk() at time zone 'UTC')::date and (pg_temp.summary(1) -> 'week' ->> 'resetsAt')::timestamptz = pg_temp.wk() + interval '7 days')::text$q$]),
  '"starting_shortly" "starting" null | true "per_company" 1 | 1 "completed" 0 | 0/3 "UTC" null | true',
  'a ready Role reads starting shortly, with no pause, its newest cycle, the week and the target');
select is(pg_temp.scene_web('select 1', array[
    $q$select (pg_temp.summary(3) -> 'next')::text || ' ' || (pg_temp.summary(3) -> 'enabled')::text || ' ' || (pg_temp.summary(3) -> 'personaMode')::text
      || ' ' || (pg_temp.summary(3) -> 'lockVersion')::text || ' ' || (pg_temp.summary(3) -> 'cycle')::text || ' ' || (pg_temp.summary(3) -> 'pause')::text$q$,
    $q$select (pg_temp.summary(4) -> 'next')::text || ' ' || (pg_temp.summary(4) -> 'personaMode')::text || ' ' || (pg_temp.summary(4) -> 'state')::text$q$,
    $q$select (pg_temp.summary(2) -> 'next')::text || ' ' || (pg_temp.summary(2) -> 'personaMode')::text$q$]),
  '"not_scheduled" false "per_company" 0 null null | "not_scheduled" "role_personas" "not_enabled" | "starting_shortly" "role_personas"',
  'a Role with no settings or switched off is not scheduled, and a persona Role is read as it is');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.summary(1) -> 'pause' ->> 'reason') || ' ' || (pg_temp.summary(1) -> 'pause' ->> 'resumable') || ' ' || (pg_temp.summary(1) ->> 'next') || ' ' || (pg_temp.summary(1) ->> 'state')$q$,
    $q$select ((pg_temp.summary(1) -> 'pause' ->> 'since')::timestamptz = pg_temp.q($t$select member_paused_at::text from app.autonomous_sourcing_settings where role_id = pg_temp.tid(100)$t$)::timestamptz)::text$q$]),
  'member_paused true paused starting | true',
  'a Member''s pause is the pause shown, since when it was set, and Resume can lift it');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$, array[
    $q$select (pg_temp.summary(1) -> 'pause' ->> 'reason') || ' ' || (pg_temp.summary(1) -> 'pause' ->> 'resumable') || ' ' || (pg_temp.summary(1) ->> 'next')$q$,
    $q$select (pg_temp.summary(1) -> 'week' ->> 'approved') || '/' || (pg_temp.summary(1) -> 'week' ->> 'target')$q$,
    $q$select ((pg_temp.summary(1) -> 'week' ->> 'resetsAt')::timestamptz = pg_temp.wk() + interval '7 days')::text$q$]),
  'weekly_target_met false held_until_next_week | 3/3 | true',
  'the weekly target is the pause shown, held until next week, with the Monday it resets, and Resume does not lift it');
select is(pg_temp.scene_web(pg_catalog.format($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set extra_round_week_start = private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'UTC'),
      extra_round_requested_at = pg_catalog.transaction_timestamp() - interval '1 minute', extra_round_requested_by_member_id = %L
    where role_id = pg_temp.tid(100)$q$, pg_temp.tid(11)), array[
    $q$select coalesce(pg_temp.summary(1) -> 'pause' ->> 'reason', 'none') || ' ' || (pg_temp.summary(1) -> 'week' -> 'extraRound' -> 'open')::text
      || ' ' || ((pg_temp.summary(1) -> 'week' -> 'extraRound' ->> 'requestedByMemberId') = pg_temp.tid(11)::text)::text$q$]),
  'none true true', 'an open extra round shows no pause and says who asked');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'role_inactive', paused_at = pg_catalog.now(),
      member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11) where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.summary(1) -> 'pause' ->> 'reason') || ' ' || (pg_temp.summary(1) -> 'pause' ->> 'resumable') || ' ' || (pg_temp.summary(1) ->> 'state')$q$]),
  'role_inactive false paused', 'a stored role_inactive comes before a Member''s pause in what is shown');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now() where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.summary(1) -> 'pause' ->> 'reason') || ' ' || (pg_temp.summary(1) ->> 'next')$q$]),
  'weekly_target_met held_until_next_week', 'the weekly target comes before a stored queue_full');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now() where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.summary(1) -> 'pause' ->> 'reason') || ' ' || (pg_temp.summary(1) -> 'pause' ->> 'resumable') || ' ' || (pg_temp.summary(1) ->> 'next') || ' ' || (pg_temp.summary(1) ->> 'state')$q$]),
  'queue_full true paused paused', 'a stored pause alone reads paused and can be resumed');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'monthly_cap_reached', paused_at = pg_catalog.now(),
      member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11) where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.summary(1) -> 'pause' ->> 'reason')$q$]),
  'member_paused', 'a Member''s pause comes before the monthly cap');
select is(pg_temp.scene_web($q$select pg_temp.open_for(2, pg_temp.rk(31), 'threshold')$q$, array[
    $q$select (pg_temp.summary(2) ->> 'next') || ' ' || (pg_temp.summary(2) ->> 'state') || ' ' || (pg_temp.summary(2) -> 'cycle' ->> 'cycleNumber') || ' ' || (pg_temp.summary(2) -> 'cycle' ->> 'trigger')$q$]),
  'when_reviewed waiting_for_cycle 2 threshold', 'a round in flight reads as waiting for review');
select is(pg_temp.scene_web($q$select pg_temp.mk_result(1, pg_temp.cy(1), pg_temp.mk_search(1, pg_temp.cy(1)), 'q1');
    select pg_temp.mk_result(1, pg_temp.cy(1), pg_temp.mk_search(1, pg_temp.cy(1)), 'q2')$q$, array[
    $q$select (pg_temp.summary(1) ->> 'awaitingReview') || ' ' || (pg_temp.summary(1) ->> 'next') || ' ' || (pg_temp.summary(1) ->> 'state')$q$]),
  '2 when_reviewed waiting_for_decisions', 'results waiting for a decision are counted, and the Role waits for the 80 percent');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_cycles
    set cost_micro_usd = 123456, created_at = pg_catalog.transaction_timestamp()
    where id = pg_temp.cy(1)$q$, array[
    $q$select ((pg_temp.summary(1) -> 'spend' ->> 'monthMicroUsd')::bigint = pg_temp.q($t$select private.autonomous_sourcing_month_spend_micro_usd(pg_temp.tid(100))::text$t$)::bigint
      and (pg_temp.summary(1) -> 'spend' ->> 'monthMicroUsd')::bigint >= 123456)::text$q$,
    $q$select ((pg_temp.summary(1) -> 'spend' ->> 'capMicroUsd')::bigint = pg_temp.q($t$select monthly_role_cap_micro_usd::text from private.current_autonomous_sourcing_policy()$t$)::bigint)::text
      || ' ' || (pg_temp.summary(1) -> 'spend' ->> 'capIsPolicyDefault')$q$]),
  'true | true true', 'the month''s spend and the policy''s cap, which is always present, are read');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 7000000 where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.summary(1) -> 'spend' ->> 'capMicroUsd') || ' ' || (pg_temp.summary(1) -> 'spend' ->> 'capIsPolicyDefault')$q$,
    $q$select ((pg_temp.summary(1) -> 'spend' ->> 'monthResetsAt')::timestamptz = pg_catalog.date_trunc('month', pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()) + interval '1 month') at time zone 'UTC')::text$q$]),
  '7000000 false | true', 'a Role''s own cap is the cap shown, and the month resets at the first of the next UTC month');
select is(pg_temp.scene_web('select 1', array[
    $q$select door.outcome from private.load_autonomous_sourcing_role_summary(pg_temp.tid(12), '00000000-0000-4000-8000-000000037202', pg_temp.tid(100)) as door$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_role_summary(pg_temp.tid(11), '00000000-0000-4000-8000-000000037202', pg_temp.tid(100)) as door$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_role_summary(null, null, pg_temp.tid(100)) as door$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_role_summary(pg_temp.tid(11), '00000000-0000-4000-8000-000000037201', null) as door$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_role_summary(pg_temp.tid(11), '00000000-0000-4000-8000-000000037201', pg_catalog.gen_random_uuid()) as door$q$]),
  'actor_forbidden | actor_forbidden | actor_forbidden | invalid_request | role_not_found',
  'a revoked Member, a wrong pair, no pair, no Role id and a missing Role are refused');
select is(pg_temp.scene_web('select 1', array[$q$select pg_temp.summary(1)::text like '%"personName"%' or pg_temp.summary(1)::text like '%@%'$q$]), 'false',
  'the summary holds ids, codes and numbers and no name or address');

-- ---------------------------------------------------------------------------
-- The advance read, version 3
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web('select 1', array[
    $q$select ((pg_temp.adv3(1) - 'weekResetsAt' - 'weekTimeZone') = (select door.advance_json from private.load_autonomous_sourcing_advance_v2(pg_temp.tid(11),
        '00000000-0000-4000-8000-000000037201', pg_temp.tid(100)) as door))::text$q$,
    $q$select (pg_temp.adv3(1) ->> 'weekTimeZone') || ' ' || ((pg_temp.adv3(1) ->> 'weekResetsAt')::timestamptz = pg_temp.wk() + interval '7 days')::text$q$,
    $q$select (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(pg_temp.adv3(1)))::text$q$]),
  'true | UTC true | 15', 'with no hold the read is version 2 plus the week''s reset and time zone');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3)$q$, array[
    $q$select (pg_temp.adv3(1) ->> 'pauseReason') || ' ' || (pg_temp.adv3(1) ->> 'overridable') || ' ' || (pg_temp.adv3(1) ->> 'state') || ' ' || (pg_temp.adv3(1) ->> 'runNowBlocker')$q$,
    $q$select ((pg_temp.adv3(1) ->> 'pausedAt')::timestamptz = pg_temp.q($t$select held.held_since::text from private.autonomous_sourcing_next_round_hold(pg_temp.tid(100)) as held$t$)::timestamptz)::text$q$]),
  'weekly_target_met false paused paused | true',
  'a held Role reads paused with the target as the reason, not overridable and held since the approval that reached it');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11)
    where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.adv3(1) ->> 'pauseReason') || ' ' || (pg_temp.adv3(1) ->> 'overridable') || ' ' || (pg_temp.adv3(1) ->> 'state') || ' ' || (pg_temp.adv3(1) ->> 'runNowBlocker')$q$]),
  'member_paused false paused paused', 'a Member''s pause reads paused and Run next cycle now is refused');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now() where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.adv3(1) ->> 'pauseReason') || ' ' || (pg_temp.adv3(1) ->> 'overridable') || ' ' || (pg_temp.adv3(1) ->> 'state')$q$]),
  'queue_full true paused', 'a stored pause with no hold reads as the stored reason, overridable');
select is(pg_temp.scene_web($q$select pg_temp.approvals(1, pg_temp.cy(1), 3);
    update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now() where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.adv3(1) ->> 'pauseReason') || ' ' || (pg_temp.adv3(1) ->> 'overridable')$q$]),
  'weekly_target_met false', 'a hold that comes before the stored reason replaces it, and then Resume is not offered');
select is(pg_temp.scene_web($q$update app.autonomous_sourcing_settings set pause_reason = 'role_inactive', paused_at = pg_catalog.now(),
      member_paused_at = pg_catalog.now(), member_paused_by_member_id = pg_temp.tid(11) where role_id = pg_temp.tid(100)$q$, array[
    $q$select (pg_temp.adv3(1) ->> 'pauseReason') || ' ' || (pg_temp.adv3(1) ->> 'overridable')$q$]),
  'role_inactive false', 'a stored reason that comes before the hold is left as it is');
select is(pg_temp.scene_web('select 1', array[
    $q$select (pg_temp.adv3(3) ->> 'enabled') || ' ' || coalesce(pg_temp.adv3(3) ->> 'pauseReason', 'none') || ' ' || (pg_temp.adv3(3) ->> 'state')$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_advance_v3(pg_temp.tid(12), '00000000-0000-4000-8000-000000037202', pg_temp.tid(100)) as door$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_advance_v3(pg_temp.tid(11), '00000000-0000-4000-8000-000000037201', pg_catalog.gen_random_uuid()) as door$q$,
    $q$select (select door.advance_json is null from private.load_autonomous_sourcing_advance_v3(pg_temp.tid(12), '00000000-0000-4000-8000-000000037202', pg_temp.tid(100)) as door)::text$q$]),
  'false none not_enabled | actor_forbidden | role_not_found | true',
  'a Role with no settings reads off, and the refusals of version 2 pass through with no document');

-- ---------------------------------------------------------------------------
-- The week rule
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web('select 1', array[
    $q$select door.outcome || ':' || door.time_zone from private.load_autonomous_sourcing_week_rule(pg_temp.tid(11), '00000000-0000-4000-8000-000000037201') as door$q$,
    $q$select door.outcome || ':' || coalesce(door.time_zone, '-') from private.load_autonomous_sourcing_week_rule(pg_temp.tid(12), '00000000-0000-4000-8000-000000037202') as door$q$,
    $q$select door.outcome || ':' || coalesce(door.time_zone, '-') from private.load_autonomous_sourcing_week_rule(null, null) as door$q$]),
  'loaded:UTC | actor_forbidden:- | actor_forbidden:-', 'the week rule names the sending time zone to an active Member and to no one else');
select is(pg_temp.scene_owner($q$update app.sending_policy set send_time_zone = 'America/Chicago' where id; select pg_temp.approvals(1, pg_temp.cy(1), 1)$q$, array[
    $q$select private.autonomous_sourcing_week_time_zone()$q$,
    $q$select (private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), 'America/Chicago') = (pg_temp.summary(1) -> 'week' ->> 'startsOn')::date)::text$q$,
    $q$select (pg_temp.summary(1) -> 'week' ->> 'timeZone')$q$]),
  'America/Chicago | true | America/Chicago', 'the week follows the time zone of the policy when it changes');
select is(pg_temp.scene_owner('delete from app.sending_policy where id', array[
    $q$select pg_temp.trap($t$select private.autonomous_sourcing_week_time_zone()$t$)$q$,
    $q$select pg_temp.trap($t$select private.autonomous_sourcing_cycle_blocker(pg_temp.tid(100))$t$)$q$]),
  '55000 | 55000', 'a policy with no time zone refuses the week instead of guessing one');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.settle_autonomous_sourcing_fit_judgement(uuid, uuid, uuid, text, jsonb, jsonb, text, integer, integer, bigint, text)'::pg_catalog.regprocedure
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'queued_count') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'judged_count') > 0), 1,
  'a persona round''s judged and queued counts are kept by the fit judgement settle door, which the 80 percent rule reads');

select * from finish();
rollback;
