begin;

select plan(116);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

-- Fixture ids: 279xx. Auth users 01-02, Members 11-12 (A owns the chats, B reads
-- a shared one), Companies 21 (A) and 22 (B), Roles 31 (A) and 32 (B), prompt 41,
-- people a1-a9 (the a- prefix keeps them apart from the Members).
-- Synthetic canary values: CANARY-279-* and the shared testkit email and
-- LinkedIn URL (packages/testkit/src/personal-data-canary.ts).

create temporary table req (
  label text not null,
  actor uuid not null,
  outcome text,
  conversation_id uuid,
  turn_id uuid,
  turn_sequence integer,
  turn_status text,
  runner_token uuid,
  lease_expires_at timestamptz,
  prompt_version_id uuid,
  provider text,
  model text,
  reasoning_effort text,
  prompt_template text
) on commit drop;
grant all on req to provena_web, provena_migrator;

-- What the rows looked like before the door ran.
create temporary table before_tool (id uuid primary key, row_json jsonb not null) on commit drop;
create temporary table before_message (id uuid primary key, row_json jsonb not null) on commit drop;
create temporary table door_runs (label text primary key, tool_calls integer, provider_states integer) on commit drop;
create temporary table counts_before (label text primary key, audit_events bigint, outbox_events bigint) on commit drop;
-- The proposals the fixtures create: the call number, the id and the hash the
-- card would send back, and what the rows looked like before the sweep.
create temporary table prop_ids (call_n integer primary key, id uuid not null, sha text not null) on commit drop;
create temporary table before_prop (id uuid primary key, row_json jsonb not null) on commit drop;
grant all on before_tool, before_message, door_runs, counts_before, prop_ids, before_prop
  to provena_web, provena_worker, provena_migrator;

create function pg_temp.au(m uuid) returns uuid language sql immutable as $$
  select case m
    when '00000000-0000-4000-8000-000000027911'::uuid then '00000000-0000-4000-8000-000000027901'::uuid
    else '00000000-0000-4000-8000-000000027902'::uuid
  end
$$;
create function pg_temp.actor(label text) returns uuid language sql stable as $$
  select actor from req where req.label = $1 order by ctid limit 1
$$;
create function pg_temp.trn(label text) returns uuid language sql stable as $$
  select turn_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
$$;
create function pg_temp.cnv(label text) returns uuid language sql stable as $$
  select conversation_id from req where req.label = $1 and outcome in ('started', 'replayed') order by ctid limit 1
$$;
create function pg_temp.tok(label text) returns uuid language sql stable as $$
  select runner_token from req where req.label = $1 and outcome = 'started' order by ctid limit 1
$$;
create function pg_temp.person(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000279' || pg_catalog.lpad((90 + n)::text, 2, '0'))::uuid
$$;
create function pg_temp.call_id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000279' || pg_catalog.lpad((50 + n)::text, 2, '0'))::uuid
$$;

create function pg_temp.cap(
  label text, m uuid, conv uuid, txt text,
  company uuid default null, role uuid default null
) returns text language sql as $$
  with result as (
    insert into req
    select $1, $2, q.*
    from private.request_agent_turn(
      $2, pg_temp.au($2), $3, $4, $5, $6, pg_catalog.gen_random_uuid(), null,
      pg_catalog.gen_random_uuid()) as q
    returning outcome)
  select outcome from result
$$;
create function pg_temp.step(label text, idx integer, txt text, display jsonb, pstate jsonb)
returns text language sql as $$
  select outcome from private.record_agent_turn_step(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), $2, $3, $4, $5, 100, 50, 25000, true)
$$;
create function pg_temp.tool(label text, n integer, pd text, input jsonb)
returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), pg_temp.call_id($2), 'call-' || $2, 'find_people', 1, 'read', $3, $4)
$$;
create function pg_temp.settle(label text, n integer, result jsonb, model jsonb, subjects uuid[])
returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), pg_temp.call_id($2), 'ok', null, 'people_list', $3, $4, $5)
$$;
create function pg_temp.fin(label text) returns text language sql as $$
  select outcome from private.complete_agent_turn(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1), pg_temp.tok($1))
$$;

-- One finished turn: the Member's words, a step with a tool call, a closing step.
-- The first step carries a display payload and provider state.
create function pg_temp.full_turn(
  label text, m uuid, conv uuid, member_text text, n integer, pd text,
  subjects uuid[], company uuid default null
) returns text language plpgsql as $$
begin
  perform pg_temp.cap(label, m, conv, member_text, company);
  perform pg_temp.step(label, 0, 'Assistant text ' || n,
    pg_catalog.jsonb_build_object('cards', pg_catalog.jsonb_build_array('display-' || n)),
    pg_catalog.jsonb_build_object('state', 'provider-' || n));
  -- A call without personal data holds none; the others hold the shared canary.
  perform pg_temp.tool(label, n, pd, pg_catalog.jsonb_build_object('query', 'CANARY-279-input-' || n)
    || case when pd = 'none' then '{}'::jsonb
      else pg_catalog.jsonb_build_object('email', 'synthetic.candidate@example.com') end);
  perform pg_temp.settle(label, n,
    pg_catalog.jsonb_build_object('name', 'CANARY-279-result-' || n)
      || case when pd = 'none' then '{}'::jsonb
        else pg_catalog.jsonb_build_object('email', 'synthetic.candidate@example.com',
          'linkedin', 'https://www.linkedin.com/in/synthetic-person') end,
    pg_catalog.jsonb_build_object('name', 'CANARY-279-model-' || n)
      || case when pd = 'none' then '{}'::jsonb
        else pg_catalog.jsonb_build_object('linkedin', 'https://www.linkedin.com/in/synthetic-person') end,
    subjects);
  perform pg_temp.step(label, 1, 'Closing text ' || n, null, null);
  return pg_temp.fin(label);
end
$$;

-- A tool call of a given tier that may carry a proposal.
create function pg_temp.ptool(label text, n integer, pd text, input jsonb)
returns text language sql as $$
  select outcome from private.begin_agent_tool_call(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), pg_temp.call_id($2), 'call-' || $2, 'sourcing_run_search', 1, 'spend', $3, $4)
$$;
create function pg_temp.pprop(label text, n integer, payload jsonb, display jsonb)
returns text language sql as $$
  with result as (
    insert into prop_ids
    select $2, q.proposal_id, q.proposal_sha256
    from private.create_agent_proposed_action(
      pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1), pg_temp.tok($1),
      pg_temp.call_id($2), 'spend', $3, $4, '[]'::jsonb) as q
    where q.outcome = 'created'
    returning call_n)
  select case when exists (select 1 from result) then 'created' else 'refused' end
$$;
create function pg_temp.psettle(label text, n integer, subjects uuid[]) returns text language sql as $$
  select outcome from private.settle_agent_tool_call(
    pg_temp.actor($1), pg_temp.au(pg_temp.actor($1)), pg_temp.trn($1),
    pg_temp.tok($1), pg_temp.call_id($2), 'proposed', null, 'sourcing_run_proposal',
    pg_catalog.jsonb_build_object('status', 'proposed', 'data',
      pg_catalog.jsonb_build_object('name', 'CANARY-279-proposal-result-' || $2),
      'proposalId', (select prop.id from prop_ids as prop where prop.call_n = $2)),
    pg_catalog.jsonb_build_object('status', 'proposed',
      'proposalId', (select prop.id from prop_ids as prop where prop.call_n = $2)),
    $3)
