-- TRI-08, migration 2: the closing decisions (Decline and Not interested), the
-- enum swaps, the privilege surface, the fold of the close reason and the
-- phase-two thread facts.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- Every reply is created by Sending's producers (`record_sending_observation`,
-- `record_reply`, `record_unattributed_inbound`), every closing fact by the
-- Triage command under test, every suppression by `apply_company_suppression`
-- and every control transition by Sending's cascades. Lock versions are read
-- from the conversation row a producer wrote or from the command result that
-- returned them, never typed as literals.
--
-- Written directly, each because nothing in this schema produces it yet:
-- - a Role Brain version and its items (the generation worker writes them from
--   a provider call; suite 33 builds them the same way), the approval pointer
--   included; editing the Brain afterwards goes through `edit_role_brain`;
-- - a Person, contact method, LinkedIn identifier, published membership and
--   enrollment (the sourcing and release lanes; copied from suites 49 and 135);
-- - an archived Role or Company (no archive command exists yet);
-- - a same-owner provisional duplicate conversation (a provider race; built as
--   suites 49 and 135 build it);
-- - an idempotency record's age (time passing, as suite 47 does).
--
-- One state is deliberately not asserted: `no_suppression_identifier`. A
-- matched thread exists only because `record_reply` matched a lead address the
-- Person owns as an email contact method, and `person_contact_identifiers`
-- never filters that method out, so no producer reaches an empty identifier
-- set on a matched thread.
--
-- One bound cannot be proven here: `providerStopPending` counts transitions
-- created at or after `handled_at`, and a pgTAP suite is one transaction, so
-- every row it writes shares `transaction_timestamp()`. The cause filter is
-- asserted; the time bound is not.
begin;
select plan(78);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('14000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Privilege surface
-- ---------------------------------------------------------------------------

create temporary table tri_fn(grantee text not null, signature text primary key) on commit drop;
insert into tri_fn values
  ('provena_web', 'private.decline_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)'),
  ('provena_web', 'private.close_triage_thread_not_interested(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)'),
  ('provena_web', 'private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)'),
  ('provena_web', 'private.request_message_draft(uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb,text,text)'),
  ('provena_web', 'private.link_unmatched_reply(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)'),
  ('provena_web', 'private.dismiss_unmatched_reply(uuid,uuid,uuid,bigint,uuid,uuid,text)'),
  ('provena_web', 'private.search_unmatched_link_candidates(uuid,uuid,uuid,text,integer)'),
  ('provena_web', 'private.load_role_submissions_awaiting_delivery(uuid,uuid,uuid)'),
  ('provena_web', 'private.load_triage_message_draft_state(uuid,uuid,uuid,text)'),
  ('provena_web', 'private.load_triage_thread(uuid,uuid,uuid)'),
  ('provena_web', 'private.load_triage_inbox(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer)'),
  ('provena_worker', 'private.claim_message_draft(uuid)'),
  ('provena_worker', 'private.complete_message_draft(uuid,uuid,uuid,text,jsonb,integer,integer,bigint)'),
  ('provena_worker', 'private.fail_message_draft(uuid,uuid,uuid,text,boolean)'),
  ('provena_worker', 'private.dead_letter_message_draft(uuid)'),
  ('operator', 'private.reopen_dismissed_unmatched_reply(uuid,uuid)'),
  ('nobody', 'private.lock_triage_suppression_scope(uuid)'),
  ('nobody', 'private.lock_triage_link_scope(uuid,uuid)'),
  ('nobody', 'private.close_triage_thread_internal(uuid,uuid,text,uuid,text,text)'),
  ('nobody', 'private.triage_decision_reason(jsonb,text,text[],integer)'),
  ('nobody', 'private.triage_profile_snapshot_text(uuid)'),
  ('nobody', 'private.triage_suppression_identifiers(uuid)'),
  ('nobody', 'private.fold_triage_thread_on_message_move()');

-- Constraints added to populated tables are added NOT VALID and validated as
-- a separate statement; none may be left unvalidated.
select is(
  (select pg_catalog.array_agg(constraint_row.conrelid::regclass::text || '.' || constraint_row.conname
     order by constraint_row.conrelid::regclass::text, constraint_row.conname)
   from pg_catalog.pg_constraint as constraint_row
   where constraint_row.convalidated
     and (constraint_row.conrelid, constraint_row.conname) in (
       ('app.job_runs'::regclass, 'job_runs_message_draft_shape_check'),
       ('app.conversations'::regclass, 'conversations_triage_absent_check'),
       ('app.conversations'::regclass, 'conversations_close_reason_check'),
       ('app.replies'::regclass, 'replies_triage_accepted_by_fkey'),
       ('app.replies'::regclass, 'replies_triage_acceptance_check'),
       ('app.replies'::regclass, 'replies_linked_from_address_check'))),
  array['app.conversations.conversations_close_reason_check', 'app.conversations.conversations_triage_absent_check',
    'app.job_runs.job_runs_message_draft_shape_check', 'app.replies.replies_linked_from_address_check',
    'app.replies.replies_triage_acceptance_check', 'app.replies.replies_triage_accepted_by_fkey'],
  'every constraint migration 2 adds to a populated table is validated');

select ok(exists(select 1 from app.schema_revisions
    where revision = '20260917050000' and minimum_runtime_revision = '20260917042941'),
  'migration 2 keeps the previous runtime floor: only the web reads the widened thread document, and its own minimum carries the raise');

select is(
  (select pg_catalog.count(*)::integer from tri_fn
   join pg_catalog.pg_proc as function_row
     on function_row.oid = pg_catalog.to_regprocedure(tri_fn.signature)
   where function_row.proowner = 'provena_migrator'::regrole
     and function_row.prosecdef
     and function_row.proconfig = array['search_path=""']::text[]),
  23,
  'all twenty-three migration 2 functions exist, migrator-owned, security definer, with an empty search path');

select is(
  (select pg_catalog.count(*)::integer from tri_fn
   where grantee = 'provena_web'
     and pg_catalog.has_function_privilege('provena_web', signature, 'EXECUTE')),
  11,
  'the web runtime executes its six commands, three new reads and the two replaced reads');

select is(
  (select pg_catalog.count(*)::integer from tri_fn
   where grantee = 'provena_worker'
     and pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE')),
  4,
  'the worker runtime executes the four drafting functions');

select ok(not exists(
    select 1 from tri_fn
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'authenticator', 'supabase_auth_admin', 'provena_web', 'provena_worker',
      'provena_backup']) as caller(name)
    where caller.name <> tri_fn.grantee
      and pg_catalog.has_function_privilege(caller.name, tri_fn.signature, 'EXECUTE')),
  'no caller reaches another lane''s function, and helpers and the operator''s dismissal reopen are callable by no runtime');

select ok(not exists(
    select 1
    from pg_catalog.unnest(array['app.submissions', 'app.submission_transcript_messages',
      'app.message_drafts', 'app.message_draft_sources', 'app.message_draft_jobs',
      'app.feedback_events', 'app.conversations', 'app.replies', 'app.messages',
      'app.triage_edge_cases', 'app.company_suppressions', 'app.operator_tasks']) as target(name)
    cross join pg_catalog.unnest(array['provena_web', 'provena_worker']) as caller(name)
    where pg_catalog.has_table_privilege(caller.name, target.name,
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
  'neither runtime holds any table privilege on the twelve tables migration 2 writes');

select ok(
  (select pg_catalog.bool_and(
       pg_catalog.has_table_privilege('provena_backup', name, 'SELECT')
       and not pg_catalog.has_table_privilege('provena_backup', name, 'INSERT,UPDATE,DELETE,TRUNCATE'))
   from pg_catalog.unnest(array['app.submission_transcript_messages', 'app.message_draft_jobs']) as target(name)),
  'the backup role reads the two new tables and writes neither');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_class as table_row
   where table_row.oid in ('app.submission_transcript_messages'::regclass, 'app.message_draft_jobs'::regclass)
     and table_row.relrowsecurity
     and exists(select 1 from pg_catalog.pg_policy as policy
       where policy.polrelid = table_row.oid and policy.polcmd = 'r'
         and policy.polroles = array['provena_backup'::regrole]::oid[])),
  2,
  'both new tables have row security enabled and only a backup read policy');

-- ---------------------------------------------------------------------------
-- Enum swaps
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
   from pg_catalog.pg_enum as label where label.enumtypid = 'app.submission_status'::regtype),
  array['draft', 'posting', 'pending', 'approved', 'passed', 'bypassed', 'post_failed', 'awaiting_delivery',
    'withdrawn'],
  'submission_status keeps its seven labels in order and appends awaiting_delivery, then SLK-03''s withdrawn');

