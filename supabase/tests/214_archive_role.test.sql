-- PRO-455: archiving a Role frees its mailboxes, refuses while outreach or an
-- intro send is in flight, and leaves the archived Role readable.
begin;
select plan(60);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.u(n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-000000214' || pg_catalog.lpad(n::text, 3, '0'))::uuid
$function$;
create function pg_temp.archive(target uuid)
returns table(outcome text, released_inbox_count integer) language sql as $function$
  select * from private.archive_role(pg_temp.u(11), pg_temp.u(1), target, pg_temp.u(90))
$function$;

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261017021311'
    and revision.minimum_runtime_revision = '20261014222656'
    and revision.release_sha is null),
  'the revision row is additive and keeps the previous runtime floor');
select has_function('private', 'archive_role', array['uuid', 'uuid', 'uuid', 'uuid'],
  'the archive door exists');
select has_column('app', 'sending_inboxes', 'released_at', 'a mailbox records when its Role released it');
select col_is_null('app', 'sending_inboxes', 'released_at', 'released_at is nullable');
select ok((select function_row.prosecdef from pg_catalog.pg_proc as function_row
  where function_row.oid = 'private.archive_role(uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure),
  'the archive door is security definer');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.archive_role(uuid,uuid,uuid,uuid)', 'EXECUTE'),
  'the web runtime can archive a Role');
select is((select pg_catalog.array_agg(role_name order by role_name collate pg_catalog."C")
  from unnest(array['anon', 'authenticated', 'service_role', 'authenticator',
    'supabase_auth_admin', 'provena_worker', 'provena_backup',
    'provena_release_operator']) as role_name
  where pg_catalog.has_function_privilege(role_name, 'private.archive_role(uuid,uuid,uuid,uuid)', 'EXECUTE')),
  null, 'no other role can archive a Role');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.load_role_sending_intent(uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.load_role_sending_mailbox_intent(uuid)', 'EXECUTE'),
  'the worker can read both provisioning loaders');
select ok(not pg_catalog.has_function_privilege('provena_web', 'private.load_role_sending_intent(uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web', 'private.load_role_sending_mailbox_intent(uuid)', 'EXECUTE'),
  'the web runtime cannot read the provisioning loaders');
select ok(pg_catalog.pg_get_functiondef('private.add_role_sending_mailbox(uuid,uuid,uuid,extensions.citext,text,text,text,text,uuid)'::pg_catalog.regprocedure)
  ~ 'where role_row\.id = p_role_id\s+for share;',
  'adding a mailbox share-locks the Role it reads');

insert into auth.users(id) values (pg_temp.u(1)), (pg_temp.u(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'archive-role@example.test', 'Archive Member'),
  (pg_temp.u(12), pg_temp.u(2), 'archive-revoked@example.test', 'Revoked Member');
update app.members set status = 'revoked'::app.member_status,
  revoked_at = pg_catalog.transaction_timestamp() where id = pg_temp.u(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.u(21), 'Archive Role Company', 'archive-role-company', 'America/New_York', pg_temp.u(11));
update app.companies set primary_domain = slug::text || '.example.test' where primary_domain is null;

insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_name,
  hiring_manager_email, created_by_member_id)
select pg_temp.u(n), pg_temp.u(21), 'Archive role ' || n,
  case n when 39 then 'draft'::app.role_status when 40 then 'paused'::app.role_status
    else 'active'::app.role_status end,
  'America/New_York', 'Synthetic Manager', 'manager@example.test', pg_temp.u(11)
from generate_series(31, 40) as n;
insert into app.role_brains(id, role_id) values (pg_temp.u(61), pg_temp.u(31));
reset role;

create temp table archive_fixture(label text primary key, id uuid);
create temp table archive_numbers(label text primary key, value bigint);
grant select, insert on archive_fixture, archive_numbers to provena_web, provena_worker, provena_migrator;

set local role provena_web;
insert into archive_fixture
select 'domain', sending_domain_id from private.setup_role_sending(
  pg_temp.u(11), pg_temp.u(1), pg_temp.u(31), 'archive-role.example.test',
  '[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"},
    {"localPart":"blake","firstName":"Blake","lastName":"Example","title":"Founder"},
    {"localPart":"casey","firstName":"Casey","lastName":"Example","title":"Founder"}]',
  'archive-role-setup', pg_temp.u(90));