$$;
-- The payload and display a candidate proposal would carry: the canary values.
create function pg_temp.ppayload(n integer) returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_build_object(
    'roleId', '00000000-0000-4000-8000-000000027931',
    'items', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'key', 'item-1', 'name', 'CANARY-279-payload-' || $1,
      'email', 'synthetic.candidate@example.com')))
$$;
create function pg_temp.pdisplay(n integer) returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_build_object('title', 'CANARY-279-display-' || $1,
    'linkedin', 'https://www.linkedin.com/in/synthetic-person')
$$;
create function pg_temp.pkey(k integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000002797' || pg_catalog.lpad($1::text, 2, '0'))::uuid
$$;
-- The owner's confirm click on the proposal of call n.
create function pg_temp.pbegin(n integer, k integer) returns text language sql as $$
  select outcome from private.begin_agent_proposed_action(
    '00000000-0000-4000-8000-000000027911', pg_temp.au('00000000-0000-4000-8000-000000027911'),
    (select prop.id from prop_ids as prop where prop.call_n = $1),
    (select prop.sha from prop_ids as prop where prop.call_n = $1), '{}', pg_temp.pkey($2))
$$;
create function pg_temp.pid_of(n integer) returns uuid language sql stable as $$
  select prop.id from prop_ids as prop where prop.call_n = $1
$$;

-- One finished turn whose single tool call proposed an action.
create function pg_temp.proposal_turn(label text, n integer, pd text, subjects uuid[])
returns text language plpgsql as $$
begin
  perform pg_temp.cap(label, '00000000-0000-4000-8000-000000027911', null,
    'Member words ' || label, '00000000-0000-4000-8000-000000027921');
  perform pg_temp.step(label, 0, 'Assistant text ' || label, null, null);
  perform pg_temp.ptool(label, n, pd, pg_catalog.jsonb_build_object('query', 'CANARY-279-input-' || n));
  perform pg_temp.pprop(label, n, pg_temp.ppayload(n), pg_temp.pdisplay(n));
  perform pg_temp.psettle(label, n, subjects);
  return pg_temp.fin(label);
end
$$;

create function pg_temp.age(turn_label text, shifted interval) returns void language plpgsql as $$
begin
  update app.agent_turns
  set started_at = pg_catalog.transaction_timestamp() - shifted - interval '1 minute',
    completed_at = case when status = 'running' then null
      else pg_catalog.transaction_timestamp() - shifted end
  where id = pg_temp.trn(turn_label);
  update app.agent_tool_calls
  set started_at = pg_catalog.transaction_timestamp() - shifted - interval '1 minute',
    completed_at = case when status = 'running' then null
      else pg_catalog.transaction_timestamp() - shifted end
  where turn_id = pg_temp.trn(turn_label);
  update app.agent_proposed_actions
  set created_at = created_at - shifted, expires_at = expires_at - shifted,
    updated_at = updated_at - shifted
  where turn_id = pg_temp.trn(turn_label);
end
$$;

-- The tool call item the owner or a link viewer reads, by call number.
create function pg_temp.read_item(m uuid, conv uuid, n integer) returns jsonb language sql as $$
  select item.value
  from private.load_agent_conversation(m, pg_temp.au(m), $2, null, 200) as page
  cross join lateral pg_catalog.jsonb_array_elements(page.conversation_json -> 'items') as item(value)
  where item.value ->> 'kind' = 'tool_call' and (item.value ->> 'id')::uuid = pg_temp.call_id($3)
$$;
create function pg_temp.flags(m uuid, conv uuid, n integer) returns text[] language sql as $$
  select coalesce(pg_catalog.array_agg(flag.value order by flag.ordinality), '{}'::text[])
  from pg_catalog.jsonb_array_elements_text(pg_temp.read_item($1, $2, $3) -> 'suppressedPersonIds')
    with ordinality as flag(value, ordinality)
$$;
create function pg_temp.checked(m uuid, conv uuid, n integer) returns text[] language sql as $$
  select coalesce(pg_catalog.array_agg(person.value order by person.ordinality), '{}'::text[])
  from pg_catalog.jsonb_array_elements_text(pg_temp.read_item($1, $2, $3) -> 'checkedPersonIds')
    with ordinality as person(value, ordinality)
$$;
create function pg_temp.pid(variadic ids integer[]) returns text[] language sql immutable as $$
  select pg_catalog.array_agg(pg_temp.person(i)::text order by i) from pg_catalog.unnest($1) as i
$$;

-- 1. Structure ---------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113230600'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the ledger runtime floor: no deployed build calls the new door or reads the new keys');

select has_function('private', 'redact_expired_agent_transcripts',
  array['integer', 'timestamp with time zone'], 'the redaction door exists');
select has_function('private', 'agent_suppressed_person_ids',
  array['uuid', 'uuid[]'], 'the suppression helper exists');
select has_function('private', 'load_agent_conversation',
  array['uuid', 'uuid', 'uuid', 'integer', 'integer'], 'the conversation read keeps its signature');
select has_function('private', 'settle_agent_tool_call',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'text', 'text', 'text', 'jsonb', 'jsonb', 'uuid[]'],
  'the settle door keeps its signature');

select is((
  select pg_catalog.string_agg(
    role_row.role_name || ':' || pg_catalog.has_function_privilege(
      role_row.role_name,
      'private.redact_expired_agent_transcripts(integer,timestamptz)', 'EXECUTE')::text,
    ',' order by role_row.ordinal)
  from (values
    (1, 'provena_worker'), (2, 'provena_web'), (3, 'provena_backup'),
    (4, 'provena_release_operator'), (5, 'service_role'), (6, 'anon'),
    (7, 'authenticated'), (8, 'public')
  ) as role_row(ordinal, role_name)),
  'provena_worker:true,provena_web:false,provena_backup:false,provena_release_operator:false,service_role:false,anon:false,authenticated:false,public:false',
  'only the worker runtime executes the redaction door');
select is((
  select pg_catalog.string_agg(
    role_row.role_name || ':' || pg_catalog.has_function_privilege(
      role_row.role_name, 'private.agent_suppressed_person_ids(uuid,uuid[])', 'EXECUTE')::text,
    ',' order by role_row.ordinal)
  from (values
    (1, 'provena_worker'), (2, 'provena_web'), (3, 'provena_backup'),
    (4, 'provena_release_operator'), (5, 'service_role'), (6, 'anon'),
    (7, 'authenticated'), (8, 'public')
  ) as role_row(ordinal, role_name)),
  'provena_worker:false,provena_web:false,provena_backup:false,provena_release_operator:false,service_role:false,anon:false,authenticated:false,public:false',
  'the suppression helper has no grant');
