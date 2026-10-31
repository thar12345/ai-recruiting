begin;
select no_plan();
grant provena_web to postgres with inherit false, set true;

create function pg_temp.pub_id(n integer) returns uuid language sql immutable as $fn$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values(pg_temp.pub_id(38001)),(pg_temp.pub_id(38002));
set local role provena_migrator;
select ok(exists(select 1 from app.schema_revisions where revision = '20260907023923'
  and minimum_runtime_revision = '20260904200000'), 'M2 advances MAX without raising runtime minima');
select ok((select relrowsecurity from pg_catalog.pg_class where oid = 'app.campaign_batch_dismissals'::regclass), 'dismissals enable RLS');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.campaign_batch_dismissals', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_web', 'app.campaign_batch_dismissals', 'INSERT'), 'dismissals retain backup read and default-deny product access');
select ok(not exists(select 1 from pg_catalog.unnest(array['normalize_email(text)', 'normalize_linkedin_url(text)',
  'find_person_suppression(uuid,uuid)', 'find_suppression_person_ids(uuid,uuid,jsonb)',
  'contact_identifier_nfkc(text)', 'contact_identifier_lower(text)', 'contact_identifier_cased(text)',
  'contact_identifier_case_ignorable(text)', 'contact_identifier_letter_or_number(text)',
  'contact_identifier_characters_valid(text,text)', 'contact_identifier_host_valid(text)']) as helper(signature)
  cross join pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','anon','authenticated','service_role']) as caller(name)
  where pg_catalog.has_function_privilege(caller.name, 'private.' || helper.signature, 'EXECUTE')), 'normalizers and identifier matching have no runtime grant');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc where oid in (
  'private.publish_campaign_members(uuid,uuid,uuid,uuid[],text,uuid)'::regprocedure,
  'private.load_ready_pool(uuid,uuid,uuid)'::regprocedure,
  'private.load_campaign_members(uuid,uuid,uuid,integer,integer)'::regprocedure,
  'private.load_campaign_publication_batches(uuid,uuid,uuid)'::regprocedure,
  'private.dismiss_publication_batch_summary(uuid,uuid,uuid)'::regprocedure)
  and proowner = 'provena_migrator'::regrole and prosecdef and proconfig = array['search_path=""']::text[]), 5,
  'all five publication doors are migrator-owned empty-path definers');
select ok(private.publication_exclusions_v1_valid('{"schemaVersion":1,"excluded":[]}'), 'canonical empty exclusions are valid');
select ok(not private.publication_exclusions_v1_valid('[]') and not private.publication_exclusions_v1_valid('{"schemaVersion":2,"excluded":[]}')
  and not private.publication_exclusions_v1_valid('{"schemaVersion":1,"excluded":[],"name":"private"}'), 'unversioned, future and personal-data exclusion documents are refused');

insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.pub_id(38011),pg_temp.pub_id(38001),'publish-cpl@example.test','Publish synthetic CPL'),
  (pg_temp.pub_id(38012),pg_temp.pub_id(38002),'publish-other@example.test','Other synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.pub_id(38021),'Publish synthetic Company','publication-test','UTC',pg_temp.pub_id(38011)),
  (pg_temp.pub_id(38022),'Other synthetic Company','publication-other-test','UTC',pg_temp.pub_id(38011));
create temporary table pub_roles(slot integer primary key, role_id uuid, brain_id uuid, brain_version_id uuid, campaign_id uuid, version_id uuid) on commit drop;
insert into pub_roles select n,pg_temp.pub_id(38100+n),pg_temp.pub_id(38200+n),pg_temp.pub_id(38300+n),pg_temp.pub_id(38400+n),pg_temp.pub_id(38500+n)
  from pg_catalog.generate_series(1,12) as slots(n);
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
  select role_id,case when slot=12 then pg_temp.pub_id(38022) else pg_temp.pub_id(38021) end,
    'Publication Role ' || slot,'active','UTC',pg_temp.pub_id(38011) from pub_roles;
insert into app.role_brains(id,role_id) select brain_id,role_id from pub_roles;
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
  select brain_version_id,brain_id,1,'human_edit',1,'publication-synthetic-brain','{}',pg_temp.pub_id(38011) from pub_roles;
update app.role_brains as brain set current_version_id=fixture.brain_version_id,latest_approved_version_id=fixture.brain_version_id
  from pub_roles as fixture where brain.id=fixture.brain_id;
insert into app.campaigns(id,company_id,role_id,created_by_member_id)
  select campaign_id,case when slot=12 then pg_temp.pub_id(38022) else pg_temp.pub_id(38021) end,role_id,pg_temp.pub_id(38011) from pub_roles where slot<>3;
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
  select version_id,campaign_id,case when slot=12 then pg_temp.pub_id(38022) else pg_temp.pub_id(38021) end,1,1,pg_temp.pub_id(38011),'cpl_edited',pg_catalog.repeat('a',64) from pub_roles where slot<>3;
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
  select version_id,step.n,step.day_offset,step.subject,'<p>Synthetic copy.</p>','[]'
  from pub_roles cross join(values(1,0,'Synthetic subject'),(2,3,null)) as step(n,day_offset,subject) where slot<>3;
update app.campaigns as campaign set current_version_id=fixture.version_id,client_reviewed_version_id=fixture.version_id,
  client_reviewed_by_member_id=pg_temp.pub_id(38011),client_reviewed_at=now() from pub_roles as fixture where campaign.id=fixture.campaign_id;
update app.roles set status='archived', archived_at=now() where id=pg_temp.pub_id(38102);
update app.campaigns set status='archived', archived_at=now() where id=pg_temp.pub_id(38404);
update app.role_brains set latest_approved_version_id=null where id=pg_temp.pub_id(38205);
update app.campaigns set client_reviewed_version_id=null,client_reviewed_by_member_id=null,client_reviewed_at=null where id=pg_temp.pub_id(38406);

create temporary table pub_candidates(slot integer primary key, person_id uuid, candidacy_id uuid) on commit drop;
insert into pub_candidates select n,pg_temp.pub_id(38600+n),null from pg_catalog.generate_series(1,8) as slots(n);
insert into app.people(id,full_name) select person_id,'Synthetic Person ' || slot from pub_candidates;
update pub_candidates as fixture set candidacy_id=opened.candidacy_id from (
  select fixture.slot,result.candidacy_id from pub_candidates as fixture cross join lateral private.open_candidacy(
    case when fixture.slot=8 then pg_temp.pub_id(38112) else pg_temp.pub_id(38101) end,
    fixture.person_id,'system',null,null,null,null,'publication_fixture',null,now(),null,null) as result
) as opened where fixture.slot=opened.slot;
select transitioned.outcome from pub_candidates as fixture cross join lateral private.transition_candidate(
  fixture.candidacy_id,'cpl_approved','member',pg_temp.pub_id(38011),null,null,null,'review_action',null,null,null,now(),null,null,null) as transitioned where fixture.slot<>5;
-- The Ready dialog promises newest first; tier is displayed, not an ordering key.
update app.candidacies as candidacy
set current_tier = case fixture.slot when 1 then 1 when 2 then 3 else 2 end,
    updated_at = case fixture.slot
      when 1 then '2026-01-01T00:00:00Z'::timestamptz
      when 2 then '2026-01-03T00:00:00Z'::timestamptz
      else '2026-01-02T00:00:00Z'::timestamptz end
from pub_candidates as fixture
where candidacy.id = fixture.candidacy_id and fixture.slot in (1,2,3);
select is(
  (select pg_catalog.array_agg((ready.row_json->>'candidacyId')::uuid order by ready.ordinality)
   from private.load_ready_pool(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101))
     with ordinality as ready(outcome,row_json,ordinality)
   where ready.row_json->>'candidacyId' in
     (select candidacy_id::text from pub_candidates where slot in (1,2,3))),
  array[(select candidacy_id from pub_candidates where slot=2),
        (select candidacy_id from pub_candidates where slot=3),
        (select candidacy_id from pub_candidates where slot=1)],
  'Ready pool returns newest updates first regardless of tier');
update app.candidacies set updated_at='2026-01-03T00:00:00Z'::timestamptz
where id=(select candidacy_id from pub_candidates where slot=3);
select is(
  (select pg_catalog.array_agg((ready.row_json->>'candidacyId')::uuid order by ready.ordinality)
   from private.load_ready_pool(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101))
     with ordinality as ready(outcome,row_json,ordinality)
   where ready.row_json->>'candidacyId' in
     (select candidacy_id::text from pub_candidates where slot in (1,2,3))),
  array(select candidacy_id from pub_candidates where slot in (2,3) order by candidacy_id)
    || array[(select candidacy_id from pub_candidates where slot=1)],
  'Ready pool breaks equal update timestamps by candidacy id');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at)
  select person_id,'linkedin_url','https://www.linkedin.com/in/pub-shared/?original=source', 'legacy-pub-' || slot, now(), now()
  from pub_candidates where slot in(1,2,4);
insert into app.contact_methods(person_id,kind,classification,value,normalized_value,verification_status,first_seen_at,last_seen_at)
  select person_id,'email','personal','PUB+original@example.test','pub+original@example.test','unverified',now(),now()
  from pub_candidates where slot in(1,2);
create function pg_temp.pub(role_slot integer, candidate_slots integer[], key_value integer)
returns table(outcome text,batch_id uuid,published_count integer,excluded_json jsonb,campaign_version_id uuid)
language sql volatile as $fn$
  select * from private.publish_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38100+role_slot),
    array(select candidacy_id from pub_candidates where slot=any(candidate_slots) order by candidacy_id),pg_temp.pub_id(key_value)::text,pg_temp.pub_id(38999));
$fn$;
grant select on pub_candidates to provena_web;
grant execute on function pg_temp.pub(integer,integer[],integer) to provena_web;
set local role provena_migrator;

