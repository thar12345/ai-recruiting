-- A mailbox stores what the person does rather than a sign-off sentence, and
-- the three commands that write an identity take that title. Provena composes
-- the closing into the message, so nothing here is ever sent to a provider as
-- an account signature. Folded in: retiring a Role's sending is refused while
-- its campaign is live, which nothing in the interface can reach and every
-- active Member can.
begin;

select plan(29);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260904070000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the mailbox title records an additive schema revision'
);

-- ---------------------------------------------------------------------------
-- The column
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.jsonb_build_object(
      'type', pg_catalog.format_type(attribute.atttypid, attribute.atttypmod),
      'notNull', attribute.attnotnull
    )
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and attribute.attname = 'title'
      and not attribute.attisdropped
  ),
  pg_catalog.jsonb_build_object('type', 'text', 'notNull', true),
  'a mailbox carries a required title'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = pg_catalog.to_regclass('app.sending_inboxes')
      and attribute.attname = 'signature_text'
      and not attribute.attisdropped
  ),
  'no mailbox stores a free-text signature any more'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid
        = pg_catalog.to_regclass('app.sending_inboxes')
      and constraint_row.conname = 'sending_inboxes_title_check'
      and constraint_row.contype = 'c'
  ),
  'the title carries a bound of its own, as the two names do'
);

-- ---------------------------------------------------------------------------
-- The commands and readers that carry it
-- ---------------------------------------------------------------------------

-- The parameter names rather than the rendered signature: a renamed parameter
-- is the change, and the rendered form depends on the session's search path.
-- Sliced to `pronargs` because `proargnames` on a `returns table` function
-- lists the returned columns after the arguments.
select is(
  (
    select pg_catalog.array_to_string(
      function_row.proargnames[1:function_row.pronargs], ','
    )
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.add_role_sending_mailbox(uuid,uuid,uuid,extensions.citext,'
      || 'text,text,text,text,uuid)'
    )
  ),
  'p_actor_member_id,p_actor_auth_user_id,p_role_id,p_local_part,'
  || 'p_first_name,p_last_name,p_title,p_idempotency_key,p_correlation_id',
  'adding a mailbox takes the title in place of the signature'
);

select is(
  (
    select pg_catalog.array_to_string(
      function_row.proargnames[1:function_row.pronargs], ','
    )
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.update_sending_inbox_identity(uuid,uuid,uuid,text,text,text,'
      || 'text,text,text,uuid)'
    )
  ),
  'p_actor_member_id,p_actor_auth_user_id,p_sending_inbox_id,'
  || 'p_expected_first_name,p_expected_last_name,p_expected_title,'
  || 'p_first_name,p_last_name,p_title,p_correlation_id',
  'correcting an identity takes the title in place of the signature'
);

select ok(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.load_sending_inboxes(uuid,uuid,uuid)')
  ) like '%inbox_title text%'
    and pg_catalog.pg_get_function_result(
      pg_catalog.to_regprocedure('private.load_sending_inboxes(uuid,uuid,uuid)')
    ) not like '%signature%',
  'the mailbox loader carries the title and no signature'
);

select ok(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure(
      'private.list_sending_inboxes_for_provider_sync(integer)'
    )
  ) like '%title text%'
    and pg_catalog.pg_get_function_result(
      pg_catalog.to_regprocedure(
        'private.list_sending_inboxes_for_provider_sync(integer)'
      )
    ) not like '%signature%',
  'the sync list carries the title, which keys the identity effect'
);