select is((
  select pg_catalog.string_agg(
    role_row.role_name || ':' || (
      pg_catalog.has_function_privilege(role_row.role_name,
        'private.load_agent_conversation(uuid,uuid,uuid,integer,integer)', 'EXECUTE')
      and pg_catalog.has_function_privilege(role_row.role_name,
        'private.settle_agent_tool_call(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid[])', 'EXECUTE'))::text,
    ',' order by role_row.ordinal)
  from (values
    (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
    (4, 'provena_release_operator'), (5, 'service_role'), (6, 'anon'),
    (7, 'authenticated'), (8, 'public')
  ) as role_row(ordinal, role_name)),
  'provena_web:true,provena_worker:false,provena_backup:false,provena_release_operator:false,service_role:false,anon:false,authenticated:false,public:false',
  'the replaced read and settle doors stay web only');

select is((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
    function_row.proname, function_row.prosecdef, function_row.provolatile::text,
    function_row.proconfig = array['search_path=""']) order by function_row.proname)
  from pg_catalog.pg_proc as function_row
  where function_row.oid in (
    'private.redact_expired_agent_transcripts(integer,timestamptz)'::pg_catalog.regprocedure,
    'private.agent_suppressed_person_ids(uuid,uuid[])'::pg_catalog.regprocedure)),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_array('agent_suppressed_person_ids', true, 's', true),
    pg_catalog.jsonb_build_array('redact_expired_agent_transcripts', true, 'v', true)),
  'the door and the helper are security definers with an empty search path; the helper only reads');

select ok(exists (
  select 1 from pg_catalog.pg_attribute as column_row
  where column_row.attrelid = 'app.agent_tool_calls'::pg_catalog.regclass
    and column_row.attname = 'redacted_at' and not column_row.attnotnull
    and column_row.atttypid = 'timestamptz'::pg_catalog.regtype),
  'redacted_at is a nullable timestamptz');
select is((
  select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.agent_tool_calls_redaction_due_idx'::pg_catalog.regclass),
  'CREATE INDEX agent_tool_calls_redaction_due_idx ON app.agent_tool_calls USING btree (completed_at, id) WHERE ((redacted_at IS NULL) AND (personal_data <> ''none''::text))',
  'the due index covers only unredacted calls with personal data');
select is((
  select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.agent_messages_provider_state_idx'::pg_catalog.regclass),
  'CREATE INDEX agent_messages_provider_state_idx ON app.agent_messages USING btree (turn_id) WHERE (provider_state_json IS NOT NULL)',
  'the provider state index covers only messages that still hold state');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.agent_tool_calls'::pg_catalog.regclass
    and constraint_row.conname in (
      'agent_tool_calls_redaction_check', 'agent_tool_calls_subjects_personal_check')),
  2, 'both new checks exist');

-- 2. Fixtures ----------------------------------------------------------------

reset role;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000027901'),
  ('00000000-0000-4000-8000-000000027902');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000027911', '00000000-0000-4000-8000-000000027901', 'retention-a@example.test', 'Retention A'),
  ('00000000-0000-4000-8000-000000027912', '00000000-0000-4000-8000-000000027902', 'retention-b@example.test', 'Retention B');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027921', 'Retention Co A', 'retention-co-a', 'UTC', '00000000-0000-4000-8000-000000027911'),
  ('00000000-0000-4000-8000-000000027922', 'Retention Co B', 'retention-co-b', 'UTC', '00000000-0000-4000-8000-000000027911');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027931', '00000000-0000-4000-8000-000000027921', 'Retention Role A', 'active', 'UTC', '00000000-0000-4000-8000-000000027911'),
  ('00000000-0000-4000-8000-000000027932', '00000000-0000-4000-8000-000000027922', 'Retention Role B', 'active', 'UTC', '00000000-0000-4000-8000-000000027911');
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000027941', 'agent_chat_turn', 140, 'pgtap-provider',
  'pgtap-model', 'pgTAP agent prompt', '{"type":"string"}'::jsonb, 'sha256:pgtap-retention');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000027941';