select is(
  (select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
   from pg_catalog.pg_enum as label where label.enumtypid = 'app.feedback_kind'::regtype),
  array['cpl_rejection', 'client_pass', 'strategy_edit', 'reply_label_correction', 'manual_note',
    'triage_decline', 'candidate_not_interested', 'copy_redraft', 'draft_regenerate', 'cpl_approval'],
  'feedback_kind keeps its eight labels in order and appends draft_regenerate, then PRO-346''s cpl_approval');

select ok(
  (select pg_catalog.bool_and(
       pg_catalog.has_type_privilege(role_name, type_name, 'USAGE'))
   from pg_catalog.unnest(array['provena_web', 'provena_worker', 'provena_backup']) as grantee(role_name)
   cross join pg_catalog.unnest(array['app.submission_status', 'app.feedback_kind']) as swapped(type_name))
  and not exists(
    select 1 from pg_catalog.pg_type as type_row
    cross join lateral pg_catalog.aclexplode(type_row.typacl) as grant_row
    where type_row.oid in ('app.submission_status'::regtype, 'app.feedback_kind'::regtype)
      and grant_row.grantee = 0),
  'both swapped types grant usage to the three runtime roles and nothing to PUBLIC');

select is(
  (select pg_catalog.array_agg(conname::text order by conname::text)
   from pg_catalog.pg_constraint as constraint_row
   where constraint_row.conrelid = 'app.feedback_events'::regclass
     and constraint_row.contype = 'c'
     and exists(select 1 from pg_catalog.pg_attribute as attribute
       where attribute.attrelid = constraint_row.conrelid and attribute.attname = 'kind'
         and attribute.attnum = any(constraint_row.conkey))),
  array['feedback_events_candidate_reason_source_check', 'feedback_events_copy_redraft_pointer_check',
    'feedback_events_cpl_approval_shape_check', 'feedback_events_cpl_rejection_v2_shape_check',
    'feedback_events_draft_regenerate_pointer_check', 'feedback_events_reason_check',
    'feedback_events_triage_decline_member_check'],
  'every kind-dependent check on feedback_events was restored, plus the two new ones, PRO-346''s approval shape check and PRO-518''s rejection shape check');

-- The Strategy and Sourcing removal dropped the strategy_edit schema check and
-- both strategy_edit partial unique indexes, so the swap captures three
-- dependents and restores exactly those three.
select is(
  (select pg_catalog.count(*)
   from pg_catalog.pg_index as index_row
   join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
   where index_row.indrelid = 'app.feedback_events'::regclass
     and pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%kind%'),
  0::bigint,
  'no kind-dependent partial index on feedback_events survives the removal to rebuild');

select ok(
  pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
      where conname = 'feedback_events_reason_check'
        and conrelid = 'app.feedback_events'::regclass))
    ~ 'triage_decline' and
  pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
      where conname = 'feedback_events_reason_check'
        and conrelid = 'app.feedback_events'::regclass))
    ~ 'draft_regenerate',
  'the rewritten reason check requires a reason for Decline, Not interested and a regeneration');

select ok(
  not exists(select 1 from pg_catalog.pg_type where typname in ('submission_status__new', 'feedback_kind__new')),
  'no temporary swap type is left behind');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'decisions-cpl-one@example.test', 'Decisions synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'decisions-cpl-two@example.test', 'Decisions second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'decisions-cpl-revoked@example.test', 'Decisions revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Decisions Company A', 'triage-decisions-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'Decisions Company B', 'triage-decisions-company-b', 'UTC', pg_temp.tid(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(30), 'instantly', 'global', 'global', 'Synthetic sending',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));

create temporary table ts(
  slot integer primary key, company_id uuid, role_id uuid, campaign_id uuid, version_id uuid,
  membership_id uuid, candidacy_id uuid, person_id uuid, enrollment_id uuid,
  inbox_id uuid, provider_campaign_id uuid, lead_email text, mailbox_address text)
  on commit drop;
grant select on ts to provena_web, provena_worker;
create temporary table tm(label text primary key, message_id uuid not null) on commit drop;
grant select, insert on tm to provena_web, provena_worker;
create temporary table tk(label text primary key, id uuid, n bigint) on commit drop;
grant select, insert, update on tk to provena_web, provena_worker;
create temporary table tr(label text primary key, doc jsonb) on commit drop;
grant select, insert on tr to provena_web, provena_worker;
create temporary table tsnap(label text primary key, digest text) on commit drop;

create function pg_temp.m(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select message_id from tm where label = p_label); end $fn$;
create function pg_temp.k(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select id from tk where label = p_label); end $fn$;
create function pg_temp.kn(p_label text) returns bigint language plpgsql stable as $fn$
begin return (select n from tk where label = p_label); end $fn$;
create function pg_temp.d(p_label text) returns jsonb language plpgsql stable as $fn$
begin return (select doc from tr where label = p_label); end $fn$;
create function pg_temp.dv(p_label text, p_key text) returns text language plpgsql stable as $fn$
begin return (select doc ->> p_key from tr where label = p_label); end $fn$;
create function pg_temp.keep(p_label text, p_id uuid, p_n bigint) returns void
language plpgsql as $fn$
begin
  insert into tk(label, id, n) values (p_label, p_id, p_n)
  on conflict (label) do update set id = excluded.id, n = excluded.n;
end $fn$;
create function pg_temp.conv(p_message uuid) returns uuid language plpgsql stable as $fn$
begin return (select conversation_id from app.messages where id = p_message); end $fn$;
create function pg_temp.keep_thread(p_label text, p_conversation uuid) returns void
language plpgsql as $fn$
begin
  perform pg_temp.keep(p_label, conversation.id, conversation.triage_lock_version)
  from app.conversations as conversation where conversation.id = p_conversation;
end $fn$;
create function pg_temp.s(p_slot integer, p_column text) returns uuid language plpgsql stable as $fn$
declare found_value uuid;
begin
  execute pg_catalog.format('select %I from ts where slot = $1', p_column) into found_value using p_slot;
  return found_value;
end $fn$;
-- Everything Decline may never move.
create function pg_temp.safety_digest() returns text language plpgsql stable as $fn$
begin
  return md5(concat_ws('|',
    (select string_agg(t::text, ',' order by t.id) from app.company_suppressions as t),
    (select string_agg(t::text, ',' order by t.id) from app.enrollment_control_transitions as t),
    (select string_agg(t::text, ',' order by t.id) from app.enrollment_holds as t),
    (select string_agg(t::text, ',' order by t.id) from app.candidate_state_events as t),
    (select string_agg(t::text, ',' order by t.id) from app.sequence_enrollments as t),
    (select string_agg(t::text, ',' order by t.id) from app.campaign_memberships as t)));
end $fn$;
-- Everything a refused decision may never write.
create function pg_temp.decision_digest() returns text language plpgsql stable as $fn$
begin
  return md5(concat_ws('|', pg_temp.safety_digest(),
    (select string_agg(t::text, ',' order by t.id) from app.feedback_events as t),
    (select string_agg(t::text, ',' order by t.id) from app.conversations as t
      where t.triage_state is not null),
    (select string_agg(t.message_id::text || t.triage_status || coalesce(t.close_outcome, '-'), ','
       order by t.message_id) from app.replies as t)));
end $fn$;

