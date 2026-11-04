-- The two corrections a CPL can make from the sending card: fix the person an
-- unsent mailbox sends as, and retire a refused domain so a different one can
-- be set up. A Role now holds at most one *live* domain, so retiring is what
-- makes a second setup possible; the refused name stays claimed and nothing
-- here reaches a provider.
begin;

select plan(45);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904050000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the sending card commands record an additive schema revision'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sending_domains'::pg_catalog.regclass
      and constraint_row.conname = 'sending_domains_one_per_role_key'
  ),
  'the unfiltered one-domain-per-Role unique constraint is gone'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_index as index_row
    join pg_catalog.pg_class as index_class
      on index_class.oid = index_row.indexrelid
    where index_class.relname = 'sending_domains_one_live_per_role_idx'
      and index_row.indrelid = 'app.sending_domains'::pg_catalog.regclass
      and index_row.indisunique
      and pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid)
        = '(retired_at IS NULL)'
  ),
  'a Role is limited to one domain it has not retired'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.update_sending_inbox_identity(uuid,uuid,uuid,text,text,text,text,text,text,uuid)',
        'private.retire_role_sending(uuid,uuid,uuid,uuid)'
      ]
    ) as signatures(signature)
    join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(signatures.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  2,
  'both card commands are empty-path migrator security definers'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.update_sending_inbox_identity(uuid,uuid,uuid,text,text,text,text,text,text,uuid)'
    )
  ),
  'TABLE(outcome text)',
  'the identity command returns only its outcome'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.retire_role_sending(uuid,uuid,uuid,uuid)')
  ),
  'TABLE(outcome text, retired_mailboxes jsonb)',
  'retiring returns its outcome with the mailboxes the dialog reopens with'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.update_sending_inbox_identity(uuid,uuid,uuid,text,text,text,text,text,text,uuid)',
        'private.retire_role_sending(uuid,uuid,uuid,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the web runtime executes both card commands'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_worker', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.update_sending_inbox_identity(uuid,uuid,uuid,text,text,text,text,text,text,uuid)',
        'private.retire_role_sending(uuid,uuid,uuid,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, worker, or backup identity reaches either card command'
);

-- The card renders a failed order by who can act on it, so the loader has to
-- carry the stored reason rather than leaving the split to a guess.
select ok(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.load_role_outreach_summary(uuid,uuid,uuid)'
    )
  ) like
    '%domain_provisioning_started_at timestamp with time zone, '
    || 'domain_failure_code text%',
  'the Role loader carries the provisioning clock and the failure reason'
);

select ok(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.load_sending_inboxes(uuid,uuid,uuid)')
  ) like '%inbox_provider_reported_daily_cap smallint%'
    and pg_catalog.pg_get_function_result(
      pg_catalog.to_regprocedure('private.load_sending_inboxes(uuid,uuid,uuid)')
    ) like '%inbox_has_sent boolean%',
  'the mailbox loader carries the provider cap and whether the mailbox has sent'
);

select ok(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.load_company_sending_infrastructure(uuid,uuid,uuid)'
    )
  ) like '%domain_failure_code text%',
  'the Company register carries the same failure reason as the Role card'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000002601'),
  ('00000000-0000-4000-8000-000000002602');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000002611',
  '00000000-0000-4000-8000-000000002601',
  'card-commands-fixture@example.com',
  'Card Commands CPL'
);

insert into app.members (id, auth_user_id, email, status, revoked_at)
values (
  '00000000-0000-4000-8000-000000002612',
  '00000000-0000-4000-8000-000000002602',
  'revoked-card-commands@example.com',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002621',
  'Card Commands Fixture',
  'card-commands-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000002611'
);
update app.companies set primary_domain = slug::text || '.example.test' where primary_domain is null;