-- People a1-a9: a1 and a5 are suppressed by person (a5's suppression is revoked),
-- a2 by LinkedIn identifier, a6 by email, a3 is not suppressed, a4 is suppressed
-- in Company B only, a7 is suppressed in B and a candidate there, a8 is
-- suppressed in B without being a candidate anywhere, a9 is a candidate in B
-- with no suppression. a1 and a8 have no candidacy at all.
insert into app.people (id, full_name)
select pg_temp.person(n), 'Retention person ' || n from pg_catalog.generate_series(1, 9) as n;
insert into app.person_identifiers (person_id, kind, raw_value, normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.person(2), 'linkedin_url', 'https://www.linkedin.com/in/Retention-Two/?x=1', 'linkedin.com/in/retention-two',
   pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp());
insert into app.contact_methods (person_id, kind, classification, value, normalized_value, verification_status, first_seen_at, last_seen_at) values
  (pg_temp.person(6), 'email', 'personal', 'Retention.Six+Tag@Example.TEST', 'retention.six@example.test', 'unverified',
   pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()),
  (pg_temp.person(4), 'email', 'personal', 'retention.four@example.test', 'retention.four@example.test', 'unverified',
   pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp());

insert into app.company_suppressions (id, company_id, person_id, display_name, reason, source_type, created_by_actor_kind) values
  ('00000000-0000-4000-8000-000000027961', '00000000-0000-4000-8000-000000027921', pg_temp.person(1), 'Retention one', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000027962', '00000000-0000-4000-8000-000000027921', null, 'Retention two', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000027963', '00000000-0000-4000-8000-000000027921', null, 'Retention six', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000027964', '00000000-0000-4000-8000-000000027922', null, 'Retention four', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000027965', '00000000-0000-4000-8000-000000027921', pg_temp.person(5), 'Retention five', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000027967', '00000000-0000-4000-8000-000000027922', pg_temp.person(7), 'Retention seven', 'manual', 'test', 'system'),
  ('00000000-0000-4000-8000-000000027968', '00000000-0000-4000-8000-000000027922', pg_temp.person(8), 'Retention eight', 'manual', 'test', 'system');
update app.company_suppressions
set is_active = false, revoked_at = pg_catalog.transaction_timestamp(),
  revoked_by_member_id = '00000000-0000-4000-8000-000000027911'
where id = '00000000-0000-4000-8000-000000027965';
insert into app.company_suppression_identifiers (suppression_id, company_id, kind, raw_value, normalized_value) values
  ('00000000-0000-4000-8000-000000027962', '00000000-0000-4000-8000-000000027921', 'linkedin_url',
   'http://linkedin.com/in/RETENTION-TWO', 'linkedin.com/in/retention-two'),
  ('00000000-0000-4000-8000-000000027963', '00000000-0000-4000-8000-000000027921', 'email',
   'retention.six@example.test', 'retention.six@example.test'),
  ('00000000-0000-4000-8000-000000027964', '00000000-0000-4000-8000-000000027922', 'email',
   'retention.four@example.test', 'retention.four@example.test');

-- Candidacies in Company B for a4, a7 and a9; the state event is deferred-referenced.
insert into app.candidacies (id, role_id, person_id, current_state_event_id, surfaced_at)
select ('00000000-0000-4000-8000-0000000279c' || n)::uuid, '00000000-0000-4000-8000-000000027932',
  pg_temp.person(n), ('00000000-0000-4000-8000-0000000279d' || n)::uuid, pg_catalog.transaction_timestamp()
from (values (4), (7), (9)) as person_row(n);
insert into app.candidate_state_events (
  id, candidacy_id, sequence_number, role_id, company_id, to_state, actor_kind, source_type, occurred_at
)
select ('00000000-0000-4000-8000-0000000279d' || n)::uuid, ('00000000-0000-4000-8000-0000000279c' || n)::uuid, 1,
  '00000000-0000-4000-8000-000000027932', '00000000-0000-4000-8000-000000027922',
  'surfaced', 'system', 'pgtap-retention', pg_catalog.transaction_timestamp()
from (values (4), (7), (9)) as person_row(n);

-- 3. The helper --------------------------------------------------------------

select is(private.agent_suppressed_person_ids('00000000-0000-4000-8000-000000027921',
    array[pg_temp.person(1), pg_temp.person(2), pg_temp.person(3), pg_temp.person(4),
      pg_temp.person(5), pg_temp.person(6)]),
  array[pg_temp.person(1), pg_temp.person(2), pg_temp.person(6)],
  'for Company A: a person, a LinkedIn identifier and an email match; a revoked suppression, another Company''s and a clean person do not');
select is(private.agent_suppressed_person_ids('00000000-0000-4000-8000-000000027922',
    array[pg_temp.person(1), pg_temp.person(4), pg_temp.person(7), pg_temp.person(8), pg_temp.person(9)]),
  array[pg_temp.person(4), pg_temp.person(7), pg_temp.person(8)],
  'for Company B: its own suppressions count, even for a person who is no candidate');
select is(private.agent_suppressed_person_ids(null,
    array[pg_temp.person(1), pg_temp.person(3), pg_temp.person(4), pg_temp.person(7),
      pg_temp.person(8), pg_temp.person(9)]),
  array[pg_temp.person(1), pg_temp.person(4), pg_temp.person(7), pg_temp.person(8)],
  'with no Company a person is suppressed when any active suppression in any Company matches, candidate there or not: a1 and a8 have no candidacy, a3 and a9 are not suppressed');
select is(private.agent_suppressed_person_ids(null,
    array[pg_temp.person(2), pg_temp.person(3), pg_temp.person(5), pg_temp.person(6)]),
  array[pg_temp.person(2), pg_temp.person(6)],
  'with no Company identifiers match in any Company too, and a revoked suppression and a clean person still do not');
select is(private.agent_suppressed_person_ids('00000000-0000-4000-8000-000000027921', '{}'::uuid[]),
  '{}'::uuid[], 'no people give an empty answer');
select is(private.agent_suppressed_person_ids('00000000-0000-4000-8000-000000027921', null),
  '{}'::uuid[], 'a null list gives an empty answer');

-- 4. Conversations -----------------------------------------------------------
-- c1 (focus Company A): t1 completed 12 months and 1 day ago with a candidate
-- call naming a1 (due), t2 the same age with a call without personal data, t3
-- 12 months less a day with a candidate call (not due).
-- c2: a contact call that never closed, started 13 months ago (due).
-- t5 (focus Company A) holds the live suppression reads and t6 has no focus;
-- both are recent. t8 is a second due candidate call.

set local role provena_web;
select is(pg_temp.full_turn('t1', '00000000-0000-4000-8000-000000027911', null,
  'Member words one CANARY-279-member', 1, 'candidate', array[pg_temp.person(1)],
  '00000000-0000-4000-8000-000000027921'), 'completed', 'turn 1 finishes');
select is(pg_temp.full_turn('t2', '00000000-0000-4000-8000-000000027911', pg_temp.cnv('t1'),
  'Member words two', 2, 'none', null), 'completed', 'turn 2 finishes');
select is(pg_temp.full_turn('t3', '00000000-0000-4000-8000-000000027911', pg_temp.cnv('t1'),
  'Member words three', 3, 'candidate', array[pg_temp.person(3)]), 'completed', 'turn 3 finishes');

select is(pg_temp.cap('t4', '00000000-0000-4000-8000-000000027911', null, 'Member words four'),
  'started', 'turn 4 starts in its own conversation');
select is(pg_temp.step('t4', 0, 'Assistant text 4', null, pg_catalog.jsonb_build_object('state', 'provider-4')),
  'recorded', 'turn 4 records a step');
select is(pg_temp.tool('t4', 4, 'contact', pg_catalog.jsonb_build_object('query', 'CANARY-279-input-4')),
  'begun', 'turn 4 begins a contact call and never settles it');

select is(pg_temp.full_turn('t5', '00000000-0000-4000-8000-000000027911', null,
  'Member words five', 5, 'candidate',
  array[pg_temp.person(1), pg_temp.person(2), pg_temp.person(3), pg_temp.person(4),
    pg_temp.person(5), pg_temp.person(6)],
  '00000000-0000-4000-8000-000000027921'), 'completed', 'turn 5 finishes in a conversation focused on Company A');
select is(pg_temp.full_turn('t6', '00000000-0000-4000-8000-000000027911', null,
  'Member words six', 6, 'candidate',
  array[pg_temp.person(4), pg_temp.person(7), pg_temp.person(8), pg_temp.person(9), pg_temp.person(1)]),
  'completed', 'turn 6 finishes in a conversation with no focus');

select is(pg_temp.full_turn('t8', '00000000-0000-4000-8000-000000027911', null,
  'Member words eight', 8, 'candidate', array[pg_temp.person(1), pg_temp.person(3)]),
  'completed', 'turn 8 finishes in its own conversation and is aged below');

-- A settle that names people on a call without personal data changes nothing.
select is(pg_temp.cap('t7', '00000000-0000-4000-8000-000000027911', null, 'Member words seven'),
  'started', 'turn 7 starts');
select is(pg_temp.tool('t7', 7, 'none', '{}'::jsonb), 'begun', 'turn 7 begins a call without personal data');
select is(pg_temp.settle('t7', 7, '{"rows": []}'::jsonb, '{"n": 0}'::jsonb, array[pg_temp.person(3)]),
  'invalid_request', 'naming people on a call without personal data is refused');
set local role provena_migrator;
select is((select tool.status || ':' || pg_catalog.cardinality(tool.subject_person_ids)
  from app.agent_tool_calls as tool where tool.id = pg_temp.call_id(7)),
  'running:0', 'the refused settle left the call running with no people');
set local role provena_web;
select is(pg_temp.settle('t7', 7, '{"rows": []}'::jsonb, '{"n": 0}'::jsonb, '{}'::uuid[]),
  'settled', 'the same call settles with no people');
select is(pg_temp.settle('t7', 7, '{"rows": []}'::jsonb, '{"n": 0}'::jsonb, array[pg_temp.person(3)]),
  'already_settled', 'a settled call stays settled');

-- Age the rows. The door reads completed_at, or started_at for a call that
-- never closed, and the turn's for provider state.
set local role provena_migrator;
select pg_temp.age('t1', interval '12 months 1 day');
select pg_temp.age('t2', interval '12 months 1 day');
select pg_temp.age('t3', interval '11 months 29 days');
select pg_temp.age('t4', interval '13 months');
select pg_temp.age('t8', interval '12 months 1 day');
select pg_temp.age('t6', interval '1 day');

select is((select pg_catalog.count(*)::integer from app.agent_tool_calls as tool
  where tool.redacted_at is null and tool.personal_data <> 'none'
    and coalesce(tool.completed_at, tool.started_at) < pg_catalog.transaction_timestamp() - interval '12 months'),
  3, 'three calls with personal data are past twelve months before the sweep: t1, t4 and t8');

insert into before_tool select tool.id, pg_catalog.to_jsonb(tool) from app.agent_tool_calls as tool;
insert into before_message select message.id, pg_catalog.to_jsonb(message) from app.agent_messages as message;
insert into counts_before values ('all',
  (select pg_catalog.count(*) from app.audit_events), (select pg_catalog.count(*) from app.outbox_events));

-- 5. Reads before the sweep --------------------------------------------------

set local role provena_web;
select is(pg_temp.read_item('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t1'), 1) - 'ordinal' - 'startedAt' - 'completedAt',
  pg_catalog.jsonb_build_object('kind', 'tool_call', 'id', pg_temp.call_id(1),
    'turnId', pg_temp.trn('t1'), 'toolName', 'find_people', 'toolVersion', 1, 'tier', 'read',
    'status', 'ok', 'outcomeReason', null, 'personalData', 'candidate', 'resultKind', 'people_list',
    'result', pg_catalog.jsonb_build_object('name', 'CANARY-279-result-1',
      'email', 'synthetic.candidate@example.com',
      'linkedin', 'https://www.linkedin.com/in/synthetic-person'),
    'redactedAt', null, 'checkedPersonIds', pg_catalog.jsonb_build_array(pg_temp.person(1)),
    'suppressedPersonIds', pg_catalog.jsonb_build_array(pg_temp.person(1))),
  'before the sweep the call reads in full and names the suppressed person');

-- 6. The sweep: validation ---------------------------------------------------

set local role provena_worker;
select throws_ok('select * from private.redact_expired_agent_transcripts(0, pg_catalog.transaction_timestamp())',
  '22023', 'Agent transcript redaction input is invalid.', 'batch size 0 is refused');
select throws_ok('select * from private.redact_expired_agent_transcripts(251, pg_catalog.transaction_timestamp())',
  '22023', 'Agent transcript redaction input is invalid.', 'batch size 251 is refused');
select throws_ok('select * from private.redact_expired_agent_transcripts(null, pg_catalog.transaction_timestamp())',
  '22023', 'Agent transcript redaction input is invalid.', 'a null batch size is refused');
select throws_ok('select * from private.redact_expired_agent_transcripts(250, null)',
  '22023', 'Agent transcript redaction input is invalid.', 'a null time is refused');
select throws_ok(
  'select * from private.redact_expired_agent_transcripts(250, pg_catalog.transaction_timestamp() + interval ''6 minutes'')',
  '22023', 'Agent transcript redaction input is invalid.',
  'a time more than five minutes ahead of the database is refused, so a fast worker clock cannot redact early');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.agent_tool_calls where redacted_at is not null),
  0, 'the refusals redacted nothing');
