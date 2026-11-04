-- PRO-354: private.load_protected_attribute_rule_usage lists the checklist
-- strategy versions that carry an inferred_gender or estimated_age rule, with
-- the runs, results and terminal decisions that ran on them, and returns
-- identifiers, booleans, counts and timestamps only. The decided run uses the
-- real request, claim, persist and completion doors and the real Approve and
-- Reject doors, as suite 189 does. Every free-text field carries the word
-- "zephyr" so the canary below can prove none of it reaches the output.
begin;

select plan(42);

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $fn$
  select ('00000000-0000-4000-8000-0000000195' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid;
$fn$;

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012150800'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null),
  'the protected attribute usage revision is additive and keeps the runtime floor');

select has_function('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'the usage door exists');
select has_function('private', 'strategy_version_checklist_rule_kinds', array['jsonb'],
  'the rule kind helper exists');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_worker', array['EXECUTE'], 'the worker runtime can read the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_web', array[]::text[], 'the web runtime cannot read the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'provena_backup', array[]::text[], 'the backup role cannot call the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'authenticated', array[]::text[], 'the browser role cannot call the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'anon', array[]::text[], 'the anonymous role cannot call the usage');
select function_privs_are('private', 'load_protected_attribute_rule_usage',
  array['uuid', 'timestamp with time zone', 'integer', 'uuid'],
  'service_role', array[]::text[], 'the service role cannot call the usage');
select function_privs_are('private', 'strategy_version_checklist_rule_kinds', array['jsonb'],
  'provena_worker', array[]::text[], 'the worker runtime cannot call the helper');
select function_privs_are('private', 'strategy_version_checklist_rule_kinds', array['jsonb'],
  'provena_web', array[]::text[], 'the web runtime cannot call the helper');
select ok((select pg_catalog.bool_and(proc.proowner = 'provena_migrator'::pg_catalog.regrole
      and proc.prosecdef and proc.provolatile = 's' and proc.proconfig = array['search_path=""'])
  from pg_catalog.pg_proc as proc
  where proc.oid in (
    'private.load_protected_attribute_rule_usage(uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure,
    'private.strategy_version_checklist_rule_kinds(jsonb)'::pg_catalog.regprocedure)),
  'both functions are stable security definers with an empty search path, owned by the migrator');

-- The output is identifiers, booleans, counts, timestamps and the two closed
-- provider lists (PRO-490, suite 253); no text, json, jsonb or bytea scalar
-- can carry free text out.
select is((select pg_catalog.array_agg(distinct pg_catalog.format_type(proc.proallargtypes[position], null))
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargmodes, 1) as position
  where proc.oid = 'private.load_protected_attribute_rule_usage(uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position] = 't'),
  array['boolean', 'integer', 'text[]', 'timestamp with time zone', 'uuid'],
  'the usage returns only ids, booleans, counts, timestamps and the two provider lists');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc
  cross join lateral pg_catalog.generate_subscripts(proc.proargmodes, 1) as position
  where proc.oid = 'private.load_protected_attribute_rule_usage(uuid,timestamptz,integer,uuid)'::pg_catalog.regprocedure
    and proc.proargmodes[position] = 't'),
  17, 'the usage returns its 17 columns');

-- ---------------------------------------------------------------------------
-- The helper walks the rule tree, including nested groups.
-- ---------------------------------------------------------------------------
set local role provena_migrator;
select is((select pg_catalog.array_agg(kind.rule_kind order by kind.rule_kind collate "C")
  from private.strategy_version_checklist_rule_kinds(
    '{"kind":"checklist","requirements":[
      {"id":"a","rule":{"kind":"inferred_gender","value":"female"}},
      {"id":"b","rule":{"kind":"group","op":"and","rules":[
        {"kind":"role_tenure_months","min":12,"max":null},
        {"kind":"group","op":"not","rules":[{"kind":"estimated_age","min":null,"max":60}]}]}}]}'::jsonb) as kind),
  array['estimated_age', 'inferred_gender', 'role_tenure_months'],
  'the helper lists every leaf kind, descending nested groups, and never group itself');
select is((select pg_catalog.count(*)::integer
  from private.strategy_version_checklist_rule_kinds(
    '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"]}],"ranking":[],"sort":"stable"}'::jsonb)),
  0, 'a legacy version has no rule kinds');