set local role provena_worker;
select private.record_provider_connection_probe('instantly', 'connected', null);
select private.record_sending_domain_ordered(
  (select id from archive_fixture where label = 'domain'), 'archive-role.example.test');
set local role provena_migrator;
update app.sending_inboxes set warmup_status = 'ready',
  warmup_started_at = pg_catalog.transaction_timestamp() - interval '30 days',
  warmup_health_score = 100
where sending_domain_id = (select id from archive_fixture where label = 'domain');
update app.sending_inboxes set retired_at = pg_catalog.transaction_timestamp()
where email = 'casey@archive-role.example.test';
reset role;

set local role provena_web;
select private.reuse_company_sending_domain(
  pg_temp.u(11), pg_temp.u(1), pg_temp.u(32),
  (select id from archive_fixture where label = 'domain'), 0,
  '[{"localPart":"drew","firstName":"Drew","lastName":"Example","title":"Founder"}]',
  pg_temp.u(91), pg_temp.u(90));
set local role provena_migrator;

-- Foreign keys and row triggers are off only while the owner writes the
-- upstream rows the doors read: launched campaigns, their members, and
-- unsettled intro sends.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.campaigns(id, company_id, role_id, status, created_by_member_id,
  launched_version_id, launched_at, client_reviewed_version_id,
  client_reviewed_by_member_id, client_reviewed_at)
select pg_temp.u(n + 100), pg_temp.u(21), pg_temp.u(n),
  case n when 34 then 'launched'::app.campaign_status when 35 then 'paused'::app.campaign_status
    when 36 then 'launched'::app.campaign_status else 'draft'::app.campaign_status end,
  pg_temp.u(11),
  case when n in (34, 35, 36) then pg_temp.u(n + 150) end,
  case when n in (34, 35, 36) then pg_catalog.transaction_timestamp() end,
  case when n in (34, 35, 36) then pg_temp.u(n + 150) end,
  case when n in (34, 35, 36) then pg_temp.u(11) end,
  case when n in (34, 35, 36) then pg_catalog.transaction_timestamp() end
from generate_series(34, 37) as n;
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
  publication_batch_id, candidacy_id, role_id, person_id, status,
  selected_contact_method_id, linkedin_only_at, published_at)
select pg_temp.u(n + 500), pg_temp.u(n + 100), pg_temp.u(n + 150), pg_temp.u(n + 160),
  pg_temp.u(n + 200), pg_temp.u(n), pg_temp.u(n + 300),
  case n when 35 then 'enrolled'::app.campaign_member_status
    when 36 then 'linkedin_only'::app.campaign_member_status
    else 'email_eligible'::app.campaign_member_status end,
  case when n in (34, 37) then pg_temp.u(n + 400) end,
  case when n = 36 then pg_catalog.transaction_timestamp() end,
  pg_catalog.transaction_timestamp()
from generate_series(34, 37) as n;
insert into app.triage_reply_sends(id, company_id, role_id, candidacy_id,
  reply_to_message_id, reply_to_external_email_id, sending_inbox_id,
  provider_connection_id, subject, body_text, status, ambiguous_at, ambiguous_code,
  claim_token, lease_expires_at, first_claimed_at, claim_count,
  requested_by_member_id, outbox_event_id, correlation_id, is_intro, intro_submission_id)
values (pg_temp.u(701), pg_temp.u(21), pg_temp.u(38), pg_temp.u(702), pg_temp.u(703),
  'synthetic-email', pg_temp.u(704), pg_temp.u(705), 'Synthetic subject', 'Synthetic body',
  'ambiguous', pg_catalog.transaction_timestamp(), 'provider_timeout', null, null,
  pg_catalog.transaction_timestamp(), 1, pg_temp.u(11), pg_temp.u(706), pg_temp.u(90),
  true, pg_temp.u(707));
reset role;
set local session_replication_role = origin;
set local role provena_migrator;
insert into archive_fixture select 'campaign-a', id from app.campaigns where role_id = pg_temp.u(31);
insert into archive_fixture select 'alex-inbox', id from app.sending_inboxes
where email = 'alex@archive-role.example.test';
insert into archive_fixture select 'casey-inbox', id from app.sending_inboxes
where email = 'casey@archive-role.example.test';
insert into archive_fixture select 'drew-inbox', id from app.sending_inboxes
where email = 'drew@archive-role.example.test';
insert into archive_numbers select 'role-a-lock', lock_version from app.roles where id = pg_temp.u(31);