set local role provena_worker;

-- A clock a little ahead is allowed, and nothing was due that long ago.
select is((select pg_catalog.jsonb_build_array(sweep.redacted_tool_calls, sweep.cleared_provider_states)
    from private.redact_expired_agent_transcripts(1,
      pg_catalog.transaction_timestamp() - interval '12 months 1 day' + interval '4 minutes') as sweep),
  pg_catalog.jsonb_build_array(0, 0),
  'a time before everything fell due redacts nothing, and four minutes of clock skew is accepted');

-- 7. The sweep, one row at a time, then the rest -----------------------------

set local role provena_worker;
select is((select pg_catalog.jsonb_build_array(sweep.redacted_tool_calls, sweep.cleared_provider_states)
    from private.redact_expired_agent_transcripts(1, pg_catalog.transaction_timestamp()) as sweep),
  pg_catalog.jsonb_build_array(1, 1),
  'batch size 1 redacts one call and clears one provider state, the oldest first');
set local role provena_migrator;
select is((select tool.id from app.agent_tool_calls as tool
    where tool.redacted_at is not null),
  pg_temp.call_id(4),
  'the oldest due call went first: the contact call that never closed');
set local role provena_worker;

select is((select pg_catalog.jsonb_build_array(sweep.redacted_tool_calls, sweep.cleared_provider_states)
    from private.redact_expired_agent_transcripts(250, pg_catalog.transaction_timestamp()) as sweep),
  pg_catalog.jsonb_build_array(2, 3),
  'the next sweep redacts the other two calls and clears the other provider states');
select is((select pg_catalog.jsonb_build_array(sweep.redacted_tool_calls, sweep.cleared_provider_states)
    from private.redact_expired_agent_transcripts(250, pg_catalog.transaction_timestamp()) as sweep),
  pg_catalog.jsonb_build_array(0, 0),
  'a second sweep finds nothing: the door is idempotent');

set local role provena_migrator;
select is((select pg_catalog.array_agg(tool.id order by tool.id) from app.agent_tool_calls as tool
    where tool.redacted_at is not null),
  array[pg_temp.call_id(1), pg_temp.call_id(4), pg_temp.call_id(8)],
  'exactly the calls with personal data older than twelve months are redacted');

-- 8. What the sweep changed and what it kept ---------------------------------

select is((select pg_catalog.jsonb_build_array(tool.input_json, tool.result_json, tool.model_result_json,
      tool.redacted_at is not null)
    from app.agent_tool_calls as tool where tool.id = pg_temp.call_id(1)),
  pg_catalog.jsonb_build_array('{"redacted":true}'::jsonb, '{"redacted":true}'::jsonb,
    '{"redacted":true}'::jsonb, true),
  'a completed candidate call keeps only the marker');
select is((select pg_catalog.jsonb_build_array(tool.status, tool.result_kind, tool.tool_name, tool.tier,
      tool.personal_data, tool.subject_person_ids, tool.completed_at = (before.row_json ->> 'completed_at')::timestamptz)
    from app.agent_tool_calls as tool join before_tool as before on before.id = tool.id
    where tool.id = pg_temp.call_id(1)),
  pg_catalog.jsonb_build_array('ok', 'people_list', 'find_people', 'read', 'candidate',
    pg_catalog.jsonb_build_array(pg_temp.person(1)), true),
  'its status, kind, tier, personal data class, people and completion time are kept');
select is((select pg_catalog.jsonb_build_array(tool.status, tool.input_json, tool.result_json,
      tool.model_result_json, tool.redacted_at is not null)
    from app.agent_tool_calls as tool where tool.id = pg_temp.call_id(4)),
  pg_catalog.jsonb_build_array('running', '{"redacted":true}'::jsonb, null, null, true),
  'a contact call that never closed has its input redacted and its absent result left null');

select is((select pg_catalog.count(*)::integer
    from app.agent_tool_calls as tool join before_tool as before on before.id = tool.id
    where tool.id in (pg_temp.call_id(2), pg_temp.call_id(3), pg_temp.call_id(5), pg_temp.call_id(6), pg_temp.call_id(7))
      and pg_catalog.to_jsonb(tool) is distinct from before.row_json),
  0, 'a call without personal data, a call 12 months less a day old and recent calls are byte for byte unchanged');

select is((select pg_catalog.count(*)::integer
    from app.agent_messages as message join before_message as before on before.id = message.id
    where pg_catalog.to_jsonb(message) - 'provider_state_json'
      is distinct from before.row_json - 'provider_state_json'),
  0, 'the Member''s words, the assistant''s text and its display payload are untouched in every message');
select is((select pg_catalog.count(*)::integer from app.agent_messages as message
    where message.author = 'member' and message.text like '%CANARY-279-member%'),
  1, 'the Member message with the canary text is kept');
