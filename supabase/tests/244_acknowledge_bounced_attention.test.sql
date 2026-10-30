-- Outreach Members bounce acknowledgement: bounce generations, the shared
-- Role-wide acknowledgement, its token fence, refusals and privileges.
begin;
select no_plan();
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

create function pg_temp.bid(n integer) returns uuid language sql immutable as $f$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$f$;
grant execute on function pg_temp.bid(integer) to provena_web;

insert into auth.users(id) values
  (pg_temp.bid(244001)), (pg_temp.bid(244002)), (pg_temp.bid(244003));
set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions as revision
  where revision.revision = '20261030204542'
    and revision.minimum_runtime_revision = '20261030175501'
    and revision.release_sha is null),
  'the revision row keeps the existing runtime floor');

select has_column('app', 'campaign_memberships', 'bounce_generation',
  'memberships carry a bounce generation');
select has_trigger('app', 'campaign_memberships', 'campaign_memberships_bounce_generation',
  'a trigger maintains the bounce generation');
select has_function('private', 'load_campaign_bounce_acknowledgements',
  array['uuid', 'uuid', 'uuid'], 'the read door exists');
select has_function('private', 'acknowledge_campaign_bounces',
  array['uuid', 'uuid', 'uuid', 'text', 'uuid'], 'the acknowledgement door exists');

select function_privs_are('private', door.name, door.arguments,
  'provena_web', array['EXECUTE'], 'the web runtime can call ' || door.name)
from (values
  ('load_campaign_bounce_acknowledgements', array['uuid', 'uuid', 'uuid']),
  ('acknowledge_campaign_bounces', array['uuid', 'uuid', 'uuid', 'text', 'uuid'])
) as door(name, arguments);
select ok(not pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE'),
  caller.name || ' cannot execute ' || door.signature)
from pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
  'provena_worker', 'provena_release_operator', 'provena_backup']) as caller(name)
cross join pg_catalog.unnest(array[
  'private.load_campaign_bounce_acknowledgements(uuid,uuid,uuid)',
  'private.acknowledge_campaign_bounces(uuid,uuid,uuid,text,uuid)']) as door(signature);
select ok(not pg_catalog.has_function_privilege(caller.name, helper.signature, 'EXECUTE'),
  caller.name || ' cannot execute the internal ' || helper.signature)
from pg_catalog.unnest(array['provena_web', 'provena_worker', 'authenticated', 'anon']) as caller(name)
cross join pg_catalog.unnest(array[
  'private.advance_campaign_membership_bounce_generation()',
  'private.campaign_unacknowledged_bounces(uuid)',
  'private.campaign_bounce_acknowledgement_token(uuid,uuid[],bigint[])']) as helper(signature);

select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.campaign_bounce_acknowledgements'::pg_catalog.regclass),
  'row-level security is enabled on the acknowledgement table');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'), ('anon')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.campaign_bounce_acknowledgements'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'runtime roles hold no privilege on the acknowledgement table');
select ok(pg_catalog.has_table_privilege('provena_backup',
  'app.campaign_bounce_acknowledgements', 'select'),
  'the backup role can read the acknowledgement table');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.campaign_bounce_acknowledgements'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the acknowledgement table');

-- Fixtures: one live Role with five members and one archived Role with a bounce.
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.bid(244011), pg_temp.bid(244001), 'bounce-ack-first@example.test', 'First synthetic CPL'),
  (pg_temp.bid(244012), pg_temp.bid(244002), 'bounce-ack-second@example.test', 'Second synthetic CPL'),
  (pg_temp.bid(244013), pg_temp.bid(244003), 'bounce-ack-revoked@example.test', 'Revoked synthetic CPL');
update app.members set status = 'revoked', revoked_at = pg_catalog.now()
  where id = pg_temp.bid(244013);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.bid(244021), 'Bounce Acknowledgement Company', 'bounce-ack-test', 'UTC', pg_temp.bid(244011));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
select pg_temp.bid(244100 + n), pg_temp.bid(244021), 'Bounce role ' || n, 'active', 'UTC', pg_temp.bid(244011)
from pg_catalog.generate_series(1, 2) as s(n);
insert into app.campaigns(id, company_id, role_id, created_by_member_id)
select pg_temp.bid(244400 + n), pg_temp.bid(244021), pg_temp.bid(244100 + n), pg_temp.bid(244011)
from pg_catalog.generate_series(1, 2) as s(n);
insert into app.campaign_versions(id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash)
select pg_temp.bid(244500 + n), pg_temp.bid(244400 + n), pg_temp.bid(244021), 1, 1,
  pg_temp.bid(244011), 'cpl_edited', pg_catalog.repeat('a', 64)