set local role provena_worker;
select ok((select pg_catalog.bool_and(not loaded.role_archived and loaded.mailbox_released is false)
    and pg_catalog.count(*) = 2
  from private.load_role_sending_intent((select id from archive_fixture where label = 'domain')) as loaded),
  'before the archive the setup loader reports a live Role and no released mailbox');
select ok((select not loaded.role_archived and not loaded.mailbox_released
  from private.load_role_sending_mailbox_intent((select id from archive_fixture where label = 'alex-inbox')) as loaded),
  'before the archive the mailbox loader reports a live Role and an unreleased mailbox');

-- 1. Refusals that precede any lock.
set local role provena_web;
select is((select outcome from private.archive_role(pg_temp.u(11), pg_temp.u(2), pg_temp.u(31), pg_temp.u(90))),
  'actor_forbidden', 'a Member id with another login is forbidden');
select is((select outcome from private.archive_role(pg_temp.u(12), pg_temp.u(2), pg_temp.u(31), pg_temp.u(90))),
  'actor_forbidden', 'a revoked Member is forbidden');
select is((select outcome from private.archive_role(pg_temp.u(11), pg_temp.u(1), null, pg_temp.u(90))),
  'invalid_request', 'a missing Role id is an invalid request');
select is((select outcome from private.archive_role(pg_temp.u(11), pg_temp.u(1), pg_temp.u(31), null)),
  'invalid_request', 'a missing correlation id is an invalid request');
select is((select outcome from pg_temp.archive(pg_temp.u(99))), 'not_found',
  'an unknown Role is not found');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.audit_events where action = 'role.archived'),
  0, 'refusals write no audit row');

-- 2. In-flight outreach refuses and changes nothing, mailboxes included.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
  publication_batch_id, candidacy_id, role_id, person_id, status, published_at)
values (pg_temp.u(541), (select id from archive_fixture where label = 'campaign-a'),
  pg_temp.u(542), pg_temp.u(543), pg_temp.u(544), pg_temp.u(31), pg_temp.u(545),
  'pending_enrichment', pg_catalog.transaction_timestamp());
reset role;
set local session_replication_role = origin;
set local role provena_web;
select is((select outcome from pg_temp.archive(pg_temp.u(31))), 'outreach_in_flight',
  'a member still being enriched blocks the archive');
set local role provena_migrator;
select ok((select role_row.status = 'active' and role_row.archived_at is null
    and role_row.lock_version = (select value from archive_numbers where label = 'role-a-lock')
  from app.roles as role_row where role_row.id = pg_temp.u(31))
  and (select campaign_row.status = 'draft' from app.campaigns as campaign_row where campaign_row.role_id = pg_temp.u(31))
  and not exists (select 1 from app.sending_inboxes where released_at is not null)
  and not exists (select 1 from app.audit_events where action = 'role.archived'),
  'a refused archive changes no Role, campaign, mailbox or audit row');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.campaign_memberships set status = 'blocked', blocked_reason = 'suppressed'
where id = pg_temp.u(541);
insert into app.triage_reply_sends(id, company_id, role_id, candidacy_id,
  reply_to_message_id, reply_to_external_email_id, sending_inbox_id,
  provider_connection_id, subject, body_text, status, claim_token,
  lease_expires_at, first_claimed_at, claim_count, requested_by_member_id,
  outbox_event_id, correlation_id, is_intro, intro_submission_id)
values (pg_temp.u(711), pg_temp.u(21), pg_temp.u(31), pg_temp.u(712), pg_temp.u(703),
  'synthetic-email', pg_temp.u(704), pg_temp.u(705), 'Synthetic subject', 'Synthetic body',
  'claimed', pg_temp.u(710), pg_catalog.transaction_timestamp() + interval '5 minutes',
  pg_catalog.transaction_timestamp(), 1, pg_temp.u(11), pg_temp.u(713), pg_temp.u(90),
  true, pg_temp.u(714));
reset role;
set local session_replication_role = origin;
set local role provena_web;
select is((select outcome from pg_temp.archive(pg_temp.u(31))), 'intro_send_in_flight',
  'a blocked member no longer holds the archive, but a claimed intro send does');
set local role provena_migrator;
select ok((select role_row.status = 'active'
    and role_row.lock_version = (select value from archive_numbers where label = 'role-a-lock')
  from app.roles as role_row where role_row.id = pg_temp.u(31))
  and not exists (select 1 from app.sending_inboxes where released_at is not null)
  and not exists (select 1 from app.audit_events where action = 'role.archived'),
  'a refusal for an in-flight intro changes nothing and raises nothing');

