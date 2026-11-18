begin;

select plan(30);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260830215826'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'candidate pipeline activation records an additive schema revision'
);

create temporary table expected_pipeline_functions (
  signature text primary key
) on commit drop;

insert into expected_pipeline_functions (signature)
values
  (
    'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,'
    || 'text,uuid,timestamptz,uuid,jsonb)'
  ),
  (
    'private.transition_candidate(uuid,app.candidate_pipeline_state,'
    || 'app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,'
    || 'uuid,uuid,jsonb)'
  );

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_pipeline_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  2,
  'both pipeline writers are empty-path definers owned by the non-login migrator'
);

select ok(
  not exists (
    select 1
    from unnest(
      array[
        'public',
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'supabase_auth_admin',
        'provena_backup'
      ]
    ) as role_names(role_name)
    cross join expected_pipeline_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      expected.signature,
      'EXECUTE'
    )
  ),
  'no API, Auth, or backup identity can write candidate pipeline state'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.transition_candidate(uuid,app.candidate_pipeline_state,'
    || 'app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,'
    || 'uuid,uuid,jsonb)',
    'EXECUTE'
  )
    and pg_catalog.has_function_privilege(
      'provena_worker',
      'private.transition_candidate(uuid,app.candidate_pipeline_state,'
      || 'app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,'
      || 'uuid,uuid,jsonb)',
      'EXECUTE'
    ),
  'operator and background runtimes both reach the single transition door'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web',
    'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,'
    || 'text,uuid,timestamptz,uuid,jsonb)',
    'EXECUTE'
  )
    and not pg_catalog.has_function_privilege(
      'provena_worker',
      'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,'
      || 'text,uuid,timestamptz,uuid,jsonb)',
      'EXECUTE'
    ),
  'opening a candidacy stays ungranted until the sourcing slice activates it'
);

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

select
  pg_catalog.count(*)::integer as contracted_edge_count
from expected_pipeline_edges
\gset

select
  pg_catalog.count(*)::integer as graph_disagreement_count
from pg_catalog.unnest(
  pg_catalog.enum_range(null::app.candidate_pipeline_state)
) as origin(from_state)
cross join pg_catalog.unnest(
  pg_catalog.enum_range(null::app.candidate_pipeline_state)
) as destination(to_state)
where private.candidate_transition_is_legal(
  origin.from_state,
  destination.to_state
) is distinct from exists (
  select 1
  from expected_pipeline_edges as edge
  where edge.from_state = origin.from_state
    and edge.to_state = destination.to_state
)
\gset

select
  pg_catalog.count(*)::integer as self_or_reentry_edge_count
from pg_catalog.unnest(
  pg_catalog.enum_range(null::app.candidate_pipeline_state)
) as state(value)
where private.candidate_transition_is_legal(state.value, state.value)
  or private.candidate_transition_is_legal(state.value, 'surfaced')
\gset

insert into app.members (id, email, display_name)
values (
  '00000000-0000-4000-8000-000000000701',
  'pipeline@example.com',
  'Pipeline CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000000702',
  'Pipeline Fixture',
  'pipeline-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000000701'
);

insert into app.roles (
  id,
  company_id,
  title,
  status,
  time_zone,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000000703',
  '00000000-0000-4000-8000-000000000702',
  'Senior SDR',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000000701'
);

insert into app.people (id, full_name)
values ('00000000-0000-4000-8000-000000000704', 'Pipeline Fixture Person');

create function pg_temp.open_fixture_candidacy()
returns text
language sql
volatile
set search_path = ''
as $function$
  select result.outcome
  from private.open_candidacy(
    '00000000-0000-4000-8000-000000000703',
    '00000000-0000-4000-8000-000000000704',
    'system',
    null, null, null, null,
    'sourcing_run',
    null, null, null, null
  ) as result
$function$;

-- Every assertion below scopes to this test's own candidacy. The suite runs
-- against whatever the local database already holds, which after pnpm db:seed
-- is a full development fixture.
create function pg_temp.fixture_candidacy()
returns uuid
language sql
stable
set search_path = ''
as $function$
  select candidacy.id
  from app.candidacies as candidacy
  where candidacy.role_id = '00000000-0000-4000-8000-000000000703'
    and candidacy.person_id = '00000000-0000-4000-8000-000000000704'
$function$;

