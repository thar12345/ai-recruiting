-- PRO-349, part 2: a Member records the final outcome of a candidate after the
-- introduction (hired, offer_declined, rejected_by_client). The enum swap must
-- leave every dependent as it was, the legal graph gains exactly six edges, the
-- three outcomes have no successor, and the weekly approval figure keeps
-- counting an approval whose candidate reaches an outcome.
begin;

select plan(59);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012150900'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null),
  'the terminal outcomes revision keeps the previous runtime floor');

-- The swapped type: labels, columns, default, checks, indexes and grants.
select is((select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
  from pg_catalog.pg_enum as label
  where label.enumtypid = 'app.candidate_pipeline_state'::pg_catalog.regtype),
  array['surfaced','cpl_approved','cpl_rejected','published','in_sequence','replied',
    'submitted','client_approved','client_passed','introduced','scheduled',
    'interviewing','offer','hired','offer_declined','rejected_by_client'],
  'the pipeline enum keeps its thirteen labels in order and appends the three outcomes');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_attribute as attribute
  join pg_catalog.pg_class as class_row on class_row.oid = attribute.attrelid
  where attribute.atttypid = 'app.candidate_pipeline_state'::pg_catalog.regtype
    and attribute.attnum > 0 and not attribute.attisdropped
    and class_row.relkind = 'r'),
  3, 'exactly the candidacy state and the two event states use the swapped type');