select is((select outcome from private.publish_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38002),pg_temp.pub_id(38101),array[pg_temp.pub_id(1)],'key',pg_temp.pub_id(38999))), 'actor_forbidden', 'forged active Member pair is refused');
select is((select outcome from private.publish_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101),'{}'::uuid[],'key',pg_temp.pub_id(38999))), 'invalid_request', 'empty selection is refused');
select is((select outcome from private.publish_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101),array[pg_temp.pub_id(1),pg_temp.pub_id(1)],'key',pg_temp.pub_id(38999))), 'invalid_request', 'duplicate UUIDs are refused');
select is((select outcome from private.publish_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101),array(select pg_temp.pub_id(n) from generate_series(1,501) as s(n)),'key',pg_temp.pub_id(38999))), 'invalid_request', 'selection above 500 is refused');
select is((select outcome from pg_temp.pub(99,array[1],38801)), 'role_not_found', 'missing Role is refused');
select is((select outcome from pg_temp.pub(2,array[1],38801)), 'role_not_found', 'archived Role is refused');
select is((select outcome from pg_temp.pub(3,array[1],38801)), 'campaign_not_found', 'missing campaign is refused');
select is((select outcome from pg_temp.pub(4,array[1],38801)), 'campaign_archived', 'archived campaign is refused');
select is((select outcome from pg_temp.pub(5,array[1],38801)), 'role_brain_not_approved', 'missing exact Brain approval is refused before candidacy eligibility');
select is((select outcome from pg_temp.pub(6,array[1],38801)), 'client_review_required', 'missing review is refused before candidacy eligibility');
select is((select outcome from pg_temp.pub(1,array[1,8],38801)), 'invalid_request', 'one foreign-Role candidacy refuses the whole selection');
select is((select count(*)::integer from app.campaign_memberships where role_id=pg_temp.pub_id(38101)),0,'whole-request refusal creates no member');
select is((select count(*)::integer from app.contact_safety_checks where role_id=pg_temp.pub_id(38101)),0,'whole-request refusal creates no safety checks');

set local role provena_web;
select outcome,batch_id as initial_batch from pg_temp.pub(1,array[1,2,3],38801) \gset
set local role provena_migrator;
select is(:'outcome'::text,'published','three-member publication succeeds without a warmed domain or mailbox');
select is((select count(*)::integer from app.campaign_memberships where publication_batch_id=:'initial_batch'::uuid and status='pending_enrichment'),3,'three pending memberships share one immutable batch');
select is((select count(*)::integer from app.candidate_state_events as event join app.campaign_memberships as membership
  on membership.id=event.source_id and membership.candidacy_id=event.candidacy_id where membership.publication_batch_id=:'initial_batch'::uuid
  and event.source_type='campaign_membership' and event.from_state='cpl_approved' and event.to_state='published'),3,'every published transition is sourced by its own membership');
select is((select count(*)::integer from app.contact_safety_checks where role_id=pg_temp.pub_id(38101) and phase='publish'),3,'one safety check is stored per requested ID');
select is((select count(*)::integer from app.outbox_events where aggregate_id=:'initial_batch'::uuid),1,'one initial enrichment event is durable');
select ok((select event_type='provena/publication.enrich.requested.v1' and aggregate_type='campaign_publication_batch'
  and idempotency_key='publication.enrich.requested.v1:' || aggregate_id::text and payload_schema_version=1
  and payload_json=pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',id,'recordId',aggregate_id,
    'companyId',pg_temp.pub_id(38021),'roleId',pg_temp.pub_id(38101),'candidacyId',null,'causationId',null,'correlationId',pg_temp.pub_id(38999))
  from app.outbox_events where aggregate_id=:'initial_batch'::uuid),'generation-zero envelope pins exact outbox/batch UUID and identifiers only');
select is((select count(*)::integer from app.audit_events where resource_id=pg_temp.pub_id(38401) and action='campaign.members_published'),1,'one redacted publication audit is stored');
select ok(not exists(select 1 from app.contact_safety_checks as safety cross join lateral jsonb_array_elements(safety.checked_identifier_hashes_json) as hash
  where safety.role_id=pg_temp.pub_id(38101) and ((select count(*) from jsonb_object_keys(hash))<>2 or hash->>'sha256' !~ '^[0-9a-f]{64}$')),'safety evidence contains only kind and checksum');
select is((select batch_id from pg_temp.pub(1,array[3,2,1],38801)),:'initial_batch'::uuid,'same key and reordered selection replay the exact batch');
select is((select outcome from pg_temp.pub(1,array[1,2],38801)),'idempotency_conflict','same key and different selection conflict');
select is((select outcome from pg_temp.pub(1,array[1,2,3],38802)),'nothing_published','a different key excludes every already-published member');
select is((select excluded_json from pg_temp.pub(1,array[1],38803)),jsonb_build_object('schemaVersion',1,'excluded',jsonb_build_array(jsonb_build_object('candidacyId',(select candidacy_id from pub_candidates where slot=1),'reason','already_published'))),'all-excluded outcome preserves its closed reason');
select is((select count(*)::integer from app.campaign_publication_batches where campaign_id=pg_temp.pub_id(38401)),1,'all-excluded attempts create no batch');
select is((select outcome from pg_temp.pub(1,array[5],38804)),'nothing_published','a surfaced candidate is excluded from Ready pool');
select is((select count(*)::integer from app.contact_safety_checks where candidacy_id=(select candidacy_id from pub_candidates where slot=5)),1,'an ineligible requested candidacy still has a safety check');
select is((select outcome from pg_temp.pub(1,array[5],38804)),'nothing_published','repeating an all-excluded key is a new attempt');
select is((select count(*)::integer from app.contact_safety_checks where candidacy_id=(select candidacy_id from pub_candidates where slot=5)),2,'all-excluded repeat records its second attempt');