set local role provena_web;
select is((select outcome from pg_temp.archive(pg_temp.u(34))), 'outreach_in_flight',
  'an email-eligible member on a launched campaign blocks the archive');
select is((select outcome from pg_temp.archive(pg_temp.u(35))), 'outreach_in_flight',
  'an enrolled member on a paused campaign blocks the archive');
select is((select outcome from pg_temp.archive(pg_temp.u(38))), 'intro_send_in_flight',
  'an ambiguous intro send blocks the archive');
set local role provena_migrator;
select is((select pg_catalog.array_agg(role_row.status::text order by role_row.id)
  from app.roles as role_row where role_row.id in (pg_temp.u(34), pg_temp.u(35), pg_temp.u(38))),
  array['active', 'active', 'active'], 'the refused Roles stay active');

-- 3. Members that cannot send do not block.
set local role provena_web;
select is((select outcome from pg_temp.archive(pg_temp.u(36))), 'archived',
  'a LinkedIn-only member does not block the archive');
select is((select outcome from pg_temp.archive(pg_temp.u(37))), 'archived',
  'an email-eligible member on a draft campaign does not block the archive');
select is((select released_inbox_count from pg_temp.archive(pg_temp.u(39))), 0,
  'a Role with no sending setup releases nothing');
select is((select outcome from pg_temp.archive(pg_temp.u(40))), 'archived',
  'a paused Role can be archived');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.roles
  where id in (pg_temp.u(36), pg_temp.u(37), pg_temp.u(39), pg_temp.u(40)) and status = 'archived'),
  4, 'draft, active and paused Roles can all be archived');

-- 4. The Role with a live setup.
set local role provena_web;
select is((select outcome from pg_temp.archive(pg_temp.u(31))), 'intro_send_in_flight',
  'the claimed intro send still blocks the Role with mailboxes');
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
delete from app.triage_reply_sends where id = pg_temp.u(711);
reset role;
set local session_replication_role = origin;
set local role provena_web;
select results_eq(
  $query$select outcome, released_inbox_count from pg_temp.archive(pg_temp.u(31))$query$,
  $expected$values ('archived'::text, 2)$expected$,
  'archiving frees the two live mailboxes');
set local role provena_migrator;
select ok((select role_row.status = 'archived' and role_row.archived_at is not null
    and role_row.lock_version = (select value from archive_numbers where label = 'role-a-lock') + 1
  from app.roles as role_row where role_row.id = pg_temp.u(31)),
  'the Role is archived and its revision advances');
select is((select campaign_row.status::text from app.campaigns as campaign_row
  where campaign_row.role_id = pg_temp.u(31)), 'archived', 'its campaign is archived');
select is((select pg_catalog.count(*)::integer from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row on domain_row.id = inbox_row.sending_domain_id
  where domain_row.role_id = pg_temp.u(31) and inbox_row.retired_at is null
    and inbox_row.released_at is not null), 2, 'the two live mailboxes are released');
select ok((select inbox_row.released_at is null from app.sending_inboxes as inbox_row
  where inbox_row.email = 'casey@archive-role.example.test'),
  'the retired mailbox is untouched');
select ok((select inbox_row.released_at is null from app.sending_inboxes as inbox_row
  where inbox_row.email = 'drew@archive-role.example.test'),
  'another Role''s mailbox on the same company domain is untouched');
select ok((select domain_row.role_id = pg_temp.u(31) and domain_row.retired_at is null
  from app.sending_domains as domain_row
  where domain_row.id = (select id from archive_fixture where label = 'domain')),
  'the released mailboxes keep their setup');
select ok((select pg_catalog.count(*) = 3 from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = (select id from archive_fixture where label = 'domain')),
  'no mailbox row is deleted');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'role.archived' and resource_id = pg_temp.u(31)), 1,
  'archiving writes exactly one audit row');
select is((select audit_row.after_json from app.audit_events as audit_row
  where audit_row.action = 'role.archived' and audit_row.resource_id = pg_temp.u(31)),
  '{"status":"archived","releasedInboxCount":2}'::jsonb,
  'the audit row carries the status and the count only');