-- Nothing about a title is ever ordered, so the two provisioning intents drop
-- it rather than renaming it.
select ok(
  (
    select pg_catalog.bool_and(
      pg_catalog.pg_get_function_result(
        pg_catalog.to_regprocedure(intents.name)
      ) not like '%signature%'
      and pg_catalog.pg_get_function_result(
        pg_catalog.to_regprocedure(intents.name)
      ) not like '%title%'
    )
    from pg_catalog.unnest(
      array[
        'private.load_role_sending_intent(uuid)',
        'private.load_role_sending_mailbox_intent(uuid)'
      ]
    ) as intents(name)
  ),
  'an order names the person and carries neither a signature nor a title'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.add_role_sending_mailbox(uuid,uuid,uuid,extensions.citext,'
        || 'text,text,text,text,uuid)',
        'private.update_sending_inbox_identity(uuid,uuid,uuid,text,text,text,'
        || 'text,text,text,uuid)',
        'private.load_sending_inboxes(uuid,uuid,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  3,
  'the web runtime still executes the recreated commands and loader'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.list_sending_inboxes_for_provider_sync(integer)',
        'private.load_role_sending_intent(uuid)',
        'private.load_role_sending_mailbox_intent(uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_worker', signatures.signature, 'EXECUTE'
    )
  ),
  3,
  'the worker runtime still executes the recreated worker readers'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.add_role_sending_mailbox(uuid,uuid,uuid,extensions.citext,'
        || 'text,text,text,text,uuid)',
        'private.update_sending_inbox_identity(uuid,uuid,uuid,text,text,text,'
        || 'text,text,text,uuid)',
        'private.load_sending_inboxes(uuid,uuid,uuid)',
        'private.list_sending_inboxes_for_provider_sync(integer)',
        'private.load_role_sending_intent(uuid)',
        'private.load_role_sending_mailbox_intent(uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, or backup identity reaches any of them'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000002801');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000002811',
  '00000000-0000-4000-8000-000000002801',
  'mailbox-title-fixture@example.com',
  'Mailbox Title CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000002821',
  'Mailbox Title Fixture',
  'mailbox-title-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000002811'
);
update app.companies set primary_domain = slug::text || '.example.test' where primary_domain is null;


-- One Role per position retiring can meet once a campaign exists, plus one
-- whose mailbox has sent and one with nothing set up at all.
insert into app.roles (
  id, company_id, title, status, time_zone,
  hiring_manager_name, hiring_manager_email, created_by_member_id
)
select
  role_id,
  '00000000-0000-4000-8000-000000002821',
  role_title,
  'active'::app.role_status,
  'America/New_York',
  'Mailbox Title Fixture',
  'manager@mailbox-title-fixture.example',
  '00000000-0000-4000-8000-000000002811'
from (
  values
    ('00000000-0000-4000-8000-000000002831'::uuid, 'Launched Role'),
    ('00000000-0000-4000-8000-000000002832'::uuid, 'Paused Role'),
    ('00000000-0000-4000-8000-000000002833'::uuid, 'Draft Role'),
    ('00000000-0000-4000-8000-000000002834'::uuid, 'Sent Role'),
    ('00000000-0000-4000-8000-000000002835'::uuid, 'Bare Role')
) as fixture_roles(role_id, role_title);

-- app.messages reaches a mailbox through (id, company_id,
-- provider_connection_id), so the mailbox that has sent has to name the
-- connection its mail went out over.
insert into app.provider_connections (
  id, provider, scope_type, scope_key, company_id, display_name,
  config_json, capabilities_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000002881',
  'instantly',
  'company',
  '00000000-0000-4000-8000-000000002821',
  '00000000-0000-4000-8000-000000002821',
  'Mailbox Title Fixture sending',
  '{}'::jsonb,
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000002811'
);

insert into app.sending_domains (
  id, company_id, role_id, domain_name, status, ordered_at,
  provisioning_started_at, provider_connection_id, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000002841',
    '00000000-0000-4000-8000-000000002821',
    '00000000-0000-4000-8000-000000002831',
    'launchedtitlecareers.example',
    'warming', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz, null,
    '00000000-0000-4000-8000-000000002811'
  ),
  (
    '00000000-0000-4000-8000-000000002842',
    '00000000-0000-4000-8000-000000002821',
    '00000000-0000-4000-8000-000000002832',
    'pausedtitlecareers.example',
    'warming', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz, null,
    '00000000-0000-4000-8000-000000002811'
  ),
  (
    '00000000-0000-4000-8000-000000002843',
    '00000000-0000-4000-8000-000000002821',
    '00000000-0000-4000-8000-000000002833',
    'drafttitlecareers.example',
    'failed', '2026-09-01T06:00:00Z'::timestamptz, null, null,
    '00000000-0000-4000-8000-000000002811'
  ),
  (
    '00000000-0000-4000-8000-000000002844',
    '00000000-0000-4000-8000-000000002821',
    '00000000-0000-4000-8000-000000002834',
    'senttitlecareers.example',
    'warming', '2026-09-01T06:00:00Z'::timestamptz,
    '2026-09-01T07:00:00Z'::timestamptz,
    '00000000-0000-4000-8000-000000002881',
    '00000000-0000-4000-8000-000000002811'
  );