-- One Role per position the two commands can meet: a refused order to retire,
-- a domain whose mailbox has already sent, a Role with nothing set up, an
-- archived Role that still holds its sending, and a Role already retired.
insert into app.roles (
  id, company_id, title, status, time_zone,
  hiring_manager_name, hiring_manager_email, archived_at, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000002621',
  title,
  status::app.role_status,
  'America/New_York',
  'Card Commands Fixture',
  'manager@card-commands-fixture.example',
  case when status = 'archived' then pg_catalog.transaction_timestamp() end,
  '00000000-0000-4000-8000-000000002611'
from (
  values
    ('00000000-0000-4000-8000-000000002631'::uuid, 'Refused Role', 'active'),
    ('00000000-0000-4000-8000-000000002632'::uuid, 'Sent Role', 'active'),
    ('00000000-0000-4000-8000-000000002633'::uuid, 'Bare Role', 'active'),
    ('00000000-0000-4000-8000-000000002634'::uuid, 'Archived Role', 'archived'),
    ('00000000-0000-4000-8000-000000002635'::uuid, 'Retired Role', 'active')
) as fixture_roles(role_id, title, status);

-- app.messages reaches a mailbox through (id, company_id,
-- provider_connection_id), so the mailbox that has sent has to name the
-- connection its mail went out over.
insert into app.provider_connections (
  id, provider, scope_type, scope_key, company_id, display_name,
  config_json, capabilities_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000002681',
  'instantly',
  'company',
  '00000000-0000-4000-8000-000000002621',
  '00000000-0000-4000-8000-000000002621',
  'Card Commands Fixture sending',
  '{}'::jsonb,
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000002611'
);

insert into app.sending_domains (
  id, company_id, role_id, domain_name, status, ordered_at,
  provisioning_started_at, failure_code, retired_at, provider_connection_id,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000002641',
    '00000000-0000-4000-8000-000000002621',
    '00000000-0000-4000-8000-000000002631',
    'refusedcardcareers.example',
    'failed', '2026-09-01T06:00:00Z'::timestamptz, null,
    'domain_unavailable', null, null,
    '00000000-0000-4000-8000-000000002611'
  ),
  (
    '00000000-0000-4000-8000-000000002642',
    '00000000-0000-4000-8000-000000002621',
    '00000000-0000-4000-8000-000000002632',
    'sentcardcareers.example',
    'warming', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz, null, null,
    '00000000-0000-4000-8000-000000002681',
    '00000000-0000-4000-8000-000000002611'
  ),
  (
    '00000000-0000-4000-8000-000000002643',
    '00000000-0000-4000-8000-000000002621',
    '00000000-0000-4000-8000-000000002634',
    'archivedcardcareers.example',
    'ready', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz, null, null, null,
    '00000000-0000-4000-8000-000000002611'
  ),
  (
    '00000000-0000-4000-8000-000000002644',
    '00000000-0000-4000-8000-000000002621',
    '00000000-0000-4000-8000-000000002635',
    'retiredcardcareers.example',
    'retired', '2026-09-01T06:00:00Z'::timestamptz, null, null,
    pg_catalog.transaction_timestamp(), null,
    '00000000-0000-4000-8000-000000002611'
  );

insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  first_name, last_name, title,
  warmup_status, warmup_started_at, warmup_health_score,
  provider_reported_daily_cap, health_status, provider_connection_id,
  retired_at
)
values
  (
    '00000000-0000-4000-8000-000000002651',
    '00000000-0000-4000-8000-000000002641',
    '00000000-0000-4000-8000-000000002621',
    'ana', 'ana@refusedcardcareers.example',
    'Ana', 'Fixture', 'Ana Title',
    'not_started', null, null, null, 'unknown', null, null
  ),
  (
    '00000000-0000-4000-8000-000000002652',
    '00000000-0000-4000-8000-000000002641',
    '00000000-0000-4000-8000-000000002621',
    'bea', 'bea@refusedcardcareers.example',
    'Bea', 'Fixture', 'Bea Title',
    'not_started', null, null, null, 'unknown', null, null
  ),
  (
    '00000000-0000-4000-8000-000000002653',
    '00000000-0000-4000-8000-000000002642',
    '00000000-0000-4000-8000-000000002621',
    'carl', 'carl@sentcardcareers.example',
    'Carl', 'Fixture', 'Carl Title',
    'warming', '2026-09-01T08:00:00Z'::timestamptz, 61, 12, 'warming',
    '00000000-0000-4000-8000-000000002681', null
  ),
  (
    '00000000-0000-4000-8000-000000002654',
    '00000000-0000-4000-8000-000000002643',
    '00000000-0000-4000-8000-000000002621',
    'dee', 'dee@archivedcardcareers.example',
    'Dee', 'Fixture', 'Dee Title',
    'not_started', null, null, null, 'unknown', null, null
  ),
  (
    '00000000-0000-4000-8000-000000002655',
    '00000000-0000-4000-8000-000000002644',
    '00000000-0000-4000-8000-000000002621',
    'eve', 'eve@retiredcardcareers.example',
    'Eve', 'Fixture', 'Eve Title',
    'retired', null, null, null, 'unknown', null,
    pg_catalog.transaction_timestamp()
  );

