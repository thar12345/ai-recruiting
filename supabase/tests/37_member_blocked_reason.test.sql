begin;

select plan(41);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260907020840'
      and minimum_runtime_revision = '20260904200000'
      and release_sha is null
  ),
  'M1 advances the head while preserving the effective runtime floor'
);

select ok(
  not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = 'app.campaign_memberships'::regclass
      and not attisdropped
      and attname in ('personalized_hook', 'personalization_ai_run_id')
  ),
  'memberships carry neither unused personalization column'
);

select ok(
  not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.campaign_memberships'::regclass
      and conname = 'campaign_memberships_personalization_ai_run_id_fkey'
  ),
  'dropping personalization removes its AI-run foreign key'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_proc
    where oid = 'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)'::regprocedure
      and proowner = 'provena_migrator'::regrole
      and prosecdef and proconfig = array['search_path=""']::text[]
  ),
  'the replacement preserves the migrator-owned empty-path security-definer door'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)',
    'EXECUTE'
  ),
  'the web runtime retains its exact suppression grant'
);

select ok(
  not exists (
    select 1 from pg_catalog.unnest(array[
      'public', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_worker', 'provena_backup'
    ]) as forbidden(role_name)
    where pg_catalog.has_function_privilege(
      forbidden.role_name,
      'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)',
      'EXECUTE'
    )
  ),
  'the replacement grants no API, Auth, worker or backup access'
);

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_class
   where oid in ('app.campaign_memberships'::regclass, 'app.contact_safety_checks'::regclass)
     and relrowsecurity),
  2,
  'both changed tables retain row-level security'
);