-- `sending_inboxes_warmup_clock_check` ties every position past not_started to
-- a warm-up clock, so the three warming mailboxes carry one.
insert into app.sending_inboxes (
  id, sending_domain_id, company_id, local_part, email,
  first_name, last_name, title, warmup_status, warmup_started_at,
  provider_connection_id
)
values
  (
    '00000000-0000-4000-8000-000000002851',
    '00000000-0000-4000-8000-000000002841',
    '00000000-0000-4000-8000-000000002821',
    'ada', 'ada@launchedtitlecareers.example',
    'Ada', 'Fixture', 'Head of Talent', 'warming',
    '2026-09-01T08:00:00Z'::timestamptz, null
  ),
  (
    '00000000-0000-4000-8000-000000002852',
    '00000000-0000-4000-8000-000000002842',
    '00000000-0000-4000-8000-000000002821',
    'bo', 'bo@pausedtitlecareers.example',
    'Bo', 'Fixture', 'Recruiting Lead', 'warming',
    '2026-09-01T08:00:00Z'::timestamptz, null
  ),
  (
    '00000000-0000-4000-8000-000000002853',
    '00000000-0000-4000-8000-000000002843',
    '00000000-0000-4000-8000-000000002821',
    'cy', 'cy@drafttitlecareers.example',
    'Cy', 'Fixture', 'Talent Partner', 'not_started', null, null
  ),
  (
    '00000000-0000-4000-8000-000000002854',
    '00000000-0000-4000-8000-000000002844',
    '00000000-0000-4000-8000-000000002821',
    'di', 'di@senttitlecareers.example',
    'Di', 'Fixture', 'Sourcer', 'warming',
    '2026-09-01T08:00:00Z'::timestamptz,
    '00000000-0000-4000-8000-000000002881'
  );

-- Only `current_version` and `launched_version` are deferred FKs; the
-- client-reviewed pointer is immediate, and a version cannot exist before its
-- campaign. So the fixture reaches a live campaign the way the product does:
-- the campaign is drafted, its version is written, and only then is it reviewed
-- and launched. `campaigns_launch_check`,
-- `campaigns_client_review_completeness_check` and
-- `campaigns_launch_requires_client_review_check` together mean a launched or
-- paused campaign carries a launched version, an instant, and a whole review of
-- that exact version -- PRD V1-OUT-28, so a live campaign nobody reviewed is not
-- a state this fixture may invent.
insert into app.campaigns (
  id, company_id, role_id, status, current_version_id, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000002861',
    '00000000-0000-4000-8000-000000002821',
    '00000000-0000-4000-8000-000000002831',
    'draft',
    '00000000-0000-4000-8000-000000002871',
    '00000000-0000-4000-8000-000000002811'
  ),
  (
    '00000000-0000-4000-8000-000000002862',
    '00000000-0000-4000-8000-000000002821',
    '00000000-0000-4000-8000-000000002832',
    'draft',
    '00000000-0000-4000-8000-000000002872',
    '00000000-0000-4000-8000-000000002811'
  ),
  (
    '00000000-0000-4000-8000-000000002863',
    '00000000-0000-4000-8000-000000002821',
    '00000000-0000-4000-8000-000000002833',
    'draft',
    '00000000-0000-4000-8000-000000002873',
    '00000000-0000-4000-8000-000000002811'
  );

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
values
  (
    '00000000-0000-4000-8000-000000002871',
    '00000000-0000-4000-8000-000000002861',
    '00000000-0000-4000-8000-000000002821',
    1, 1, '00000000-0000-4000-8000-000000002811',
    'cpl_edited',
    private.campaign_sequence_content_hash('[]'::jsonb)
  ),
  (
    '00000000-0000-4000-8000-000000002872',
    '00000000-0000-4000-8000-000000002862',
    '00000000-0000-4000-8000-000000002821',
    1, 1, '00000000-0000-4000-8000-000000002811',
    'cpl_edited',
    private.campaign_sequence_content_hash('[]'::jsonb)
  ),
  (
    '00000000-0000-4000-8000-000000002873',
    '00000000-0000-4000-8000-000000002863',
    '00000000-0000-4000-8000-000000002821',
    1, 1, '00000000-0000-4000-8000-000000002811',
    'cpl_edited',
    private.campaign_sequence_content_hash('[]'::jsonb)
  );

update app.campaigns as campaign_row
set status = launch.status::app.campaign_status,
    launched_version_id = campaign_row.current_version_id,
    launched_at = '2026-09-02T09:00:00Z'::timestamptz,
    client_reviewed_version_id = campaign_row.current_version_id,
    client_reviewed_by_member_id = '00000000-0000-4000-8000-000000002811',
    client_reviewed_at = '2026-09-02T08:00:00Z'::timestamptz