-- The refused Role already has the draft campaign its first setup created.
-- Retiring the domain must leave it alone: the sequence a CPL wrote has
-- nothing to do with which domain carries it. campaigns_current_version_fkey
-- is deferred, so the campaign may name the version written after it.
insert into app.campaigns (
  id, company_id, role_id, status, current_version_id, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000002661',
  '00000000-0000-4000-8000-000000002621',
  '00000000-0000-4000-8000-000000002631',
  'draft',
  '00000000-0000-4000-8000-000000002671',
  '00000000-0000-4000-8000-000000002611'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
values (
  '00000000-0000-4000-8000-000000002671',
  '00000000-0000-4000-8000-000000002661',
  '00000000-0000-4000-8000-000000002621',
  1,
  1,
  '00000000-0000-4000-8000-000000002611',
  'cpl_edited',
  private.campaign_sequence_content_hash('[]'::jsonb)
);

insert into app.people (id, full_name)
values (
  '00000000-0000-4000-8000-000000002682',
  'Card Commands Fixture candidate'
);

-- candidacies_current_state_event_fkey is deferred, so the candidacy may name
-- the event that records how it reached its first state.
insert into app.candidacies (
  id, role_id, person_id, current_state_event_id, surfaced_at
)
values (
  '00000000-0000-4000-8000-000000002683',
  '00000000-0000-4000-8000-000000002632',
  '00000000-0000-4000-8000-000000002682',
  '00000000-0000-4000-8000-000000002684',
  pg_catalog.transaction_timestamp()
);

insert into app.candidate_state_events (
  id, candidacy_id, sequence_number, role_id, company_id,
  to_state, actor_kind, source_type, occurred_at
)
values (
  '00000000-0000-4000-8000-000000002684',
  '00000000-0000-4000-8000-000000002683',
  1,
  '00000000-0000-4000-8000-000000002632',
  '00000000-0000-4000-8000-000000002621',
  'surfaced',
  'system',
  'pgtap-sending-card-commands',
  pg_catalog.transaction_timestamp()
);

insert into app.conversations (
  id, company_id, role_id, candidacy_id, channel, provider_connection_id
)
values (
  '00000000-0000-4000-8000-000000002685',
  '00000000-0000-4000-8000-000000002621',
  '00000000-0000-4000-8000-000000002632',
  '00000000-0000-4000-8000-000000002683',
  'email',
  '00000000-0000-4000-8000-000000002681'
);

-- messages_sender_actor_check reserves sender_sending_inbox_id for provider
-- sends, which is the only way a mailbox is ever recorded as having sent.
insert into app.messages (
  id, conversation_id, company_id, role_id, candidacy_id, person_id,
  channel, direction, sender_actor_kind, sender_sending_inbox_id,
  sender_provider_connection_id, body_text, provider_connection_id,
  delivery_status, occurred_at
)
values (
  '00000000-0000-4000-8000-000000002686',
  '00000000-0000-4000-8000-000000002685',
  '00000000-0000-4000-8000-000000002621',
  '00000000-0000-4000-8000-000000002632',
  '00000000-0000-4000-8000-000000002683',
  '00000000-0000-4000-8000-000000002682',
  'email',
  'outbound',
  'provider',
  '00000000-0000-4000-8000-000000002653',
  '00000000-0000-4000-8000-000000002681',
  'Opening outreach from the Card Commands Fixture mailbox',
  '00000000-0000-4000-8000-000000002681',
  'sent',
  pg_catalog.transaction_timestamp()
);

-- ---------------------------------------------------------------------------
-- Correcting an identity
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (
          1,
          '00000000-0000-4000-8000-000000002612'::uuid,
          '00000000-0000-4000-8000-000000002602'::uuid
        ),
        (
          2,
          '00000000-0000-4000-8000-000000002611'::uuid,
          '00000000-0000-4000-8000-000000002602'::uuid
        )
    ) as attempt(ordinal, member_id, auth_user_id)
    cross join lateral private.update_sending_inbox_identity(
      attempt.member_id,
      attempt.auth_user_id,
      '00000000-0000-4000-8000-000000002651',
      'Ana', 'Fixture', 'Ana Title',
      'Anna', 'Fixture', 'Head of Talent',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  array['actor_forbidden', 'actor_forbidden']::text[],
  'a revoked Member and a mismatched auth identity cannot correct a mailbox'
);

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, '  ', 'Fixture', 'Head of Talent'),
        (2, 'Anna', '', 'Head of Talent'),
        (3, 'Anna', 'Fixture', '   '),
        (4, pg_catalog.repeat('A', 61), 'Fixture', 'Head of Talent'),
        (5, 'Anna', pg_catalog.repeat('F', 61), 'Head of Talent'),
        (6, 'Anna', 'Fixture', pg_catalog.repeat('T', 61))
    ) as attempt(ordinal, first_name, last_name, title)
    cross join lateral private.update_sending_inbox_identity(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002651',
      'Ana', 'Fixture', 'Ana Title',
      attempt.first_name, attempt.last_name, attempt.title,
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  array[
    'invalid_request', 'invalid_request', 'invalid_request',
    'invalid_request', 'invalid_request', 'invalid_request'
  ]::text[],
  'a blank or over-long name or title is refused as invalid'
);