select is((select pg_catalog.count(*)::integer
  from private.strategy_version_checklist_rule_kinds('{"requirements":"estimated_age"}'::jsonb)),
  0, 'a malformed requirements value has no rule kinds');
reset role;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values (pg_temp.tid(1));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'protected-zephyr@example.test', 'Zephyr Protected Member');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(21), 'Zephyr Protected Co', 'zephyr-protected-co', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Zephyr Other Co', 'zephyr-other-co', 'UTC', pg_temp.tid(11));

-- Slot k owns ids 40 + 5k .. 42 + 5k: Role Brain, its version and the
-- strategy. Versions are added separately so each carries its own created_at.
create function pg_temp.protected_role(p_slot integer, p_company uuid, p_role uuid) returns void
language plpgsql as $fn$
declare
  base integer := 40 + p_slot * 5;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (p_role, p_company, 'Protected Role ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
  insert into app.role_brains(id, role_id) values (pg_temp.tid(base), p_role);
  insert into app.role_brain_versions(id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
    values (pg_temp.tid(base + 1), pg_temp.tid(base), 1, 'human_edit', 1, 'protected-v1-' || p_slot, '{}',
      pg_temp.tid(11));
  update app.role_brains set current_version_id = pg_temp.tid(base + 1),
    latest_approved_version_id = pg_temp.tid(base + 1) where id = pg_temp.tid(base);
  insert into app.strategies(id, role_id) values (pg_temp.tid(base + 2), p_role);
end
$fn$;

create function pg_temp.protected_version(p_slot integer, p_number integer, p_id uuid, p_filters jsonb,
  p_age interval) returns void
language plpgsql as $fn$
begin
  insert into app.strategy_versions(id, strategy_id, version_number, source, role_brain_version_id,
    filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id, created_at)
    values (p_id, pg_temp.tid(40 + p_slot * 5 + 2), p_number, 'human_edit', pg_temp.tid(40 + p_slot * 5 + 1),
      p_filters, 'Zephyr filters', 'Zephyr criteria', 'Protected usage fixture', pg_temp.tid(11),
      pg_catalog.now() - p_age);
end
$fn$;

select pg_temp.protected_role(1, pg_temp.tid(21), pg_temp.tid(31));
select pg_temp.protected_role(2, pg_temp.tid(21), pg_temp.tid(32));
select pg_temp.protected_role(3, pg_temp.tid(22), pg_temp.tid(33));

-- V1: a top-level inferred_gender rule and a nested estimated_age rule.
select pg_temp.protected_version(1, 1, pg_temp.tid(71),
  '{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[],"requirements":[
    {"id":"female-leaders","label":"Zephyr label","rule":{"kind":"inferred_gender","value":"female"},"allowance":{"min":null,"max":null},"origin":"agent"},
    {"id":"age-band","label":"Zephyr age","rule":{"kind":"group","op":"and","rules":[
      {"kind":"role_tenure_months","min":12,"max":null},
      {"kind":"group","op":"not","rules":[{"kind":"estimated_age","min":null,"max":60}]}]},"allowance":{"min":null,"max":null},"origin":"agent"}],
    "definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  interval '10 days');
-- V2: a control checklist version with an employer rule only.
select pg_temp.protected_version(2, 1, pg_temp.tid(72),
  '{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[],"requirements":[
    {"id":"employer-acme","label":"Zephyr employer","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"}],
    "definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  interval '8 days');
-- V3: estimated_age only, in another Company, with no run.
select pg_temp.protected_version(3, 1, pg_temp.tid(73),
  '{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[],"requirements":[
    {"id":"age-ceiling","label":"Zephyr ceiling","rule":{"kind":"estimated_age","min":null,"max":50},"allowance":{"min":null,"max":null},"origin":"agent"}],
    "definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  interval '5 days');
-- V4: a legacy version, which never carries a requirements key.
select pg_temp.protected_version(3, 2, pg_temp.tid(74),
  '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  interval '4 days');

update app.strategies set current_version_id = pg_temp.tid(71),
  latest_approved_version_id = pg_temp.tid(71) where id = pg_temp.tid(47);

-- One decided run on V1: three matches whose stored evidence is the v5 shape.
create function pg_temp.protected_evidence(p_gender text, p_age integer) returns jsonb
language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('schemaVersion', 5, 'closeness', 1,
    'judgement', pg_catalog.jsonb_build_object('state', 'none'),
    'requirements', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('id', 'female-leaders', 'status', 'pass', 'closeness', 1,
        'evidence', pg_catalog.jsonb_build_object('inferredGender', p_gender), 'judgement', null),
      pg_catalog.jsonb_build_object('id', 'age-band', 'status', 'pass', 'closeness', 1,
        'evidence', pg_catalog.jsonb_build_object('estimatedAge', p_age,
          'ageBasis', case when p_age is null then null else 'degree_end' end),
        'judgement', null)));
$fn$;

-- A checklist run is a paged scan: request, claim page 1, persist, settle, then
-- claim the stop page and complete. The shared Crust rate gate is reset so the
-- claim is not spaced by another suite's admission.
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select requested.job_id as job, requested.run_id as run
from private.request_sourcing_run(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31), pg_temp.tid(71),
  null, 100, null, 'protected-run-1', pg_catalog.gen_random_uuid(), 50, 30000, null, current_date,
  pg_temp.tid(47)) as requested \gset
select claim_token as claim, page_id as page from private.claim_sourcing_run_page(:'job'::uuid, 1) \gset
select private.mark_sourcing_run_page_dispatched(:'job'::uuid, :'claim'::uuid, :'page'::uuid) as dispatched \gset
select private.persist_sourcing_run_chunk(:'job'::uuid, :'claim'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'providerRank', n, 'providerPersonId', 'protected-person-' || n,
      'linkedinUrl', 'https://www.linkedin.com/in/zephyr-protected-' || n,
      'firstName', 'Zephyr', 'lastName', n::text, 'fullName', 'Zephyr Person ' || n,
      'headline', 'Zephyr Engineer', 'currentTitle', 'Engineer', 'currentCompanyName', 'Zephyr Fixture',
      'photoUrl', null,
      'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 2, 'fullName', 'Zephyr Person ' || n,
        'currentEmployment', '[]'::jsonb, 'pastEmployment', '[]'::jsonb, 'schools', '[]'::jsonb),
      'contentChecksum', pg_catalog.md5('protected-' || n), 'matchRank', n, 'matchScore', 90 - n,
      'band', 'match',
      'checklistEvidence', case n
        when 1 then pg_temp.protected_evidence('female', 31)
        else pg_temp.protected_evidence(null, null) end,
      'signalScores', pg_catalog.jsonb_build_object('schemaVersion', 1, 'criteria', '[]'::jsonb,
        'judgementPending', 0,
        'facts', pg_catalog.jsonb_build_object(
          'tenure', pg_catalog.jsonb_build_object('averageMonths', null, 'currentMonths', null, 'employers', 0),
          'trajectory', pg_catalog.jsonb_build_object('label', 'unknown', 'promotions', 0, 'spanMonths', null))))
      order by n)
    from pg_catalog.generate_series(1, 3) as n)) as persisted \gset