from (
  values
    ('00000000-0000-4000-8000-000000002861'::uuid, 'launched'),
    ('00000000-0000-4000-8000-000000002862'::uuid, 'paused')
) as launch(campaign_id, status)
where campaign_row.id = launch.campaign_id;

insert into app.people (id, full_name)
values (
  '00000000-0000-4000-8000-000000002882',
  'Mailbox Title Fixture candidate'
);

-- candidacies_current_state_event_fkey is deferred, so the candidacy may name
-- the event that records how it reached its first state.
insert into app.candidacies (
  id, role_id, person_id, current_state_event_id, surfaced_at
)
values (
  '00000000-0000-4000-8000-000000002883',
  '00000000-0000-4000-8000-000000002834',
  '00000000-0000-4000-8000-000000002882',
  '00000000-0000-4000-8000-000000002884',
  pg_catalog.transaction_timestamp()
);

insert into app.candidate_state_events (
  id, candidacy_id, sequence_number, role_id, company_id,
  to_state, actor_kind, source_type, occurred_at
)
values (
  '00000000-0000-4000-8000-000000002884',
  '00000000-0000-4000-8000-000000002883',
  1,
  '00000000-0000-4000-8000-000000002834',
  '00000000-0000-4000-8000-000000002821',
  'surfaced',
  'system',
  'pgtap-mailbox-title',
  pg_catalog.transaction_timestamp()
);

insert into app.conversations (
  id, company_id, role_id, candidacy_id, channel, provider_connection_id
)
values (
  '00000000-0000-4000-8000-000000002885',
  '00000000-0000-4000-8000-000000002821',
  '00000000-0000-4000-8000-000000002834',
  '00000000-0000-4000-8000-000000002883',
  'email',
  '00000000-0000-4000-8000-000000002881'
);

insert into app.messages (
  id, conversation_id, company_id, role_id, candidacy_id, person_id,
  channel, direction, sender_actor_kind, sender_sending_inbox_id,
  sender_provider_connection_id, body_text, provider_connection_id,
  delivery_status, occurred_at
)
values (
  '00000000-0000-4000-8000-000000002886',
  '00000000-0000-4000-8000-000000002885',
  '00000000-0000-4000-8000-000000002821',
  '00000000-0000-4000-8000-000000002834',
  '00000000-0000-4000-8000-000000002883',
  '00000000-0000-4000-8000-000000002882',
  'email',
  'outbound',
  'provider',
  '00000000-0000-4000-8000-000000002854',
  '00000000-0000-4000-8000-000000002881',
  'Opening outreach from the Mailbox Title Fixture mailbox',
  '00000000-0000-4000-8000-000000002881',
  'sent',
  pg_catalog.transaction_timestamp()
);

-- ---------------------------------------------------------------------------
-- A title is required wherever an identity is written
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, '   '::text),
        (2, pg_catalog.repeat('T', 61))
    ) as attempt(ordinal, title)
    cross join lateral private.setup_role_sending(
      '00000000-0000-4000-8000-000000002811',
      '00000000-0000-4000-8000-000000002801',
      '00000000-0000-4000-8000-000000002835',
      ('titleless' || attempt.ordinal::text || 'careers.example')
        ::extensions.citext,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'localPart', 'ada',
          'firstName', 'Ada',
          'lastName', 'Fixture',
          'title', attempt.title
        )
      ),
      'mailbox-title-fixture-setup-' || attempt.ordinal::text,
      '00000000-0000-4000-8000-000000002891'
    ) as refused
  ),
  array['invalid_request', 'invalid_request']::text[],
  'setting up sending is refused for a blank or over-long title'
);

-- A missing key reads as a blank one: `->>` on an absent key is null, and the
-- command refuses null the same way it refuses whitespace. A caller that sent
-- the old shape is told the request is invalid rather than storing nothing.
select is(
  (
    select omitted.outcome
    from private.setup_role_sending(
      '00000000-0000-4000-8000-000000002811',
      '00000000-0000-4000-8000-000000002801',
      '00000000-0000-4000-8000-000000002835',
      'omittedtitlecareers.example'::extensions.citext,
      '[{"localPart": "ada", "firstName": "Ada", "lastName": "Fixture"}]'
        ::jsonb,
      'mailbox-title-fixture-setup-omitted',
      '00000000-0000-4000-8000-000000002891'
    ) as omitted
  ),
  'invalid_request',
  'a mailbox described without a title is refused before anything is ordered'
);