select is((select pg_catalog.count(*)::integer from app.agent_messages as message
    where message.display_json is not null),
  6, 'display payloads are kept on all six turns that wrote one');

select is((select pg_catalog.string_agg(turn_req.label || ':' || (message.provider_state_json is null)::text, ',' order by turn_req.label)
    from req as turn_req
    join app.agent_messages as message on message.turn_id = turn_req.turn_id and message.step_index = 0
    where turn_req.outcome = 'started'),
  't1:true,t2:true,t3:false,t4:true,t5:false,t6:false,t8:true',
  'provider state is cleared for turns older than twelve months, including a turn that never ended, and kept for recent ones');

select is((select pg_catalog.count(*)::integer from app.agent_tool_calls as tool
    where tool.redacted_at is not null and tool.personal_data = 'none'),
  0, 'no call without personal data is marked redacted');
select is((select pg_catalog.count(*)::integer from app.agent_tool_calls as tool
    where tool.redacted_at is not null
      and pg_catalog.to_jsonb(tool)::text ~ '(CANARY-279|synthetic[.]candidate@example[.]com|linkedin[.]com/in/synthetic-person)'),
  0, 'no canary value, email or LinkedIn URL is left anywhere in a redacted call');
select is((select pg_catalog.count(*)::integer from app.agent_tool_calls as tool
    where tool.redacted_at is null and tool.personal_data <> 'none'
      and tool.result_json::text like '%CANARY-279%'
      and tool.result_json::text like '%synthetic.candidate@example.com%'),
  3, 'the three candidate calls that were not due still hold their canary values');
select is((select (select pg_catalog.count(*) from app.audit_events) = counts_before.audit_events
      and (select pg_catalog.count(*) from app.outbox_events) = counts_before.outbox_events
    from counts_before where label = 'all'),
  true, 'the door wrote no audit and no outbox row');

-- 9. The checks keep the invariant -------------------------------------------

select throws_ok(format('update app.agent_tool_calls set redacted_at = pg_catalog.transaction_timestamp() where id = %L', pg_temp.call_id(2)),
  '23514', null, 'a call without personal data cannot be marked redacted');
select throws_ok(format('update app.agent_tool_calls set result_json = ''{"name":"x"}'' where id = %L', pg_temp.call_id(1)),
  '23514', null, 'a redacted call cannot hold anything but the marker');
select throws_ok(format('update app.agent_tool_calls set subject_person_ids = array[%L]::uuid[] where id = %L', pg_temp.person(3), pg_temp.call_id(2)),
  '23514', null, 'a call without personal data cannot name people');

-- 10. The read after the sweep -----------------------------------------------

set local role provena_web;
select is(pg_temp.read_item('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t1'), 1)
    - 'ordinal' - 'startedAt' - 'completedAt' - 'redactedAt',
  pg_catalog.jsonb_build_object('kind', 'tool_call', 'id', pg_temp.call_id(1),
    'turnId', pg_temp.trn('t1'), 'toolName', 'find_people', 'toolVersion', 1, 'tier', 'read',
    'status', 'ok', 'outcomeReason', null, 'personalData', 'candidate', 'resultKind', 'people_list',
    'result', null, 'checkedPersonIds', '[]'::jsonb, 'suppressedPersonIds', '[]'::jsonb),
  'after the sweep the read returns no result, no checked person and no suppression flag, though a1 is still suppressed');
select ok((pg_temp.read_item('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t1'), 1) ->> 'redactedAt') is not null,
  'the read says when the call was redacted');
select is((select message.value ->> 'text'
    from private.load_agent_conversation('00000000-0000-4000-8000-000000027911',
      '00000000-0000-4000-8000-000000027901', pg_temp.cnv('t1'), null, 200) as page
    cross join lateral pg_catalog.jsonb_array_elements(page.conversation_json -> 'items') as message(value)
    where message.value ->> 'kind' = 'message' and message.value ->> 'author' = 'member'
    order by (message.value ->> 'ordinal')::integer limit 1),
  'Member words one CANARY-279-member', 'the Member''s words still read in full');
select is((pg_temp.read_item('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t2'), 2) -> 'result'),
  pg_catalog.jsonb_build_object('name', 'CANARY-279-result-2'),
  'a call without personal data still reads in full');
select is((pg_temp.read_item('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t3'), 3) -> 'redactedAt'),
  'null'::jsonb, 'a call that is not due reads with a null redactedAt');

-- 11. Live suppression for the focused Company -------------------------------

select is(pg_temp.flags('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t5'), 5),
  pg_temp.pid(1, 2, 6),
  'in a conversation focused on Company A the read flags a1 by person, a2 by LinkedIn identifier and a6 by email, and not a3, a4 or the revoked a5');
select is(pg_temp.checked('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t5'), 5),
  pg_temp.pid(1, 2, 3, 4, 5, 6),
  'the read names every person it looked up, so a person missing from the list was never checked');

set local role provena_migrator;
update app.company_suppressions
set is_active = false, revoked_at = pg_catalog.transaction_timestamp(),
  revoked_by_member_id = '00000000-0000-4000-8000-000000027911'
where id = '00000000-0000-4000-8000-000000027961';
set local role provena_web;
select is(pg_temp.flags('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t5'), 5),
  pg_temp.pid(2, 6), 'revoking a1''s suppression removes the flag on the next read');

set local role provena_migrator;
update app.company_suppressions
set is_active = true, revoked_at = null, revoked_by_member_id = null
where id = '00000000-0000-4000-8000-000000027961';
update app.agent_conversations set visibility = 'link' where id = pg_temp.cnv('t5');
set local role provena_web;
select is(pg_temp.flags('00000000-0000-4000-8000-000000027912', pg_temp.cnv('t5'), 5),
  pg_temp.pid(1, 2, 6),
  'another active Member reading a link conversation sees the same live flags');

select is(pg_temp.flags('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t6'), 6),
  pg_temp.pid(1, 4, 7, 8),
  'with no focus the read flags a person suppressed in any Company, candidate there or not: a1 (suppressed in A, no candidacy), a4, a7 and a8 (suppressed in B, no candidacy), and not a9');
select is(pg_temp.checked('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t6'), 6),
  pg_temp.pid(1, 4, 7, 8, 9),
  'a call with no focus still lists the people it looked up, and not one it never named');

select is((select pg_catalog.count(*)::integer
    from private.load_agent_conversation('00000000-0000-4000-8000-000000027911',
      '00000000-0000-4000-8000-000000027901', pg_temp.cnv('t5'), null, 200) as page
    cross join lateral pg_catalog.jsonb_array_elements(page.conversation_json -> 'items') as item(value)
    where item.value ->> 'kind' = 'tool_call'
      and (item.value -> 'suppressedPersonIds') is not null
      and (item.value -> 'checkedPersonIds') is not null
      and (item.value -> 'redactedAt') is not null),
  1, 'every tool call item carries the redaction, checked and suppression keys');

-- 12. Another Company's focus does not leak suppression ----------------------

set local role provena_migrator;
update app.agent_conversations
set company_id = '00000000-0000-4000-8000-000000027922'
where id = pg_temp.cnv('t5');
set local role provena_web;
select is(pg_temp.flags('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t5'), 5),
  pg_temp.pid(4),
  'a conversation focused on Company B flags only B''s suppressions: a4 by email, none of A''s');