-- Forward matching and reverse matching share full-URL/slug and plus-tag forms.
select is((select outcome from private.apply_company_suppression(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38021),'Synthetic subject','manual','manual',
  '[{"kind":"linkedin_url","rawValue":"linkedin.com/in/pub-shared","normalizedValue":"linkedin.com/in/pub-shared"}]',now(),pg_temp.pub_id(38999))),'created','normalized reverse suppression accepts the same profile in compact form');
select is((select count(*)::integer from app.campaign_memberships where publication_batch_id=:'initial_batch'::uuid and status='blocked' and blocked_reason='suppressed'),2,'all matching Persons are blocked, never only the first one');
select is((select outcome from pg_temp.pub(1,array[4,6],38805)),'published','mixed selection publishes only its eligible candidacy');
select is((select count(*)::integer from app.campaign_memberships where candidacy_id=(select candidacy_id from pub_candidates where slot=4)),0,'suppressed Ready candidate never gains a membership');
select ok((select row_json->'suppression' is not null and row_json->'suppression'<>'null'::jsonb from private.load_ready_pool(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101)) where row_json->>'candidacyId'=(select candidacy_id::text from pub_candidates where slot=4)),'Ready preview uses the same suppression match');

-- A failed safety helper and a refused required transition are both atomic.
set local role provena_migrator;
create temporary table publication_helper_backup as select pg_catalog.pg_get_functiondef(
  'private.find_person_suppression(uuid,uuid)'::regprocedure) as definition;
create or replace function private.find_person_suppression(p_company_id uuid, p_person_id uuid)
returns uuid language plpgsql stable set search_path = '' as $fault$
begin raise exception 'synthetic helper failure'; end
$fault$;
set local role provena_migrator;
select is((select outcome from pg_temp.pub(1,array[7],38807)), 'check_unavailable', 'a safety helper failure refuses the whole publication');
select is((select count(*)::integer from app.campaign_memberships where candidacy_id=(select candidacy_id from pub_candidates where slot=7)),0,'helper failure creates no member');
select is((select count(*)::integer from app.contact_safety_checks where candidacy_id=(select candidacy_id from pub_candidates where slot=7)),0,'helper failure creates no safety evidence');
select is((select count(*)::integer from app.contact_safety_subjects where subject_kind='person' and subject_key=pg_temp.pub_id(38607)::text),0,'helper failure rolls back preliminary safety-subject insertion');
set local role provena_migrator;
do $restore$ begin execute(select definition from publication_helper_backup); end $restore$;
create function pg_temp.drop_publication_insert() returns trigger language plpgsql as $fault$
begin return null; end
$fault$;
create trigger publication_test_drop_member before insert on app.campaign_memberships
  for each row execute function pg_temp.drop_publication_insert();
set local role provena_migrator;
select throws_ok($test$select * from pg_temp.pub(1,array[7],38808)$test$, '23514', 'publication transition refused', 'a required transition that did not happen aborts publication');
select is((select count(*)::integer from app.campaign_publication_batches where idempotency_key=pg_temp.pub_id(38808)::text),0,'required-transition failure rolls back its batch');
select is((select count(*)::integer from app.outbox_events where aggregate_id in(select id from app.campaign_publication_batches where idempotency_key=pg_temp.pub_id(38808)::text)),0,'required-transition failure creates no outbox');
set local role provena_migrator;
drop trigger publication_test_drop_member on app.campaign_memberships;
set local role provena_migrator;
select is((select outcome from private.transition_candidate((select candidacy_id from pub_candidates where slot=7),
  'published','member',pg_temp.pub_id(38011),null,null,null,'campaign_membership',
  (select id from app.campaign_memberships where candidacy_id=(select candidacy_id from pub_candidates where slot=1)),null,null,now(),null,null,null)),
  'source_conflict','another candidacy membership cannot authorize publication');

-- Reviewed launched and paused campaigns remain eligible; no provider exists.
set local role provena_migrator;
insert into pub_candidates select n,pg_temp.pub_id(38600+n),null from pg_catalog.generate_series(9,10) as slots(n);
insert into app.people(id,full_name) select person_id,'Synthetic state Person ' || slot from pub_candidates where slot in(9,10);
update pub_candidates as fixture set candidacy_id=opened.candidacy_id from (
  select fixture.slot,result.candidacy_id from pub_candidates as fixture cross join lateral private.open_candidacy(
    pg_temp.pub_id(38100+fixture.slot),fixture.person_id,'system',null,null,null,null,'publication_fixture',null,now(),null,null) as result
  where fixture.slot in(9,10)) as opened where fixture.slot=opened.slot;
do $approve$ declare fixture record; begin
  for fixture in select candidacy_id from pub_candidates where slot in(9,10) loop
    perform private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.pub_id(38011),null,null,null,'review_action',null,null,null,now(),null,null,null);
  end loop;
end $approve$;
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.pub_id(38990),'instantly','global','global','Synthetic Instantly','connected',
  '{}','{}',now(),pg_temp.pub_id(38011));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provisioning_started_at,created_by_member_id)
values(pg_temp.pub_id(38991),pg_temp.pub_id(38021),pg_temp.pub_id(38109),
  'publish-launched.example','warming',now()-interval '30 days',now()-interval '29 days',
  pg_temp.pub_id(38011));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
    provider_connection_id)