select is(
  (
    select refused.outcome
    from private.add_role_sending_mailbox(
      '00000000-0000-4000-8000-000000002811',
      '00000000-0000-4000-8000-000000002801',
      '00000000-0000-4000-8000-000000002831',
      'eli'::extensions.citext, 'Eli', 'Fixture', '   ',
      'mailbox-title-fixture-add-blank',
      '00000000-0000-4000-8000-000000002891'
    ) as refused
  ),
  'invalid_request',
  'adding a mailbox is refused for a blank title'
);

select is(
  (
    select refused.outcome
    from private.update_sending_inbox_identity(
      '00000000-0000-4000-8000-000000002811',
      '00000000-0000-4000-8000-000000002801',
      '00000000-0000-4000-8000-000000002853',
      'Cy', 'Fixture', 'Head of Talent',
      'Cy', 'Fixture', '   ',
      '00000000-0000-4000-8000-000000002891'
    ) as refused
  ),
  'invalid_request',
  'an edit cannot blank the title'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sending_domains as domain_row
    where domain_row.role_id = '00000000-0000-4000-8000-000000002835'
  ),
  0,
  'no refused setup ordered a domain for the Role it was refused for'
);

-- The column check is the backstop behind all three refusals, and it still
-- binds a caller that writes around them.
select throws_ok(
  $$insert into app.sending_inboxes (
      sending_domain_id, company_id, local_part, email,
      first_name, last_name, title
    )
    values (
      '00000000-0000-4000-8000-000000002843',
      '00000000-0000-4000-8000-000000002821',
      'blank.title', 'blank.title@drafttitlecareers.example',
      'Blank', 'Fixture', '   '
    )$$,
  '23514',
  null,
  'the table itself refuses a blank title'
);

select throws_ok(
  $$insert into app.sending_inboxes (
      sending_domain_id, company_id, local_part, email,
      first_name, last_name, title
    )
    values (
      '00000000-0000-4000-8000-000000002843',
      '00000000-0000-4000-8000-000000002821',
      'long.title', 'long.title@drafttitlecareers.example',
      'Long', 'Fixture', repeat('T', 61)
    )$$,
  '23514',
  null,
  'the table itself refuses a title longer than sixty characters'
);

-- ---------------------------------------------------------------------------
-- The title freezes with the rest of the identity
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome
    from private.update_sending_inbox_identity(
      '00000000-0000-4000-8000-000000002811',
      '00000000-0000-4000-8000-000000002801',
      '00000000-0000-4000-8000-000000002854',
      'Di', 'Fixture', 'Head of Talent',
      'Di', 'Fixture', 'Head of Recruiting',
      '00000000-0000-4000-8000-000000002891'
    ) as refused
  ),
  'already_sent',
  'a mailbox that has sent is refused a new title by name'
);

select throws_ok(
  $$update app.sending_inboxes as inbox_row
    set title = 'Head of Recruiting'
    where inbox_row.id = '00000000-0000-4000-8000-000000002854'$$,
  '23514',
  null,
  'the freeze trigger refuses a title edit reached around the command'
);

select lives_ok(
  $$update app.sending_inboxes as inbox_row
    set title = 'Head of Recruiting'
    where inbox_row.id = '00000000-0000-4000-8000-000000002853'$$,
  'a mailbox that has never sent can still be given a different title'
);

-- ---------------------------------------------------------------------------
-- Retiring a Role's sending while its campaign is live
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(refused.outcome order by attempt.ordinal)
    from (
      values
        (1, '00000000-0000-4000-8000-000000002831'::uuid),
        (2, '00000000-0000-4000-8000-000000002832'::uuid)
    ) as attempt(ordinal, role_id)
    cross join lateral private.retire_role_sending(
      '00000000-0000-4000-8000-000000002811',
      '00000000-0000-4000-8000-000000002801',
      attempt.role_id,
      '00000000-0000-4000-8000-000000002891'
    ) as refused
  ),
  array['campaign_live', 'campaign_live']::text[],
  'a launched campaign and a paused one both keep their sending'
);