select private.settle_sourcing_run_page(:'job'::uuid, :'claim'::uuid, :'page'::uuid,
  'persisted', 3, 1000, null, 'provider_exhausted', 3, null,
  '[{"id":"female-leaders","passedCount":3},{"id":"age-band","passedCount":3}]'::jsonb) as settled \gset
update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;
select claim_token as stop_claim, stop_reason as stop_reason from private.claim_sourcing_run_page(:'job'::uuid, 2) \gset
select private.complete_sourcing_run(:'job'::uuid, :'stop_claim'::uuid, 0, 0, null, :'stop_reason'::text) as completed \gset

select id as r1, candidacy_id as c1, profile_snapshot_id as p1 from app.sourcing_run_results
  where sourcing_run_id = :'run'::uuid and match_rank = 1 \gset
select id as r2, candidacy_id as c2, profile_snapshot_id as p2 from app.sourcing_run_results
  where sourcing_run_id = :'run'::uuid and match_rank = 2 \gset
select id as r3 from app.sourcing_run_results
  where sourcing_run_id = :'run'::uuid and match_rank = 3 \gset

select is((select pg_catalog.count(*)::integer from app.candidate_evaluations
    where sourcing_run_result_id in (:'r1'::uuid, :'r2'::uuid, :'r3'::uuid) and evaluation_kind = 'checklist'),
  3, 'the persist door stores a checklist evaluation for each of the three matches');

-- Result r3 keeps its estimated age only in the staged code evidence, which
-- nothing clears after a run settles.
update app.sourcing_run_results
set code_checklist_evidence_json = pg_temp.protected_evidence(null, 44)
where id = :'r3'::uuid;