values(pg_temp.pub_id(38992),pg_temp.pub_id(38991),pg_temp.pub_id(38021),'sam',
  'sam@publish-launched.example','Sam','Fixture','Head of Talent','ready',true,
  now()-interval '500 hours',99,pg_temp.pub_id(38990));
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id)
values(pg_temp.pub_id(38993),pg_temp.pub_id(38409),pg_temp.pub_id(38109),
  pg_temp.pub_id(38021),pg_temp.pub_id(38992),pg_temp.pub_id(38990));
update app.campaigns set status=case when id=pg_temp.pub_id(38409) then 'launched'::app.campaign_status else 'paused'::app.campaign_status end,
  launched_version_id=current_version_id,launched_at=now() where id in(pg_temp.pub_id(38409),pg_temp.pub_id(38410));
set local role provena_migrator;
select is((select outcome from pg_temp.pub(9,array[9],38809)),'published','reviewed launched campaign accepts additional members');
select is((select outcome from pg_temp.pub(10,array[10],38810)),'published','reviewed paused campaign accepts additional members');

-- Replay remains authoritative after mutable gates close.
set local role provena_migrator;
update app.campaigns set client_reviewed_version_id=null,client_reviewed_at=null,client_reviewed_by_member_id=null where id=pg_temp.pub_id(38401);
update app.role_brains set latest_approved_version_id=null where id=pg_temp.pub_id(38201);
update app.roles set status='archived', archived_at=now() where id=pg_temp.pub_id(38101);
set local role provena_migrator;
select is((select outcome from pg_temp.pub(1,array[1,2,3],38801)),'replayed','stored replay precedes archive, Brain and review gates');
select is((select outcome from pg_temp.pub(1,array[7],38806)),'role_not_found','a new key still observes closed lifecycle gates');
select is((select (summary_json->>'totalMembers')::integer from private.load_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101),999,50) where summary_json is not null),4,'out-of-range archived page retains full Role total');
select ok((select (summary_json->>'roleArchived')::boolean from private.load_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101),999,50) where summary_json is not null),'history explicitly reports archive');
select is((select count(*)::integer from private.load_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101),999,50) where row_json is not null),0,'out-of-range page invents no member');
select is(private.dismiss_publication_batch_summary(pg_temp.pub_id(38011),pg_temp.pub_id(38001),:'initial_batch'::uuid),'dismissed','CPL may acknowledge an archived batch');
select is(private.dismiss_publication_batch_summary(pg_temp.pub_id(38011),pg_temp.pub_id(38001),:'initial_batch'::uuid),'already_dismissed','acknowledgement is idempotent');
select ok((select (row_json->>'dismissed')::boolean from private.load_campaign_publication_batches(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38101)) where row_json->>'batchId'=:'initial_batch'),'the acknowledging Member sees dismissal');
select ok(not (select (row_json->>'dismissed')::boolean from private.load_campaign_publication_batches(pg_temp.pub_id(38012),pg_temp.pub_id(38002),pg_temp.pub_id(38101)) where row_json->>'batchId'=:'initial_batch'),'another Member keeps their own summary');
select is(private.dismiss_publication_batch_summary(pg_temp.pub_id(38011),pg_temp.pub_id(38002),:'initial_batch'::uuid),'actor_forbidden','dismissal cannot forge an actor pair');
select lives_ok('set constraints all immediate','all new fixture and publication history passes deferred constraints');

-- D16: global base ordering precedes the 50-row page boundary. These are
-- synthetic upstream fixtures, not an additional candidate/publication writer.
set constraints all deferred;
create temporary table pub_ordering(slot integer primary key, person_id uuid, candidacy_id uuid,
  member_id uuid, batch_slot integer, status app.campaign_member_status, full_name text) on commit drop;
insert into pub_ordering
select n,pg_temp.pub_id(39000+n),null,pg_temp.pub_id(39100+n),
  case when n=55 then 3 when n=56 then 1 when n=57 then 4 else 2 end,
  (case when n in(1,2,57) then 'blocked' when n between 3 and 50 then 'pending_enrichment'
    when n=51 then 'linkedin_only' when n=52 then 'email_eligible' when n=53 then 'enrolled'
    else 'completed' end)::app.campaign_member_status,
  case when n=1 then 'Zulu' when n=2 then 'Alpha' when n=3 then ' Same ' when n=4 then 'same'
    when n between 5 and 50 then 'Pending ' || pg_catalog.lpad((51-n)::text,2,'0')
    else 'Synthetic ordered Person ' || n end
from pg_catalog.generate_series(1,57) as slots(n);
insert into app.people(id,full_name) select person_id,full_name from pub_ordering;
update pub_ordering as fixture set candidacy_id=opened.candidacy_id from (
  select fixture.slot,result.candidacy_id from pub_ordering as fixture cross join lateral private.open_candidacy(
    pg_temp.pub_id(38111),fixture.person_id,'system',null,null,null,null,'publication_fixture',null,now(),null,null) as result
) as opened where fixture.slot=opened.slot;
do $approve$ declare fixture record; begin
  for fixture in select candidacy_id from pub_ordering loop
    perform private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.pub_id(38011),null,null,null,'review_action',null,null,null,now(),null,null,null);
  end loop;
end $approve$;
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,
  idempotency_key,confirmed_at,request_hash)