from pg_catalog.generate_series(1, 2) as s(n);
insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id,
  published_by_member_id, idempotency_key, confirmed_at, request_hash)
select pg_temp.bid(244600 + n), pg_temp.bid(244400 + n), pg_temp.bid(244500 + n),
  pg_temp.bid(244011), 'bounce-ack-fixture-' || n, pg_catalog.now(), pg_catalog.repeat('b', 64)
from pg_catalog.generate_series(1, 2) as s(n);
create temporary table bounce_members(slot integer primary key, role_slot integer,
  person_id uuid, candidacy_id uuid, membership_id uuid) on commit drop;
insert into bounce_members
select n, case when n = 6 then 2 else 1 end, pg_temp.bid(243000 + n), null, pg_temp.bid(244700 + n)
from pg_catalog.generate_series(1, 6) as s(n);
insert into app.people(id, full_name)
select person_id, 'Synthetic bounce candidate ' || slot from bounce_members;
update bounce_members as fixture set candidacy_id = opened.candidacy_id from (
  select fixture.slot, result.candidacy_id from bounce_members as fixture
  cross join lateral private.open_candidacy(pg_temp.bid(244100 + fixture.role_slot), fixture.person_id,
    'system', null, null, null, null, 'bounce_ack_fixture', null, pg_catalog.now(), null, null) as result
) as opened where fixture.slot = opened.slot;
-- Members 1, 2 and 6 bounce on insert; 3, 4 and 5 are still being enriched.
insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id,
  candidacy_id, role_id, person_id, status, blocked_reason, published_at)
select membership_id, pg_temp.bid(244400 + role_slot), pg_temp.bid(244500 + role_slot),
  pg_temp.bid(244600 + role_slot), candidacy_id, pg_temp.bid(244100 + role_slot), person_id,
  case when slot in (1, 2, 6) then 'blocked' else 'pending_enrichment' end::app.campaign_member_status,
  case when slot in (1, 2, 6) then 'email_bounced' end, pg_catalog.now()
from bounce_members;
update app.roles set status = 'archived', archived_at = pg_catalog.now()
  where id = pg_temp.bid(244102);

-- Bounce generations.
select is((select pg_catalog.array_agg(bounce_generation order by id) from app.campaign_memberships
  where id in (pg_temp.bid(244701), pg_temp.bid(244702), pg_temp.bid(244703))),
  array[1, 1, 0]::bigint[], 'a bounced insert starts at generation one and others at zero');
update app.campaign_memberships set bounce_generation = 99 where id = pg_temp.bid(244703);
select is((select bounce_generation from app.campaign_memberships where id = pg_temp.bid(244703)),
  0::bigint, 'no writer can set the bounce generation directly');
update app.campaign_memberships set published_at = published_at where id = pg_temp.bid(244701);
select is((select bounce_generation from app.campaign_memberships where id = pg_temp.bid(244701)),
  1::bigint, 'an unrelated update keeps a bounce at its generation');

create temporary table membership_before on commit drop as
select id, status, blocked_reason, selected_contact_method_id, bounce_generation
from app.campaign_memberships where campaign_id = pg_temp.bid(244401);

-- Reads.
set local role provena_web;
select is((select outcome from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244011), pg_temp.bid(244002), pg_temp.bid(244101))),
  'actor_forbidden', 'a forged actor pair cannot read acknowledgements');
select is((select outcome from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244013), pg_temp.bid(244003), pg_temp.bid(244101))),
  'actor_forbidden', 'a revoked Member cannot read acknowledgements');
select is((select outcome from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244011), pg_temp.bid(244001), pg_temp.bid(244199))),
  'role_not_found', 'an unknown Role is not found');
select acknowledgement_json as first_read, acknowledgement_json ->> 'token' as first_token
from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244011), pg_temp.bid(244001), pg_temp.bid(244101)) \gset
select is(:'first_read'::jsonb - 'token', pg_catalog.jsonb_build_object(
  'campaignId', pg_temp.bid(244401),
  'bounces', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('membershipId', pg_temp.bid(244701), 'acknowledged', false),
    pg_catalog.jsonb_build_object('membershipId', pg_temp.bid(244702), 'acknowledged', false))),
  'the read lists exactly the current bounces, unacknowledged');
select ok(:'first_token' ~ '^[0-9a-f]{64}$', 'the read names the unacknowledged bounces with a token');