-- One published candidate per slot, released into an enrollment that owns its
-- lead address (copied from suites 49 and 135). A slot given another slot's
-- Person enrols that same Person on a further Role.
create function pg_temp.slot(p_slot integer, p_company uuid, p_person_slot integer default null)
returns void language plpgsql as $fn$
declare
  person uuid := pg_temp.tid(9000 + coalesce(p_person_slot, p_slot));
  email text := 'lead.d' || coalesce(p_person_slot, p_slot) || '@example.test';
  local_part text := 'decider' || p_slot;
  domain_name text := 'triage-decisions-' || p_slot || '.example.test';
  rid uuid := pg_temp.tid(p_slot * 1000 + 1);
  cid uuid := pg_temp.tid(p_slot * 1000 + 2);
  vid uuid := pg_temp.tid(p_slot * 1000 + 3);
  bid uuid := pg_temp.tid(p_slot * 1000 + 4);
  mid uuid := pg_temp.tid(p_slot * 1000 + 5);
  did uuid := pg_temp.tid(p_slot * 1000 + 6);
  iid uuid := pg_temp.tid(p_slot * 1000 + 7);
  pcid uuid := pg_temp.tid(p_slot * 1000 + 8);
  eid uuid := pg_temp.tid(p_slot * 1000 + 9);
  ctid uuid := pg_temp.tid(coalesce(p_person_slot, p_slot) * 1000 + 10);
  pmid uuid := pg_temp.tid(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Decisions fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.tid(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.tid(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  if p_person_slot is null then
    insert into app.people(id, full_name) values (person, 'Decisions person ' || p_slot);
    insert into app.contact_methods(
      id, person_id, classification, value, normalized_value, verification_status,
      verified_at, first_seen_at, last_seen_at)
      values (ctid, person, 'personal', email, private.normalize_email(email),
        'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');
  end if;

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, person, 'system', null, null, null, null,
    'triage_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.tid(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);
  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.tid(11), 'triage-decisions-fixture-' || p_slot,
      now() - interval '2 hours', private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.tid(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, domain_name, pg_temp.tid(11), pg_temp.tid(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.tid(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.tid(30), 'campaign', 'provider_campaign', pcid,
      'triage-decisions-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.tid(30), pmid);
  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, person, 'email', ctid, 'active',
      pg_temp.tid(30), p_company, iid, now() - interval '90 minutes',
      'triage-decisions-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, p_company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into ts values (p_slot, p_company, rid, cid, vid, mid, candidacy, person, eid, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

-- An approved Role Brain with two anti-patterns and one must-have, as suite 33
-- builds one: the generation worker is the only producer of a version.
create function pg_temp.brain(p_slot integer) returns void language plpgsql as $fn$
declare
  role_id uuid := pg_temp.s(p_slot, 'role_id');
  brain_id uuid := pg_temp.tid(p_slot * 1000 + 20);
  version_id uuid := pg_temp.tid(p_slot * 1000 + 21);
begin
  insert into app.role_brains(id, role_id) values (brain_id, role_id);
  insert into app.role_brain_versions(
    id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (version_id, brain_id, 1, 'human_edit', 1, 'decisions-fixture-checksum', '{}',
    pg_temp.tid(11));
  update app.role_brains set current_version_id = version_id, latest_approved_version_id = version_id
  where id = brain_id;
  insert into app.role_brain_items(id, role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind)
  values
    (pg_temp.tid(p_slot * 1000 + 22), version_id, 'anti-pattern-2', 'anti_pattern',
      'Short tenures everywhere', 1, 'ai_extracted'),
    (pg_temp.tid(p_slot * 1000 + 23), version_id, 'anti-pattern-1', 'anti_pattern',
      'Agency-only background', 0, 'ai_extracted'),
    (pg_temp.tid(p_slot * 1000 + 24), version_id, 'must-have-1', 'must_have',
      'Owns a build system end to end', 0, 'ai_extracted');
end
$fn$;
create function pg_temp.anti_pattern(p_slot integer, p_text text) returns uuid
language plpgsql stable as $fn$
begin
  return (select item.id from app.role_brain_items as item
    join app.role_brains as brain on brain.current_version_id = item.role_brain_version_id
    where brain.role_id = pg_temp.s(p_slot, 'role_id')
      and item.section = 'anti_pattern' and item.display_text = p_text);
end $fn$;

create function pg_temp.reply(
  p_slot integer, p_key text, p_body text, p_at timestamptz)
returns void language plpgsql as $fn$
declare
  s ts;
  observation uuid;
  recorded record;
begin
  select * into s from ts where slot = p_slot;
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'decisions-msg-' || p_key,
    p_at, null, pg_temp.sha('decisions-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'triage-decisions-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'decisions-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'decisions-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

create function pg_temp.unmatched(p_key text, p_mailbox text, p_sender text, p_at timestamptz)
returns void language plpgsql as $fn$
declare
  observation uuid;
  recorded record;
begin
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'unattributed_inbound', 'reconcile', null, 'email',
    'decisions-msg-' || p_key, p_at, null, pg_temp.sha('decisions-unmatched-' || p_key), null, null,
    pg_temp.tid(900), null, null, p_mailbox, null, null, 'decisions-msg-' || p_key,
    'decisions-thread-' || p_key, 'Who is this?', false, 'Who is this?', p_sender, false) as observed;
  select * into recorded
  from private.record_unattributed_inbound(
    observation, 'decisions-msg-' || p_key, 'decisions-thread-' || p_key, 'Who is this?', false,
    'Who is this?', p_sender, p_mailbox, p_at, pg_temp.tid(900));
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture unmatched % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

do $$
declare
  helper regprocedure;
begin
  for helper in
    select function_row.oid::regprocedure from pg_catalog.pg_proc as function_row
    where function_row.pronamespace = pg_catalog.pg_my_temp_schema()
      and function_row.proowner = 'provena_migrator'::regrole
  loop
    execute pg_catalog.format('grant execute on function %s to provena_web, provena_worker', helper);
  end loop;
end
$$;

-- Slot 1: Decline. Slot 2: Not interested. Slot 3 (later): Slot 2's Person on
-- another Role. Slot 4: Not interested over an existing suppression. Slot 5:
-- Decline by free text only. Slot 6: a Brain edited after the dialog loaded.
-- Slot 7: archived Role. Slot 8: Company B, later archived. Slot 9: the fold.
select pg_temp.slot(slot, pg_temp.tid(20)) from pg_catalog.generate_series(1, 7) as slot where slot <> 3;
select pg_temp.slot(8, pg_temp.tid(21));
select pg_temp.slot(9, pg_temp.tid(20));
-- Slot 10's Person is also enrolled on slot 11's Role before replying, so the
-- reply queues a stop there that Not interested later reuses.
select pg_temp.slot(10, pg_temp.tid(20));
select pg_temp.slot(11, pg_temp.tid(20), 10);
select pg_temp.brain(1);
select pg_temp.brain(6);
set constraints all immediate;
set constraints all deferred;

insert into app.person_identifiers(person_id, kind, raw_value, normalized_value, is_primary,
  first_seen_at, last_seen_at)
values (pg_temp.tid(9002), 'linkedin_url', 'https://www.linkedin.com/in/Decisions-Two/',
  'linkedin.com/in/decisions-two', true, now() - interval '3 hours', now() - interval '3 hours');

set local role provena_worker;
select pg_temp.reply(slot, 'd' || slot, 'Synthetic reply from slot ' || slot || '.', now() - interval '3 hours')
from pg_catalog.generate_series(1, 8) as slot where slot <> 3;
select pg_temp.unmatched('u1', (select mailbox_address from ts where slot = 1), 'stranger@example.test',
  now() - interval '2 hours');
select pg_temp.reply(10, 'd10', 'Synthetic reply from slot 10.', now() - interval '3 hours');
set local role provena_migrator;

-- Slot 2's Person is published on a second Role after replying, so that
-- enrollment is still live when Not interested suppresses them.
select pg_temp.slot(3, pg_temp.tid(20), 2);
set constraints all immediate;
set constraints all deferred;

select pg_temp.keep_thread('c' || slot, pg_temp.conv(pg_temp.m('d' || slot)))
from pg_catalog.generate_series(1, 8) as slot where slot <> 3;
select pg_temp.keep_thread('cu1', pg_temp.conv(pg_temp.m('u1')));
select pg_temp.keep_thread('c10', pg_temp.conv(pg_temp.m('d10')));

-- ---------------------------------------------------------------------------
-- Decline: refusals write nothing
-- ---------------------------------------------------------------------------

select pg_temp.keep('ap6-agency-v1', pg_temp.anti_pattern(6, 'Agency-only background'), null);
insert into tsnap values ('decline-refusals-before', pg_temp.decision_digest());
set local role provena_web;
insert into tr select 'dc-empty', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5001), pg_temp.tid(900), '[]', '   ') as r;
insert into tr select 'dc-ni-chip', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5002), pg_temp.tid(900), '["not_looking"]', null) as r;
insert into tr select 'dc-other-role-item', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5003), pg_temp.tid(900),
  pg_catalog.jsonb_build_array(pg_temp.k('ap6-agency-v1')), null) as r;
insert into tr select 'dc-duplicate', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5004), pg_temp.tid(900), '["too_senior", "too_senior"]', null) as r;
insert into tr select 'dc-too-long', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5005), pg_temp.tid(900), '["too_senior"]', pg_catalog.repeat('x', 2001)) as r;
insert into tr select 'dc-not-array', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5006), pg_temp.tid(900), '{"chip": "too_senior"}', null) as r;
insert into tr select 'dc-null-key', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), null, pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'dc-stale', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1') + 1, pg_temp.tid(5007), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'dc-revoked', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5008), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'dc-wrong-pair', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(2),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5009), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'dc-unmatched', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu1'), pg_temp.kn('cu1'), pg_temp.tid(5010), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'dc-not-thread', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(4242), 0, pg_temp.tid(5011), pg_temp.tid(900), '["too_senior"]', null) as r;
set local role provena_migrator;
insert into tsnap values ('decline-refusals-after', pg_temp.decision_digest());

