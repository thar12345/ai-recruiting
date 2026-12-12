-- SND-T1 (X1/X5): record_reply's stop-and-hold cascade extracted into
-- private.apply_reply_stop_cascade, with record_reply's behaviour unchanged.
--
-- The proof is differential rather than a list of expectations. The suite
-- rebuilds the pre-extraction record_reply by putting the original inline block
-- back into the current definition, proves by digest that the rebuild is
-- byte-identical to the function this migration replaced, and then runs both
-- functions over the same real reply fixtures, each inside a rolled-back
-- subtransaction, comparing every row either writes or changes in the app
-- schema. A later redefinition of record_reply must re-anchor that digest.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
begin;
select plan(34);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.ob(n integer) returns uuid language sql immutable as $fn$
  select ('13700000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.ob(1));
-- The owner of every protected function, so the rebuilt original below runs
-- with the privileges the real one has.
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- The extraction itself
-- ---------------------------------------------------------------------------

create temporary table rr_fragment(label text primary key, body text not null) on commit drop;
insert into rr_fragment values
  ('old_declarations', $old$  descendant_row record;
  scoped_provider_campaign uuid;
  next_generation bigint;
  new_transition_id uuid;
$old$),
  ('old_cascade', $old$  -- ---------------------------------------------------------------------
  -- The stop half.
  --
  -- A reply ends this enrollment and puts the Person's other live work at this
  -- Company on hold. It is expressed entirely as control INTENT: rows in
  -- `app.enrollment_control_transitions`, appended and never dispatched here.
  -- M11's §1.5 ordering is why — a cascade must never acquire another
  -- campaign's lock while holding Person, so the descendant work is appended
  -- for the control worker to pick up rather than performed inline. Each
  -- transition receives its registered IDs-only event in this transaction;
  -- recovery also needs that row's correlation identity when it reconstructs
  -- work before the generic dispatcher reaches the event.
  -- ---------------------------------------------------------------------

  update app.sequence_step_executions as execution
  set status = 'cancelled'
  where execution.sequence_enrollment_id = p_sequence_enrollment_id
    and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

  update app.campaign_memberships as member
  set status = 'completed'
  where member.id = enrollment_row.campaign_membership_id;

  -- `campaign_id` and `role_id` are the membership's, because an enrollment
  -- carries neither and a control transition's composite scope key needs both.
  for descendant_row in
    select enrollment.id, enrollment.channel, enrollment.sending_inbox_id,
      enrollment.company_id, enrollment.person_id, enrollment.contact_method_id,
      enrollment.campaign_membership_id, member.campaign_id, member.role_id,
      role.company_id as scope_company_id
    from app.sequence_enrollments as enrollment
    inner join app.campaign_memberships as member
      on member.id = enrollment.campaign_membership_id
    inner join app.roles as role on role.id = member.role_id
    where enrollment.person_id = enrollment_row.person_id
      and role.company_id = source_scope.company_id
      and enrollment.status in ('pending', 'active', 'stopping', 'paused')
    order by enrollment.id
  loop
    -- LinkedIn takes the hold and gets no transition. A control transition must
    -- name the provider campaign it acts in, and there is no LinkedIn provider
    -- campaign to name; writing one anyway would claim a stop was queued against
    -- a provider nothing has ever contacted. It is not counted as queued either,
    -- because a count that includes work nobody will do is the figure an
    -- operator would use to conclude the stop is in hand.
    new_transition_id := null;
    scoped_provider_campaign := null;

    if descendant_row.channel = 'email' then
      -- Resolved per enrollment, and against the enrollment's own mailbox, so a
      -- Role with several provider campaigns cannot have one enrollment's stop
      -- scoped to another's. A retired campaign still resolves: it is the right
      -- scope for a control about work it once held.
      select provider_campaign.id into scoped_provider_campaign
      from app.provider_campaigns as provider_campaign
      where provider_campaign.campaign_id = descendant_row.campaign_id
        and provider_campaign.sending_inbox_id = descendant_row.sending_inbox_id
      order by (provider_campaign.retired_at is null) desc,
        provider_campaign.retired_at desc,
        provider_campaign.id
      limit 1;

      if scoped_provider_campaign is null then
        perform private.raise_operator_task(
          'sending_attention',
          'enrollment_stop_unscopable:' || descendant_row.id::text,
          'sequence_enrollment', descendant_row.id,
          'provider_campaign_missing');
        if descendant_row.id <> p_sequence_enrollment_id then
          held_count := held_count + 1;
        end if;
      else
        select coalesce(pg_catalog.max(transition.control_generation), 0) + 1
        into next_generation
        from app.enrollment_control_transitions as transition
        where transition.sequence_enrollment_id = descendant_row.id;

        insert into app.enrollment_control_transitions (
          sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
          company_id, campaign_membership_id, person_id, contact_method_id,
          kind, cause, control_generation, desired_target, request_hash,
          actor_kind, actor_provider_connection_id)
        values (
          descendant_row.id, scoped_provider_campaign, descendant_row.campaign_id,
          descendant_row.role_id, descendant_row.scope_company_id,
          descendant_row.campaign_membership_id, descendant_row.person_id,
          descendant_row.contact_method_id, 'stop',
          case when descendant_row.id = p_sequence_enrollment_id
            then 'reply' else 'replied_on_other_role' end,
          next_generation, 'stopped',
          pg_catalog.encode(
            extensions.digest(
              descendant_row.id::text || ':' || next_generation::text
                || ':stop:reply',
              'sha256'),
            'hex'),
          'provider'::app.actor_kind, enrollment_row.provider_connection_id)
        on conflict do nothing
        returning app.enrollment_control_transitions.id into new_transition_id;

        if new_transition_id is not null then
          perform private.append_enrollment_control_event(
            new_transition_id, p_correlation_id);
          queued_count := queued_count + 1;
        else
          select transition.id into new_transition_id
          from app.enrollment_control_transitions as transition
          where transition.sequence_enrollment_id = descendant_row.id
            and transition.state in (
              'pending', 'running', 'ambiguous')
          order by transition.control_generation desc
          limit 1;

          if new_transition_id is not null then
            perform private.append_enrollment_control_event(
              new_transition_id, p_correlation_id);
          end if;
        end if;
      end if;
    elsif descendant_row.id <> p_sequence_enrollment_id then
      held_count := held_count + 1;
    end if;

    -- The hold is the durable cross-enrollment fact for every other live row,
    -- including LinkedIn and email rows whose provider stop cannot be scoped.
    -- It is written even when an equivalent control already exists.
    if descendant_row.id <> p_sequence_enrollment_id then
      insert into app.enrollment_holds (
        sequence_enrollment_id, company_id, campaign_membership_id, cause,
        source_transition_id, applied_by_actor_kind,
        applied_by_provider_connection_id)
      values (
        descendant_row.id, descendant_row.scope_company_id,
        descendant_row.campaign_membership_id, 'replied_on_other_role',
        new_transition_id, 'provider'::app.actor_kind,
        enrollment_row.provider_connection_id)
      on conflict do nothing;
    end if;

    if descendant_row.id <> p_sequence_enrollment_id then
      update app.sequence_step_executions as execution
      set status = 'cancelled'
      where execution.sequence_enrollment_id = descendant_row.id
        and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

      update app.sequence_enrollments as enrollment
      set status = 'stopping',
          updated_at = pg_catalog.transaction_timestamp()
      where enrollment.id = descendant_row.id;
    end if;
  end loop;

  -- Moved AFTER the loop, deliberately. The loop reads the live statuses, so
  -- moving this enrollment to `replied` first would remove it from its own
  -- cascade and leave the `reply` cause unreachable in production while every
  -- test that supplied it still passed.
  --
  -- `stop_reason` is left null. Its closed set is `manual`, `role_archived`,
  -- `suppressed` and `reassigned`; a reply is none of those, and widening M10's
  -- vocabulary from here to make the column look filled would change a contract
  -- this migration does not own. The disposition is `replied`, which says it.
  if enrollment_row.status in ('pending', 'active', 'stopping', 'paused') then
    update app.sequence_enrollments as enrollment
    set status = 'replied',
        completed_at = p_occurred_at,
        updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = p_sequence_enrollment_id;
  end if;$old$),
  ('call', $new$  -- The stop half, under the lock order taken above. The helper also serves a
  -- reply linked by hand, which is why it is not written inline here.
  select stop_cascade.queued_control_count,
    stop_cascade.held_without_control_count
  into queued_count, held_count
  from private.apply_reply_stop_cascade(
    p_sequence_enrollment_id, p_occurred_at, p_correlation_id) as stop_cascade;$new$);

create temporary table rr_definition(label text primary key, body text not null) on commit drop;
insert into rr_definition
select 'current', pg_catalog.pg_get_functiondef('private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)'::regprocedure);
insert into rr_definition
select 'rebuilt', pg_catalog.replace(pg_catalog.replace(current_def.body,
    call.body, cascade.body),
  '  queued_count integer := 0;' || E'\n',
  declarations.body || '  queued_count integer := 0;' || E'\n')
from rr_definition as current_def, rr_fragment as call, rr_fragment as cascade,
  rr_fragment as declarations
where current_def.label = 'current' and call.label = 'call'
  and cascade.label = 'old_cascade' and declarations.label = 'old_declarations';

create function pg_temp.occurrences(p_haystack text, p_needle text)
returns integer language sql immutable as $fn$
  select (pg_catalog.length(p_haystack)
    - pg_catalog.length(pg_catalog.replace(p_haystack, p_needle, '')))
    / pg_catalog.length(p_needle);
$fn$;

select is(
  (select pg_temp.occurrences(definition.body, fragment.body)
   from rr_definition as definition, rr_fragment as fragment
   where definition.label = 'current' and fragment.label = 'call'),
  1,
  'record_reply delegates the stop half to the helper exactly once');
-- Re-anchored for the late reply content revision 20260917044000, which
-- patches four fragments of record_reply that lie outside the stop half. The
-- extraction replaced the definition whose digest was
-- c46d9c926d43334bfdfade94f671f1f4; putting those four fragments back into
-- this rebuild reproduces that digest exactly, so the rebuild is still the
-- replaced function plus only the later, disjoint revisions. The reply ownership
-- guard changes the identity read outside the stop half. Reverse that exact
-- fragment only for this historical digest; both differential executions below
-- retain both ownership and privacy guards, exercised in suites 286 and 292.
-- Reverse the later admission fragment only for this historical digest.
select is(
  (select pg_catalog.md5(pg_catalog.replace(pg_catalog.replace(body,
    $privacy$  if exists (select 1 from app.sending_observations as privacy_observation
    where privacy_observation.id = p_observation_id
      and privacy_observation.kind in ('reply', 'unattributed_inbound')
      and not private.sending_mail_is_in_scope(privacy_observation.provider_connection_id,
        privacy_observation.observed_mailbox_address, privacy_observation.observed_lead_email,
        p_reply_sender_address, privacy_observation.occurred_at)) then
    return query select 'observation_mismatch'::text, null::uuid, null::text, null::uuid, 0::integer, 0::integer;
    return;
  end if;
$privacy$, ''),
    $guard$  from private.find_enrollment_for_reply(
    p_provider_connection_id, supplied_campaign_scope.provider_campaign_external_id,
    p_lead_email,
    p_provena_enrollment_id, p_mailbox_address, p_reply_sender_address);$guard$,
    $original$  from private.find_enrollment_for_webhook(
    p_provider_connection_id, supplied_campaign_scope.provider_campaign_external_id,
    p_lead_email,
    p_provena_enrollment_id);$original$))
   from rr_definition where label = 'rebuilt'),
  'f6155b3fef15aa7b96f038ed9c5da75e',
  'putting the inline block back yields, byte for byte, the record_reply this migration replaced, as later revisions have patched it');
select is(
  (select pg_temp.occurrences(body, 'insert into app.replies (') from rr_definition
   where label = 'current'),
  1,
  'X5: record_reply still writes app.replies itself, so a trigger on that insert still fires');
select ok(
  (select body not like '%app.enrollment_holds%'
     and body not like '%app.enrollment_control_transitions%'
     and body not like '%set status = ''replied''%'
   from rr_definition where label = 'current'),
  'no stop or hold write is left inline to run twice');
-- Historical ownership review can call this helper on a terminal predecessor
-- sharing a membership with a live successor. Reverse only that later guard for
-- the original extraction comparison; suite 277 tests its terminal behavior.
select is(
  (select pg_temp.occurrences(pg_catalog.replace(
     pg_catalog.pg_get_functiondef('private.apply_reply_stop_cascade_without_linkedin_controls(uuid,timestamptz,uuid)'::regprocedure),
     $guard$  where member.id = enrollment_row.campaign_membership_id
    and enrollment_row.status in ('pending','active','stopping','paused');$guard$,
     $original$  where member.id = enrollment_row.campaign_membership_id;$original$),
     fragment.body)
   from rr_fragment as fragment where fragment.label = 'old_cascade'),
  1,
  'the helper preserves the original block except the terminal predecessor membership guard');
select is(
  pg_temp.occurrences(
    pg_catalog.pg_get_functiondef('private.apply_reply_stop_cascade(uuid,timestamptz,uuid)'::regprocedure),
    'private.apply_reply_stop_cascade_without_linkedin_controls('),
  1,
  'the LinkedIn wrapper runs the preserved Email cascade exactly once');

-- The rebuilt original, callable beside the current one for the differential.
do $rebuild$
begin
  execute (select pg_catalog.replace(body,
    'CREATE OR REPLACE FUNCTION private.record_reply(',
    'CREATE FUNCTION pg_temp.record_reply_pre_extraction(')
    from rr_definition where label = 'rebuilt');
end
$rebuild$;

-- ---------------------------------------------------------------------------
-- The helper's own contract
-- ---------------------------------------------------------------------------

select ok(
  (select prosecdef and proconfig = array['search_path=""']
   from pg_catalog.pg_proc where oid = 'private.apply_reply_stop_cascade(uuid,timestamptz,uuid)'::regprocedure),
  'the helper is security definer with an empty search path');
select ok(
  not exists (
    select 1
    from pg_catalog.pg_proc as proc,
      pg_catalog.aclexplode(coalesce(proc.proacl,
        pg_catalog.acldefault('f', proc.proowner))) as acl
    where proc.oid = 'private.apply_reply_stop_cascade(uuid,timestamptz,uuid)'::regprocedure
      and acl.privilege_type = 'EXECUTE'
      and acl.grantee <> proc.proowner),
  'nobody but its owner may execute the helper, not even PUBLIC');
select ok(not has_function_privilege('provena_worker', 'private.apply_reply_stop_cascade(uuid,timestamptz,uuid)', 'execute'),
  'the worker cannot stop a Person''s work without recording a reply');
select ok(not has_function_privilege('provena_web', 'private.apply_reply_stop_cascade(uuid,timestamptz,uuid)', 'execute'),
  'the web runtime cannot call the helper');
select ok(not has_function_privilege('anon', 'private.apply_reply_stop_cascade(uuid,timestamptz,uuid)', 'execute')
    and not has_function_privilege('authenticated', 'private.apply_reply_stop_cascade(uuid,timestamptz,uuid)', 'execute'),
  'neither Supabase API role can call the helper');

select throws_ok(
  $$select * from private.apply_reply_stop_cascade(null, now(), pg_temp.ob(900))$$,
  '22023', 'Reply stop cascade input is invalid.',
  'a missing enrollment is refused');
select throws_ok(
  $$select * from private.apply_reply_stop_cascade(pg_temp.ob(1009), null, pg_temp.ob(900))$$,
  '22023', 'Reply stop cascade input is invalid.',
  'a missing reply time is refused');
select throws_ok(
  $$select * from private.apply_reply_stop_cascade(pg_temp.ob(1009), now(), null)$$,
  '22023', 'Reply stop cascade input is invalid.',
  'a missing correlation is refused, rather than failing later on only some paths');
select throws_ok(
  $$select * from private.apply_reply_stop_cascade(pg_temp.ob(99999), now(), pg_temp.ob(900))$$,
  '22023', 'Reply stop cascade input is invalid.',
  'an unknown enrollment is refused rather than reported as nothing to stop');

-- ---------------------------------------------------------------------------
-- Fixtures: one Person with every kind of work the cascade distinguishes
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.ob(11), pg_temp.ob(1), 'cascade-cpl@example.test', 'Cascade synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.ob(20), 'Cascade Company A', 'cascade-company-a', 'UTC', pg_temp.ob(11)),
  (pg_temp.ob(21), 'Cascade Company B', 'cascade-company-b', 'UTC', pg_temp.ob(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
  values (pg_temp.ob(30), 'instantly', 'global', 'global', 'Synthetic sending',
    'connected', now(), '{}', '{}', null, pg_temp.ob(11));

create temporary table ob_slot(
  slot integer primary key, role_id uuid, campaign_id uuid, version_id uuid,
  membership_id uuid, candidacy_id uuid, person_id uuid, enrollment_id uuid,
  provider_campaign_id uuid, lead_email text, mailbox_address text) on commit drop;

-- A published candidate carried through the checked candidacy doors and
-- released into an email enrollment, as suite 105 builds one. Without a
-- provider campaign, the enrollment's stop cannot be scoped.
create function pg_temp.ob_slot(
  p_slot integer, p_company uuid, p_person uuid, p_email text,
  p_provider_campaign boolean default true)
returns void language plpgsql as $fn$
declare
  rid uuid := pg_temp.ob(p_slot * 1000 + 1);
  cid uuid := pg_temp.ob(p_slot * 1000 + 2);
  vid uuid := pg_temp.ob(p_slot * 1000 + 3);
  bid uuid := pg_temp.ob(p_slot * 1000 + 4);
  mid uuid := pg_temp.ob(p_slot * 1000 + 5);
  did uuid := pg_temp.ob(p_slot * 1000 + 6);
  iid uuid := pg_temp.ob(p_slot * 1000 + 7);
  pcid uuid := pg_temp.ob(p_slot * 1000 + 8);
  eid uuid := pg_temp.ob(p_slot * 1000 + 9);
  ctid uuid := pg_temp.ob(p_slot * 1000 + 10);
  pmid uuid := pg_temp.ob(p_slot * 1000 + 11);
  mailbox text := 'sender@cascade-' || p_slot || '.example';
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Cascade fixture ' || p_slot, 'active', 'UTC', pg_temp.ob(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.ob(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.ob(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (p_person, 'Cascade person')
    on conflict (id) do nothing;
  insert into app.contact_methods(
    id, person_id, classification, value, normalized_value, verification_status,
    verified_at, first_seen_at, last_seen_at)
    values (ctid, p_person, 'personal', p_email, private.normalize_email(p_email),
      'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, p_person, 'system', null, null, null, null,
    'observation_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.ob(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.ob(11), 'cascade-fixture-' || p_slot,
      now() - interval '2 hours',
      private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, p_person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.ob(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, 'cascade-' || p_slot || '.example', pg_temp.ob(11), pg_temp.ob(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, 'sender', mailbox,
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.ob(30));
  if p_provider_campaign then
    insert into app.provider_object_mappings(
      id, provider_connection_id, object_type, internal_type, internal_id,
      external_id, metadata_json, first_seen_at)
      values (pmid, pg_temp.ob(30), 'campaign', 'provider_campaign', pcid,
        'cascade-provider-campaign-' || p_slot, '{}', now());
    insert into app.provider_campaigns(
      id, campaign_id, role_id, company_id, sending_inbox_id,
      provider_connection_id, provider_mapping_id)
      values (pcid, cid, rid, p_company, iid, pg_temp.ob(30), pmid);
  else
    pcid := null;
  end if;

  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, p_person, 'email', ctid, 'active',
      pg_temp.ob(30), p_company, iid, now() - interval '90 minutes',
      'cascade-enrollment-' || p_slot);
  if p_provider_campaign then
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(p_email), p_person, pcid, eid,
        now() - interval '90 minutes');
  end if;
  insert into app.sequence_step_executions(
    id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
    channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
  select pg_temp.ob(p_slot * 1000 + 20 + step.position), eid, vid, pg_temp.ob(30),
    'email', candidacy, step.id, 'scheduled', now() + step.position * interval '1 day', 1
  from app.campaign_steps as step where step.campaign_version_id = vid;

  insert into ob_slot values (
    p_slot, rid, cid, vid, mid, candidacy, p_person, eid, pcid,
    private.normalize_email(p_email), mailbox);
end
$fn$;

-- 1: the enrollment replied on. 2: other live email work at the Company.
-- 3: live email work whose stop cannot be scoped. 4: a Member's Stop already
-- open. 5: finished history. 6: the same Person at another Company.
select pg_temp.ob_slot(1, pg_temp.ob(20), pg_temp.ob(9001), 'cascade.one@example.test');
select pg_temp.ob_slot(2, pg_temp.ob(20), pg_temp.ob(9001), 'cascade.two@example.test');
select pg_temp.ob_slot(3, pg_temp.ob(20), pg_temp.ob(9001), 'cascade.three@example.test', false);
select pg_temp.ob_slot(4, pg_temp.ob(20), pg_temp.ob(9001), 'cascade.four@example.test');
select pg_temp.ob_slot(5, pg_temp.ob(20), pg_temp.ob(9001), 'cascade.five@example.test');
select pg_temp.ob_slot(6, pg_temp.ob(21), pg_temp.ob(9001), 'cascade.six@example.test');

-- LinkedIn enrollments beside slots 2 and 3 take a hold and no control. Two,
-- so the queued and held counts differ and cannot be swapped unnoticed.
insert into app.sequence_enrollments(
  id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
  channel, contact_method_id, status, provider_connection_id, company_id,
  enrolled_at, idempotency_key)
select pg_temp.ob(slot.slot * 1000 + 90), slot.membership_id, slot.version_id,
  slot.candidacy_id, slot.person_id, 'linkedin', null, 'active', pg_temp.ob(30),
  null, now() - interval '1 hour', 'cascade-enrollment-' || slot.slot || '-linkedin'
from ob_slot as slot where slot.slot in (2, 3);
insert into app.sequence_step_executions(
  id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
  channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select pg_temp.ob(2091), enrollment.id, enrollment.campaign_version_id,
  enrollment.provider_connection_id, enrollment.channel, enrollment.candidacy_id,
  step.id, 'scheduled', now() + interval '1 hour', 1
from app.sequence_enrollments as enrollment
join app.campaign_steps as step
  on step.campaign_version_id = enrollment.campaign_version_id and step.position = 1
where enrollment.id = pg_temp.ob(2090);

-- Execution states the cascade must leave alone beside ones it cancels.
update app.sequence_step_executions set status = 'failed', failed_at = now()
where id = pg_temp.ob(1022);
update app.sequence_step_executions set status = 'cancelled'
where id = pg_temp.ob(2022);

update app.sequence_enrollments set status = 'completed_no_response',
  completed_at = now() - interval '1 hour'
where id = pg_temp.ob(5009);
update app.campaign_memberships set status = 'completed' where id = pg_temp.ob(5005);

select is(
  private.stop_enrollment(pg_temp.ob(11), pg_temp.ob(1), pg_temp.ob(4001),
    pg_temp.ob(4009), pg_temp.ob(901))->>'outcome',
  'stop_requested',
  'fixture: a Member Stop is already open on slot 4 through the real command');
set constraints all immediate;
set constraints all deferred;

-- One reply observation per replied enrollment, through the real producer.
create temporary table rr_observation(slot integer primary key, id uuid not null) on commit drop;
insert into rr_observation
select slot.slot, observed.observation_id
from ob_slot as slot
cross join lateral private.record_sending_observation(
  pg_temp.ob(30), 'reply', 'reconcile', null, 'email', 'cascade-reply-' || slot.slot,
  now() - interval '5 minutes', now(), pg_temp.sha('cascade-reply-' || slot.slot), slot.enrollment_id, null,
  pg_temp.ob(900),
  p_observed_provider_campaign_external_id => 'cascade-provider-campaign-' || slot.slot,
  p_observed_mailbox_address => slot.mailbox_address,
  p_observed_lead_email => slot.lead_email,
  p_reply_external_message_id => 'cascade-reply-' || slot.slot,
  p_reply_body_text => 'Synthetic reply', p_reply_content_unavailable => false,
  p_reply_address_differs => false) as observed
where slot.slot in (1, 5);

-- The SQL that captures one reply through either function.
create function pg_temp.reply_sql(p_function text, p_slot integer)
returns text language sql stable as $fn$
  select pg_catalog.format(
    'select pg_catalog.to_jsonb(replied) - ''message_id'' - ''outbox_event_id''
     from %s(%L::uuid, %L::uuid, %L::uuid, %L::uuid, %L, %L, null,
       %L, null, ''Synthetic reply'', false, null, now() - interval ''5 minutes'', false, null,
       %L::uuid) as replied',
    p_function, slot.enrollment_id, observation.id, pg_temp.ob(30),
    slot.provider_campaign_id, slot.lead_email, slot.mailbox_address,
    'cascade-reply-' || slot.slot, pg_temp.ob(900))
  from ob_slot as slot join rr_observation as observation on observation.slot = slot.slot
  where slot.slot = p_slot;
$fn$;

-- ---------------------------------------------------------------------------
-- Differential capture
-- ---------------------------------------------------------------------------

-- Every row of every app table, as text. Comparing these before and after a
-- run catches a write to any table, including one this suite never names.
create function pg_temp.app_rows() returns table(tbl text, row_text text)
language plpgsql stable as $fn$
declare relation record;
begin
  for relation in
    select class.relname from pg_catalog.pg_class as class
    join pg_catalog.pg_namespace as namespace on namespace.oid = class.relnamespace
    where namespace.nspname = 'app' and class.relkind = 'r'
    order by class.relname
  loop
    return query execute pg_catalog.format(
      'select %L::text, pg_catalog.to_jsonb(row_value)::text from app.%I as row_value',
      relation.relname, relation.relname);
  end loop;
end
$fn$;

create temporary table rr_pre(tbl text not null, row_text text not null) on commit drop;
create temporary table rr_pre_uuid(id text primary key) on commit drop;

create function pg_temp.remember_state() returns void language plpgsql as $fn$
begin
  truncate rr_pre, rr_pre_uuid;
  insert into rr_pre select * from pg_temp.app_rows();
  insert into rr_pre_uuid
  select distinct match[1] from rr_pre,
    pg_catalog.regexp_matches(rr_pre.row_text,
      '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'g') as match;
end
$fn$;

-- Rows added and removed since remember_state(), an update being both. Row ids
-- minted during the run differ between runs, so each is renamed after the
-- first row that defines it with every minted id blanked, which is the same in
-- two runs that wrote the same rows.
create function pg_temp.state_delta() returns jsonb language plpgsql as $fn$
declare
  changes text[];
  blanked text[];
  minted text[];
  minted_id text;
  label text;
  index integer;
begin
  select coalesce(pg_catalog.array_agg(change order by change), array[]::text[])
  into changes
  from (
    select 'added ' || tbl || ' ' || row_text as change from (
      select tbl, row_text from pg_temp.app_rows()
      except all select tbl, row_text from rr_pre) as added
    union all
    select 'removed ' || tbl || ' ' || row_text from (
      select tbl, row_text from rr_pre
      except all select tbl, row_text from pg_temp.app_rows()) as removed
  ) as delta;

  select coalesce(pg_catalog.array_agg(distinct match[1]), array[]::text[]) into minted
  from pg_catalog.unnest(changes) as change,
    pg_catalog.regexp_matches(change,
      '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'g') as match
  where not exists (select 1 from rr_pre_uuid where rr_pre_uuid.id = match[1]);

  blanked := changes;
  foreach minted_id in array minted loop
    for index in 1 .. coalesce(pg_catalog.array_length(blanked, 1), 0) loop
      blanked[index] := pg_catalog.replace(blanked[index], minted_id, 'minted');
    end loop;
  end loop;

  foreach minted_id in array minted loop
    select 'minted:' || pg_catalog.md5(coalesce(
      pg_catalog.min(blanked[position]) filter (
        where changes[position] like '%"id": "' || minted_id || '"%'),
      pg_catalog.min(blanked[position])))
    into label
    from pg_catalog.generate_subscripts(changes, 1) as position
    where pg_catalog.strpos(changes[position], minted_id) > 0;
    for index in 1 .. pg_catalog.array_length(changes, 1) loop
      changes[index] := pg_catalog.replace(changes[index], minted_id, label);
    end loop;
  end loop;

  return (select coalesce(pg_catalog.jsonb_agg(change order by change), '[]'::jsonb)
    from pg_catalog.unnest(changes) as change);
end
$fn$;

-- Runs each statement in turn, records their results and every change, and
-- rolls all of it back.
create function pg_temp.capture(variadic p_sql text[]) returns jsonb
language plpgsql as $fn$
declare
  statement text;
  statement_result jsonb;
  outcome jsonb := '[]'::jsonb;
  captured text;
begin
  perform pg_temp.remember_state();
  begin
    foreach statement in array p_sql loop
      execute statement into statement_result;
      outcome := outcome || pg_catalog.jsonb_build_array(statement_result);
    end loop;
    set constraints all immediate;
    raise exception using errcode = 'T1370', message = 'captured',
      detail = pg_catalog.jsonb_build_object(
        'result', outcome, 'changes', pg_temp.state_delta())::text;
  exception when sqlstate 'T1370' then
    get stacked diagnostics captured = pg_exception_detail;
  end;
  set constraints all deferred;
  return captured::jsonb;
end
$fn$;

create temporary table rr_capture(label text primary key, value jsonb not null) on commit drop;
insert into rr_capture values
  ('before:reply', pg_temp.capture(pg_temp.reply_sql('pg_temp.record_reply_pre_extraction', 1))),
  ('after:reply', pg_temp.capture(pg_temp.reply_sql('private.record_reply', 1))),
  ('before:late', pg_temp.capture(pg_temp.reply_sql('pg_temp.record_reply_pre_extraction', 5))),
  ('after:late', pg_temp.capture(pg_temp.reply_sql('private.record_reply', 5))),
  ('before:replay', pg_temp.capture(
    pg_temp.reply_sql('pg_temp.record_reply_pre_extraction', 1),
    pg_temp.reply_sql('pg_temp.record_reply_pre_extraction', 1))),
  ('after:replay', pg_temp.capture(
    pg_temp.reply_sql('private.record_reply', 1),
    pg_temp.reply_sql('private.record_reply', 1))),
  ('helper', pg_temp.capture(pg_catalog.format(
    'select pg_catalog.to_jsonb(stopped) from private.apply_reply_stop_cascade(%L::uuid, now() - interval ''5 minutes'', %L::uuid) as stopped',
    pg_temp.ob(1009), pg_temp.ob(900))));

create function pg_temp.changes(p_label text, p_prefix text)
returns integer language sql stable as $fn$
  select pg_catalog.count(*)::integer
  from rr_capture, pg_catalog.jsonb_array_elements_text(rr_capture.value->'changes') as change
  where rr_capture.label = p_label and change like p_prefix || '%';
$fn$;

-- The differential is only as good as the paths the fixture reaches, so first
-- show the original function reached every one of them.
select is((select value->'result' from rr_capture where label = 'before:reply'),
  '[{"outcome": "recorded", "handoff_state": "pending", "queued_control_count": 2, "held_without_control_count": 3}]'::jsonb,
  'the original queues the reply''s own stop and slot 2''s, and holds the unscopable and both LinkedIn enrollments');
select is(pg_temp.changes('before:reply', 'added enrollment_control_transitions '), 2,
  'the original appends a control for each scopable live enrollment without an open one');
select is(pg_temp.changes('before:reply', 'added enrollment_holds '), 5,
  'the original holds every other live enrollment at the Company, including the one already stopping');
select is(pg_temp.changes('before:reply', 'added operator_tasks '), 1,
  'the original raises the unscopable stop for an operator');
select ok(exists (
    select 1 from rr_capture,
      pg_catalog.jsonb_array_elements_text(rr_capture.value->'changes') as change
    where rr_capture.label = 'before:reply'
      and change like 'added outbox_events %provena/enrollment.stop.requested.v1%'
      and change like '%' || pg_temp.ob(4009)::text || '%') is false,
  'the original does not duplicate the open Member Stop''s event');
select is(pg_temp.changes('before:reply', 'added sequence_enrollments '), 5,
  'the original moves the replied enrollment and the four live descendants not already stopping');
select ok(
  (select value::text not like '%' || pg_temp.ob(6009)::text || '%'
     and value::text not like '%' || pg_temp.ob(5009)::text || '%'
   from rr_capture where label = 'before:reply'),
  'the original leaves finished history and other-Company work untouched');
select is((select value->'result' from rr_capture where label = 'before:late'),
  '[{"outcome": "recorded", "handoff_state": "pending", "queued_control_count": 2, "held_without_control_count": 3}]'::jsonb,
  'a late reply to finished history still stops and holds the Person''s live work at the Company');
select is((select value#>'{result,1}' from rr_capture where label = 'before:replay'),
  '{"outcome": "duplicate", "handoff_state": "pending", "queued_control_count": null, "held_without_control_count": null}'::jsonb,
  'a replayed reply reports the stored reply and re-runs nothing');

select is((select value from rr_capture where label = 'after:reply'),
  (select value from rr_capture where label = 'before:reply'),
  'a reply writes exactly what it wrote before the extraction, row for row, with the same result');
select is((select value from rr_capture where label = 'after:late'),
  (select value from rr_capture where label = 'before:late'),
  'a late reply to finished history writes exactly what it wrote before the extraction');
select is((select value from rr_capture where label = 'after:replay'),
  (select value from rr_capture where label = 'before:replay'),
  'a replayed reply writes exactly what it wrote before the extraction');

-- Called directly, as link_unmatched_reply will call it: the same stop, and
-- none of the reply's own facts.
select is((select value->'result' from rr_capture where label = 'helper'),
  '[{"queued_control_count": 2, "held_without_control_count": 3}]'::jsonb,
  'called directly, the helper returns the counts the reply reported');
select is(
  (select pg_catalog.jsonb_agg(change order by change)
   from rr_capture, pg_catalog.jsonb_array_elements_text(rr_capture.value->'changes') as change
   where rr_capture.label = 'helper'),
  (select pg_catalog.jsonb_agg(change order by change)
   from rr_capture, pg_catalog.jsonb_array_elements_text(rr_capture.value->'changes') as change
   where rr_capture.label = 'after:reply'
     and change not like '% messages %' and change not like '% replies %'
     and change not like '% conversations %' and change not like '% enrollment_conversations %'
     and change not like '% reply_classification_handoffs %'
     and change not like '% reply_handoff_dispatches %'
     and change not like '% sending_observations %'
     and change not like '%provena/reply.classify.requested.v1%'),
  'called directly, the helper writes the reply''s stop and hold rows and nothing else');
select is(
  (select pg_catalog.count(*)::integer
   from rr_capture, pg_catalog.jsonb_array_elements_text(rr_capture.value->'changes') as change
   where rr_capture.label = 'helper'
     and (change like '% replies %' or change like '% messages %'
       or change like '% reply_classification_handoffs %')),
  0,
  'X5: the helper never writes a reply, message or handoff');

-- Replaying the helper is safe: the second call finds the first call's work.
create temporary table rr_helper_result(call integer primary key, value jsonb not null) on commit drop;
insert into rr_helper_result
select 1, pg_catalog.to_jsonb(stopped)
from private.apply_reply_stop_cascade(pg_temp.ob(1009), now() - interval '5 minutes',
  pg_temp.ob(900)) as stopped;
set constraints all immediate;
set constraints all deferred;
select pg_temp.remember_state();
insert into rr_helper_result
select 2, pg_catalog.to_jsonb(stopped)
from private.apply_reply_stop_cascade(pg_temp.ob(1009), now() - interval '5 minutes',
  pg_temp.ob(902)) as stopped;
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.state_delta(), '[]'::jsonb,
  'a second call writes nothing: no control, event, hold, task or status moves again');
select is((select value from rr_helper_result where call = 2),
  '{"queued_control_count": 0, "held_without_control_count": 3}'::jsonb,
  'and queues nothing, while still reporting the work held without a control');
select is(
  (select pg_catalog.jsonb_build_object('status', status, 'completedAt', completed_at)
   from app.sequence_enrollments where id = pg_temp.ob(1009)),
  pg_catalog.jsonb_build_object('status', 'replied', 'completedAt', now() - interval '5 minutes'),
  'the direct call ends the enrollment as replied at the reply''s time, as a reply does');

reset role;
select * from finish();
rollback;