-- Refusals write nothing.
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244002), pg_temp.bid(244101), :'first_token', pg_temp.bid(244901))),
  'actor_forbidden', 'a forged actor pair cannot acknowledge');
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244013),
  pg_temp.bid(244003), pg_temp.bid(244101), :'first_token', pg_temp.bid(244901))),
  'actor_forbidden', 'a revoked Member cannot acknowledge');
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244001), pg_temp.bid(244101), 'not-a-token', pg_temp.bid(244901))),
  'invalid_request', 'a malformed token is refused');
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244001), pg_temp.bid(244101), :'first_token', null)),
  'invalid_request', 'a missing correlation id is refused');
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244001), pg_temp.bid(244199), :'first_token', pg_temp.bid(244901))),
  'not_found', 'an unknown Role is not found');
select acknowledgement_json ->> 'token' as archived_token
from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244011), pg_temp.bid(244001), pg_temp.bid(244102)) \gset
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244001), pg_temp.bid(244102), :'archived_token', pg_temp.bid(244901))),
  'archived', 'an archived Role cannot be acknowledged even with its own token');
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244001), pg_temp.bid(244101), pg_catalog.repeat('0', 64), pg_temp.bid(244901))),
  'stale', 'a token that names other bounces is stale');
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244001), pg_temp.bid(244101), :'archived_token', pg_temp.bid(244901))),
  'stale', 'another Role''s token cannot acknowledge this Role');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.campaign_bounce_acknowledgements), 0,
  'no refusal wrote an acknowledgement');

-- The first CPL acknowledges; the second presses with the same token.
set local role provena_web;
select is((select row(outcome, acknowledged_count)::text
  from private.acknowledge_campaign_bounces(pg_temp.bid(244011), pg_temp.bid(244001),
    pg_temp.bid(244101), :'first_token', pg_temp.bid(244902))),
  '(acknowledged,2)', 'the rendered token acknowledges both bounces');
select is((select row(outcome, acknowledged_count)::text
  from private.acknowledge_campaign_bounces(pg_temp.bid(244012), pg_temp.bid(244002),
    pg_temp.bid(244101), :'first_token', pg_temp.bid(244903))),
  '(already_acknowledged,0)', 'a second CPL pressing the same control is idempotent');
select is((select acknowledgement_json from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244012), pg_temp.bid(244002), pg_temp.bid(244101))),
  pg_catalog.jsonb_build_object(
    'campaignId', pg_temp.bid(244401),
    'bounces', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('membershipId', pg_temp.bid(244701), 'acknowledged', true),
      pg_catalog.jsonb_build_object('membershipId', pg_temp.bid(244702), 'acknowledged', true)),
    'token', null),
  'every Member sees the shared acknowledgement and no token');
set local role provena_migrator;
select is((select pg_catalog.array_agg(row(campaign_membership_id, bounce_generation,
    acknowledged_by_member_id, correlation_id)::text order by campaign_membership_id)
  from app.campaign_bounce_acknowledgements),
  array[
    row(pg_temp.bid(244701), 1, pg_temp.bid(244011), pg_temp.bid(244902))::text,
    row(pg_temp.bid(244702), 1, pg_temp.bid(244011), pg_temp.bid(244902))::text],
  'each acknowledgement records the bounce generation, who acknowledged and the correlation');
select is((select pg_catalog.array_agg(row(action, resource_type, resource_id, member_id,
    correlation_id, after_json)::text)
  from app.audit_events where action = 'campaign.bounces_acknowledged'),
  array[row('campaign.bounces_acknowledged', 'campaign', pg_temp.bid(244401),
    pg_temp.bid(244011), pg_temp.bid(244902),
    pg_catalog.jsonb_build_object('roleId', pg_temp.bid(244101), 'acknowledgedCount', 2))::text],
  'one audit event records the acknowledgement; the idempotent repeat writes none');
select is((select pg_catalog.count(*)::integer from (
    select id, status, blocked_reason, selected_contact_method_id, bounce_generation
    from app.campaign_memberships where campaign_id = pg_temp.bid(244401)
    except select * from membership_before) as changed),
  0, 'acknowledging changes no membership');

-- A new bounce brings the tag back and the earlier token cannot hide it.
update app.campaign_memberships set status = 'blocked', blocked_reason = 'email_bounced'
  where id = pg_temp.bid(244703);