select is(pg_temp.dv('dc-empty', 'outcome'), 'reason_required',
  'Decline with no chip and blank text needs a reason');
select is(pg_temp.dv('dc-ni-chip', 'outcome'), 'unknown_chip',
  'a Not interested chip is not a Decline chip');
select is(pg_temp.dv('dc-other-role-item', 'outcome'), 'unknown_chip',
  'another Role''s anti-pattern is not a chip on this thread');
select is(pg_temp.dv('dc-duplicate', 'outcome'), 'duplicate_chip', 'a chip cannot be given twice');
select is(pg_temp.dv('dc-too-long', 'outcome'), 'text_too_long', 'reason text over 2,000 characters is refused');
select is(pg_temp.dv('dc-not-array', 'outcome') || ',' || pg_temp.dv('dc-null-key', 'outcome'),
  'invalid_request,invalid_request', 'chips that are not an array and a missing key are invalid requests');
select ok(pg_temp.dv('dc-stale', 'outcome') = 'triage_conflict'
    and (pg_temp.dv('dc-stale', 'triage_lock_version'))::bigint = pg_temp.kn('c1'),
  'a version other than the thread''s conflicts and returns the current version');
select is(pg_temp.dv('dc-revoked', 'outcome') || ',' || pg_temp.dv('dc-wrong-pair', 'outcome'),
  'actor_forbidden,actor_forbidden', 'a revoked Member or a mismatched identity cannot decline');
select is(pg_temp.dv('dc-unmatched', 'outcome'), 'thread_unmatched', 'an unmatched thread cannot be declined');
select is(pg_temp.dv('dc-not-thread', 'outcome'), 'not_found', 'an unknown thread is not found');
select is((select digest from tsnap where label = 'decline-refusals-after'),
  (select digest from tsnap where label = 'decline-refusals-before'),
  'every refused Decline wrote no feedback, no thread or reply change and no Sending state');

-- ---------------------------------------------------------------------------
-- Decline: success (D1, D4, D5)
-- ---------------------------------------------------------------------------

select pg_temp.keep('ap1-agency', pg_temp.anti_pattern(1, 'Agency-only background'), null);
insert into tsnap values ('decline-safety-before', pg_temp.safety_digest());
set local role provena_web;
insert into tr select 'dc-1', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5101), pg_temp.tid(900),
  pg_catalog.jsonb_build_array('too_senior', pg_temp.k('ap1-agency')), '  Synthetic decline reason.  ') as r;
insert into tr select 'dc-1-replay', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5101), pg_temp.tid(900),
  pg_catalog.jsonb_build_array('too_senior', pg_temp.k('ap1-agency')), '  Synthetic decline reason.  ') as r;
insert into tr select 'dc-1-other-member', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(5101), pg_temp.tid(900),
  pg_catalog.jsonb_build_array('too_senior', pg_temp.k('ap1-agency')), '  Synthetic decline reason.  ') as r;
insert into tr select 'dc-1-closed', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c1'), (pg_temp.dv('dc-1', 'triage_lock_version'))::bigint, pg_temp.tid(5102), pg_temp.tid(900),
  '["too_junior"]', null) as r;
set local role provena_migrator;
insert into tsnap values ('decline-safety-after', pg_temp.safety_digest());

select ok(
  pg_temp.dv('dc-1', 'outcome') = 'declined'
  and (pg_temp.dv('dc-1', 'triage_lock_version'))::bigint = pg_temp.kn('c1') + 1
  and pg_temp.dv('dc-1', 'was_replayed') = 'false'
  and pg_temp.dv('dc-1', 'feedback_event_id') is not null,
  'Decline at the current version succeeds, bumps the version once and names its feedback event');
select ok(
  (select feedback.kind = 'triage_decline' and feedback.actor_kind = 'member'
     and feedback.actor_member_id = pg_temp.tid(11) and feedback.actor_person_id is null
     and feedback.company_id = pg_temp.tid(20)
     and feedback.role_id = pg_temp.s(1, 'role_id')
     and feedback.candidacy_id = pg_temp.s(1, 'candidacy_id')
     and feedback.reason_code = 'too_senior'
     and feedback.reason_text = 'Synthetic decline reason.'
     and feedback.source_type = 'reply' and feedback.source_id = pg_temp.m('d1')
     and feedback.occurred_at = pg_catalog.transaction_timestamp()
   from app.feedback_events as feedback where feedback.id = (pg_temp.dv('dc-1', 'feedback_event_id'))::uuid),
  'D4: the Decline is a Member-actored triage_decline event on the latest reply, first chip as its code, text trimmed');
select is(
  (select feedback.structured_feedback_json from app.feedback_events as feedback
   where feedback.id = (pg_temp.dv('dc-1', 'feedback_event_id'))::uuid),
  pg_catalog.jsonb_build_object('schemaVersion', 1,
    'chips', pg_catalog.jsonb_build_array('too_senior', pg_temp.k('ap1-agency')),
    'standardChips', pg_catalog.jsonb_build_array('too_senior'),
    'antiPatternItemIds', pg_catalog.jsonb_build_array(pg_temp.k('ap1-agency')),
    'roleBrainVersionId', (select current_version_id from app.role_brains where role_id = pg_temp.s(1, 'role_id'))),
  'D5: the structured feedback separates standard chips from Role Brain anti-pattern ids and pins the Brain version');
select ok(
  (select conversation.triage_state = 'handled' and conversation.close_outcome = 'declined'
     and conversation.handled_by_member_id = pg_temp.tid(11)
     and conversation.handled_at = pg_catalog.transaction_timestamp()
     and conversation.close_reason_summary = 'too_senior' and conversation.close_reason_source = 'chip'
     and conversation.triage_last_actor_member_id = pg_temp.tid(11)
     and conversation.first_opened_by_member_id = pg_temp.tid(11)
   from app.conversations as conversation where conversation.id = pg_temp.k('c1')),
  'the thread closes as declined, summarised by its first standard chip, and a first opener is recorded');
select ok(
  (select reply.triage_status = 'handled' and reply.close_outcome = 'declined'
     and reply.handled_by_member_id = pg_temp.tid(11)
     and reply.handled_at = pg_catalog.transaction_timestamp()
   from app.replies as reply where reply.message_id = pg_temp.m('d1')),
  'AD2: the latest reply closes in lockstep with its thread');
select is((select digest from tsnap where label = 'decline-safety-after'),
  (select digest from tsnap where label = 'decline-safety-before'),
  'D1: Decline suppresses nobody and moves no transition, hold, enrollment, membership or candidacy');
select ok(exists(
    select 1 from app.audit_events
    where action = 'triage.thread_declined' and resource_id = pg_temp.k('c1')
      and actor_kind = 'member' and member_id = pg_temp.tid(11)
      and after_json ->> 'feedbackEventId' = pg_temp.dv('dc-1', 'feedback_event_id')
      and after_json ->> 'chipCount' = '2' and after_json ->> 'hasText' = 'true'
      and after_json::text not like '%Synthetic decline reason%'),
  'the Decline is audited with its chip count and without its text');
select ok(
  pg_temp.dv('dc-1-replay', 'outcome') = 'declined'
  and pg_temp.dv('dc-1-replay', 'was_replayed') = 'true'
  and pg_temp.dv('dc-1-replay', 'feedback_event_id') = pg_temp.dv('dc-1', 'feedback_event_id')
  and pg_temp.dv('dc-1-replay', 'triage_lock_version') = pg_temp.dv('dc-1', 'triage_lock_version'),
  'a lost-response retry replays the stored Decline before the version check');
select is(pg_temp.dv('dc-1-other-member', 'outcome'), 'idempotency_conflict',
  'another Member presenting the same key conflicts rather than replaying');
select is(pg_temp.dv('dc-1-closed', 'outcome'), 'thread_closed',
  'a closed thread refuses a second decision even at its current version');
select is(
  (select pg_catalog.count(*)::integer from app.feedback_events
   where kind = 'triage_decline' and candidacy_id = pg_temp.s(1, 'candidacy_id')),
  1,
  'replays, conflicts and the closed refusal wrote no second event');