select is(
  (
    select refused.outcome
    from private.update_sending_inbox_identity(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002651',
      'Ana', 'Fixture', 'Ana Title',
      'Anna', 'Fixture', 'Head of Talent',
      null
    ) as refused
  ),
  'invalid_request',
  'an edit with no correlation identifier is refused, because nothing could audit it'
);

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, '00000000-0000-4000-8000-000000002699'::uuid),
        (2, '00000000-0000-4000-8000-000000002655'::uuid),
        (3, '00000000-0000-4000-8000-000000002654'::uuid)
    ) as attempt(ordinal, inbox_id)
    cross join lateral private.update_sending_inbox_identity(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      attempt.inbox_id,
      'Anna', 'Fixture', 'Head of Talent',
      'Anna', 'Fixture', 'Head of Talent',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  array['inbox_not_found', 'inbox_not_found', 'inbox_not_found']::text[],
  'an absent, retired, or archived-Role mailbox has no identity left to correct'
);

select is(
  (
    select refused.outcome
    from private.update_sending_inbox_identity(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002653',
      'Carla', 'Fixture', 'Head of Talent',
      'Carla', 'Fixture', 'Head of Talent',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  'already_sent',
  'a mailbox that has sent is refused by name rather than by the freeze trigger'
);

-- The trigger is the backstop, and it still refuses the same write reached
-- around the command.
select throws_ok(
  $$update app.sending_inboxes as inbox_row
    set first_name = 'Carla'
    where inbox_row.id = '00000000-0000-4000-8000-000000002653'$$,
  '23514',
  null,
  'the freeze trigger still refuses a direct identity edit on a sent mailbox'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'firstName', inbox_row.first_name,
      'lastName', inbox_row.last_name,
      'title', inbox_row.title
    )
    from app.sending_inboxes as inbox_row
    where inbox_row.id = '00000000-0000-4000-8000-000000002651'
  ),
  pg_catalog.jsonb_build_object(
    'firstName', 'Ana',
    'lastName', 'Fixture',
    'title', 'Ana Title'
  ),
  'no refusal changed the mailbox it was refused for'
);

-- The happy path runs as the web role, which is the only runtime allowed to.
reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select updated.outcome as identity_outcome
from private.update_sending_inbox_identity(
  '00000000-0000-4000-8000-000000002611',
  '00000000-0000-4000-8000-000000002601',
  '00000000-0000-4000-8000-000000002651',
  'Ana', 'Fixture', 'Ana Title',
  '  Anna  ', '  Fixture-Okafor  ', '  Head of Recruiting  ',
  '00000000-0000-4000-8000-000000002691'
) as updated
\gset