create function pg_temp.move(
  p_to app.candidate_pipeline_state,
  p_source_type text,
  p_source_id uuid,
  p_reason text,
  p_expected_lock_version bigint
)
returns text
language sql
volatile
set search_path = ''
as $function$
  select result.outcome
  from private.transition_candidate(
    pg_temp.fixture_candidacy(),
    p_to,
    'member',
    '00000000-0000-4000-8000-000000000701',
    null, null, null,
    p_source_type,
    p_source_id,
    p_reason,
    p_expected_lock_version,
    null, null, null, null
  ) as result
$function$;

select pg_temp.open_fixture_candidacy() as open_outcome \gset

select
  pg_catalog.count(*)::integer as opened_invariant_count
from app.candidacies as candidacy
inner join app.candidate_state_events as event_row
  on event_row.id = candidacy.current_state_event_id
where candidacy.id = pg_temp.fixture_candidacy()
  and candidacy.current_pipeline_state = 'surfaced'
  and candidacy.lock_version = 0
  and event_row.sequence_number = 1
  and event_row.from_state is null
  and event_row.to_state = 'surfaced'
  and event_row.company_id = '00000000-0000-4000-8000-000000000702'
\gset

select pg_temp.open_fixture_candidacy() as reopen_outcome \gset
select pg_catalog.count(*)::integer as candidacy_count
from app.candidacies as candidacy
where candidacy.role_id = '00000000-0000-4000-8000-000000000703'
\gset

select pg_temp.move('offer', 'review_action', null, null, null)
  as illegal_outcome \gset
select pg_temp.move('cpl_rejected', 'review_action', null, '   ', null)
  as unreasoned_outcome \gset
select pg_temp.move('cpl_approved', '   ', null, null, null)
  as sourceless_outcome \gset
select pg_temp.move('cpl_approved', 'review_action', null, null, 7)
  as stale_outcome \gset

select pg_catalog.count(*)::integer as refused_event_count
from app.candidate_state_events as event_row
where event_row.candidacy_id = pg_temp.fixture_candidacy()
\gset

select pg_temp.move(
  'cpl_approved',
  'review_action',
  '00000000-0000-4000-8000-000000000705',
  null,
  0
) as approve_outcome \gset

select pg_temp.move(
  'cpl_approved',
  'review_action',
  '00000000-0000-4000-8000-000000000705',
  null,
  0
) as replay_outcome \gset

select pg_catalog.count(*)::integer as replayed_event_count
from app.candidate_state_events as event_row
where event_row.candidacy_id = pg_temp.fixture_candidacy()
\gset

select pg_temp.move('published', 'publication_batch', null, null, null)
  as unsourced_publish_outcome \gset
select pg_temp.move('published', 'campaign_membership', '00000000-0000-4000-8000-000000000799', null, null)
  as missing_member_outcome \gset
select pg_catalog.count(*)::integer as unsourced_event_count from app.candidate_state_events
where candidacy_id = pg_temp.fixture_candidacy() \gset

-- Owner-only upstream fixture establishes the immutable source before the move.
insert into app.campaigns(id, company_id, role_id, status, created_by_member_id)
values('00000000-0000-4000-8000-000000000791', '00000000-0000-4000-8000-000000000702',
  '00000000-0000-4000-8000-000000000703', 'draft', '00000000-0000-4000-8000-000000000701');
insert into app.campaign_versions(id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash)
values('00000000-0000-4000-8000-000000000792', '00000000-0000-4000-8000-000000000791',
  '00000000-0000-4000-8000-000000000702', 1, 1, '00000000-0000-4000-8000-000000000701',
  'cpl_edited', private.campaign_sequence_content_hash('[]'::jsonb));
insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id, published_by_member_id,
  idempotency_key, confirmed_at, request_hash)
values('00000000-0000-4000-8000-000000000793', '00000000-0000-4000-8000-000000000791',
  '00000000-0000-4000-8000-000000000792', '00000000-0000-4000-8000-000000000701',
  'pipeline-membership-fixture', now(), private.campaign_publication_request_hash(array[pg_temp.fixture_candidacy()]));
insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id,
  candidacy_id, role_id, person_id, published_at)
values('00000000-0000-4000-8000-000000000794', '00000000-0000-4000-8000-000000000791',
  '00000000-0000-4000-8000-000000000792', '00000000-0000-4000-8000-000000000793', pg_temp.fixture_candidacy(),
  '00000000-0000-4000-8000-000000000703', '00000000-0000-4000-8000-000000000704', now());
select pg_temp.move('published', 'campaign_membership', '00000000-0000-4000-8000-000000000794', null, null)
  as publish_outcome \gset
select pg_temp.move('replied', 'reply', null, null, null)
  as reply_outcome \gset