select ok(
  pg_catalog.has_table_privilege('provena_backup', 'app.campaign_memberships', 'SELECT')
  and pg_catalog.has_table_privilege('provena_backup', 'app.contact_safety_checks', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_web', 'app.campaign_memberships', 'INSERT')
  and not pg_catalog.has_table_privilege('provena_worker', 'app.campaign_memberships', 'UPDATE'),
  'existing backup reads and runtime default-deny writes are preserved'
);

insert into auth.users (id) values ('00000000-0000-4000-8000-000000003701');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values ('00000000-0000-4000-8000-000000003711',
  '00000000-0000-4000-8000-000000003701', 'm1-cpl@example.test', 'M1 synthetic CPL');

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values
  ('00000000-0000-4000-8000-000000003721', 'M1 target Company', 'm1-target', 'UTC',
    '00000000-0000-4000-8000-000000003711'),
  ('00000000-0000-4000-8000-000000003722', 'M1 other Company', 'm1-other', 'UTC',
    '00000000-0000-4000-8000-000000003711');

insert into app.people (id, full_name)
values ('00000000-0000-4000-8000-000000003731', 'M1 synthetic Person');
insert into app.contact_methods (
  id, person_id, kind, classification, value, normalized_value,
  verification_status, verified_at, first_seen_at, last_seen_at
) values (
  '00000000-0000-4000-8000-000000003741', '00000000-0000-4000-8000-000000003731',
  'email', 'personal', 'm1-person@example.test', 'm1-person@example.test',
  'verified', now(), now(), now()
);

-- These are upstream-only synthetic fixtures. No production publication door
-- is used by this fixture. One Person appears in four target Roles, another Company and a
-- completed-control Role; each candidacy has its real legal history.
create temporary table m1_members (
  slot integer primary key,
  initial_status app.campaign_member_status not null,
  company_id uuid not null,
  role_id uuid not null default pg_catalog.gen_random_uuid(),
  candidacy_id uuid not null default pg_catalog.gen_random_uuid(),
  state_event_id uuid not null default pg_catalog.gen_random_uuid(),
  campaign_id uuid not null default pg_catalog.gen_random_uuid(),
  version_id uuid not null default pg_catalog.gen_random_uuid(),
  batch_id uuid not null default pg_catalog.gen_random_uuid(),
  membership_id uuid not null default pg_catalog.gen_random_uuid()
) on commit drop;
insert into m1_members (slot, initial_status, company_id)
select slot, status::app.campaign_member_status,
  case when slot = 5 then '00000000-0000-4000-8000-000000003722'::uuid
    else '00000000-0000-4000-8000-000000003721'::uuid end
from (values (1, 'pending_enrichment'), (2, 'email_eligible'), (3, 'linkedin_only'),
  (4, 'enrolled'), (5, 'email_eligible'), (6, 'completed')) as states(slot, status);

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
select role_id, company_id, 'M1 synthetic Role ' || slot, 'active', 'UTC',
  '00000000-0000-4000-8000-000000003711' from m1_members;
insert into app.campaigns (id, company_id, role_id, created_by_member_id)
select campaign_id, company_id, role_id, '00000000-0000-4000-8000-000000003711'
from m1_members;
insert into app.campaign_versions (
  id, campaign_id, company_id, version_number, schema_version,
  created_by_member_id, origin, content_hash
)
select version_id, campaign_id, company_id, 1, 1,
  '00000000-0000-4000-8000-000000003711', 'cpl_edited', pg_catalog.repeat('a', 64)
from m1_members;
insert into app.campaign_steps (
  campaign_version_id, position, day_offset, subject_template, body_template,
  template_variables_json
)
select version_id, step.position, step.day_offset, step.subject, '<p>Synthetic copy.</p>', '[]'::jsonb
from m1_members cross join (values (1, 0, 'Synthetic subject'), (2, 3, null))
  as step(position, day_offset, subject);
update app.campaigns as campaign set current_version_id = fixture.version_id
from m1_members as fixture where campaign.id = fixture.campaign_id;

insert into app.candidacies (
  id, role_id, person_id, current_pipeline_state, current_state_event_id, surfaced_at
)
select candidacy_id, role_id, '00000000-0000-4000-8000-000000003731',
  'published', state_event_id, now() from m1_members;
insert into app.campaign_publication_batches (
  id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key, confirmed_at, request_hash
)
select batch_id, campaign_id, version_id, '00000000-0000-4000-8000-000000003711',
  'm1-fixture-' || slot, now(), private.campaign_publication_request_hash(array[candidacy_id]) from m1_members;
insert into app.campaign_memberships (
  id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id, role_id,
  person_id, status, selected_contact_method_id, linkedin_only_at, published_at
)
select membership_id, campaign_id, version_id, batch_id, candidacy_id, role_id,
  '00000000-0000-4000-8000-000000003731', initial_status,
  case when slot in (2, 4, 5) then '00000000-0000-4000-8000-000000003741'::uuid end,
  case when slot = 3 then now() end, now() from m1_members;
insert into app.candidate_state_events (
  id, candidacy_id, sequence_number, role_id, company_id, from_state, to_state,
  actor_kind, actor_member_id, source_type, source_id, occurred_at
)
select case when step.n = 3 then state_event_id else pg_catalog.gen_random_uuid() end,
  candidacy_id, step.n, role_id, company_id,
  step.from_state::app.candidate_pipeline_state, step.to_state::app.candidate_pipeline_state,
  'member', '00000000-0000-4000-8000-000000003711',
  case when step.n = 3 then 'campaign_membership' else 'pgtap_m1_fixture' end,
  case when step.n = 3 then membership_id end, now()
from m1_members cross join (values (1, null, 'surfaced'),
  (2, 'surfaced', 'cpl_approved'), (3, 'cpl_approved', 'published'))
  as step(n, from_state, to_state)
order by slot, step.n;

select lives_ok('set constraints all immediate',
  'synthetic membership fixtures satisfy every deferred ownership and history guard');

-- Exercise both directions of both new checks against the completed-control
-- membership, then restore it before exercising the suppression cascade.
select lives_ok(pg_catalog.format(
  'update app.campaign_memberships set status = ''blocked'', blocked_reason = %L, selected_contact_method_id = null where id = %L::uuid',
  reason, (select membership_id from m1_members where slot = 6)),
  'a cleared selection accepts known reason ' || reason)
from pg_catalog.unnest(array['suppressed', 'send_check_blocked', 'send_check_unavailable',
  'lead_rejected', 'email_bounced']) as reasons(reason);

select lives_ok(pg_catalog.format(
  'update app.campaign_memberships set status = ''blocked'', blocked_reason = %L, selected_contact_method_id = ''00000000-0000-4000-8000-000000003741'' where id = %L::uuid',
  reason, (select membership_id from m1_members where slot = 6)),
  'a still-valid selected contact survives reason ' || reason)
from pg_catalog.unnest(array['suppressed', 'send_check_blocked', 'send_check_unavailable',
  'lead_rejected']) as reasons(reason);

select throws_ok(
  'update app.campaign_memberships set blocked_reason = ''unknown_provider_status'' where id = (select membership_id from m1_members where slot = 6)',
  '23514', null, 'an unknown blocked reason is refused');
select throws_ok(
  'update app.campaign_memberships set blocked_reason = '''' where id = (select membership_id from m1_members where slot = 6)',
  '23514', null, 'an empty blocked reason is refused');
select throws_ok(
  'update app.campaign_memberships set blocked_reason = null where id = (select membership_id from m1_members where slot = 6)',
  '23514', null, 'blocked status still requires a reason');
select throws_ok(
  'update app.campaign_memberships set blocked_reason = ''email_bounced'' where id = (select membership_id from m1_members where slot = 6)',
  '23514', null, 'a selected address cannot become email_bounced');
select lives_ok(
  'update app.campaign_memberships set blocked_reason = ''email_bounced'', selected_contact_method_id = null where id = (select membership_id from m1_members where slot = 6)',
  'bounce and cleared selection can be written atomically');
select throws_ok(
  'update app.campaign_memberships set selected_contact_method_id = ''00000000-0000-4000-8000-000000003741'' where id = (select membership_id from m1_members where slot = 6)',
  '23514', null, 'a bounced membership cannot regain a selected contact');
select throws_ok(
  'update app.campaign_memberships set status = ''pending_enrichment'', blocked_reason = ''unknown_provider_status'' where id = (select membership_id from m1_members where slot = 6)',
  '23514', null, 'the reason vocabulary also applies outside blocked status');
select lives_ok(
  'update app.campaign_memberships set status = ''completed'', blocked_reason = null where id = (select membership_id from m1_members where slot = 6)',
  'a nonblocked membership can have no reason and no selection');
select throws_ok(
  'update app.campaign_memberships set selected_contact_method_id = null where id = (select membership_id from m1_members where slot = 2)',
  '23514', null, 'eligible membership still requires a selected contact');
select throws_ok(
  'update app.campaign_memberships set selected_contact_method_id = ''00000000-0000-4000-8000-000000003741'' where id = (select membership_id from m1_members where slot = 3)',
  '23514', null, 'LinkedIn-only membership still requires a cleared selection');

select lives_ok(pg_catalog.format(
  'insert into app.contact_safety_checks (company_id, role_id, person_id, candidacy_id, phase, outcome, checked_identifier_hashes_json, checked_at, correlation_id) select company_id, role_id, ''00000000-0000-4000-8000-000000003731'', candidacy_id, %L, ''allowed'', ''[]''::jsonb, now(), pg_catalog.gen_random_uuid() from m1_members where slot = 1',
  phase), 'a safety record admits phase ' || phase)
from pg_catalog.unnest(array['publish', 'send']) as phases(phase);
select throws_ok(
  'insert into app.contact_safety_checks (company_id, role_id, person_id, candidacy_id, phase, outcome, checked_identifier_hashes_json, checked_at, correlation_id) select company_id, role_id, ''00000000-0000-4000-8000-000000003731'', candidacy_id, ''surface'', ''allowed'', ''[]''::jsonb, now(), pg_catalog.gen_random_uuid() from m1_members where slot = 1',
  '23514', null,
  'a surface safety proof requires exact sourcing-result provenance');
select throws_ok(
  'update app.contact_safety_checks set phase = ''unknown_gate'' where role_id = (select role_id from m1_members where slot = 1)',
  '23514', null, 'an unknown safety phase remains refused');

create temporary table m1_before as select pg_catalog.count(*)::integer as outbox_count
from app.outbox_events;
select is(
  (select outcome from private.apply_company_suppression(
    '00000000-0000-4000-8000-000000003711', '00000000-0000-4000-8000-000000003701',
    '00000000-0000-4000-8000-000000003721', 'M1 synthetic Person', 'manual', 'cpl_manual',
    '[{"kind":"email","rawValue":"m1-person@example.test","normalizedValue":"m1-person@example.test"}]'::jsonb,
    now(), '00000000-0000-4000-8000-000000003751')),
  'created', 'suppression succeeds across pending, eligible, LinkedIn-only and enrolled fixtures');
select is(
  (select pg_catalog.count(*)::integer from app.campaign_memberships as member
   join m1_members as fixture on fixture.membership_id = member.id
   where fixture.slot <= 4 and member.status = 'blocked' and member.blocked_reason = 'suppressed'),
  4, 'every touched membership is blocked with the canonical suppressed reason');
select is(
  (select pg_catalog.count(*)::integer from app.campaign_memberships as member
   join m1_members as fixture on fixture.membership_id = member.id
   where fixture.slot in (2, 4) and member.selected_contact_method_id = '00000000-0000-4000-8000-000000003741'),
  2, 'suppression retains the eligible and enrolled members selected valid contact');
select ok(
  (select member.linkedin_only_at is not null and member.selected_contact_method_id is null
   from app.campaign_memberships as member join m1_members as fixture on fixture.membership_id = member.id
   where fixture.slot = 3),
  'suppression preserves the LinkedIn-only evidence without inventing an email');
select ok(
  (select member.status = 'email_eligible' and member.blocked_reason is null
     and member.selected_contact_method_id = '00000000-0000-4000-8000-000000003741'
   from app.campaign_memberships as member join m1_members as fixture on fixture.membership_id = member.id
   where fixture.slot = 5),
  'the same Person membership in another Company stays untouched');
select ok(
  (select member.status = 'completed' and member.blocked_reason is null
   from app.campaign_memberships as member join m1_members as fixture on fixture.membership_id = member.id
   where fixture.slot = 6),
  'an already-completed membership is not rewritten by suppression');
select is(
  (select stopped_sequence_member_count from private.apply_company_suppression(
    '00000000-0000-4000-8000-000000003711', '00000000-0000-4000-8000-000000003701',
    '00000000-0000-4000-8000-000000003721', 'M1 synthetic Person', 'manual', 'cpl_manual',
    '[{"kind":"email","rawValue":"m1-person@example.test","normalizedValue":"m1-person@example.test"}]'::jsonb,
    now(), '00000000-0000-4000-8000-000000003752')),
  0, 'repeated suppression does not stop any membership a second time');
select is(
  (select pg_catalog.count(*)::integer from app.outbox_events),
  (select outbox_count from m1_before),
  'M1 suppression appends no new provider or publication work');
select lives_ok('set constraints all immediate',
  'the suppression result remains coherent with all ownership constraints');

reset role;
select * from finish();
rollback;