reset role;
set local role provena_migrator;

select is(
  :'identity_outcome'::text,
  'updated',
  'an active operator corrects an unsent mailbox through the web role'
);

select is(
  (
    select refused.outcome
    from private.update_sending_inbox_identity(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002651',
      'Ana', 'Fixture', 'Ana Title',
      'Ana', 'Different', 'Head of People',
      '00000000-0000-4000-8000-000000002692'
    ) as refused
  ),
  'identity_conflict',
  'an edit opened before another identity change cannot overwrite its winner'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'firstName', inbox_row.first_name,
      'lastName', inbox_row.last_name,
      'title', inbox_row.title,
      'email', inbox_row.email::text,
      'localPart', inbox_row.local_part
    )
    from app.sending_inboxes as inbox_row
    where inbox_row.id = '00000000-0000-4000-8000-000000002651'
  ),
  pg_catalog.jsonb_build_object(
    'firstName', 'Anna',
    'lastName', 'Fixture-Okafor',
    'title', 'Head of Recruiting',
    'email', 'ana@refusedcardcareers.example',
    'localPart', 'ana'
  ),
  'the person is trimmed and replaced while the address stays exactly as ordered'
);

select is(
  (
    select audit_row.after_json
    from app.audit_events as audit_row
    where audit_row.action = 'role_sending.identity_updated'
      and audit_row.resource_id = '00000000-0000-4000-8000-000000002651'
  ),
  pg_catalog.jsonb_build_object(
    'sendingDomainId', '00000000-0000-4000-8000-000000002641',
    'changedFields',
      pg_catalog.to_jsonb(array['firstName', 'lastName', 'title'])
  ),
  'the audit names which parts of the identity moved and carries neither name'
);

select is(
  (
    select refused.outcome
    from private.update_sending_inbox_identity(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002651',
      'Anna', 'Fixture-Okafor', 'Head of Recruiting',
      'Anna', 'Fixture-Okafor', 'Head of Recruiting',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  'updated',
  're-submitting the identity the mailbox already carries is accepted'
);

-- Scoped to this fixture's mailbox rather than counting the action across the
-- table: `supabase test db` runs against the hosted staging database as well as
-- a fresh one, where operators have edited other mailboxes and an unscoped
-- count would read their audits as this test's.
select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.action = 'role_sending.identity_updated'
      and audit_row.resource_id = '00000000-0000-4000-8000-000000002651'
  ),
  1,
  'a re-submission that changes nothing records no second audit'
);

-- ---------------------------------------------------------------------------
-- Retiring a Role's sending
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (
          1,
          '00000000-0000-4000-8000-000000002612'::uuid,
          '00000000-0000-4000-8000-000000002602'::uuid
        ),
        (
          2,
          '00000000-0000-4000-8000-000000002611'::uuid,
          '00000000-0000-4000-8000-000000002602'::uuid
        )
    ) as attempt(ordinal, member_id, auth_user_id)
    cross join lateral private.retire_role_sending(
      attempt.member_id,
      attempt.auth_user_id,
      '00000000-0000-4000-8000-000000002631',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  array['actor_forbidden', 'actor_forbidden']::text[],
  'a revoked Member and a mismatched auth identity cannot retire sending'
);

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, '00000000-0000-4000-8000-000000002699'::uuid),
        (2, '00000000-0000-4000-8000-000000002634'::uuid)
    ) as attempt(ordinal, role_id)
    cross join lateral private.retire_role_sending(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      attempt.role_id,
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  array['role_not_found', 'role_not_found']::text[],
  'an absent Role and an archived Role that still holds its domain are both absent'
);

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, '00000000-0000-4000-8000-000000002633'::uuid),
        (2, '00000000-0000-4000-8000-000000002635'::uuid)
    ) as attempt(ordinal, role_id)
    cross join lateral private.retire_role_sending(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      attempt.role_id,
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  array['nothing_to_retire', 'nothing_to_retire']::text[],
  'a Role with no domain and a Role whose domain is already retired have nothing to retire'
);