-- Free text only, then an anti-pattern only after the Brain was edited.
select pg_temp.keep('ap6-stale', pg_temp.anti_pattern(6, 'Agency-only background'), null);
select pg_temp.keep('brain6', (select id from app.role_brains where role_id = pg_temp.s(6, 'role_id')),
  (select lock_version from app.role_brains where role_id = pg_temp.s(6, 'role_id')));
select pg_temp.keep('brain6-version', (select current_version_id from app.role_brains
  where role_id = pg_temp.s(6, 'role_id')), null);
set local role provena_web;
insert into tr select 'dc-5-text', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c5'), pg_temp.kn('c5'), pg_temp.tid(5201), pg_temp.tid(900), '[]',
  pg_catalog.repeat('Long reason ', 25)) as r;
insert into tr select 'brain6-edit', to_jsonb(r) from private.edit_role_brain(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.s(6, 'role_id'), pg_temp.kn('brain6'),
  pg_temp.k('brain6-version'),
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'section', section_name,
      'coverage', case when section_name = 'anti_pattern' then 'covered' else 'not_covered' end,
      'items', case when section_name = 'anti_pattern' then pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('displayText', 'Agency-only background',
            'evidenceExemptionReason', 'Synthetic fixture exemption.', 'evidenceLineIds', '[]'::jsonb,
            'sourceItemId', null),
          pg_catalog.jsonb_build_object('displayText', 'Never shipped to production',
            'evidenceExemptionReason', 'Synthetic fixture exemption.', 'evidenceLineIds', '[]'::jsonb,
            'sourceItemId', null))
        else '[]'::jsonb end) order by ordinal)
   from pg_catalog.unnest(array['must_have', 'nice_to_have', 'anti_pattern', 'target_company',
     'target_background', 'salary_band', 'location_rule', 'seniority', 'selling_point'])
     with ordinality as section_list(section_name, ordinal)),
  pg_temp.tid(5202), pg_temp.tid(900)) as r;
set local role provena_migrator;
select pg_temp.keep('ap6-never-shipped', pg_temp.anti_pattern(6, 'Never shipped to production'), null);
set local role provena_web;
insert into tr select 'dc-6-stale', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c6'), pg_temp.kn('c6'), pg_temp.tid(5203), pg_temp.tid(900),
  pg_catalog.jsonb_build_array(pg_temp.k('ap6-stale')), null) as r;
insert into tr select 'dc-6-current', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c6'), pg_temp.kn('c6'), pg_temp.tid(5204), pg_temp.tid(900),
  pg_catalog.jsonb_build_array(pg_temp.k('ap6-never-shipped')), null) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('dc-5-text', 'outcome') = 'declined'
  and (select close_reason_source = 'text'
         and close_reason_summary = pg_catalog.left(pg_catalog.btrim(pg_catalog.repeat('Long reason ', 25)), 200)
       from app.conversations where id = pg_temp.k('c5'))
  and (select reason_code is null from app.feedback_events
       where id = (pg_temp.dv('dc-5-text', 'feedback_event_id'))::uuid),
  'a text-only Decline has no reason code and is summarised by its first 200 characters');
select ok(
  pg_temp.dv('brain6-edit', 'outcome') = 'created'
  and pg_temp.anti_pattern(6, 'Agency-only background') <> pg_temp.k('ap6-stale'),
  'the real edit command gives the Brain a new version whose anti-pattern items have new ids');
select is(pg_temp.dv('dc-6-stale', 'outcome'), 'unknown_chip',
  'an anti-pattern id from the version the dialog loaded before an edit is refused so the dialog reloads');
select ok(
  pg_temp.dv('dc-6-current', 'outcome') = 'declined'
  and (select close_reason_source = 'brain_item' and close_reason_summary = 'Never shipped to production'
       from app.conversations where id = pg_temp.k('c6')),
  'an anti-pattern of the current version is accepted and summarises the thread by its display text');

-- ---------------------------------------------------------------------------
-- Not interested (D2, D3, AD4)
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.jsonb_agg(entry order by entry ->> 'kind')
   from pg_catalog.jsonb_array_elements(private.triage_suppression_identifiers(pg_temp.tid(9002))) as entry),
  '[{"kind": "email", "rawValue": "lead.d2@example.test", "normalizedValue": "lead.d2@example.test"},
    {"kind": "linkedin_url", "rawValue": "linkedin.com/in/decisions-two", "normalizedValue": "linkedin.com/in/decisions-two"}]'::jsonb,
  'the suppression identifiers are the Person''s email and LinkedIn in normal form');
select ok(
  (select pg_catalog.bool_and(
     case entry ->> 'kind'
       when 'email' then private.normalize_email(entry ->> 'rawValue')
       else private.normalize_linkedin_url(entry ->> 'rawValue') end = entry ->> 'normalizedValue')
   from pg_catalog.jsonb_array_elements(private.triage_suppression_identifiers(pg_temp.tid(9002))) as entry),
  'normalising each supplied raw value again yields its normal form, as the suppression command requires');

insert into tsnap values ('ni-refusals-before', pg_temp.decision_digest());
set local role provena_web;
insert into tr select 'ni-decline-chip', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(5301), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'ni-empty', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(5302), pg_temp.tid(900), '[]', null) as r;
insert into tr select 'ni-stale', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2') + 1, pg_temp.tid(5303), pg_temp.tid(900), '["not_looking"]', null) as r;
insert into tr select 'ni-unmatched', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu1'), pg_temp.kn('cu1'), pg_temp.tid(5304), pg_temp.tid(900), '["not_looking"]', null) as r;
insert into tr select 'ni-revoked', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(5305), pg_temp.tid(900), '["not_looking"]', null) as r;
set local role provena_migrator;
insert into tsnap values ('ni-refusals-after', pg_temp.decision_digest());

select is(
  pg_temp.dv('ni-decline-chip', 'outcome') || ',' || pg_temp.dv('ni-empty', 'outcome') || ','
    || pg_temp.dv('ni-stale', 'outcome') || ',' || pg_temp.dv('ni-unmatched', 'outcome') || ','
    || pg_temp.dv('ni-revoked', 'outcome'),
  'unknown_chip,reason_required,triage_conflict,thread_unmatched,actor_forbidden',
  'Not interested refuses a Decline chip, no reason, a stale version, an unmatched thread and a revoked Member');
select is((select digest from tsnap where label = 'ni-refusals-after'),
  (select digest from tsnap where label = 'ni-refusals-before'),
  'no refused Not interested suppressed anyone or wrote any Triage row');

insert into tsnap values ('ni-transitions-before',
  (select pg_catalog.count(*)::text from app.enrollment_control_transitions));
set local role provena_web;
insert into tr select 'ni-2', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(5310), pg_temp.tid(900), '["not_looking", "bad_timing"]',
  'Synthetic not-interested note.') as r;
insert into tr select 'ni-2-replay', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(5310), pg_temp.tid(900), '["not_looking", "bad_timing"]',
  'Synthetic not-interested note.') as r;
insert into tr select 'ni-2-closed', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c2'), (pg_temp.dv('ni-2', 'triage_lock_version'))::bigint, pg_temp.tid(5311), pg_temp.tid(900),
  '["not_looking"]', null) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('ni-2', 'outcome') = 'closed_not_interested'
  and pg_temp.dv('ni-2', 'suppression_outcome') = 'created'
  and pg_temp.dv('ni-2', 'suppression_id') is not null
  and (pg_temp.dv('ni-2', 'triage_lock_version'))::bigint = pg_temp.kn('c2') + 1,
  'Not interested closes the thread and reports the suppression it created');
select ok(
  (select suppression.reason = 'not_interested' and suppression.source_type = 'triage'
     and suppression.is_active and suppression.company_id = pg_temp.tid(20)
     and suppression.created_by_member_id = pg_temp.tid(11)
   from app.company_suppressions as suppression
   where suppression.id = (pg_temp.dv('ni-2', 'suppression_id'))::uuid)
  and (select pg_catalog.array_agg(kind || '=' || normalized_value order by kind)
       from app.company_suppression_identifiers
       where suppression_id = (pg_temp.dv('ni-2', 'suppression_id'))::uuid)
    = array['email=lead.d2@example.test', 'linkedin_url=linkedin.com/in/decisions-two'],
  'D2: the Company suppression is written by the suppression command with both of the Person''s identifiers');