select pg_temp.pub_id(39200+n),pg_temp.pub_id(38411),pg_temp.pub_id(38511),pg_temp.pub_id(38011),
  'synthetic-ordering-' || n,
  case when n=3 then '2026-09-07T00:00:00Z'::timestamptz when n=4 then '2026-09-05T00:00:00Z'::timestamptz
    else '2026-09-06T00:00:00Z'::timestamptz end,
  private.campaign_publication_request_hash(array(select candidacy_id from pub_ordering where batch_slot=n order by candidacy_id))
from pg_catalog.generate_series(1,4) as batches(n);
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
  select pg_temp.pub_id(39300+slot),person_id,'email','personal','synthetic-ordering@example.test',
    'synthetic-ordering@example.test','verified',now(),now(),now() from pub_ordering where status='email_eligible';
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,
  status,selected_contact_method_id,published_at,linkedin_only_at,blocked_reason)
select member_id,pg_temp.pub_id(38411),pg_temp.pub_id(38511),pg_temp.pub_id(39200+batch_slot),candidacy_id,pg_temp.pub_id(38111),person_id,
  status,case when status='email_eligible' then pg_temp.pub_id(39300+slot) end,
  -- Deliberately different from batch order: per-row timestamps are not D16's key.
  '2026-09-08T00:00:00Z'::timestamptz + slot * interval '1 second',
  case when status='linkedin_only' then now() end,
  case when status='blocked' then case when slot=1 then 'email_bounced' else 'suppressed' end end
from pub_ordering;
do $publish$ declare fixture record; begin
  for fixture in select candidacy_id,member_id from pub_ordering loop
    perform private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.pub_id(38011),null,null,null,
      'campaign_membership',fixture.member_id,null,null,now(),null,null,null);
  end loop;
end $publish$;
create temporary table pub_first_page as
  select row_json,ordinality from private.load_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38111),0,50)
    with ordinality where row_json is not null;
create temporary table pub_second_page as
  select row_json,ordinality from private.load_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38111),50,50)
    with ordinality where row_json is not null;
select is((select pg_catalog.array_agg((row_json->>'membershipId')::uuid order by ordinality) from pub_first_page),
  array[pg_temp.pub_id(39155),pg_temp.pub_id(39102),pg_temp.pub_id(39101)]
    || array(select pg_temp.pub_id(39100+n) from pg_catalog.generate_series(50,5,-1) as slots(n))
    || array[pg_temp.pub_id(39103)],
  'page one globally prioritizes newest batch, blocked including bounced, then normalized pending names');
select is((select pg_catalog.array_agg((row_json->>'membershipId')::uuid order by ordinality) from pub_second_page),
  array[pg_temp.pub_id(39104),pg_temp.pub_id(39151),pg_temp.pub_id(39152),pg_temp.pub_id(39153),pg_temp.pub_id(39154),pg_temp.pub_id(39156),pg_temp.pub_id(39157)],
  'page two continues the tied name by membership ID, then base severity; tied batches stay grouped and older blocked stays last');
select is((select pg_catalog.array_agg((row_json->>'membershipId')::uuid order by ordinality)
  from private.load_campaign_members(pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38111),0,50) with ordinality where row_json is not null),
  (select pg_catalog.array_agg((row_json->>'membershipId')::uuid order by ordinality) from pub_first_page),
  'unchanged state preserves exact protected page order across refresh');
select is((select (summary_json->>'totalMembers')::integer from private.load_campaign_members(
  pg_temp.pub_id(38011),pg_temp.pub_id(38001),pg_temp.pub_id(38111),50,50) where summary_json is not null),57,
  'page two retains the full 57-member total rather than counting its visible seven');
select lives_ok('set constraints all immediate','ordered pagination fixtures retain all membership-source and relational invariants');