select lock_version as lv1 from app.candidacies where id = :'c1'::uuid \gset
select lock_version as lv2 from app.candidacies where id = :'c2'::uuid \gset
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(31), :'run'::uuid, :'r1'::uuid, :'c1'::uuid, :'p1'::uuid, pg_temp.tid(71), :'lv1'::bigint, 'pending',
  pg_temp.tid(81), pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)), 'approved', 'result 1 is approved');
select is((select outcome from private.reject_reviewed_candidate(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(31), :'run'::uuid, :'r2'::uuid, :'c2'::uuid, :'p2'::uuid, pg_temp.tid(71), :'lv2'::bigint, 'pending',
  pg_temp.tid(82), pg_catalog.gen_random_uuid(), 'custom', null, null, null, null,
  'Zephyr reason for the rejection')), 'rejected', 'result 2 is rejected');
set local role provena_migrator;

-- A stored Skip beside the decisions: history the report must not count.
insert into app.review_actions(sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at)
values (:'r3'::uuid, (select candidacy_id from app.sourcing_run_results where id = :'r3'::uuid), 'skip',
  pg_temp.tid(11), pg_catalog.now() - interval '10 days');

-- ---------------------------------------------------------------------------
-- Reads, as the worker runtime. Each page is captured as json so the
-- assertions can run as the owner role, which can read the tables.
-- ---------------------------------------------------------------------------
set local role provena_worker;
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_all
from private.load_protected_attribute_rule_usage(null, null, 500, null) with ordinality as l \gset
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_company_a
from private.load_protected_attribute_rule_usage(pg_temp.tid(21), null, 500, null) with ordinality as l \gset
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_company_b
from private.load_protected_attribute_rule_usage(pg_temp.tid(22), null, 500, null) with ordinality as l \gset
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_unknown_company
from private.load_protected_attribute_rule_usage(pg_temp.tid(99), null, 500, null) with ordinality as l \gset
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_since
from private.load_protected_attribute_rule_usage(null, pg_catalog.now() - interval '7 days', 500, null)
  with ordinality as l \gset
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_first
from private.load_protected_attribute_rule_usage(null, null, 1, null) with ordinality as l \gset
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_second
from private.load_protected_attribute_rule_usage(null, null, 1, pg_temp.tid(71)) with ordinality as l \gset
select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) - 'ordinality' order by l.ordinality), '[]'::jsonb) as page_last
from private.load_protected_attribute_rule_usage(null, null, 500, pg_temp.tid(73)) with ordinality as l \gset
select pg_catalog.count(*)::integer as worker_count
from private.load_protected_attribute_rule_usage(null, null, 500, null) \gset
set local role provena_migrator;

select is(:'worker_count'::integer, 2, 'the worker runtime reads the usage');

select is((select pg_catalog.jsonb_agg(entry ->> 'strategy_version_id' order by ordinality)
    from pg_catalog.jsonb_array_elements(:'page_all'::jsonb) with ordinality as page(entry, ordinality)),
  pg_catalog.jsonb_build_array(pg_temp.tid(71)::text, pg_temp.tid(73)::text),
  'the page lists the two protected versions in creation order, not the control or legacy version');

select is((select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'page_all'::jsonb) as entry
    where (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(entry)) <> 17),
  0, 'every row has exactly the 17 columns');

select is((:'page_all'::jsonb -> 0) - 'version_created_at' - 'latest_decided_at',
  pg_catalog.jsonb_build_object(
    'strategy_version_id', pg_temp.tid(71), 'strategy_id', pg_temp.tid(47),
    'role_id', pg_temp.tid(31), 'company_id', pg_temp.tid(21),
    'has_inferred_gender', true, 'has_estimated_age', true,
    'run_count', 1, 'completed_run_count', 1, 'result_count', 3, 'evidenced_result_count', 2,
    'decision_count', 2, 'approve_count', 1, 'reject_count', 1,
    'run_sources', pg_catalog.jsonb_build_array('crust_search'),
    'snapshot_providers', pg_catalog.jsonb_build_array('crust')),
  'version 1 reports both rules, its run, results, evidence and the two decisions but not the skip');
select ok((:'page_all'::jsonb -> 0 ->> 'latest_decided_at') is not null
  and (:'page_all'::jsonb -> 0 ->> 'version_created_at') is not null,
  'version 1 reports when it was created and last decided');