select is(pg_temp.checked('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t5'), 5),
  pg_temp.pid(1, 2, 3, 4, 5, 6),
  'the people looked up do not depend on the focus');
select is(pg_temp.checked('00000000-0000-4000-8000-000000027911', pg_temp.cnv('t1'), 1),
  '{}'::text[], 'a redacted call names no checked person');

-- 13. Proposals ride with their calls -----------------------------------------
-- p9 (pending), p10 (confirming) and p13 (executed) are proposals of candidate
-- calls that finished 12 months and 1 day ago. p11's call is 12 months less a
-- day old, and p12's call holds no personal data, so neither proposal is due.

set local role provena_web;
select is(pg_temp.proposal_turn('p9', 20, 'candidate', array[pg_temp.person(3)]),
  'completed', 'p9 proposes an action from a candidate call');
select is(pg_temp.proposal_turn('p10', 21, 'candidate', array[pg_temp.person(3)]),
  'completed', 'p10 proposes an action from a candidate call');
select is(pg_temp.proposal_turn('p11', 22, 'candidate', array[pg_temp.person(3)]),
  'completed', 'p11 proposes an action from a candidate call');
select is(pg_temp.proposal_turn('p12', 23, 'none', null),
  'completed', 'p12 proposes an action from a call without personal data');
select is(pg_temp.proposal_turn('p13', 24, 'candidate', array[pg_temp.person(3)]),
  'completed', 'p13 proposes an action from a candidate call');
select is(pg_temp.pbegin(21, 1), 'begun', 'the owner confirms p10 and its click is still in flight');
select is(pg_temp.pbegin(24, 2), 'begun', 'the owner confirms p13');
select is((select outcome from private.settle_agent_proposed_action(
    '00000000-0000-4000-8000-000000027911', pg_temp.au('00000000-0000-4000-8000-000000027911'),
    pg_temp.pid_of(24), pg_temp.pkey(2), 'executed', 'run_requested',
    '{"runId": "r1"}', pg_catalog.gen_random_uuid())),
  'settled', 'p13 executes');

set local role provena_migrator;
select is((select pg_catalog.string_agg(prop.call_n || ':' || proposal.status, ',' order by prop.call_n)
    from prop_ids as prop join app.agent_proposed_actions as proposal on proposal.id = prop.id),
  '20:pending,21:confirming,22:pending,23:pending,24:executed',
  'before the sweep the five proposals are pending, confirming, pending, pending and executed');
select pg_temp.age('p9', interval '12 months 1 day');
select pg_temp.age('p10', interval '12 months 1 day');
select pg_temp.age('p11', interval '11 months 29 days');
select pg_temp.age('p12', interval '12 months 1 day');
select pg_temp.age('p13', interval '12 months 1 day');
insert into before_prop select proposal.id, pg_catalog.to_jsonb(proposal) from app.agent_proposed_actions as proposal;
insert into counts_before values ('proposals',
  (select pg_catalog.count(*) from app.audit_events), (select pg_catalog.count(*) from app.outbox_events));

select is((select pg_catalog.count(*)::integer from app.agent_proposed_actions as proposal
    where proposal.payload_json::text like '%CANARY-279-payload-%'
      and proposal.display_json::text like '%CANARY-279-display-%'
      and proposal.display_json::text like '%linkedin.com/in/synthetic-person%'
      and proposal.payload_json::text like '%synthetic.candidate@example.com%'),
  5, 'before the sweep every proposal holds the canary payload and display');

-- The batch limit counts calls, and a proposal goes with its call and no earlier.
set local role provena_worker;
select is((select pg_catalog.jsonb_build_array(sweep.redacted_tool_calls, sweep.cleared_provider_states)
    from private.redact_expired_agent_transcripts(1, pg_catalog.transaction_timestamp()) as sweep),
  pg_catalog.jsonb_build_array(1, 0),
  'batch size 1 redacts one call, and no provider state is left to clear');
set local role provena_migrator;
select is((select pg_catalog.string_agg(prop.call_n::text, ',' order by prop.call_n)
    from prop_ids as prop join app.agent_proposed_actions as proposal on proposal.id = prop.id
    where proposal.redacted_at is not null),
  '20', 'only the proposal of that one call was redacted, the oldest call''s first');
select is((select pg_catalog.count(*)::integer from app.agent_tool_calls as tool
    where tool.redacted_at is not null and tool.id in (pg_temp.call_id(20), pg_temp.call_id(21), pg_temp.call_id(24))),
  1, 'and exactly that call');

set local role provena_worker;
select is((select pg_catalog.jsonb_build_array(sweep.redacted_tool_calls, sweep.cleared_provider_states)
    from private.redact_expired_agent_transcripts(250, pg_catalog.transaction_timestamp()) as sweep),
  pg_catalog.jsonb_build_array(2, 0),
  'the next sweep redacts the other two due calls with a proposal: the proposals add nothing to the count');
select is((select pg_catalog.jsonb_build_array(sweep.redacted_tool_calls, sweep.cleared_provider_states)
    from private.redact_expired_agent_transcripts(250, pg_catalog.transaction_timestamp()) as sweep),
  pg_catalog.jsonb_build_array(0, 0), 'a second sweep finds nothing: redacting proposals is idempotent too');

set local role provena_migrator;
select is((select pg_catalog.string_agg(prop.call_n::text, ',' order by prop.call_n)
    from prop_ids as prop join app.agent_proposed_actions as proposal on proposal.id = prop.id
    where proposal.redacted_at is not null),
  '20,21,24', 'exactly the proposals of the due candidate calls are redacted');
select is((select (select pg_catalog.count(*) from app.audit_events) = counts_before.audit_events
      and (select pg_catalog.count(*) from app.outbox_events) = counts_before.outbox_events
    from counts_before where label = 'proposals'),
  true, 'redacting proposals wrote no audit and no outbox row');

select is((select pg_catalog.jsonb_build_array(proposal.payload_json, proposal.display_json,
      proposal.payload_sha256 = (select prop.sha from prop_ids as prop where prop.call_n = 20))
    from app.agent_proposed_actions as proposal where proposal.id = pg_temp.pid_of(20)),
  pg_catalog.jsonb_build_array('{"redacted":true}'::jsonb, '{"redacted":true}'::jsonb, true),
  'a redacted proposal keeps only the marker for payload and display, and its hash');
select is((select pg_catalog.count(*)::integer from app.agent_proposed_actions as proposal
    where proposal.redacted_at is not null
      and pg_catalog.to_jsonb(proposal)::text ~ '(CANARY-279|synthetic[.]candidate@example[.]com|linkedin[.]com/in/synthetic-person)'),
  0, 'no canary value, email or LinkedIn URL is left anywhere in a redacted proposal');
select is((select pg_catalog.count(*)::integer
    from app.agent_proposed_actions as proposal
    join before_prop as before on before.id = proposal.id
    where proposal.redacted_at is not null
      and pg_catalog.to_jsonb(proposal)
        - array['payload_json', 'display_json', 'status', 'outcome_code', 'settled_at',
          'confirming_lease_expires_at', 'lock_version', 'updated_at', 'redacted_at']
      is distinct from before.row_json
        - array['payload_json', 'display_json', 'status', 'outcome_code', 'settled_at',
          'confirming_lease_expires_at', 'lock_version', 'updated_at', 'redacted_at']),
  0, 'every id, token, hash, key, binding, time and result column is kept on a redacted proposal');