select is(
  (
    select refused.outcome
    from private.retire_role_sending(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002632',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  'has_sent',
  'a domain whose mailbox has sent cannot be retired'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'domainStatus', domain_row.status,
      'domainRetired', domain_row.retired_at,
      'liveMailboxes', (
        select pg_catalog.count(*)::integer
        from app.sending_inboxes as inbox_row
        where inbox_row.sending_domain_id = domain_row.id
          and inbox_row.retired_at is null
      )
    )
    from app.sending_domains as domain_row
    where domain_row.id = '00000000-0000-4000-8000-000000002642'
  ),
  pg_catalog.jsonb_build_object(
    'domainStatus', 'warming',
    'domainRetired', null,
    'liveMailboxes', 1
  ),
  'no refusal retired anything'
);

reset role;
set local role provena_web;

select
  retired.outcome as retire_outcome,
  retired.retired_mailboxes::text as retired_mailboxes
from private.retire_role_sending(
  '00000000-0000-4000-8000-000000002611',
  '00000000-0000-4000-8000-000000002601',
  '00000000-0000-4000-8000-000000002631',
  '00000000-0000-4000-8000-000000002691'
) as retired
\gset

reset role;
set local role provena_migrator;

select is(
  :'retire_outcome'::text,
  'retired',
  'an active operator retires a refused domain through the web role'
);

select is(
  :'retired_mailboxes'::jsonb,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'localPart', 'ana',
      'firstName', 'Anna',
      'lastName', 'Fixture-Okafor',
      'title', 'Head of Recruiting'
    ),
    pg_catalog.jsonb_build_object(
      'localPart', 'bea',
      'firstName', 'Bea',
      'lastName', 'Fixture',
      'title', 'Bea Title'
    )
  ),
  'the retired mailboxes come back in address order so the dialog can reopen with them'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', domain_row.status,
      'retired', domain_row.retired_at is not null,
      'name', domain_row.domain_name::text,
      'failureCode', domain_row.failure_code
    )
    from app.sending_domains as domain_row
    where domain_row.id = '00000000-0000-4000-8000-000000002641'
  ),
  pg_catalog.jsonb_build_object(
    'status', 'retired',
    'retired', true,
    'name', 'refusedcardcareers.example',
    'failureCode', 'domain_unavailable'
  ),
  'the refused domain is retired in place and keeps the name it claimed'
);

select is(
  (
    select pg_catalog.array_agg(
      inbox_row.warmup_status::text || ':'
      || (inbox_row.retired_at is not null)::text
      order by inbox_row.local_part collate pg_catalog."C"
    )
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = '00000000-0000-4000-8000-000000002641'
  ),
  array['retired:true', 'retired:true']::text[],
  'every mailbox on the retired domain is retired with it'
);

select is(
  (
    select audit_row.after_json
    from app.audit_events as audit_row
    where audit_row.action = 'role_sending.retired'
      and audit_row.resource_id = '00000000-0000-4000-8000-000000002641'
  ),
  pg_catalog.jsonb_build_object('status', 'retired', 'retiredMailboxCount', 2),
  'the audit records how much was retired and carries no mailbox identity'
);

select is(
  (
    select refused.outcome
    from private.retire_role_sending(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002631',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  'nothing_to_retire',
  'retiring twice retires nothing the second time'
);

-- ---------------------------------------------------------------------------
-- Setting up again after a retirement
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002631',
      'refusedcardcareers.example'::extensions.citext,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'localPart', 'ana',
          'firstName', 'Anna',
          'lastName', 'Fixture-Okafor',
          'title', 'Head of Recruiting'
        )
      ),
      'card-commands-reuse',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  'domain_already_ordered',
  'the retired name is still claimed, so it cannot be ordered again'
);

select
  set_up.outcome as setup_outcome,
  set_up.sending_domain_id as setup_domain_id
from private.setup_role_sending(
  '00000000-0000-4000-8000-000000002611',
  '00000000-0000-4000-8000-000000002601',
  '00000000-0000-4000-8000-000000002631',
  'replacementcardcareers.example'::extensions.citext,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'localPart', 'ana',
      'firstName', 'Anna',
      'lastName', 'Fixture-Okafor',
      'title', 'Head of Recruiting'
    ),
    pg_catalog.jsonb_build_object(
      'localPart', 'bea',
      'firstName', 'Bea',
      'lastName', 'Fixture',
      'title', 'Bea Title'
    )
  ),
  'card-commands-replacement',
  '00000000-0000-4000-8000-000000002691'
) as set_up
\gset