select ok(
  (select feedback.kind = 'candidate_not_interested' and feedback.actor_kind = 'person'
     and feedback.actor_person_id = pg_temp.tid(9002) and feedback.actor_member_id is null
     and feedback.candidacy_id = pg_temp.s(2, 'candidacy_id')
     and feedback.reason_code = 'not_looking' and feedback.reason_text = 'Synthetic not-interested note.'
     and feedback.source_type = 'reply' and feedback.source_id = pg_temp.m('d2')
     and feedback.structured_feedback_json ->> 'recordedByMemberId' = pg_temp.tid(11)::text
     and feedback.structured_feedback_json ->> 'suppressionId' = pg_temp.dv('ni-2', 'suppression_id')
     and feedback.structured_feedback_json ->> 'suppressionOutcome' = 'created'
     and feedback.structured_feedback_json -> 'chips' = '["not_looking", "bad_timing"]'::jsonb
   from app.feedback_events as feedback where feedback.id = (pg_temp.dv('ni-2', 'feedback_event_id'))::uuid),
  'D3: the event is the candidate''s own, and the recording Member and suppression sit in its structured feedback');
select ok(
  (select conversation.triage_state = 'handled' and conversation.close_outcome = 'not_interested'
     and conversation.close_reason_summary = 'not_looking' and conversation.close_reason_source = 'chip'
   from app.conversations as conversation where conversation.id = pg_temp.k('c2'))
  and (select reply.triage_status = 'handled' and reply.close_outcome = 'not_interested'
       from app.replies as reply where reply.message_id = pg_temp.m('d2')),
  'the thread and its latest reply close as not interested together');
select ok(
  (select enrollment.status = 'stopping' and enrollment.stop_reason = 'suppressed'
   from app.sequence_enrollments as enrollment where enrollment.id = pg_temp.s(3, 'enrollment_id'))
  and (select status = 'blocked' from app.campaign_memberships where id = pg_temp.s(3, 'membership_id'))
  and (select pg_catalog.count(*) = 1 and pg_catalog.bool_and(transition.actor_member_id = pg_temp.tid(11))
       from app.enrollment_control_transitions as transition
       where transition.sequence_enrollment_id = pg_temp.s(3, 'enrollment_id')
         and transition.kind = 'stop' and transition.cause = 'suppression'),
  'AD4: the Person''s live enrollment on another Role is stopping under one suppression transition');
select ok(exists(
    select 1 from app.audit_events
    where action = 'triage.thread_closed_not_interested' and resource_id = pg_temp.k('c2')
      and member_id = pg_temp.tid(11)
      and after_json ->> 'suppressionId' = pg_temp.dv('ni-2', 'suppression_id')
      and after_json ->> 'suppressionOutcome' = 'created'
      and after_json ->> 'feedbackEventId' = pg_temp.dv('ni-2', 'feedback_event_id')
      and (after_json ->> 'queuedProviderStopCount')::integer = 1
      and after_json::text not like '%not-interested note%'),
  'the suppression outcome is audited on the decision, without the note');
select ok(
  pg_temp.dv('ni-2-replay', 'was_replayed') = 'true'
  and pg_temp.d('ni-2-replay') - 'was_replayed' = pg_temp.d('ni-2') - 'was_replayed'
  and pg_temp.dv('ni-2-closed', 'outcome') = 'thread_closed'
  and (select pg_catalog.count(*) = 1 from app.company_suppressions where company_id = pg_temp.tid(20)
       and id = (pg_temp.dv('ni-2', 'suppression_id'))::uuid)
  and (select pg_catalog.count(*) = 1 from app.feedback_events
       where kind = 'candidate_not_interested' and candidacy_id = pg_temp.s(2, 'candidacy_id')),
  'a replay returns all seven stored values, a second decision is refused, and neither writes again');

-- Already suppressed through the Company page before Triage closes the thread.
set local role provena_web;
insert into tr select 'company-page-4', to_jsonb(r) from private.apply_company_suppression(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.tid(20), 'Decisions person 4', 'manual', 'company_page',
  '[{"kind": "email", "rawValue": "lead.d4@example.test", "normalizedValue": "lead.d4@example.test"}]',
  now(), pg_temp.tid(900)) as r;
insert into tr select 'ni-4', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c4'), pg_temp.kn('c4'), pg_temp.tid(5401), pg_temp.tid(900), '["happy_where_they_are"]', null) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('company-page-4', 'outcome') = 'created'
  and pg_temp.dv('ni-4', 'outcome') = 'closed_not_interested'
  and pg_temp.dv('ni-4', 'suppression_outcome') = 'already_suppressed'
  and pg_temp.dv('ni-4', 'suppression_id') = pg_temp.dv('company-page-4', 'suppression_id')
  and (select triage_state = 'handled' and close_outcome = 'not_interested'
       from app.conversations where id = pg_temp.k('c4')),
  'already_suppressed still closes the thread and names the existing suppression');
select ok(
  (select structured_feedback_json ->> 'suppressionOutcome' = 'already_suppressed'
   from app.feedback_events where id = (pg_temp.dv('ni-4', 'feedback_event_id'))::uuid)
  and (select pg_catalog.count(*) = 1 from app.company_suppressions
       where company_id = pg_temp.tid(20) and id = (pg_temp.dv('company-page-4', 'suppression_id'))::uuid
         and reason = 'manual'),
  'the existing suppression keeps its reason, and the event records that it was already there');

-- The reply already queued a `replied_on_other_role` stop for the Person's
-- enrollment on slot 11's Role. The suppression reuses that open stop rather
-- than appending one, and the thread must still read the stop as pending.
select pg_temp.keep('stop-11', (select id from app.enrollment_control_transitions
  where sequence_enrollment_id = pg_temp.s(11, 'enrollment_id') and state not in ('done', 'failed', 'superseded')), null);
set local role provena_web;
insert into tr select 'ni-10', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c10'), pg_temp.kn('c10'), pg_temp.tid(5451), pg_temp.tid(900), '["not_looking"]', null) as r;
insert into tr values ('thread-10', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c10')));
set local role provena_migrator;

select ok(
  pg_temp.dv('ni-10', 'outcome') = 'closed_not_interested'
  and (select pg_catalog.array_agg(transition.id::text || ':' || transition.cause)
       from app.enrollment_control_transitions as transition
       where transition.sequence_enrollment_id = pg_temp.s(11, 'enrollment_id'))
    = array[pg_temp.k('stop-11')::text || ':replied_on_other_role']
  and exists(select 1 from app.enrollment_holds as hold
    where hold.sequence_enrollment_id = pg_temp.s(11, 'enrollment_id') and hold.cause = 'suppression'
      and hold.source_transition_id = pg_temp.k('stop-11') and hold.cleared_at is null),
  'the suppression reuses the open stop the reply queued and holds the enrollment against it');
select is(pg_temp.d('thread-10') #> '{thread,facts,providerStopPending}', 'true'::jsonb,
  'TS27: a reused open stop still reads as pending on the not-interested thread');

-- ---------------------------------------------------------------------------
-- Archived owners refuse; the reads still load
-- ---------------------------------------------------------------------------

update app.roles set status = 'archived', archived_at = now() where id = pg_temp.s(7, 'role_id');
update app.companies set status = 'archived', archived_at = now() where id = pg_temp.tid(21);
insert into tsnap values ('archived-before', pg_temp.decision_digest());
set local role provena_web;
insert into tr select 'dc-7-archived', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c7'), pg_temp.kn('c7'), pg_temp.tid(5501), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'ni-7-archived', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c7'), pg_temp.kn('c7'), pg_temp.tid(5502), pg_temp.tid(900), '["not_looking"]', null) as r;
insert into tr select 'dc-8-company-archived', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c8'), pg_temp.kn('c8'), pg_temp.tid(5503), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'ni-8-company-archived', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c8'), pg_temp.kn('c8'), pg_temp.tid(5504), pg_temp.tid(900), '["not_looking"]', null) as r;
insert into tr values ('thread-7-archived', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c7')));
set local role provena_migrator;
insert into tsnap values ('archived-after', pg_temp.decision_digest());

select is(
  pg_temp.dv('dc-7-archived', 'outcome') || ',' || pg_temp.dv('ni-7-archived', 'outcome') || ','
    || pg_temp.dv('dc-8-company-archived', 'outcome') || ',' || pg_temp.dv('ni-8-company-archived', 'outcome'),
  'not_found,not_found,not_found,not_found',
  'both decisions refuse a thread whose Role is archived or whose Company is archived');
select ok(
  (select digest from tsnap where label = 'archived-after') = (select digest from tsnap where label = 'archived-before')
  and pg_temp.d('thread-7-archived') ->> 'outcome' = 'loaded',
  'the refusals wrote nothing and the archived thread still reads');

-- ---------------------------------------------------------------------------
-- Reads: closing details, Company slug, anti-patterns, availability
-- ---------------------------------------------------------------------------

-- This stop-readback fixture needs a visible Other row. An unlabeled reply
-- still awaiting classification is intentionally hidden; a disabled classifier
-- remains visible for human recovery (the visibility cases live in suite 136).
update app.replies set classification_state = 'not_enabled'
where message_id = pg_temp.m('d2') and classification_state = 'not_requested';

set local role provena_web;
insert into tr values
  ('thread-1', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c1'))),
  ('thread-2', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c2'))),
  ('thread-5', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c5'))),
  ('thread-u1', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1'))),
  ('inbox-2', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', pg_temp.tid(20),
    pg_temp.s(2, 'role_id'), null, true, null, 50));
set local role provena_migrator;

select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('thread-1') -> 'thread') as key),
  array['acknowledgement', 'actionRow', 'availability', 'candidacyId', 'candidate', 'channel', 'classification',
    'closing', 'companyId', 'companyName', 'companySlug', 'conversationId', 'declineAntiPatterns',
    'edgeTag', 'facts', 'introSentAt', 'label', 'latestReplyMessageId', 'messages', 'operatorTasks', 'personId',
    'receivingMailboxAddress', 'roleId', 'roleSchedulingUrl', 'roleTitle', 'sequence', 'status', 'subject',
    'triageLockVersion', 'triageState'],
  'the thread document has the fixed decision-and-intro projection shape');
select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('thread-1') #> '{thread,closing}') as key),
  array['chips', 'closeOutcome', 'closeReasonSource', 'closeReasonSummary', 'handledAt',
    'handledByDisplayName', 'reopenedAt', 'reopenedFromOutcome', 'submissionId', 'submissionNote', 'text'],
  'the closing group gains exactly closeReasonSource');