-- NUL cannot survive PostgreSQL JSON extraction. Temporarily mark only those
-- raw source escapes before parsing; exclude marked cases from normalizers and
-- restore the exact escape in the explicit rejected-input assertions below.
-- BEGIN SHARED SUPPRESSION VECTORS
create temporary table publication_normalizer_vectors as
select value as vector from pg_catalog.json_array_elements((pg_catalog.replace($vectors$
{
  "schemaVersion": 1,
  "cases": [
    {
      "kind": "email",
      "name": "email 1",
      "input": "fixture.person@example.com",
      "expected": "fixture.person@example.com"
    },
    {
      "kind": "email",
      "name": "email 2",
      "input": " Fixture.Person@EXAMPLE.COM ",
      "expected": "fixture.person@example.com"
    },
    {
      "kind": "email",
      "name": "email 3",
      "input": "fixture.person+role@example.com",
      "expected": "fixture.person@example.com"
    },
    {
      "kind": "email",
      "name": "email 4",
      "input": "fixture.person+role+again@example.com",
      "expected": "fixture.person@example.com"
    },
    {
      "kind": "email",
      "name": "email 5",
      "input": "ｆｉｘｔｕｒｅ.person@example.com",
      "expected": "fixture.person@example.com"
    },
    {
      "kind": "email",
      "name": "email 6",
      "input": "\tfixture.person@example.com\n",
      "expected": "fixture.person@example.com"
    },
    {
      "kind": "email",
      "name": "dots stay distinct",
      "input": "fixtureperson@example.com",
      "expected": "fixtureperson@example.com"
    },
    {
      "kind": "email",
      "name": "unicode lower case",
      "input": "ÉXAMPLE@example.com",
      "expected": "éxample@example.com"
    },
    {
      "kind": "email",
      "name": "invalid email 9",
      "input": null,
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 10",
      "input": "",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 11",
      "input": "fixture@example",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 12",
      "input": "fixture@@example.com",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 13",
      "input": "fixture person@example.com",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 14",
      "input": "+tag@example.com",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 15",
      "input": "fixture..person@example.com",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 16",
      "input": "fixture.@example.com",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 17",
      "input": "fixture.+tag@example.com",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 18",
      "input": "fixture@example.com\u0000",
      "expected": null
    },
    {
      "kind": "email",
      "name": "invalid email 19",
      "input": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@example.com",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "profile 20",
      "input": "https://www.linkedin.com/in/Fixture-Person/",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "profile 21",
      "input": "http://linkedin.com/in/fixture-person",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "profile 22",
      "input": "//linkedin.com/in/fixture-person",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "profile 23",
      "input": "linkedin.com/in/fixture-person",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "profile 24",
      "input": "uk.linkedin.com/in/fixture-person?trk=test#summary",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "profile 25",
      "input": "https://m.linkedin.com/m/in/fixture-person/details/",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "profile 26",
      "input": "https://linkedin.com/mwlite/in/fixture-person",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "profile 27",
      "input": "https://linkedin.com/in/fixture%2Dperson",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "profile 28",
      "input": "https://linkedin.com/in/Ｆｉｘｔｕｒｅ-Person",
      "expected": "linkedin.com/in/fixture-person"
    },
    {
      "kind": "linkedin_url",
      "name": "encoded unicode",
      "input": "https://linkedin.com/in/%C3%89XAMPLE",
      "expected": "linkedin.com/in/éxample"
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 30",
      "input": null,
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 31",
      "input": "",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 32",
      "input": "fixture-person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 33",
      "input": "/in/fixture-person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 34",
      "input": "https://example.com/in/fixture-person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 35",
      "input": "https://linkedin.com.example.com/in/fixture-person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 36",
      "input": "https://linkedin.com/company/fixture-person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 37",
      "input": "ftp://linkedin.com/in/fixture-person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 38",
      "input": "https://user@linkedin.com/in/fixture-person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 39",
      "input": "https://linkedin.com:443/in/fixture-person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 40",
      "input": "https://linkedin.com/in/%",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 41",
      "input": "https://linkedin.com/in/%C3%28",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 42",
      "input": "https://linkedin.com/in/%2Ffixture",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 43",
      "input": "https://linkedin.com/in/fixture%20person",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 44",
      "input": "https://linkedin.com/in/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "invalid profile 45",
      "input": "https://linkedin.com/in/fixture\u0000",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "supplementary slug at UTF-16 limit",
      "input": "https://linkedin.com/in/𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀",
      "expected": "linkedin.com/in/𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨"
    },
    {
      "kind": "linkedin_url",
      "name": "supplementary slug exceeds UTF-16 limit",
      "input": "https://linkedin.com/in/𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀",
      "expected": null
    },
    {
      "kind": "email",
      "name": "supplementary email at UTF-16 limit",
      "input": "𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀@example.com",
      "expected": "𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨𐐨@example.com"
    },
    {
      "kind": "email",
      "name": "supplementary email exceeds UTF-16 limit",
      "input": "𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀@example.com",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "supplementary raw URL exceeds UTF-16 limit",
      "input": "https://linkedin.com/in/fixture?𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀𐐀",
      "expected": null
    },
    {
      "kind": "email",
      "name": "Greek final sigma email",
      "input": "ΟΣ@example.com",
      "expected": "ος@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Greek final sigma profile",
      "input": "https://linkedin.com/in/ΟΣ",
      "expected": "linkedin.com/in/ος"
    },
    {
      "kind": "linkedin_url",
      "name": "Greek percent-decoded final sigma",
      "input": "linkedin.com/in/%CE%9F%CE%A3",
      "expected": "linkedin.com/in/ος"
    },
    {
      "kind": "email",
      "name": "capital dotted I email",
      "input": "İ@example.com",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "capital dotted I profile",
      "input": "linkedin.com/in/İ",
      "expected": null
    },
    {
      "kind": "email",
      "name": "Tamil non-decimal number email",
      "input": "௰@example.com",
      "expected": "௰@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Tamil non-decimal number profile",
      "input": "linkedin.com/in/௰",
      "expected": "linkedin.com/in/௰"
    },
    {
      "kind": "email",
      "name": "Unicode17 modifier S email",
      "input": "꟱@example.com",
      "expected": "s@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Unicode17 modifier S linkedin_url",
      "input": "linkedin.com/in/꟱",
      "expected": "linkedin.com/in/s"
    },
    {
      "kind": "email",
      "name": "Unicode16 outlined A email",
      "input": "𜳖@example.com",
      "expected": "a@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Unicode16 outlined A linkedin_url",
      "input": "linkedin.com/in/𜳖",
      "expected": "linkedin.com/in/a"
    },
    {
      "kind": "email",
      "name": "Unicode16 outlined digit email",
      "input": "𜳹@example.com",
      "expected": "9@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Unicode16 outlined digit linkedin_url",
      "input": "linkedin.com/in/𜳹",
      "expected": "linkedin.com/in/9"
    },
    {
      "kind": "email",
      "name": "Unicode16 cyrillic lower email",
      "input": "Ᲊ@example.com",
      "expected": "ᲊ@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Unicode16 cyrillic lower linkedin_url",
      "input": "linkedin.com/in/Ᲊ",
      "expected": "linkedin.com/in/ᲊ"
    },
    {
      "kind": "email",
      "name": "Unicode17 latin lower email",
      "input": "Ƛ@example.com",
      "expected": "ƛ@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Unicode17 latin lower linkedin_url",
      "input": "linkedin.com/in/Ƛ",
      "expected": "linkedin.com/in/ƛ"
    },
    {
      "kind": "email",
      "name": "Unicode16 Garay lower email",
      "input": "𐵐@example.com",
      "expected": "𐵰@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Unicode16 Garay lower linkedin_url",
      "input": "linkedin.com/in/𐵐",
      "expected": "linkedin.com/in/𐵰"
    },
    {
      "kind": "email",
      "name": "Unicode17 Beria lower email",
      "input": "𖺠@example.com",
      "expected": "𖺻@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "Unicode17 Beria lower linkedin_url",
      "input": "linkedin.com/in/𖺠",
      "expected": "linkedin.com/in/𖺻"
    },
    {
      "kind": "email",
      "name": "new cased before final sigma email",
      "input": "𖺠Σ@example.com",
      "expected": "𖺻ς@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "new cased before final sigma linkedin_url",
      "input": "linkedin.com/in/𖺠Σ",
      "expected": "linkedin.com/in/𖺻ς"
    },
    {
      "kind": "email",
      "name": "new cased after sigma email",
      "input": "AΣ𖺠@example.com",
      "expected": "aσ𖺻@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "new cased after sigma linkedin_url",
      "input": "linkedin.com/in/AΣ𖺠",
      "expected": "linkedin.com/in/aσ𖺻"
    },
    {
      "kind": "email",
      "name": "case-ignorable before final sigma email",
      "input": "A'Σ@example.com",
      "expected": "a'ς@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "case-ignorable before final sigma linkedin_url",
      "input": "linkedin.com/in/A'Σ",
      "expected": null
    },
    {
      "kind": "email",
      "name": "case-ignorable after sigma email",
      "input": "AΣ'B@example.com",
      "expected": "aσ'b@example.com"
    },
    {
      "kind": "linkedin_url",
      "name": "case-ignorable after sigma linkedin_url",
      "input": "linkedin.com/in/AΣ'B",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "Exa locale host with a trailing slash",
      "input": "https://fr.linkedin.com/in/Avery-Quillfeather/",
      "expected": "linkedin.com/in/avery-quillfeather"
    },
    {
      "kind": "linkedin_url",
      "name": "Exa tracking query",
      "input": "https://www.linkedin.com/in/avery-quillfeather?trk=public_profile",
      "expected": "linkedin.com/in/avery-quillfeather"
    },
    {
      "kind": "linkedin_url",
      "name": "Exa mixed-case slug",
      "input": "https://www.linkedin.com/in/AVERY-quillFeather",
      "expected": "linkedin.com/in/avery-quillfeather"
    },
    {
      "kind": "linkedin_url",
      "name": "Exa profile sub-page",
      "input": "https://www.linkedin.com/in/avery-quillfeather/recent-activity/all/",
      "expected": "linkedin.com/in/avery-quillfeather"
    },
    {
      "kind": "linkedin_url",
      "name": "Exa legacy pub path",
      "input": "https://www.linkedin.com/pub/avery-quillfeather/1/2/3",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "Exa foreign host",
      "input": "https://www.linkedin.cn/in/avery-quillfeather",
      "expected": null
    },
    {
      "kind": "linkedin_url",
      "name": "Exa company page",
      "input": "https://www.linkedin.com/company/northwind-synthetic",
      "expected": null
    }
  ]
}
$vectors$, '\u0000', '__POSTGRES_UNREPRESENTABLE_NUL__')::json)->'cases');
-- END SHARED SUPPRESSION VECTORS