select ok((select pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid)
    like '''surfaced''::%candidate_pipeline_state'
  from pg_catalog.pg_attrdef as default_row
  join pg_catalog.pg_attribute as attribute
    on attribute.attrelid = default_row.adrelid and attribute.attnum = default_row.adnum
  where default_row.adrelid = 'app.candidacies'::pg_catalog.regclass
    and attribute.attname = 'current_pipeline_state'),
  'a new candidacy still starts at surfaced');
select is((select pg_catalog.array_agg(constraint_row.conname::text
    order by constraint_row.conname::text collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.candidate_state_events'::pg_catalog.regclass
    and constraint_row.conname in ('candidate_state_events_initial_check',
      'candidate_state_events_reason_check')),
  array['candidate_state_events_initial_check', 'candidate_state_events_reason_check'],
  'both event checks that name a state were restored');
select ok((select pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%cpl_rejected%client_passed%'
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'candidate_state_events_reason_check'
    and constraint_row.conrelid = 'app.candidate_state_events'::pg_catalog.regclass),
  'the reason check still requires a reason only for the two negative judgements');
select is((select pg_catalog.array_agg(index_class.relname::text
    order by index_class.relname::text collate pg_catalog."C")
  from pg_catalog.pg_index as index_row
  join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
  where index_row.indrelid in ('app.candidacies'::pg_catalog.regclass,
      'app.candidate_state_events'::pg_catalog.regclass)
    and index_class.relname in ('candidacies_ready_pool_idx',
      'candidacies_role_state_updated_idx',
      'candidate_state_events_company_state_occurred_idx',
      'candidate_state_events_role_state_occurred_idx',
      'candidate_state_events_source_transition_key')),
  array['candidacies_ready_pool_idx', 'candidacies_role_state_updated_idx',
    'candidate_state_events_company_state_occurred_idx',
    'candidate_state_events_role_state_occurred_idx',
    'candidate_state_events_source_transition_key'],
  'every index over a state column survived the swap');
select ok((select pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%cpl_approved%'
  from pg_catalog.pg_index as index_row
  join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
  where index_class.relname = 'candidacies_ready_pool_idx'),
  'the ready pool index is still partial on cpl_approved');
select ok(pg_catalog.has_type_privilege('provena_web', 'app.candidate_pipeline_state', 'usage')
  and pg_catalog.has_type_privilege('provena_worker', 'app.candidate_pipeline_state', 'usage')
  and pg_catalog.has_type_privilege('provena_backup', 'app.candidate_pipeline_state', 'usage'),
  'the web, worker and backup roles can use the pipeline type');
select ok(not pg_catalog.has_type_privilege('anon', 'app.candidate_pipeline_state', 'usage')
  and not pg_catalog.has_type_privilege('authenticated', 'app.candidate_pipeline_state', 'usage'),
  'the browser roles cannot use the pipeline type');

-- The three recreated functions and the two widened doors.
select ok(pg_catalog.to_regprocedure('private.candidate_transition_is_legal(app.candidate_pipeline_state,app.candidate_pipeline_state)') is not null
  and pg_catalog.to_regprocedure('private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamptz,uuid,jsonb)') is not null
  and pg_catalog.to_regprocedure('private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)') is not null
  and pg_catalog.to_regprocedure('private.record_candidate_stage(uuid,uuid,uuid,text,bigint,timestamptz,text,uuid,uuid)') is not null
  and pg_catalog.to_regprocedure('private.load_role_candidate_stages(uuid,uuid,uuid)') is not null,
  'the transition functions and both stage doors exist after the swap');
select ok((select pg_catalog.bool_and(function_row.prosecdef
    and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
    and function_row.proconfig = array['search_path=""']::text[])
  from pg_catalog.pg_proc as function_row
  where function_row.oid in (
    pg_catalog.to_regprocedure('private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamptz,uuid,jsonb)'),
    pg_catalog.to_regprocedure('private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)'))),
  'the recreated transition definers are owned by the migrator with an empty search path');
select ok(pg_catalog.has_function_privilege('provena_web',
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)', 'execute')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)', 'execute'),
  'the web and worker runtimes can still call transition_candidate');
select ok(not pg_catalog.has_function_privilege('provena_backup',
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)', 'execute')
  and not pg_catalog.has_function_privilege('authenticated',
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)', 'execute')
  and not pg_catalog.has_function_privilege('anon',
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)', 'execute'),
  'no other role can call transition_candidate');
select ok(not pg_catalog.has_function_privilege('provena_web',
    'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamptz,uuid,jsonb)', 'execute')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamptz,uuid,jsonb)', 'execute'),
  'opening a candidacy stays ungranted');
select ok(not pg_catalog.has_function_privilege('provena_web',
    'private.candidate_transition_is_legal(app.candidate_pipeline_state,app.candidate_pipeline_state)', 'execute')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.candidate_transition_is_legal(app.candidate_pipeline_state,app.candidate_pipeline_state)', 'execute'),
  'the legality check stays ungranted');
select function_privs_are('private', 'record_candidate_stage',
  array['uuid','uuid','uuid','text','bigint','timestamptz','text','uuid','uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can still record a stage');
select function_privs_are('private', 'record_candidate_stage',
  array['uuid','uuid','uuid','text','bigint','timestamptz','text','uuid','uuid'],
  'provena_worker', array[]::text[], 'the worker runtime still cannot record a stage');
select function_privs_are('private', 'load_role_candidate_stages',
  array['uuid','uuid','uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can still read stages');
select function_privs_are('private', 'load_role_candidate_stages',
  array['uuid','uuid','uuid'], 'provena_worker', array[]::text[],
  'the worker runtime still cannot read stages');

\set member_id 00000000-0000-4000-8000-000000019611
\set auth_id 00000000-0000-4000-8000-000000019601
\set company_id 00000000-0000-4000-8000-000000019621
\set role_id 00000000-0000-4000-8000-000000019631
\set walk_id 00000000-0000-4000-8000-000000019651
\set declined_id 00000000-0000-4000-8000-000000019652
\set rejected_scheduled_id 00000000-0000-4000-8000-000000019653
\set rejected_interviewing_id 00000000-0000-4000-8000-000000019654
\set rejected_introduced_id 00000000-0000-4000-8000-000000019655
\set rejected_offer_id 00000000-0000-4000-8000-000000019656
\set early_interviewing_id 00000000-0000-4000-8000-000000019657
\set early_scheduled_id 00000000-0000-4000-8000-000000019658
\set passed_id 00000000-0000-4000-8000-000000019659

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000019601');

set local role provena_migrator;

-- The legal graph, restated so an accidental edge fails here and not in
-- production. Every other ordered pair of states must be rejected.
create temporary table expected_pipeline_edges (
  from_state app.candidate_pipeline_state not null,
  to_state app.candidate_pipeline_state not null,
  primary key (from_state, to_state)
) on commit drop;

insert into expected_pipeline_edges (from_state, to_state)
values
  ('surfaced', 'cpl_approved'),
  ('surfaced', 'cpl_rejected'),
  ('cpl_approved', 'published'),
  ('cpl_approved', 'cpl_rejected'),
  ('cpl_rejected', 'cpl_approved'),
  ('published', 'in_sequence'),
  ('published', 'replied'),
  ('in_sequence', 'replied'),
  ('replied', 'submitted'),
  ('submitted', 'client_approved'),
  ('submitted', 'client_passed'),
  ('client_passed', 'client_approved'),
  ('client_approved', 'client_passed'),
  ('submitted', 'introduced'),
  ('client_approved', 'introduced'),
  ('introduced', 'scheduled'),
  ('scheduled', 'interviewing'),
  ('interviewing', 'offer'),
  ('offer', 'hired'),
  ('offer', 'offer_declined'),
  ('offer', 'rejected_by_client'),
  ('interviewing', 'rejected_by_client'),
  ('scheduled', 'rejected_by_client'),
  ('introduced', 'rejected_by_client');

select pg_catalog.count(*)::integer as contracted_edge_count
from expected_pipeline_edges
\gset

select pg_catalog.count(*)::integer as graph_disagreement_count
from pg_catalog.unnest(pg_catalog.enum_range(null::app.candidate_pipeline_state)) as origin(from_state)
cross join pg_catalog.unnest(pg_catalog.enum_range(null::app.candidate_pipeline_state)) as destination(to_state)
where private.candidate_transition_is_legal(origin.from_state, destination.to_state)
  is distinct from exists (
    select 1 from expected_pipeline_edges as edge
    where edge.from_state = origin.from_state and edge.to_state = destination.to_state)
\gset

select pg_catalog.count(*)::integer as terminal_successor_count
from pg_catalog.unnest(array['hired', 'offer_declined', 'rejected_by_client']::app.candidate_pipeline_state[]) as outcome(value)
cross join pg_catalog.unnest(pg_catalog.enum_range(null::app.candidate_pipeline_state)) as destination(to_state)
where private.candidate_transition_is_legal(outcome.value, destination.to_state)
\gset

select pg_catalog.count(*)::integer as self_or_reentry_edge_count
from pg_catalog.unnest(pg_catalog.enum_range(null::app.candidate_pipeline_state)) as state(value)
where private.candidate_transition_is_legal(state.value, state.value)
  or private.candidate_transition_is_legal(state.value, 'surfaced')
\gset

insert into app.members (id, auth_user_id, email, display_name, status) values
  ('00000000-0000-4000-8000-000000019611', '00000000-0000-4000-8000-000000019601',
   'outcome-196@example.test', 'Outcome Member', 'active');
insert into app.companies (id, name, slug, time_zone, status, created_by_member_id) values
  ('00000000-0000-4000-8000-000000019621', 'Outcome Company', 'outcome-company-196', 'UTC',
   'active', '00000000-0000-4000-8000-000000019611');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000019631', '00000000-0000-4000-8000-000000019621',
   'Outcome Role', 'active', 'UTC', '00000000-0000-4000-8000-000000019611');
insert into app.people (id, full_name)
select ('00000000-0000-4000-8000-0000000196' || pg_catalog.lpad((40 + person.number)::text, 2, '0'))::uuid,
  'Outcome Person ' || person.number
from pg_catalog.generate_series(1, 9) as person(number);

-- Each candidacy is written as its event history, owner side, so the fixture
-- does not depend on the doors that normally produce it.
create function pg_temp.seed_candidacy(p_number integer, p_states text[])
returns void
language plpgsql
as $function$
declare
  candidacy_id uuid := ('00000000-0000-4000-8000-0000000196'
    || pg_catalog.lpad(p_number::text, 2, '0'))::uuid;
  base timestamptz := '2026-08-31 09:00:00+00';
  step integer;
begin
  insert into app.candidacies (id, role_id, person_id, current_pipeline_state,
    current_state_event_id, surfaced_at)
  values (candidacy_id, '00000000-0000-4000-8000-000000019631',
    ('00000000-0000-4000-8000-0000000196' || pg_catalog.lpad((p_number - 10)::text, 2, '0'))::uuid,
    p_states[pg_catalog.cardinality(p_states)]::app.candidate_pipeline_state,
    ('00000000-0000-4000-8000-00000196' || pg_catalog.lpad(p_number::text, 2, '0')
      || pg_catalog.lpad(pg_catalog.cardinality(p_states)::text, 2, '0'))::uuid,
    base);
  for step in 1..pg_catalog.cardinality(p_states) loop
    insert into app.candidate_state_events (id, candidacy_id, sequence_number,
      role_id, company_id, from_state, to_state, reason, actor_kind, source_type, occurred_at)
    values (
      ('00000000-0000-4000-8000-00000196' || pg_catalog.lpad(p_number::text, 2, '0')
        || pg_catalog.lpad(step::text, 2, '0'))::uuid,
      candidacy_id, step, '00000000-0000-4000-8000-000000019631',
      '00000000-0000-4000-8000-000000019621',
      case when step = 1 then null
        else p_states[step - 1]::app.candidate_pipeline_state end,
      p_states[step]::app.candidate_pipeline_state,
      case when p_states[step] in ('cpl_rejected', 'client_passed') then 'pgtap' end,
      'system', 'pgtap-196', base + step * interval '1 hour');
  end loop;
end
$function$;

select pg_temp.seed_candidacy(51,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced']);
select pg_temp.seed_candidacy(52,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced','scheduled','interviewing','offer']);
select pg_temp.seed_candidacy(53,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced','scheduled']);
select pg_temp.seed_candidacy(54,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced','scheduled','interviewing']);
select pg_temp.seed_candidacy(55,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced']);
select pg_temp.seed_candidacy(56,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced','scheduled','interviewing','offer']);
select pg_temp.seed_candidacy(57,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced','scheduled','interviewing']);
select pg_temp.seed_candidacy(58,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced','scheduled']);
select pg_temp.seed_candidacy(59,
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','client_passed']);
reset role;

select is(:contracted_edge_count, 24, 'the pipeline contract is exactly twenty-four edges');
select is(:graph_disagreement_count, 0,
  'SQL accepts every contracted edge and rejects all other state pairs');
select is(:terminal_successor_count, 0,
  'hired, offer_declined and rejected_by_client have no successor');
select is(:self_or_reentry_edge_count, 0,
  'no state may re-enter itself or return to surfaced');

-- Weekly approvals. Eight approvals made in the week stand; the ninth was
-- corrected to client_passed and does not count.
set local role provena_web;
select is((select dashboard.approved_this_week
  from private.load_roles_dashboard(:'member_id'::uuid, :'auth_id'::uuid, 'active',
    '2026-09-02 20:00:00+00') as dashboard
  where dashboard.role_id = :'role_id'::uuid),
  8::bigint, 'eight approvals count before any outcome; the one corrected to client_passed does not');
select is((select pg_catalog.count(*)::integer
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid) as stage),
  8, 'the stage read lists the eight introduced candidates and not the corrected one');

-- A full walk to hired, with the later targets refused afterwards.
select is((select result.outcome || ':' || result.lock_version || ':' || result.from_state
    || '>' || result.to_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'walk_id'::uuid, 'scheduled', 0,
  '2026-09-01 10:00:00+00', null,
  '00000000-0000-4000-8000-0000000196b1', '00000000-0000-4000-8000-0000000196c1') as result),
  'recorded:1:introduced>scheduled', 'the walk starts with scheduled');
select is((select result.outcome || ':' || result.lock_version || ':' || result.from_state
    || '>' || result.to_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'walk_id'::uuid, 'interviewing', 1,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000196b2', '00000000-0000-4000-8000-0000000196c2') as result),
  'recorded:2:scheduled>interviewing', 'scheduled moves to interviewing');
select is((select result.outcome || ':' || result.lock_version || ':' || result.from_state
    || '>' || result.to_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'walk_id'::uuid, 'offer', 2,
  '2026-09-01 12:00:00+00', null,
  '00000000-0000-4000-8000-0000000196b3', '00000000-0000-4000-8000-0000000196c3') as result),
  'recorded:3:interviewing>offer', 'interviewing moves to offer');
select is((select result.outcome || ':' || result.lock_version || ':' || result.from_state
    || '>' || result.to_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'walk_id'::uuid, 'hired', 3,
  '2026-09-01 13:00:00+00', null,
  '00000000-0000-4000-8000-0000000196b4', '00000000-0000-4000-8000-0000000196c4') as result),
  'recorded:4:offer>hired', 'an offer moves to hired');
select is((select pg_catalog.array_agg(result.outcome || ':' || result.from_state order by target.ordinal)
  from pg_catalog.unnest(array['scheduled', 'interviewing', 'offer', 'hired',
    'offer_declined', 'rejected_by_client']) with ordinality as target(value, ordinal)
  cross join lateral private.record_candidate_stage(
    :'member_id'::uuid, :'auth_id'::uuid, :'walk_id'::uuid, target.value, 4,
    '2026-09-01 14:00:00+00', null,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as result),
  array['illegal_transition:hired', 'illegal_transition:hired', 'illegal_transition:hired',
    'illegal_transition:hired', 'illegal_transition:hired', 'illegal_transition:hired'],
  'hired has no successor: every target is refused with the state echoed');
select is((select result.outcome || ':' || result.was_replayed::text || ':' || result.to_state
  from private.record_candidate_stage(
    :'member_id'::uuid, :'auth_id'::uuid, :'walk_id'::uuid, 'hired', 3,
    '2026-09-01 13:00:00+00', null,
    '00000000-0000-4000-8000-0000000196b4', '00000000-0000-4000-8000-0000000196c5') as result),
  'replayed:true:hired', 'the same hired request replays its stored receipt');

-- Each other outcome, from each state the graph allows it from.
select is((select result.outcome || ':' || result.lock_version || ':' || result.from_state
    || '>' || result.to_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'declined_id'::uuid, 'offer_declined', 0,
  '2026-09-01 10:00:00+00', 'Took another position',
  '00000000-0000-4000-8000-0000000196b5', '00000000-0000-4000-8000-0000000196c6') as result),
  'recorded:1:offer>offer_declined', 'an offer moves to offer_declined with a note');
select is((select result.outcome || ':' || result.from_state || '>' || result.to_state
  from private.record_candidate_stage(
    :'member_id'::uuid, :'auth_id'::uuid, :'rejected_scheduled_id'::uuid, 'rejected_by_client', 0,
    '2026-09-01 10:00:00+00', null,
    '00000000-0000-4000-8000-0000000196b6', '00000000-0000-4000-8000-0000000196c7') as result),
  'recorded:scheduled>rejected_by_client', 'a scheduled candidate can be rejected by the client with no reason');
select is((select result.outcome || ':' || result.from_state || '>' || result.to_state
  from private.record_candidate_stage(
    :'member_id'::uuid, :'auth_id'::uuid, :'rejected_interviewing_id'::uuid, 'rejected_by_client', 0,
    '2026-09-01 10:00:00+00', null,
    '00000000-0000-4000-8000-0000000196b7', '00000000-0000-4000-8000-0000000196c8') as result),
  'recorded:interviewing>rejected_by_client', 'an interviewing candidate can be rejected by the client');
select is((select result.outcome || ':' || result.from_state || '>' || result.to_state
  from private.record_candidate_stage(
    :'member_id'::uuid, :'auth_id'::uuid, :'rejected_introduced_id'::uuid, 'rejected_by_client', 0,
    '2026-09-01 10:00:00+00', null,
    '00000000-0000-4000-8000-0000000196b8', '00000000-0000-4000-8000-0000000196c9') as result),
  'recorded:introduced>rejected_by_client', 'an introduced candidate can be rejected by the client');
select is((select result.outcome || ':' || result.from_state || '>' || result.to_state
  from private.record_candidate_stage(
    :'member_id'::uuid, :'auth_id'::uuid, :'rejected_offer_id'::uuid, 'rejected_by_client', 0,
    '2026-09-01 10:00:00+00', 'Withdrew the offer',
    '00000000-0000-4000-8000-0000000196b9', '00000000-0000-4000-8000-0000000196ca') as result),
  'recorded:offer>rejected_by_client', 'an offer can end with the client rejecting the candidate');

-- Refusals.
select is((select result.outcome || ':' || result.from_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'early_interviewing_id'::uuid, 'hired', 0,
  '2026-09-01 10:00:00+00', null,
  '00000000-0000-4000-8000-0000000196ba', '00000000-0000-4000-8000-0000000196cb') as result),
  'illegal_transition:interviewing', 'hired cannot skip the offer');
select is((select result.outcome || ':' || result.from_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'early_scheduled_id'::uuid, 'offer_declined', 0,
  '2026-09-01 10:00:00+00', null,
  '00000000-0000-4000-8000-0000000196bb', '00000000-0000-4000-8000-0000000196cc') as result),
  'illegal_transition:scheduled', 'an offer cannot be declined before it is made');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'passed_id'::uuid, 'rejected_by_client', 0,
  '2026-09-01 10:00:00+00', null,
  '00000000-0000-4000-8000-0000000196bc', '00000000-0000-4000-8000-0000000196cd') as result),
  'illegal_transition', 'a client_passed candidate was never introduced, so it cannot be rejected after the introduction');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'early_scheduled_id'::uuid, 'archived', 0,
  '2026-09-01 10:00:00+00', null,
  '00000000-0000-4000-8000-0000000196bd', '00000000-0000-4000-8000-0000000196ce') as result),
  'invalid_request', 'a word outside the stage vocabulary is invalid');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'early_scheduled_id'::uuid, 'cpl_rejected', 0,
  '2026-09-01 10:00:00+00', null,
  '00000000-0000-4000-8000-0000000196be', '00000000-0000-4000-8000-0000000196cf') as result),
  'invalid_request', 'a negative CPL judgement is not an outcome this door records');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'early_scheduled_id'::uuid, 'hired', 1,
  '2026-09-01 10:00:00+00', null,
  '00000000-0000-4000-8000-0000000196bf', '00000000-0000-4000-8000-0000000196d0') as result),
  'state_conflict', 'a stale version loses the compare-and-set before the edge is checked');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, pg_catalog.gen_random_uuid(), :'declined_id'::uuid, 'hired', 1,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000196c0', '00000000-0000-4000-8000-0000000196d1') as result),
  'actor_forbidden', 'a wrong auth user cannot record an outcome');

set local role provena_worker;
select throws_ok($$select * from private.record_candidate_stage(
  '00000000-0000-4000-8000-000000019611', '00000000-0000-4000-8000-000000019601',
  '00000000-0000-4000-8000-000000019652', 'hired', 1, null, null,
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid())$$,
  '42501', null, 'the worker runtime is denied the write door for an outcome');

-- What the stored rows say.
reset role;
select is((select pg_catalog.array_agg(event_row.to_state::text order by event_row.sequence_number)
  from app.candidate_state_events as event_row
  where event_row.candidacy_id = :'walk_id'::uuid and event_row.sequence_number >= 7),
  array['introduced','scheduled','interviewing','offer','hired'],
  'the walk is recorded as the introduction followed by four stage events');
select is((select pg_catalog.count(*)::integer from app.candidate_state_events as event_row
  where event_row.to_state in ('hired', 'offer_declined', 'rejected_by_client')
    and event_row.source_type = 'stage_update'
    and event_row.actor_kind = 'member'
    and event_row.actor_member_id = :'member_id'::uuid
    and event_row.from_state is not null),
  6, 'six outcomes appear in candidate_state_events, each by the Member through the door');
select ok(exists (select 1 from app.candidate_state_events as event_row
    where event_row.candidacy_id = :'declined_id'::uuid and event_row.to_state = 'offer_declined'
      and event_row.reason = 'Took another position')
  and exists (select 1 from app.candidate_state_events as event_row
    where event_row.candidacy_id = :'rejected_scheduled_id'::uuid
      and event_row.to_state = 'rejected_by_client' and event_row.reason is null),
  'a note is kept when given and an outcome needs none');
select is((select pg_catalog.array_agg(candidacy_row.current_pipeline_state::text || ':' || candidacy_row.lock_version
    order by candidacy_row.id)
  from app.candidacies as candidacy_row
  where candidacy_row.id in (:'walk_id'::uuid, :'declined_id'::uuid, :'rejected_scheduled_id'::uuid,
    :'rejected_interviewing_id'::uuid, :'rejected_introduced_id'::uuid, :'rejected_offer_id'::uuid)),
  array['hired:4', 'offer_declined:1', 'rejected_by_client:1', 'rejected_by_client:1',
    'rejected_by_client:1', 'rejected_by_client:1'],
  'each candidacy rests at its outcome with the version of its last write');
select is((select pg_catalog.count(*)::integer from app.candidate_state_events as event_row
  where event_row.candidacy_id in (:'early_interviewing_id'::uuid, :'early_scheduled_id'::uuid,
    :'passed_id'::uuid)
    and event_row.source_type = 'stage_update'),
  0, 'no refusal wrote an event');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action = 'candidate.stage_recorded'
    and audit_row.after_json ->> 'toState' in ('hired', 'offer_declined', 'rejected_by_client')),
  6, 'each outcome wrote one audit row');
select is((select pg_catalog.array_agg(key order by key)
  from app.audit_events as audit_row,
    pg_catalog.jsonb_object_keys(audit_row.after_json) as key
  where audit_row.request_id = '00000000-0000-4000-8000-0000000196b5'),
  array['candidacyId','companyId','fromState','hasReason','occurredAt','resultingLockVersion',
    'roleId','stateEventId','toState'],
  'an outcome audit row holds identifiers and flags only');
select ok(not exists (select 1 from app.audit_events as audit_row
  where audit_row.action = 'candidate.stage_recorded'
    and audit_row.after_json::text like '%another position%'),
  'the audit row never carries the note text');
select is((select pg_catalog.count(*)::integer from app.idempotency_records as record_row
  where record_row.scope like 'candidate_stage:%'
    and record_row.status = 'completed'
    and record_row.resource_id in (select event_row.id from app.candidate_state_events as event_row
      where event_row.to_state in ('hired', 'offer_declined', 'rejected_by_client'))),
  6, 'each outcome left a completed idempotency record');
select is((select pg_catalog.count(*)::integer from app.outbox_events as outbox_row
  where outbox_row.aggregate_id in (:'walk_id'::uuid, :'declined_id'::uuid, :'rejected_scheduled_id'::uuid,
    :'rejected_interviewing_id'::uuid, :'rejected_introduced_id'::uuid, :'rejected_offer_id'::uuid)),
  0, 'recording an outcome enqueues no outbox event');

-- The screen keeps listing a candidacy once it has an outcome, and the weekly
-- approval figure keeps its approval.
set local role provena_web;
select is((select stage.row_json ->> 'currentState' || ':' || (stage.row_json ->> 'lockVersion')
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid) as stage
  where stage.row_json ->> 'candidacyId' = :'walk_id'),
  'hired:4', 'the read still lists the hired candidacy with its state and version');
select is((select pg_catalog.array_agg(stage.row_json ->> 'currentState' order by stage.row_json ->> 'candidacyId')
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid) as stage),
  array['hired', 'offer_declined', 'rejected_by_client', 'rejected_by_client',
    'rejected_by_client', 'rejected_by_client', 'interviewing', 'scheduled'],
  'the read lists every outcome next to the candidacies still in progress');
select is((select pg_catalog.array_agg(key order by key)
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid) as stage,
    pg_catalog.jsonb_object_keys(stage.row_json) as key
  where stage.row_json ->> 'candidacyId' = :'walk_id'),
  array['candidacyId','currentState','fullName','lockVersion','stateEventId','stateSince'],
  'a terminal row carries exactly the documented keys');
select is((select dashboard.approved_this_week
  from private.load_roles_dashboard(:'member_id'::uuid, :'auth_id'::uuid, 'active',
    '2026-09-02 20:00:00+00') as dashboard
  where dashboard.role_id = :'role_id'::uuid),
  8::bigint, 'a hire, a declined offer and four client rejections leave the weekly approvals at eight');
select * from finish();
rollback;