select is(
  :'setup_outcome'::text,
  'set_up',
  'a Role whose domain is retired can set sending up again with a new domain'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_domains as domain_row
    where domain_row.role_id = '00000000-0000-4000-8000-000000002631'
  ),
  2,
  'the retired domain stays beside the replacement rather than being deleted'
);

-- The partial index is what makes the retire-and-retry safe: it still refuses
-- a second domain the Role has not retired.
select throws_ok(
  $$insert into app.sending_domains (
      company_id, role_id, domain_name, status, created_by_member_id
    )
    values (
      '00000000-0000-4000-8000-000000002621',
      '00000000-0000-4000-8000-000000002631',
      'thirdcardcareers.example',
      'requested',
      '00000000-0000-4000-8000-000000002611'
    )$$,
  '23505',
  null,
  'a Role cannot hold a second domain it has not retired'
);

select is(
  (
    select refused.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002631',
      'fourthcardcareers.example'::extensions.citext,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'localPart', 'ana',
          'firstName', 'Anna',
          'lastName', 'Fixture-Okafor',
          'title', 'Head of Recruiting'
        )
      ),
      'card-commands-third',
      '00000000-0000-4000-8000-000000002691'
    ) as refused
  ),
  'role_already_set_up',
  'the command still names the refusal rather than letting the index raise it'
);

-- The draft campaign the first setup created is the one the replacement uses:
-- the sequence a CPL wrote has nothing to do with which domain carries it.
select is(
  (
    select pg_catalog.array_agg(
      campaign_row.id::text || ':' || campaign_row.status::text
      order by campaign_row.id
    )
    from app.campaigns as campaign_row
    where campaign_row.role_id = '00000000-0000-4000-8000-000000002631'
  ),
  array['00000000-0000-4000-8000-000000002661:draft']::text[],
  'retiring and setting up again keeps the Role''s one draft campaign'
);

-- ---------------------------------------------------------------------------
-- What the readers now carry
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.jsonb_build_object(
      'status', loaded.domain_status,
      'failureCode', loaded.domain_failure_code,
      -- Compared as a timestamp rather than rendered, so the assertion does
      -- not depend on the session's time zone.
      'provisioningStartedAt',
        loaded.domain_provisioning_started_at
          = '2026-09-01T07:00:00Z'::timestamptz
    )
    from private.load_role_outreach_summary(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002632'
    ) as loaded
  ),
  pg_catalog.jsonb_build_object(
    'status', 'warming',
    'failureCode', null,
    'provisioningStartedAt', true
  ),
  'the Role loader reads the domain clock and its empty failure reason'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'providerCap', loaded.inbox_provider_reported_daily_cap,
      'hasSent', loaded.inbox_has_sent
    )
    from private.load_sending_inboxes(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002642'
    ) as loaded
  ),
  pg_catalog.jsonb_build_object('providerCap', 12, 'hasSent', true),
  'the mailbox loader reports the provider cap and that this mailbox has sent'
);

select is(
  (
    select pg_catalog.array_agg(
      loaded.inbox_has_sent::text
      order by loaded.inbox_local_part collate pg_catalog."C"
    )
    from private.load_sending_inboxes(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      :'setup_domain_id'::uuid
    ) as loaded
  ),
  array['false', 'false']::text[],
  'a mailbox on the replacement domain has not sent'
);

select is(
  (
    select pg_catalog.array_agg(distinct
      loaded.domain_name || ':' || coalesce(loaded.domain_failure_code, 'none')
    )
    from private.load_company_sending_infrastructure(
      '00000000-0000-4000-8000-000000002611',
      '00000000-0000-4000-8000-000000002601',
      '00000000-0000-4000-8000-000000002621'
    ) as loaded
  ),
  array[
    'archivedcardcareers.example:none',
    'replacementcardcareers.example:none',
    'sentcardcareers.example:none'
  ]::text[],
  'the register lists only live domains and can name a stored failure'
);

select * from finish();

rollback;