select is(case vector->>'kind' when 'email' then private.normalize_email(vector->>'input')
  else private.normalize_linkedin_url(vector->>'input') end, vector->>'expected', 'SQL/TS conformance: ' || (vector->>'name'))
from publication_normalizer_vectors where pg_catalog.strpos(vector::text, '__POSTGRES_UNREPRESENTABLE_NUL__')=0;
-- PostgreSQL text cannot represent U+0000: extracting it is the rejected input
-- boundary, rather than a fabricated normalizer return value.
select throws_ok('select ' || pg_catalog.quote_literal(pg_catalog.replace(vector::text, '__POSTGRES_UNREPRESENTABLE_NUL__', '\u0000')) || '::json ->> ''input''',
  '22P05', null, 'PostgreSQL rejects unrepresentable NUL input: ' || (vector->>'name'))
from publication_normalizer_vectors where pg_catalog.strpos(vector::text, '__POSTGRES_UNREPRESENTABLE_NUL__')>0;
select is(private.campaign_publication_request_hash(array[pg_temp.pub_id(1),pg_temp.pub_id(2)]),
  pg_catalog.encode(extensions.digest('["00000000-0000-4000-8000-000000000001","00000000-0000-4000-8000-000000000002"]','sha256'),'hex'),
  'SQL request identity is the same compact sorted JSON as TypeScript');
select * from finish();
rollback;