select pg_temp.move('submitted', 'submission', null, null, null)
  as submit_outcome \gset
select pg_temp.move('introduced', 'submission_decision', null, null, null)
  as introduce_outcome \gset

select
  pg_catalog.count(*)::integer as tip_invariant_count
from app.candidacies as candidacy
inner join app.candidate_state_events as event_row
  on event_row.id = candidacy.current_state_event_id
where candidacy.id = pg_temp.fixture_candidacy()
  and candidacy.current_pipeline_state = 'introduced'
  and candidacy.lock_version = 5
  and event_row.sequence_number = 6
\gset

select
  (
    select pg_catalog.count(*)
    from app.candidate_state_events as event_row
    where event_row.candidacy_id = pg_temp.fixture_candidacy()
      and event_row.sequence_number > 1
      and not private.candidate_transition_is_legal(
        event_row.from_state,
        event_row.to_state
      )
  )
  + (
    select pg_catalog.count(*)
    from app.candidate_state_events as event_row
    inner join app.candidate_state_events as previous
      on previous.candidacy_id = event_row.candidacy_id
      and previous.sequence_number = event_row.sequence_number - 1
    where event_row.candidacy_id = pg_temp.fixture_candidacy()
      and event_row.from_state is distinct from previous.to_state
  ) as broken_history_count
\gset

select pg_catalog.string_agg(
  event_row.to_state::text,
  ' -> '
  order by event_row.sequence_number
) as replayed_history
from app.candidate_state_events as event_row
where event_row.candidacy_id = pg_temp.fixture_candidacy()
\gset

reset role;

select is(
  :contracted_edge_count,
  24,
  'the pipeline contract is exactly twenty-four edges'
);

select is(
  :graph_disagreement_count,
  0,
  'SQL accepts every contracted edge and rejects all other state pairs'
);

select is(
  :self_or_reentry_edge_count,
  0,
  'no state may repeat itself or return to the initial state'
);

select is(:'open_outcome'::text, 'opened', 'a new candidacy opens');

select is(
  :opened_invariant_count,
  1,
  'opening writes the sequence-1 event the candidacy points at, stamped with its Company'
);

select is(
  :'reopen_outcome'::text,
  'already_open',
  're-opening the same person on the same role is idempotent'
);

select is(
  :candidacy_count,
  1,
  'the idempotent open created no second candidacy'
);

select is(
  :'illegal_outcome'::text,
  'illegal_transition',
  'the database refuses an illegal edge even when the caller skips the domain'
);

select is(
  :'unreasoned_outcome'::text,
  'reason_required',
  'a rejection without a reason is refused, whitespace included'
);

select is(
  :'sourceless_outcome'::text,
  'source_required',
  'a transition without a source type is refused'
);

select is(
  :'stale_outcome'::text,
  'conflict',
  'a stale lock version is refused before anything is written'
);

select is(
  :refused_event_count,
  1,
  'every refusal left the event log untouched'
);

select is(
  :'approve_outcome'::text,
  'transitioned',
  'a legal move with the expected lock version is applied'
);

select is(
  :'replay_outcome'::text,
  'already_applied',
  'replaying the same source returns the event it already wrote'
);

select is(
  :replayed_event_count,
  2,
  'the replay wrote no second event'
);

select is(:'unsourced_publish_outcome'::text, 'source_conflict', 'publication refuses the old unsourced batch vocabulary');
select is(:'missing_member_outcome'::text, 'source_conflict', 'publication refuses a nonexistent membership');
select is(:unsourced_event_count, 2, 'refused publication changes no pipeline history');

select is(
  :'publish_outcome'::text,
  'transitioned',
  'a null expected lock version skips the optimistic check for provider work'
);

select is(
  :'reply_outcome'::text,
  'transitioned',
  'a LinkedIn-only candidate replies straight from published'
);

select is(
  :'submit_outcome'::text,
  'transitioned',
  'an interested reply becomes a submission'
);

select is(
  :'introduce_outcome'::text,
  'transitioned',
  'client review switched off introduces without a client decision'
);

select is(
  :tip_invariant_count,
  1,
  'the candidacy tip, its state, and its lock version stay in step with the log'
);

select is(
  :broken_history_count::integer,
  0,
  'the written history is an unbroken chain of legal edges'
);

select is(
  :'replayed_history'::text,
  'surfaced -> cpl_approved -> published -> replied -> submitted -> introduced',
  'the candidacy rebuilds its whole history from the log alone'
);

select * from finish();

rollback;