select is(pg_temp.d('thread-1') #> '{thread,availability}',
  '{"closingDetails": true, "submission": true, "replySend": true, "unmatchedLinking": true}'::jsonb,
  'closing details, submission, unmatched linking and, since migration 3, reply send are available');
select ok(
  pg_temp.d('thread-1') #>> '{thread,companySlug}' = 'triage-decisions-company-a'
  and pg_temp.d('thread-1') #> '{thread,declineAntiPatterns}' = pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('itemId', pg_temp.anti_pattern(1, 'Agency-only background'), 'text', 'Agency-only background'),
    pg_catalog.jsonb_build_object('itemId', pg_temp.anti_pattern(1, 'Short tenures everywhere'), 'text', 'Short tenures everywhere'))
  and pg_temp.d('thread-5') #> '{thread,declineAntiPatterns}' = '[]'::jsonb
  and pg_temp.d('thread-u1') #> '{thread,declineAntiPatterns}' = 'null'::jsonb,
  'the thread names its Company slug and the current Brain''s anti-patterns by ordinal; none is an empty list and unmatched is null');
select is(pg_temp.d('thread-1') #> '{thread,closing,chips}',
  pg_catalog.jsonb_build_array(
    '{"code": "too_senior", "kind": "standard", "label": null}'::jsonb,
    pg_catalog.jsonb_build_object('code', pg_temp.k('ap1-agency'), 'kind', 'anti_pattern', 'label', 'Agency-only background')),
  'closing chips carry the standard code and label the anti-pattern by its display text');
select ok(
  pg_temp.d('thread-1') #>> '{thread,closing,closeReasonSummary}' = 'too_senior'
  and pg_temp.d('thread-1') #>> '{thread,closing,closeReasonSource}' = 'chip'
  and pg_temp.d('thread-1') #>> '{thread,closing,text}' = 'Synthetic decline reason.'
  and pg_temp.d('thread-1') #> '{thread,closing,submissionId}' = 'null'::jsonb
  and pg_temp.d('thread-1') #> '{thread,facts,providerStopPending}' = 'false'::jsonb
  and pg_temp.d('thread-1') #> '{thread,operatorTasks,stopUnconfirmedOpen}' = 'false'::jsonb,
  'a declined thread reads its summary, source and text, and no stop is pending');
select ok(
  pg_temp.d('thread-2') #> '{thread,closing,chips}' = '[{"code": "not_looking", "kind": "standard", "label": null},
      {"code": "bad_timing", "kind": "standard", "label": null}]'::jsonb
  and pg_temp.d('thread-2') #>> '{thread,closing,text}' = 'Synthetic not-interested note.'
  and pg_temp.d('thread-2') #> '{thread,facts,providerStopPending}' = 'true'::jsonb
  and pg_temp.d('thread-2') #> '{thread,operatorTasks,stopUnconfirmedOpen}' = 'false'::jsonb,
  'TS27: a not-interested thread with a queued provider stop reads as stop pending');
select is(
  (select row_doc #> '{facts,providerStopPending}'
   from pg_catalog.jsonb_array_elements(pg_temp.d('inbox-2') -> 'rows') as page(row_doc)
   where row_doc ->> 'conversationId' = pg_temp.k('c2')::text),
  'true'::jsonb,
  'the inbox row carries the same pending stop');
select ok(
  pg_temp.d('thread-1') #> '{thread,actionRow,submissionInFlight}' = 'false'::jsonb
  and pg_temp.d('thread-u1') #> '{thread,actionRow,submissionInFlight}' = 'null'::jsonb
  and pg_temp.d('thread-u1') #>> '{thread,companySlug}' = 'triage-decisions-company-a',
  'Submit in flight is false with no submission and null on an unmatched thread, whose slug resolves through its mailbox');