select ok((select audit_row.member_id = pg_temp.u(11) and audit_row.correlation_id = pg_temp.u(90)
    and audit_row.before_json = '{"status":"active"}'::jsonb
  from app.audit_events as audit_row
  where audit_row.action = 'role.archived' and audit_row.resource_id = pg_temp.u(31)),
  'the audit row names the Member, the correlation id and the prior status');

set local role provena_worker;
select ok((select pg_catalog.bool_and(loaded.role_archived and loaded.mailbox_released)
    and pg_catalog.count(*) = 2
  from private.load_role_sending_intent((select id from archive_fixture where label = 'domain')) as loaded),
  'after the archive the setup loader reports the Role archived and its live mailboxes released');
select ok((select loaded.role_archived and loaded.mailbox_released
  from private.load_role_sending_mailbox_intent((select id from archive_fixture where label = 'alex-inbox')) as loaded),
  'after the archive the mailbox loader reports a released mailbox of an archived Role');
select ok((select loaded.role_archived and not loaded.mailbox_released
  from private.load_role_sending_mailbox_intent((select id from archive_fixture where label = 'casey-inbox')) as loaded),
  'a retired mailbox is not released but still belongs to an archived Role');
select ok((select not loaded.role_archived and not loaded.mailbox_released
  from private.load_role_sending_mailbox_intent((select id from archive_fixture where label = 'drew-inbox')) as loaded),
  'another Role''s mailbox on the same company domain still reads as live');

-- 5. A repeat, and what an archived Role still allows or refuses.
set local role provena_web;
select results_eq(
  $query$select outcome, released_inbox_count from pg_temp.archive(pg_temp.u(31))$query$,
  $expected$values ('already_archived'::text, 0)$expected$,
  'archiving an archived Role reports it as already archived');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'role.archived' and resource_id = pg_temp.u(31)), 1,
  'a repeat writes no second audit row');
set local role provena_web;
select is((select outcome from private.add_role_sending_mailbox(
  pg_temp.u(11), pg_temp.u(1), pg_temp.u(31), 'dana', 'Dana', 'Example', 'Founder',
  'archive-role-add-after', pg_temp.u(90))), 'role_not_found',
  'a mailbox cannot be added to an archived Role');
select is((select pg_catalog.jsonb_array_length(domains_json)
  from private.load_reusable_company_sending_domains(pg_temp.u(11), pg_temp.u(1), pg_temp.u(33))),
  1, 'the company domain stays reusable by another Role');
select is((select outcome from private.load_role_brain_workspace(pg_temp.u(11), pg_temp.u(1), pg_temp.u(31)) limit 1),
  'loaded', 'an archived Role''s Brain workspace still loads');
select is((select outcome from private.load_role_brain_diff_workspace(pg_temp.u(11), pg_temp.u(1), pg_temp.u(31)) limit 1),
  'loaded', 'an archived Role''s Brain diff workspace still loads');
select is((select outcome from private.load_role_brain_approval(pg_temp.u(11), pg_temp.u(1), pg_temp.u(31))),
  'loaded', 'an archived Role''s Brain approval state still loads');
select is((select outcome from private.load_role_brain_generation_state(pg_temp.u(11), pg_temp.u(1), pg_temp.u(31)) limit 1),
  'loaded', 'an archived Role''s Brain generation state still loads');
select is((select outcome from private.load_role_brain_diff_recovery_state(pg_temp.u(11), pg_temp.u(1), pg_temp.u(31))),
  'loaded', 'an archived Role''s Brain diff recovery state still loads');
select is((select outcome from private.approve_role_brain(
  pg_temp.u(11), pg_temp.u(1), pg_temp.u(31), 0, pg_temp.u(92), pg_temp.u(90))),
  'role_not_found', 'a Role Brain write still refuses an archived Role');
select is((select outcome from private.load_role_brain_workspace(pg_temp.u(12), pg_temp.u(2), pg_temp.u(31)) limit 1),
  'actor_forbidden', 'the widened Brain read still refuses a revoked Member');
set local role provena_migrator;
select ok((select inbox_row.released_at is not null from app.sending_inboxes as inbox_row
  where inbox_row.email = 'alex@archive-role.example.test'),
  'a released mailbox keeps its release after the repeat');
select ok(not exists (select 1 from app.sending_inboxes as inbox_row
  where inbox_row.retired_at is null and inbox_row.released_at is null
    and inbox_row.sending_domain_id = (select id from archive_fixture where label = 'domain')),
  'no live mailbox of the archived Role is left unreleased');

select * from finish();
rollback;