select is((:'page_all'::jsonb -> 1) - 'version_created_at',
  pg_catalog.jsonb_build_object(
    'strategy_version_id', pg_temp.tid(73), 'strategy_id', pg_temp.tid(57),
    'role_id', pg_temp.tid(33), 'company_id', pg_temp.tid(22),
    'has_inferred_gender', false, 'has_estimated_age', true,
    'run_count', 0, 'completed_run_count', 0, 'result_count', 0, 'evidenced_result_count', 0,
    'decision_count', 0, 'approve_count', 0, 'reject_count', 0, 'latest_decided_at', null,
    'run_sources', '[]'::jsonb, 'snapshot_providers', '[]'::jsonb),
  'version 3 reports its age rule with zero runs, results and decisions');

select is((select pg_catalog.jsonb_agg(entry ->> 'strategy_version_id')
    from pg_catalog.jsonb_array_elements(:'page_company_a'::jsonb) as entry),
  pg_catalog.jsonb_build_array(pg_temp.tid(71)::text), 'the first Company filter lists only its own version');
select is((select pg_catalog.jsonb_agg(entry ->> 'strategy_version_id')
    from pg_catalog.jsonb_array_elements(:'page_company_b'::jsonb) as entry),
  pg_catalog.jsonb_build_array(pg_temp.tid(73)::text), 'the second Company filter lists only its own version');
select is(:'page_unknown_company'::jsonb, '[]'::jsonb, 'an unknown Company lists nothing');

select is((select pg_catalog.jsonb_agg(entry ->> 'strategy_version_id')
    from pg_catalog.jsonb_array_elements(:'page_since'::jsonb) as entry),
  pg_catalog.jsonb_build_array(pg_temp.tid(73)::text), 'the since bound drops a version created before it');

select is((select pg_catalog.jsonb_agg(entry ->> 'strategy_version_id')
    from pg_catalog.jsonb_array_elements(:'page_first'::jsonb) as entry),
  pg_catalog.jsonb_build_array(pg_temp.tid(71)::text), 'a page of one starts at the oldest version');
select is((select pg_catalog.jsonb_agg(entry ->> 'strategy_version_id')
    from pg_catalog.jsonb_array_elements(:'page_second'::jsonb) as entry),
  pg_catalog.jsonb_build_array(pg_temp.tid(73)::text), 'the cursor continues after the version it names');
select is(:'page_last'::jsonb, '[]'::jsonb, 'a cursor on the last version leaves nothing');

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------
select throws_ok($$select * from private.load_protected_attribute_rule_usage(null, null, 0, null)$$,
  '22023', 'Invalid protected attribute rule usage page.', 'a page of zero is refused');
select throws_ok($$select * from private.load_protected_attribute_rule_usage(null, null, 501, null)$$,
  '22023', 'Invalid protected attribute rule usage page.', 'a page past 500 is refused');
select throws_ok($$select * from private.load_protected_attribute_rule_usage(null, null, null, null)$$,
  '22023', 'Invalid protected attribute rule usage page.', 'a missing page size is refused');
select throws_ok($$select * from private.load_protected_attribute_rule_usage(
  null, null, 10, '00000000-0000-4000-8000-000000019599')$$,
  '22023', 'Invalid protected attribute rule usage page.', 'an unknown cursor is refused');
set local role provena_web;
select throws_ok($$select * from private.load_protected_attribute_rule_usage(null, null, 10, null)$$,
  '42501', null, 'the web runtime is refused');
set local role provena_worker;
select throws_ok($$select * from private.strategy_version_checklist_rule_kinds('{}'::jsonb)$$,
  '42501', null, 'the worker runtime cannot call the helper');
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Canary: the labels, names and reasons above all say "zephyr", and the
-- rows carry none of that or any contact, link or free text.
-- ---------------------------------------------------------------------------
select ok(exists (select 1 from app.strategy_versions as version
    where version.id = pg_temp.tid(71) and version.filters_json::text ~* 'zephyr'),
  'the fixture rule labels carry the canary word');
select ok(:'page_all'::text !~* 'zephyr|canary|@|https?:',
  'the page carries no name, label, contact or link');
select is((select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'page_all'::jsonb) as entry
    cross join lateral pg_catalog.jsonb_each(entry) as field(key, value)
    where pg_catalog.jsonb_typeof(field.value) in ('object', 'array')
      and field.key not in ('run_sources', 'snapshot_providers')),
  0, 'no column of the page is a nested json value besides the two provider lists');

select * from finish();
rollback;