select is((select pg_catalog.string_agg(prop.call_n || ':' || proposal.status || ':'
      || coalesce(proposal.outcome_code, '-') || ':' || (proposal.confirming_lease_expires_at is null)::text
      || ':' || (proposal.settled_at is not null)::text, ',' order by prop.call_n)
    from prop_ids as prop join app.agent_proposed_actions as proposal on proposal.id = prop.id
    where proposal.redacted_at is not null),
  '20:expired:-:true:true,21:failed:payload_redacted:true:true,24:executed:run_requested:true:true',
  'a pending proposal is expired, a confirming one has failed with payload_redacted, an executed one keeps its outcome');
select is((select proposal.result_json from app.agent_proposed_actions as proposal where proposal.id = pg_temp.pid_of(24)),
  '{"runId": "r1"}'::jsonb, 'an executed proposal keeps its result of identifiers and counts');
select is((select pg_catalog.count(*)::integer
    from app.agent_proposed_actions as proposal
    join before_prop as before on before.id = proposal.id
    where proposal.id in (pg_temp.pid_of(22), pg_temp.pid_of(23))
      and pg_catalog.to_jsonb(proposal) is distinct from before.row_json),
  0, 'a proposal 12 months less a day old, and one of a call without personal data, are byte for byte unchanged');
select is((select pg_catalog.count(*)::integer from app.agent_proposed_actions as proposal
    where proposal.redacted_at is null
      and proposal.payload_json::text like '%CANARY-279-payload-%'),
  2, 'the two proposals that were not due still hold their payload');

-- A redacted proposal cannot be confirmed: the door refuses it and no state allows it.
set local role provena_web;
select is((select pg_catalog.jsonb_build_array(begun.outcome, begun.proposal_status,
      begun.confirmed_payload_json is null)
    from private.begin_agent_proposed_action('00000000-0000-4000-8000-000000027911',
      pg_temp.au('00000000-0000-4000-8000-000000027911'), pg_temp.pid_of(20),
      (select prop.sha from prop_ids as prop where prop.call_n = 20), '{}', pg_temp.pkey(10)) as begun),
  pg_catalog.jsonb_build_array('expired', 'expired', true),
  'confirming a redacted proposal that was pending answers expired and returns no payload, though the hash is right');
select is((select pg_catalog.jsonb_build_array(begun.outcome, begun.proposal_status,
      begun.confirmed_payload_json is null)
    from private.begin_agent_proposed_action('00000000-0000-4000-8000-000000027911',
      pg_temp.au('00000000-0000-4000-8000-000000027911'), pg_temp.pid_of(21),
      (select prop.sha from prop_ids as prop where prop.call_n = 21), '{}', pg_temp.pkey(11)) as begun),
  pg_catalog.jsonb_build_array('already_settled', 'failed', true),
  'a takeover of a redacted proposal that was confirming is refused: it has failed and returns no payload');
select is((select pg_catalog.jsonb_build_array(begun.outcome, begun.confirmed_payload_json is null)
    from private.begin_agent_proposed_action('00000000-0000-4000-8000-000000027911',
      pg_temp.au('00000000-0000-4000-8000-000000027911'), pg_temp.pid_of(24),
      (select prop.sha from prop_ids as prop where prop.call_n = 24), '{}', pg_temp.pkey(12)) as begun),
  pg_catalog.jsonb_build_array('already_settled', true),
  'an executed redacted proposal cannot be confirmed again either');
select is((select begun.outcome
    from private.begin_agent_proposed_action('00000000-0000-4000-8000-000000027911',
      pg_temp.au('00000000-0000-4000-8000-000000027911'), pg_temp.pid_of(20),
      (select prop.sha from prop_ids as prop where prop.call_n = 20), array['item-1'], pg_temp.pkey(13)) as begun),
  'expired', 'leaving an item out does not change the answer');
select is((select pg_catalog.jsonb_build_array(card.outcome, card.proposal_json ->> 'status',
      card.proposal_json -> 'items', card.proposal_json -> 'canConfirm')
    from private.load_agent_proposed_action('00000000-0000-4000-8000-000000027911',
      pg_temp.au('00000000-0000-4000-8000-000000027911'), pg_temp.pid_of(20)) as card),
  pg_catalog.jsonb_build_array('loaded', 'expired', '[]'::jsonb, false),
  'the card read of a redacted proposal renders: expired, no items and nothing to confirm');
select is((select pg_catalog.jsonb_build_array(card.outcome, card.proposal_json ->> 'status', card.proposal_json -> 'canConfirm')
    from private.load_agent_proposed_action('00000000-0000-4000-8000-000000027911',
      pg_temp.au('00000000-0000-4000-8000-000000027911'), pg_temp.pid_of(21)) as card),
  pg_catalog.jsonb_build_array('loaded', 'failed', false),
  'the card read of a redacted proposal that was confirming renders failed with nothing to confirm');

set local role provena_migrator;
select is((select pg_catalog.string_agg(prop.call_n || ':' || proposal.status, ',' order by prop.call_n)
    from prop_ids as prop join app.agent_proposed_actions as proposal on proposal.id = prop.id
    where proposal.redacted_at is not null),
  '20:expired,21:failed,24:executed', 'the refused confirms changed no redacted proposal');
select throws_ok(pg_catalog.format('update app.agent_proposed_actions set status = ''pending'', settled_at = null where id = %L', pg_temp.pid_of(20)),
  '23514', null, 'a redacted proposal cannot be put back to pending');
select throws_ok(pg_catalog.format('update app.agent_proposed_actions set status = ''confirming'', settled_at = null, confirming_lease_expires_at = pg_catalog.transaction_timestamp() + interval ''1 minute'' where id = %L', pg_temp.pid_of(21)),
  '23514', null, 'a redacted proposal cannot be put back to confirming');
select throws_ok(pg_catalog.format('update app.agent_proposed_actions set payload_json = ''{"roleId":"x"}'' where id = %L', pg_temp.pid_of(20)),
  '23514', null, 'a redacted proposal cannot hold anything but the marker');
select throws_ok(pg_catalog.format('update app.agent_proposed_actions set redacted_at = pg_catalog.transaction_timestamp() where id = %L', pg_temp.pid_of(22)),
  '23514', null, 'a proposal that is still pending cannot be marked redacted without the marker');
select throws_ok(pg_catalog.format('update app.agent_proposed_actions set payload_json = ''{"redacted":true}'', display_json = ''{"redacted":true}'', redacted_at = pg_catalog.transaction_timestamp() where id = %L', pg_temp.pid_of(22)),
  '23514', null, 'nor with the marker: a redacted proposal is never pending');

select ok(exists (
  select 1 from pg_catalog.pg_attribute as column_row
  where column_row.attrelid = 'app.agent_proposed_actions'::pg_catalog.regclass
    and column_row.attname = 'redacted_at' and not column_row.attnotnull
    and column_row.atttypid = 'timestamptz'::pg_catalog.regtype),
  'the proposal''s redacted_at is a nullable timestamptz');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.agent_proposed_actions'::pg_catalog.regclass
      and constraint_row.conname = 'agent_proposed_actions_redaction_check'),
  1, 'the proposal redaction check exists');

select * from finish();

rollback;