-- A new reply reopens the declined thread; the closing record still resolves.
set local role provena_worker;
select pg_temp.reply(1, 'd1b', 'Actually, reconsider me.', now() - interval '1 hour');
set local role provena_web;
insert into tr values ('thread-1-reopened', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c1')));
set local role provena_migrator;

select ok(
  pg_temp.d('thread-1-reopened') #>> '{thread,triageState}' = 'unread'
  and pg_temp.d('thread-1-reopened') #>> '{thread,closing,reopenedFromOutcome}' = 'declined'
  and pg_temp.d('thread-1-reopened') #> '{thread,closing,chips}' = pg_temp.d('thread-1') #> '{thread,closing,chips}'
  and pg_temp.d('thread-1-reopened') #>> '{thread,closing,closeReasonSummary}' = 'too_senior'
  and pg_temp.d('thread-1-reopened') #>> '{thread,closing,text}' = 'Synthetic decline reason.',
  'TS24: after a reopen the banner still resolves its chips and text by the unchanged handled time');
select ok(
  (select close_reason_summary = 'too_senior' and close_reason_source = 'chip' and close_outcome = 'declined'
   from app.conversations where id = pg_temp.k('c1')),
  'the reopen keeps the close reason beside the closing facts');

-- ---------------------------------------------------------------------------
-- providerStopPending lifecycle and the closed-set rule
-- ---------------------------------------------------------------------------

select pg_temp.keep('stop-3', (select id from app.enrollment_control_transitions
  where sequence_enrollment_id = pg_temp.s(3, 'enrollment_id') and cause = 'suppression'),
  (select control_generation from app.enrollment_control_transitions
   where sequence_enrollment_id = pg_temp.s(3, 'enrollment_id') and cause = 'suppression'));

-- The rule names the settled states. A state a later migration adds, inside
-- this transaction, must read as still pending rather than as settled.
alter table app.enrollment_control_transitions drop constraint enrollment_control_transitions_state_check;
alter table app.enrollment_control_transitions add constraint enrollment_control_transitions_state_check check (
  state in ('pending', 'running', 'ambiguous', 'done', 'failed', 'superseded', 'verifying'));
update app.enrollment_control_transitions set state = 'verifying' where id = pg_temp.k('stop-3');
set local role provena_web;
insert into tr values ('thread-2-verifying', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c2')));
set local role provena_migrator;
update app.enrollment_control_transitions set state = 'pending' where id = pg_temp.k('stop-3');

select is(pg_temp.d('thread-2-verifying') #> '{thread,facts,providerStopPending}', 'true'::jsonb,
  'closed-set rule: an unknown future transition state reads as pending, not settled');

-- Two inconclusive readbacks raise Sending's stop-unconfirmed task (suite 47).
set local role provena_worker;
insert into tr select 'stop-3-claim-1', to_jsonb(c) from private.claim_enrollment_control_request(
  pg_temp.k('stop-3'), 'decisions-worker', pg_temp.tid(7001), pg_temp.tid(7101), 120) as c;
insert into tr values ('stop-3-dispatched', pg_catalog.jsonb_build_object('outcome',
  private.mark_enrollment_control_request_dispatched(pg_temp.k('stop-3'), pg_temp.tid(7001))));
insert into tr select 'stop-3-readback-1', to_jsonb(r) from private.record_enrollment_stopped(
  pg_temp.k('stop-3'), pg_temp.tid(7001), pg_temp.kn('stop-3'), pg_catalog.jsonb_build_object(
    'providerCampaignId', pg_temp.s(3, 'provider_campaign_id'), 'scope', 'lead',
    'observedAt', pg_catalog.clock_timestamp() + interval '1 second', 'leadInterestStatus', 3)) as r;
set local role provena_migrator;
update app.idempotency_records set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly' and idempotency_key = 'v1|instantly_lead_stop|' || pg_temp.k('stop-3');
set local role provena_worker;
insert into tr select 'stop-3-claim-2', to_jsonb(c) from private.claim_enrollment_control_request(
  pg_temp.k('stop-3'), 'decisions-worker', pg_temp.tid(7002), pg_temp.tid(7102), 120) as c;
insert into tr select 'stop-3-readback-2', to_jsonb(r) from private.record_enrollment_stopped(
  pg_temp.k('stop-3'), pg_temp.tid(7002), pg_temp.kn('stop-3'), pg_catalog.jsonb_build_object(
    'providerCampaignId', pg_temp.s(3, 'provider_campaign_id'), 'scope', 'lead',
    'observedAt', pg_catalog.clock_timestamp() + interval '1 second', 'leadInterestStatus', 3)) as r;
set local role provena_web;
insert into tr values ('thread-2-unconfirmed', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c2')));
set local role provena_migrator;
update app.idempotency_records set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly' and idempotency_key = 'v1|instantly_lead_stop|' || pg_temp.k('stop-3');
set local role provena_worker;
insert into tr select 'stop-3-claim-3', to_jsonb(c) from private.claim_enrollment_control_request(
  pg_temp.k('stop-3'), 'decisions-worker', pg_temp.tid(7003), pg_temp.tid(7103), 120) as c;
insert into tr select 'stop-3-readback-3', to_jsonb(r) from private.record_enrollment_stopped(
  pg_temp.k('stop-3'), pg_temp.tid(7003), pg_temp.kn('stop-3'), pg_catalog.jsonb_build_object(
    'providerCampaignId', pg_temp.s(3, 'provider_campaign_id'), 'scope', 'lead',
    'observedAt', pg_catalog.clock_timestamp() + interval '1 second', 'leadInterestStatus', -1)) as r;
set local role provena_web;
insert into tr values
  ('thread-2-settled', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c2'))),
  ('inbox-2-settled', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', pg_temp.tid(20),
    pg_temp.s(2, 'role_id'), null, true, null, 50));
set local role provena_migrator;

select ok(
  pg_temp.dv('stop-3-claim-1', 'outcome') = 'claimed'
  and pg_temp.dv('stop-3-readback-1', 'outcome') = 'unconfirmed'
  and pg_temp.dv('stop-3-claim-2', 'outcome') = 'claimed'
  and pg_temp.dv('stop-3-readback-2', 'outcome') = 'unconfirmed',
  'Sending''s worker claims the suppression stop and records two inconclusive readbacks');
select ok(
  pg_temp.d('thread-2-unconfirmed') #> '{thread,facts,providerStopPending}' = 'true'::jsonb
  and pg_temp.d('thread-2-unconfirmed') #> '{thread,operatorTasks,stopUnconfirmedOpen}' = 'true'::jsonb,
  'TS28: while the stop is unconfirmed the thread shows it pending and names Sending''s open task');
select ok(
  pg_temp.dv('stop-3-readback-3', 'outcome') = 'stopped'
  and (select state = 'done' from app.enrollment_control_transitions where id = pg_temp.k('stop-3'))
  and pg_temp.d('thread-2-settled') #> '{thread,facts,providerStopPending}' = 'false'::jsonb
  and (select row_doc #> '{facts,providerStopPending}'
       from pg_catalog.jsonb_array_elements(pg_temp.d('inbox-2-settled') -> 'rows') as page(row_doc)
       where row_doc ->> 'conversationId' = pg_temp.k('c2')::text) = 'false'::jsonb,
  'a confirmed readback settles the stop and both reads stop showing it pending');
select is(pg_temp.d('thread-2-settled') #> '{thread,operatorTasks,stopUnconfirmedOpen}', 'true'::jsonb,
  'the unconfirmed task stays visible until Sending''s operator closes it');

-- ---------------------------------------------------------------------------
-- R2/X7: the fold carries the close reason with the closing facts
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'ensure9', to_jsonb(made)
from private.ensure_enrollment_conversation(pg_temp.s(9, 'enrollment_id'), pg_temp.tid(900)) as made;
select pg_temp.reply(9, 'd9a', 'First note on the canonical thread.', now() - interval '3 hours');
insert into tr select 'bind9-t', pg_catalog.jsonb_build_object('outcome', b.outcome)
from private.bind_sending_conversation_thread(
  (pg_temp.d('ensure9') ->> 'conversation_id')::uuid, 'decisions-thread-9', pg_temp.tid(30)) as b;
set local role provena_migrator;

-- A same-owner provisional duplicate, built as suites 49 and 135 build it.
insert into app.conversations(id, company_id, role_id, candidacy_id, campaign_id, channel,
  provider_connection_id, status)
select pg_temp.tid(609), conversation.company_id, conversation.role_id,
  conversation.candidacy_id, conversation.campaign_id, conversation.channel,
  conversation.provider_connection_id, 'open'
from app.conversations as conversation
where conversation.id = (pg_temp.d('ensure9') ->> 'conversation_id')::uuid;
update app.enrollment_conversations set conversation_id = pg_temp.tid(609)
where conversation_id = (pg_temp.d('ensure9') ->> 'conversation_id')::uuid;

set local role provena_worker;
select pg_temp.reply(9, 'd9b', 'Second note, on the duplicate.', now() - interval '1 hour');
set local role provena_migrator;
select pg_temp.keep_thread('c9s', pg_temp.tid(609));
set local role provena_web;
insert into tr select 'dc-9s', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c9s'), pg_temp.kn('c9s'), pg_temp.tid(5601), pg_temp.tid(900), '["too_junior"]', null) as r;
set local role provena_worker;
insert into tr select 'bind9-s', pg_catalog.jsonb_build_object('outcome', b.outcome)
from private.bind_sending_conversation_thread(pg_temp.tid(609), 'decisions-thread-9', pg_temp.tid(30)) as b;
set local role provena_migrator;

select ok(
  pg_temp.dv('dc-9s', 'outcome') = 'declined'
  and pg_temp.dv('bind9-t', 'outcome') = 'bound' and pg_temp.dv('bind9-s', 'outcome') = 'merged'
  and not exists(select 1 from app.conversations where id = pg_temp.tid(609)),
  'X7: binding merges the declined duplicate into the canonical thread without a constraint error');
select ok(
  (select conversation.close_outcome = 'declined' and conversation.handled_by_member_id = pg_temp.tid(12)
     and conversation.close_reason_summary = 'too_junior' and conversation.close_reason_source = 'chip'
     and conversation.reopened_from_outcome = 'declined'
   from app.conversations as conversation
   where conversation.id = (pg_temp.d('ensure9') ->> 'conversation_id')::uuid),
  'R2: the close reason travels with the closing facts from the handled side');

-- ---------------------------------------------------------------------------
-- A closing chip is standard against its own outcome's set
--
-- Each closing command allows only its own six codes, so a cross-set chip
-- cannot be written through one and is written here directly. The read is the
-- side that has to hold for ever: the feedback row is immutable, so a chip
-- labelled against a merged set of all twelve would break this thread's read
-- for good.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
-- The row is immutable, which is the point: only the trigger being lifted here
-- lets a cross-set chip exist at all.
alter table app.feedback_events disable trigger feedback_events_immutable;
update app.feedback_events as feedback_row
set structured_feedback_json = pg_catalog.jsonb_set(
  feedback_row.structured_feedback_json, '{chips}', '["too_senior"]'::jsonb)
where feedback_row.kind = 'candidate_not_interested'
  and feedback_row.source_id in (
    select message_row.id from app.messages as message_row
    where message_row.conversation_id = pg_temp.k('c2'));
alter table app.feedback_events enable trigger feedback_events_immutable;
set local role provena_web;
insert into tr values ('thread-2-cross-set',
  private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c2')));
set local role provena_migrator;

select is(pg_temp.d('thread-2-cross-set') #> '{thread,closing,chips}',
  '[{"code": "too_senior", "kind": "anti_pattern", "label": null}]'::jsonb,
  'a Decline code on a not-interested close is not labelled standard: each outcome is read against its own six');

select * from finish();
rollback;