select is(
  (
    select pg_catalog.array_agg(
      domain_row.status::text || ':'
      || (domain_row.retired_at is not null)::text
      order by domain_row.domain_name
    )
    from app.sending_domains as domain_row
    where domain_row.role_id in (
      '00000000-0000-4000-8000-000000002831',
      '00000000-0000-4000-8000-000000002832'
    )
  ),
  array['warming:false', 'warming:false']::text[],
  'neither refusal retired anything'
);

-- `has_sent` is the more specific fact and the more permanent one, so it wins
-- when both are true. The Sent Role's mailbox has sent and its campaign is
-- launched on the same domain.
insert into app.campaigns (
  id, company_id, role_id, status, current_version_id, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000002864',
  '00000000-0000-4000-8000-000000002821',
  '00000000-0000-4000-8000-000000002834',
  'draft',
  '00000000-0000-4000-8000-000000002874',
  '00000000-0000-4000-8000-000000002811'
);

insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
values (
  '00000000-0000-4000-8000-000000002874',
  '00000000-0000-4000-8000-000000002864',
  '00000000-0000-4000-8000-000000002821',
  1, 1, '00000000-0000-4000-8000-000000002811',
  'cpl_edited',
  private.campaign_sequence_content_hash('[]'::jsonb)
);

update app.campaigns as campaign_row
set status = 'launched'::app.campaign_status,
    launched_version_id = campaign_row.current_version_id,
    launched_at = '2026-09-02T09:00:00Z'::timestamptz,
    client_reviewed_version_id = campaign_row.current_version_id,
    client_reviewed_by_member_id = '00000000-0000-4000-8000-000000002811',
    client_reviewed_at = '2026-09-02T08:00:00Z'::timestamptz
where campaign_row.id = '00000000-0000-4000-8000-000000002864';

select is(
  (
    select refused.outcome
    from private.retire_role_sending(
      '00000000-0000-4000-8000-000000002811',
      '00000000-0000-4000-8000-000000002801',
      '00000000-0000-4000-8000-000000002834',
      '00000000-0000-4000-8000-000000002891'
    ) as refused
  ),
  'has_sent',
  'a mailbox that has sent is named ahead of the live campaign it sent for'
);

-- The happy path runs as the web role, which is the only runtime allowed to.
reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select
  retired.outcome as retire_outcome,
  retired.retired_mailboxes::text as retired_mailboxes
from private.retire_role_sending(
  '00000000-0000-4000-8000-000000002811',
  '00000000-0000-4000-8000-000000002801',
  '00000000-0000-4000-8000-000000002833',
  '00000000-0000-4000-8000-000000002891'
) as retired
\gset

reset role;
set local role provena_migrator;

select is(
  :'retire_outcome'::text,
  'retired',
  'a refused order whose campaign is still a draft is retired as before'
);

select is(
  :'retired_mailboxes'::jsonb,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'localPart', 'cy',
      'firstName', 'Cy',
      'lastName', 'Fixture',
      'title', 'Head of Recruiting'
    )
  ),
  'the retired mailbox comes back with its title so the dialog can reopen with it'
);

-- ---------------------------------------------------------------------------
-- What the reader now hands the card
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.jsonb_build_object(
      'firstName', loaded.inbox_first_name,
      'lastName', loaded.inbox_last_name,
      'title', loaded.inbox_title
    )
    from private.load_sending_inboxes(
      '00000000-0000-4000-8000-000000002811',
      '00000000-0000-4000-8000-000000002801',
      '00000000-0000-4000-8000-000000002841'
    ) as loaded
  ),
  pg_catalog.jsonb_build_object(
    'firstName', 'Ada',
    'lastName', 'Fixture',
    'title', 'Head of Talent'
  ),
  'the card reads the person and what they do from the stored row'
);

-- The sync list is worker-only, so it is read as the worker. Scoped to this
-- fixture's mailbox rather than to the whole batch: the suite runs against the
-- hosted staging database too, where other mailboxes are waiting to be synced.
reset role;
grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;

select
  pg_catalog.jsonb_build_object(
    'firstName', listed.first_name,
    'lastName', listed.last_name,
    'title', listed.title
  )::text as synced_identity
from private.list_sending_inboxes_for_provider_sync(100) as listed
where listed.sending_inbox_id = '00000000-0000-4000-8000-000000002851'
\gset

reset role;
set local role provena_migrator;

select is(
  :'synced_identity'::jsonb,
  pg_catalog.jsonb_build_object(
    'firstName', 'Ada',
    'lastName', 'Fixture',
    'title', 'Head of Talent'
  ),
  'the sync reads the same identity, title included'
);

select * from finish();

rollback;