set local role provena_web;
select acknowledgement_json as second_read, acknowledgement_json ->> 'token' as second_token
from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244011), pg_temp.bid(244001), pg_temp.bid(244101)) \gset
select is((select pg_catalog.jsonb_agg(bounce order by bounce ->> 'membershipId')
  from pg_catalog.jsonb_array_elements(:'second_read'::jsonb -> 'bounces') as bounce),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('membershipId', pg_temp.bid(244701), 'acknowledged', true),
    pg_catalog.jsonb_build_object('membershipId', pg_temp.bid(244702), 'acknowledged', true),
    pg_catalog.jsonb_build_object('membershipId', pg_temp.bid(244703), 'acknowledged', false)),
  'a bounce after the acknowledgement is unacknowledged');
select ok(:'second_token' ~ '^[0-9a-f]{64}$' and :'second_token' <> :'first_token',
  'the new bounce has a new token');
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244001), pg_temp.bid(244101), :'first_token', pg_temp.bid(244904))),
  'stale', 'the earlier token cannot acknowledge the new bounce');

-- A bounce that commits after the page rendered its token is never hidden.
set local role provena_migrator;
update app.campaign_memberships set status = 'blocked', blocked_reason = 'email_bounced'
  where id = pg_temp.bid(244704);
set local role provena_web;
select is((select outcome from private.acknowledge_campaign_bounces(pg_temp.bid(244011),
  pg_temp.bid(244001), pg_temp.bid(244101), :'second_token', pg_temp.bid(244905))),
  'stale', 'a bounce arriving after the render makes the rendered token stale');
select is((select pg_catalog.count(*)::integer
  from private.load_campaign_bounce_acknowledgements(pg_temp.bid(244011), pg_temp.bid(244001),
    pg_temp.bid(244101)) as read
  cross join pg_catalog.jsonb_array_elements(read.acknowledgement_json -> 'bounces') as bounce
  where not (bounce ->> 'acknowledged')::boolean),
  2, 'both newer bounces remain unacknowledged after the stale press');
select acknowledgement_json ->> 'token' as third_token
from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244011), pg_temp.bid(244001), pg_temp.bid(244101)) \gset
select is((select row(outcome, acknowledged_count)::text
  from private.acknowledge_campaign_bounces(pg_temp.bid(244012), pg_temp.bid(244002),
    pg_temp.bid(244101), :'third_token', pg_temp.bid(244906))),
  '(acknowledged,2)', 'a refreshed token acknowledges exactly the two newer bounces');

-- The count falls and rises again; a member who bounces again is new.
set local role provena_migrator;
update app.campaign_memberships set status = 'pending_enrichment', blocked_reason = null
  where id = pg_temp.bid(244701);
set local role provena_web;
select is((select acknowledgement_json -> 'token' from private.load_campaign_bounce_acknowledgements(
  pg_temp.bid(244011), pg_temp.bid(244001), pg_temp.bid(244101))),
  'null'::jsonb, 'a bounce leaving the bounced state leaves nothing to acknowledge');
set local role provena_migrator;
update app.campaign_memberships set status = 'blocked', blocked_reason = 'email_bounced'
  where id = pg_temp.bid(244701);
select is((select bounce_generation from app.campaign_memberships where id = pg_temp.bid(244701)),
  2::bigint, 'bouncing again advances the generation');
set local role provena_web;
select is((select pg_catalog.array_agg(bounce ->> 'membershipId')
  from private.load_campaign_bounce_acknowledgements(pg_temp.bid(244011), pg_temp.bid(244001),
    pg_temp.bid(244101)) as read
  cross join pg_catalog.jsonb_array_elements(read.acknowledgement_json -> 'bounces') as bounce
  where not (bounce ->> 'acknowledged')::boolean),
  array[pg_temp.bid(244701)::text],
  'the re-bounce is unacknowledged although the bounced total returned to its acknowledged count');

-- Another blocked reason never counts as a bounce.
set local role provena_migrator;
update app.campaign_memberships set status = 'blocked', blocked_reason = 'suppressed'
  where id = pg_temp.bid(244705);
set local role provena_web;
select is((select pg_catalog.jsonb_array_length(acknowledgement_json -> 'bounces')
  from private.load_campaign_bounce_acknowledgements(pg_temp.bid(244011), pg_temp.bid(244001),
    pg_temp.bid(244101))),
  4, 'a suppressed member is not a bounce');

set local role provena_migrator;
select throws_ok($sql$
  insert into app.campaign_bounce_acknowledgements(campaign_membership_id, bounce_generation,
    acknowledged_by_member_id, correlation_id)
  values ('00000000-0000-4000-8000-000000244702', 0,
    '00000000-0000-4000-8000-000000244011', '00000000-0000-4000-8000-000000244907')
$sql$, '23514', null, 'an acknowledgement names a real bounce generation');

select * from finish();
rollback;
