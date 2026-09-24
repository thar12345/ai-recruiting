-- CE-07/M7: synthetic publication, enrichment and Sending delivery evidence.
-- No provider is called. Worker doors execute as provena_worker, reads as provena_web.
begin;
select plan(128);
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.bx_id(n integer) returns uuid language sql immutable as $fn$
  select ('43000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
insert into auth.users(id) values(pg_temp.bx_id(1)),(pg_temp.bx_id(2));
set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions where revision='20260907221500'
  and minimum_runtime_revision='20260907221500'),'M7 raises the worker runtime floor to its own revision');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.contact_bounce_applications'::regclass),
  'receipt table keeps row level security');
select ok(pg_catalog.has_table_privilege('provena_backup','app.contact_bounce_applications','SELECT')
  and not pg_catalog.has_table_privilege('provena_web','app.contact_bounce_applications','SELECT')
  and not pg_catalog.has_table_privilege('provena_worker','app.contact_bounce_applications','INSERT')
  and not pg_catalog.has_table_privilege('authenticated','app.contact_bounce_applications','SELECT'),
  'only backup reads the receipt table directly');
select ok(pg_catalog.has_function_privilege('provena_worker','private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated','private.invalidate_contact_method_for_bounce(uuid,uuid,timestamptz,uuid,uuid)','EXECUTE'),
  'invalidation is worker-only');
select ok(pg_catalog.has_function_privilege('provena_web','private.load_enrichment_member_facets(uuid,uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.load_enrichment_member_facets(uuid,uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated','private.load_enrichment_member_facets(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'the facet reader is web-only');
select ok(not pg_catalog.has_function_privilege('provena_web','private.'||signature,'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.'||signature,'EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated','private.'||signature,'EXECUTE'),
  'internal helper stays ungranted '||signature)
  from pg_catalog.unnest(array['enrichment_vendor_figures()','protect_contact_bounce_application()',
    'contact_bounce_receipt(app.contact_bounce_applications,boolean)',
    'enrichment_member_facet_document(uuid,uuid,uuid,uuid[],timestamptz,app.enrichment_policy)']) as s(signature);

insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.bx_id(11),pg_temp.bx_id(1),'bounce-cpl@example.test','Bounce synthetic CPL'),
  (pg_temp.bx_id(12),pg_temp.bx_id(2),'bounce-revoked@example.test','Revoked synthetic CPL');
update app.members set status='revoked',revoked_at=now() where id=pg_temp.bx_id(12);
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.bx_id(20),'Bounce synthetic Company','bounce-invalidation-test','UTC',pg_temp.bx_id(11)),
  (pg_temp.bx_id(21),'Bounce other Company','bounce-invalidation-other','UTC',pg_temp.bx_id(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,config_json,capabilities_json)
  values(pg_temp.bx_id(30),'crust','global','global','Synthetic Crust','connected',now(),'{}','{}'),
  (pg_temp.bx_id(31),'instantly','global','global','Synthetic sending','connected',now(),'{}','{}');

create temporary table bx_slots(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,request_id uuid) on commit drop;
create temporary table bx_members(membership_id uuid primary key,slot integer,person_id uuid,candidacy_id uuid) on commit drop;
grant select on bx_slots,bx_members to provena_web,provena_worker;

-- Synthetic upstream publication evidence, produced through the checked
-- candidacy doors so no membership exists without a real published candidate.
create function pg_temp.bx_publish(p_slot integer,p_company uuid,p_members integer,p_person uuid default null) returns void language plpgsql as $fn$
declare rid uuid:=pg_temp.bx_id(p_slot*1000+1);cid uuid:=pg_temp.bx_id(p_slot*1000+2);vid uuid:=pg_temp.bx_id(p_slot*1000+3);
  bid uuid:=pg_temp.bx_id(p_slot*1000+4);oid uuid:=pg_temp.bx_id(p_slot*1000+5);
  did uuid:=pg_temp.bx_id(p_slot*1000+6);iid uuid:=pg_temp.bx_id(p_slot*1000+7);
  pid uuid;mid uuid;candidacy uuid;ids uuid[]:='{}';n integer;
begin
  insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
    values(rid,p_company,'Bounce fixture '||p_slot,'active','UTC',pg_temp.bx_id(11));
  -- M10 requires an email enrollment to carry the mailbox it was released
  -- through and that mailbox's Company. Every Role here therefore owns one.
  insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,provisioning_started_at,created_by_member_id)
    values(did,p_company,rid,('bounce-'||p_slot||'.example')::extensions.citext,'warming',
      now()-interval '30 days',now()-interval '29 days',pg_temp.bx_id(11));
  insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,last_name,title,
      warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,provider_connection_id)
    values(iid,did,p_company,'sam',('sam@bounce-'||p_slot||'.example')::extensions.citext,'Sam','Fixture','Head of Talent',
      'ready',true,now()-interval '500 hours',99,pg_temp.bx_id(31));
  insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(cid,p_company,rid,pg_temp.bx_id(11));
  insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
    values(vid,cid,p_company,1,1,pg_temp.bx_id(11),'cpl_edited',pg_catalog.repeat('b',64));
  insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
    values(vid,1,0,'Synthetic subject','<p>Synthetic body.</p>','[]'),(vid,2,3,null,'<p>Synthetic follow-up.</p>','[]');
  update app.campaigns set current_version_id=vid where id=cid;
  for n in 1..p_members loop
    pid:=coalesce(p_person,pg_temp.bx_id(p_slot*1000+100+n));
    insert into app.people(id,full_name) values(pid,'Bounce person '||p_slot||'-'||n) on conflict(id) do nothing;
    select created.candidacy_id into candidacy from private.open_candidacy(rid,pid,'system',null,null,null,null,'bounce_fixture',null,now(),null,null) as created;
    perform * from private.transition_candidate(candidacy,'cpl_approved','member',pg_temp.bx_id(11),null,null,null,'review_action',null,null,null,now(),null,null,null);
    ids:=pg_catalog.array_append(ids,candidacy);
  end loop;
  insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
    values(bid,cid,vid,pg_temp.bx_id(11),'bounce-fixture-'||p_slot,now()-interval '2 hours',private.campaign_publication_request_hash(ids));
  for n in 1..p_members loop
    pid:=coalesce(p_person,pg_temp.bx_id(p_slot*1000+100+n));mid:=pg_temp.bx_id(p_slot*1000+200+n);
    insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at)
      values(mid,cid,vid,bid,ids[n],rid,pid,'pending_enrichment',now()-interval '2 hours');
    perform * from private.transition_candidate(ids[n],'published','member',pg_temp.bx_id(11),null,null,null,'campaign_membership',mid,null,null,now(),null,null,null);
    insert into bx_members values(mid,p_slot,pid,ids[n]);
  end loop;
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
    values(oid,'campaign_publication_batch',bid,'provena/publication.enrich.requested.v1',
      pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',oid,'companyId',p_company,'roleId',rid,'recordId',bid,
        'candidacyId',null,'causationId',null,'correlationId',pg_temp.bx_id(30)),1,'publication.enrich.requested.v1:'||bid::text,pg_temp.bx_id(30));
  update app.campaign_publication_batches set enrichment_request_outbox_id=oid,enrichment_dispatch_state='registered',
    enrichment_generation_started_at=now()-interval '2 hours',enrichment_registered_at=now()-interval '2 hours' where id=bid;
  insert into bx_slots values(p_slot,rid,cid,vid,bid,oid);
end
$fn$;

-- Slot 1 is the enrichment campaign. Slots 2-7 give one shared Person separate
-- Role-scoped memberships in two Companies, which one address can then bounce.
select pg_temp.bx_publish(1,pg_temp.bx_id(20),6);
select pg_temp.bx_publish(2,pg_temp.bx_id(20),1,pg_temp.bx_id(9001));
select pg_temp.bx_publish(3,pg_temp.bx_id(21),1,pg_temp.bx_id(9001));
select pg_temp.bx_publish(4,pg_temp.bx_id(21),1,pg_temp.bx_id(9001));
select pg_temp.bx_publish(5,pg_temp.bx_id(21),1,pg_temp.bx_id(9001));
select pg_temp.bx_publish(6,pg_temp.bx_id(20),1,pg_temp.bx_id(9001));
select pg_temp.bx_publish(7,pg_temp.bx_id(20),1,pg_temp.bx_id(9001));
select pg_temp.bx_publish(8,pg_temp.bx_id(20),1,pg_temp.bx_id(1105));
select pg_temp.bx_publish(10,pg_temp.bx_id(21),1,pg_temp.bx_id(1106));
-- A published membership exists before the dispatcher registers any work.
update app.campaign_publication_batches set enrichment_request_outbox_id=null,
  enrichment_dispatch_state='unbound',enrichment_generation_started_at=null,
  enrichment_registered_at=null where id=pg_temp.bx_id(2004);
set local role provena_web;
select is(private.load_enrichment_member_facets(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(2002),array[pg_temp.bx_id(2201)])#>'{value,details,0,failure}',
  '{"kind":"none"}'::jsonb,'unregistered work reports no failure, not a null attempt');
select is(private.load_enrichment_member_facets(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(2002),array[pg_temp.bx_id(2201)])#>>'{value,batches,0,retryEligibility,reasonCode}',
  'recovering','unregistered work keeps its protected recovery state');
set local role provena_migrator;
set constraints all immediate;
set constraints all deferred;

insert into app.contact_methods(id,person_id,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.bx_id(801),pg_temp.bx_id(9001),'personal','shared.person@example.test','shared.person@example.test','verified',now()-interval '90 minutes',now()-interval '3 hours',now()-interval '90 minutes'),
  (pg_temp.bx_id(802),pg_temp.bx_id(9001),'personal','older.person@example.test','older.person@example.test','verified',now()-interval '150 minutes',now()-interval '3 hours',now()-interval '150 minutes'),
  (pg_temp.bx_id(803),pg_temp.bx_id(9001),'personal','successor.person@example.test','successor.person@example.test','verified',now()-interval '20 minutes',now()-interval '3 hours',now()-interval '20 minutes'),
  (pg_temp.bx_id(804),pg_temp.bx_id(9001),'personal','conflict.person@example.test','conflict.person@example.test','verified',now()-interval '90 minutes',now()-interval '3 hours',now()-interval '90 minutes');

-- Sending evidence: one enrollment, one outbound message and one delivery event.
create function pg_temp.bx_delivery(p_key integer,p_membership uuid,p_contact uuid,p_status text,p_failure text,
  p_offset interval default interval '60 minutes') returns uuid language plpgsql as $fn$
declare enrollment uuid:=pg_temp.bx_id(p_key*10+1);conversation uuid:=pg_temp.bx_id(p_key*10+2);
  message uuid:=pg_temp.bx_id(p_key*10+3);execution uuid:=pg_temp.bx_id(p_key*10+4);delivery uuid:=pg_temp.bx_id(p_key*10+5);
  member app.campaign_memberships%rowtype;step uuid;company uuid;role_value uuid;inbox uuid;
begin
  select * into member from app.campaign_memberships where id=p_membership;
  select campaign.company_id,campaign.role_id into company,role_value from app.campaigns as campaign where campaign.id=member.campaign_id;
  select id into step from app.campaign_steps where campaign_version_id=member.campaign_version_id order by position limit 1;
  select inbox_row.id into inbox from app.sending_inboxes as inbox_row
    join app.sending_domains as domain_row on domain_row.id=inbox_row.sending_domain_id
    where domain_row.role_id=role_value;
  insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,
    contact_method_id,status,provider_connection_id,enrolled_at,idempotency_key,company_id,sending_inbox_id)
    values(enrollment,p_membership,member.campaign_version_id,member.candidacy_id,member.person_id,'email',
      p_contact,'active',pg_temp.bx_id(31),now()-interval '80 minutes','bounce-enrollment-'||p_key,company,inbox);
  insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,provider_connection_id,status)
    values(conversation,company,role_value,member.candidacy_id,member.campaign_id,'email',pg_temp.bx_id(31),'open');
  insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,
    sender_actor_kind,sender_provider_connection_id,body_text,provider_connection_id,delivery_status,sent_at,occurred_at)
    values(message,conversation,company,role_value,member.candidacy_id,member.person_id,'email','outbound',
      'provider',pg_temp.bx_id(31),'Synthetic outbound body.',pg_temp.bx_id(31),'sent',now()-interval '70 minutes',now()-interval '70 minutes');
  insert into app.message_participants(message_id,ordinal,role,actor_kind,person_id,contact_method_id,address_snapshot)
    values(message,0,'to','person',member.person_id,p_contact,'redacted@example.test');
  insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,provider_connection_id,channel,
    candidacy_id,campaign_step_id,message_id,status,scheduled_for,sent_at,attempt_number)
    values(execution,enrollment,member.campaign_version_id,pg_temp.bx_id(31),'email',member.candidacy_id,step,message,
      'sent',now()-interval '75 minutes',now()-interval '70 minutes',1);
  insert into app.message_delivery_events(id,message_id,status,provider_connection_id,failure_code,occurred_at)
    values(delivery,message,p_status,pg_temp.bx_id(31),p_failure,now()-p_offset);
  return delivery;
end
$fn$;

-- Persisted member states before any bounce is applied.
insert into app.contact_methods(id,person_id,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
  select pg_temp.bx_id(810+n),pg_temp.bx_id(1100+n),'personal','person'||n||'@example.test','person'||n||'@example.test',
    'verified',now()-interval '1 hour',now()-interval '3 hours',now()-interval '1 hour'
  from pg_catalog.generate_series(1,4) as s(n);
update app.campaign_memberships set status='email_eligible',selected_contact_method_id=pg_temp.bx_id(811) where id=pg_temp.bx_id(1201);
update app.campaign_memberships set status='blocked',blocked_reason='suppressed' where id=pg_temp.bx_id(1202);
update app.campaign_memberships set status='enrolled' where id=pg_temp.bx_id(1203);
update app.campaign_memberships set status='completed',selected_contact_method_id=pg_temp.bx_id(814) where id=pg_temp.bx_id(1204);
update app.campaign_memberships set status='enrolled',selected_contact_method_id=pg_temp.bx_id(801) where id=pg_temp.bx_id(2201);
update app.campaign_memberships set status='email_eligible',selected_contact_method_id=pg_temp.bx_id(801) where id=pg_temp.bx_id(3201);
update app.campaign_memberships set status='enrolled',selected_contact_method_id=pg_temp.bx_id(801) where id=pg_temp.bx_id(4201);
update app.campaign_memberships set status='completed',selected_contact_method_id=pg_temp.bx_id(801) where id=pg_temp.bx_id(5201);
update app.campaign_memberships set status='enrolled',selected_contact_method_id=pg_temp.bx_id(802) where id=pg_temp.bx_id(6201);
update app.campaign_memberships set selected_contact_method_id=pg_temp.bx_id(804) where id=pg_temp.bx_id(7201);

create temporary table bx_evidence(name text primary key,delivery_id uuid) on commit drop;
insert into bx_evidence values
  ('hard_2201',pg_temp.bx_delivery(21,pg_temp.bx_id(2201),pg_temp.bx_id(801),'bounced','hard_bounce',interval '50 minutes')),
  ('hard_4201',pg_temp.bx_delivery(22,pg_temp.bx_id(4201),pg_temp.bx_id(801),'bounced','hard_bounce',interval '10 minutes')),
  ('hard_5201',pg_temp.bx_delivery(23,pg_temp.bx_id(5201),pg_temp.bx_id(801),'bounced','hard_bounce',interval '5 minutes')),
  ('soft_1201',pg_temp.bx_delivery(24,pg_temp.bx_id(1201),pg_temp.bx_id(811),'bounced','soft_bounce',interval '4 minutes')),
  ('delivered_1204',pg_temp.bx_delivery(25,pg_temp.bx_id(1204),pg_temp.bx_id(814),'delivered',null,interval '3 minutes')),
  ('hard_6201',pg_temp.bx_delivery(26,pg_temp.bx_id(6201),pg_temp.bx_id(802),'bounced','hard_bounce',interval '2 minutes')),
  ('hard_7201',pg_temp.bx_delivery(27,pg_temp.bx_id(7201),pg_temp.bx_id(804),'bounced','hard_bounce',interval '1 minute'));
create temporary table bx_out(name text primary key,value jsonb) on commit drop;
grant select,insert on bx_out to provena_worker;
create function pg_temp.bx_ev(p_name text) returns uuid language sql stable as $fn$
  select delivery_id from bx_evidence where name=p_name;
$fn$;
grant select on bx_evidence to provena_worker;
-- Required, not redundant. The foundation revokes default PUBLIC EXECUTE on
-- functions provena_migrator creates, so a pg_temp helper defined after this
-- suite's `set local role provena_migrator` is migrator-owned and unreachable by
-- any other role without this. A helper defined before that switch is postgres-
-- owned, keeps PUBLIC EXECUTE, and its grant is dead -- PostgreSQL says which by
-- warning `no privileges were granted` on the dead one and staying silent here.
grant execute on function pg_temp.bx_ev(text) to provena_worker;

set local role provena_worker;
select is(private.invalidate_contact_method_for_bounce(null,pg_temp.bx_id(2201),now()-interval '50 minutes',pg_temp.bx_ev('hard_2201'),pg_temp.bx_id(60))->>'outcome',
  'invalid_request','a missing identifier never reaches the ledger');
select is(private.invalidate_contact_method_for_bounce(pg_temp.bx_id(811),pg_temp.bx_id(1201),now()-interval '4 minutes',pg_temp.bx_ev('soft_1201'),pg_temp.bx_id(60))->>'outcome',
  'not_found','a soft bounce cannot invalidate an address');
select is(private.invalidate_contact_method_for_bounce(pg_temp.bx_id(814),pg_temp.bx_id(1204),now()-interval '3 minutes',pg_temp.bx_ev('delivered_1204'),pg_temp.bx_id(60))->>'outcome',
  'not_found','a delivered event cannot invalidate an address');
select is(private.invalidate_contact_method_for_bounce(pg_temp.bx_id(803),pg_temp.bx_id(2201),now()-interval '50 minutes',pg_temp.bx_ev('hard_2201'),pg_temp.bx_id(60))->>'outcome',
  'not_found','evidence addressed to another contact proves nothing');
select is(private.invalidate_contact_method_for_bounce(pg_temp.bx_id(801),pg_temp.bx_id(4201),now()-interval '50 minutes',pg_temp.bx_ev('hard_2201'),pg_temp.bx_id(60))->>'outcome',
  'not_found','evidence for another membership proves nothing');
select is(private.invalidate_contact_method_for_bounce(pg_temp.bx_id(801),pg_temp.bx_id(2201),now(),pg_temp.bx_ev('hard_2201'),pg_temp.bx_id(60))->>'outcome',
  'not_found','a supplied time that is not the recorded occurrence proves nothing');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.contact_bounce_applications),0,'refused evidence writes no receipt');
set local role provena_worker;

insert into bx_out values('first',private.invalidate_contact_method_for_bounce(pg_temp.bx_id(801),pg_temp.bx_id(2201),
  pg_catalog.transaction_timestamp()-interval '50 minutes',pg_temp.bx_ev('hard_2201'),pg_temp.bx_id(61)));
select is((select value->>'outcome' from bx_out where name='first'),'invalidated','the named enrolled membership is applied');
select is((select (value->>'replayed')::boolean from bx_out where name='first'),false,'a first application is not a replay');
select is((select (value->>'blockedOtherEligibleCount')::integer from bx_out where name='first'),1,
  'the one other eligible selection of this address is blocked');
select is((select (value->>'untouchedEnrolledCount')::integer from bx_out where name='first'),1,
  'the other enrolled selection is counted and left for its own observation');

set local role provena_migrator;
select is((select verification_status::text from app.contact_methods where id=pg_temp.bx_id(801)),'invalid','the global contact fact is applied once');
select is((select invalid_reason from app.contact_methods where id=pg_temp.bx_id(801)),'bounce',
  'the contact stores the signed invalidation reason token');
select ok((select invalidated_at from app.contact_methods where id=pg_temp.bx_id(801))
  = (select observed_at from app.contact_bounce_applications where campaign_membership_id=pg_temp.bx_id(2201)),
  'the first invalidation time is the observation time');
select is((select status::text from app.campaign_memberships where id=pg_temp.bx_id(2201)),'blocked','the named membership is blocked');
select is((select blocked_reason from app.campaign_memberships where id=pg_temp.bx_id(2201)),'email_bounced','the blocked reason stays the shared vocabulary');
select ok((select selected_contact_method_id is null from app.campaign_memberships where id=pg_temp.bx_id(2201)),
  'the bounced selection is cleared, not replaced');
select is((select status::text from app.campaign_memberships where id=pg_temp.bx_id(3201)),'blocked',
  'an eligible selection of the same address in another Company is blocked by the same fact');
select ok((select campaign.company_id from app.campaign_memberships as member
  join app.campaigns as campaign on campaign.id=member.campaign_id where member.id=pg_temp.bx_id(3201))
  <> (select campaign.company_id from app.campaign_memberships as member
  join app.campaigns as campaign on campaign.id=member.campaign_id where member.id=pg_temp.bx_id(2201)),
  'that blocked membership really is in a different Company from the named one');
select is((select status::text from app.campaign_memberships where id=pg_temp.bx_id(4201)),'enrolled',
  'the other Company''s enrolled membership is untouched');
select is((select selected_contact_method_id from app.campaign_memberships where id=pg_temp.bx_id(5201)),pg_temp.bx_id(801),
  'a completed membership keeps its historical selection');
select is((select pg_catalog.count(*)::integer from app.company_suppressions),0,'no suppression is created');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action='enrichment.contact_invalidated' and resource_type='contact_method'
    and resource_id=pg_temp.bx_id(801)),1,
  'exactly one audit is appended for this contact');
select ok(not exists(select 1 from app.audit_events where action='enrichment.contact_invalidated'
  and (after_json ? 'emailAddress' or after_json ? 'personId')),'the audit stays free of address and Person evidence');

set local role provena_worker;
insert into bx_out values('replay',private.invalidate_contact_method_for_bounce(pg_temp.bx_id(801),pg_temp.bx_id(2201),
  pg_catalog.transaction_timestamp()-interval '50 minutes',pg_temp.bx_ev('hard_2201'),pg_temp.bx_id(62)));
select is((select (value->>'replayed')::boolean from bx_out where name='replay'),true,'an exact replay reports itself');
select is((select value-'replayed' from bx_out where name='replay'),(select value-'replayed' from bx_out where name='first'),
  'an exact replay repeats the original outcome, identity and counts');

-- A second enrolled membership bounces later on its own evidence. An existing
-- global invalidation cannot skip an unfinished member projection.
insert into bx_out values('second',private.invalidate_contact_method_for_bounce(pg_temp.bx_id(801),pg_temp.bx_id(4201),
  pg_catalog.transaction_timestamp()-interval '10 minutes',pg_temp.bx_ev('hard_4201'),pg_temp.bx_id(63)));
select is((select value->>'outcome' from bx_out where name='second'),'invalidated','a successive enrolled membership is still applied');
select is((select (value->>'blockedOtherEligibleCount')::integer from bx_out where name='second'),0,'no eligible selection of this address remains');
select is((select (value->>'untouchedEnrolledCount')::integer from bx_out where name='second'),0,'no other enrolled selection remains');
insert into bx_out values('late',private.invalidate_contact_method_for_bounce(pg_temp.bx_id(801),pg_temp.bx_id(5201),
  pg_catalog.transaction_timestamp()-interval '5 minutes',pg_temp.bx_ev('hard_5201'),pg_temp.bx_id(64)));
select is((select value->>'outcome' from bx_out where name='late'),'already_terminal','a late bounce on a completed membership stays terminal');

set local role provena_migrator;
select is((select pg_catalog.count(distinct invalidated_at)::integer from app.contact_bounce_applications
  where contact_method_id=pg_temp.bx_id(801)),1,'every receipt preserves the same first invalidation time');
select ok((select invalidated_at < observed_at from app.contact_bounce_applications where campaign_membership_id=pg_temp.bx_id(4201)),
  'a later observation records itself without rewinding the first invalidation');
select is((select status::text from app.campaign_memberships where id=pg_temp.bx_id(5201)),'completed','completed stays completed');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action='enrichment.contact_invalidated' and resource_type='contact_method'
    and resource_id=pg_temp.bx_id(801)),3,
  'the replay appended no second audit while new observations did');

-- The enrollment still records the address it actually used after the member is
-- blocked and its selection cleared.
select is((select contact_method_id from app.sequence_enrollments where campaign_membership_id=pg_temp.bx_id(2201)),
  pg_temp.bx_id(801),'a blocked member''s enrollment keeps the address it used');

-- An older address bounces after the member already moved to a successor.
update app.campaign_memberships set selected_contact_method_id=pg_temp.bx_id(803) where id=pg_temp.bx_id(6201);
update app.contact_methods set verification_status='invalid',invalidated_at=pg_catalog.transaction_timestamp()-interval '3 hours',
  invalid_reason='provider_invalid' where id=pg_temp.bx_id(802);
select is((select invalid_reason from app.contact_methods where id=pg_temp.bx_id(802)),'provider_invalid',
  'the regression fixture starts with a non-bounce invalidation reason');
set local role provena_worker;
select is(private.invalidate_contact_method_for_bounce(pg_temp.bx_id(802),pg_temp.bx_id(6201),
  pg_catalog.transaction_timestamp()-interval '50 minutes',pg_temp.bx_ev('hard_2201'),pg_temp.bx_id(65))->>'outcome',
  'not_found','cross-scope evidence cannot authorize bounce normalization');
set local role provena_migrator;
select is((select invalid_reason from app.contact_methods where id=pg_temp.bx_id(802)),'provider_invalid',
  'refused cross-scope evidence preserves the prior invalidation reason');
set local role provena_worker;
insert into bx_out values('mismatch',private.invalidate_contact_method_for_bounce(pg_temp.bx_id(802),pg_temp.bx_id(6201),
  pg_catalog.transaction_timestamp()-interval '2 minutes',pg_temp.bx_ev('hard_6201'),pg_temp.bx_id(65)));
select is((select value->>'outcome' from bx_out where name='mismatch'),'selection_mismatch',
  'an older address bounce never blocks a successor using a different address');
set local role provena_migrator;
select is((select status::text from app.campaign_memberships where id=pg_temp.bx_id(6201)),'enrolled',
  'a mismatched membership keeps its state');
select is((select selected_contact_method_id from app.campaign_memberships where id=pg_temp.bx_id(6201)),pg_temp.bx_id(803),
  'the successor selection is never replaced');
select is((select verification_status::text from app.contact_methods where id=pg_temp.bx_id(802)),'invalid',
  'the older address is still invalidated globally');
select ok((select invalid_reason='bounce'
  and invalidated_at=pg_catalog.transaction_timestamp()-interval '3 hours'
  from app.contact_methods where id=pg_temp.bx_id(802)),
  'valid bounce evidence replaces a prior invalid reason without changing first invalidation time');
select is((select verification_status::text from app.contact_methods where id=pg_temp.bx_id(803)),'verified',
  'a never-bounced address of the same Person stays verified, and none is selected in its place');
set local role provena_worker;
insert into bx_out values('mismatch-replay',private.invalidate_contact_method_for_bounce(pg_temp.bx_id(802),pg_temp.bx_id(6201),
  pg_catalog.transaction_timestamp()-interval '2 minutes',pg_temp.bx_ev('hard_6201'),pg_temp.bx_id(67)));
select is((select (value->>'replayed')::boolean from bx_out where name='mismatch-replay'),true,
  'the valid non-bounce-reason observation replays exactly');
select is((select value-'replayed' from bx_out where name='mismatch-replay'),
  (select value-'replayed' from bx_out where name='mismatch'),
  'the replay repeats the original mismatch outcome and receipt counts');
set local role provena_migrator;
select is((select invalid_reason from app.contact_methods where id=pg_temp.bx_id(802)),'bounce',
  'replay preserves the canonical bounce reason');
set local role provena_worker;
insert into bx_out values('conflict',private.invalidate_contact_method_for_bounce(pg_temp.bx_id(804),pg_temp.bx_id(7201),
  pg_catalog.transaction_timestamp()-interval '1 minute',pg_temp.bx_ev('hard_7201'),pg_temp.bx_id(66)));
select is((select value->>'outcome' from bx_out where name='conflict'),'status_conflict',
  'a membership that never reached an email selection records a conflict, not a projection');
set local role provena_migrator;
select is((select status::text from app.campaign_memberships where id=pg_temp.bx_id(7201)),'pending_enrichment','a conflicted membership keeps its state');

select throws_ok(format('update app.contact_bounce_applications set outcome=%L where campaign_membership_id=%L','status_conflict',pg_temp.bx_id(2201)),
  '55000',null,'a receipt cannot be rewritten to change a figure');
select throws_ok(format('delete from app.contact_bounce_applications where campaign_membership_id=%L',pg_temp.bx_id(2201)),
  '55000',null,'a receipt cannot be deleted');

-- Enrichment work evidence for facet, ordering and figure proof in slot 1.
insert into app.enrichment_work_items(id,campaign_membership_id,publication_batch_id,person_id,generation,request_outbox_id,state,reason_code)
  select pg_temp.bx_id(900+n),pg_temp.bx_id(1200+n),pg_temp.bx_id(1004),pg_temp.bx_id(1100+n),0,pg_temp.bx_id(1005),'queued',null
  from pg_catalog.generate_series(5,6) as s(n);
insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,attempt_number,
  status,outcome,error_code,identity_match,requested_at,completed_at,idempotency_key,provider_credits_used,work_item_id,work_generation,
  claim_token,call_admitted_at,call_permit_id,provider_dispatched)
  select pg_temp.bx_id(920+n),member.membership_id,member.candidacy_id,member.person_id,pg_temp.bx_id(30),'crust',1,
    'failed','error','provider_timeout',null,now()-interval '40 minutes',now()-interval '39 minutes','bounce-attempt-'||n,
    1.5,pg_temp.bx_id(900+n),0,pg_temp.bx_id(70),now()-interval '40 minutes',pg_temp.bx_id(71),true
  from pg_catalog.generate_series(5,6) as s(n) join bx_members as member on member.membership_id=pg_temp.bx_id(1200+n);
update app.enrichment_work_items set state='failed',reason_code='retries_exhausted',current_attempt_id=pg_temp.bx_id(925) where id=pg_temp.bx_id(905);
update app.enrichment_work_items set state='waiting',reason_code='retry_budget',current_attempt_id=pg_temp.bx_id(926),
  next_eligible_at=now()+interval '30 minutes' where id=pg_temp.bx_id(906);
set constraints all immediate;
set constraints all deferred;

set local role provena_web;
create temporary table bx_facets(name text primary key,value jsonb) on commit drop;
insert into bx_facets values('revoked',private.load_enrichment_member_facets(pg_temp.bx_id(12),pg_temp.bx_id(2),
  pg_temp.bx_id(1002),'{}'::uuid[]));
select is((select value->>'kind' from bx_facets where name='revoked'),'unavailable','a revoked Member reads no facet');
insert into bx_facets values('empty',private.load_enrichment_member_facets(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1002),'{}'::uuid[]));
select is((select value->>'kind' from bx_facets where name='empty'),'available','an empty page still loads');
select is((select pg_catalog.jsonb_array_length(value#>'{value,members}') from bx_facets where name='empty'),6,
  'an out-of-range empty page still carries the whole campaign population');
select is((select pg_catalog.jsonb_array_length(value#>'{value,details}') from bx_facets where name='empty'),0,
  'an empty page invents no member detail');
select is((select value#>>'{value,companyId}' from bx_facets where name='empty'),pg_temp.bx_id(20)::text,
  'the facet reports the campaign''s stored Company, not the actor''s or the page''s');
select is((select value#>>'{value,roleId}' from bx_facets where name='empty'),pg_temp.bx_id(1001)::text,
  'the facet reports the campaign''s stored Role');
select is((select (value#>>'{value,summary,productFigure,publishedCount}')::integer from bx_facets where name='empty'),6,
  'the campaign figure denominator is the complete published population');
select is((select (value#>>'{value,summary,productFigure,excludedCount}')::integer from bx_facets where name='empty'),1,
  'a blocked member is excluded from the product denominator');
select is((select (value#>>'{value,summary,productFigure,verifiedCount}')::integer from bx_facets where name='empty'),2,
  'selected and historical verified contacts both count, including reuse');
select is((select (value#>>'{value,summary,productFigure,missingHistoryCount}')::integer from bx_facets where name='empty'),1,
  'an enrolled member with no selection and no recorded contact is missing history, not a miss');
select ok((select (value#>>'{value,summary,productFigure,verifiedCount}')::integer
  + (value#>>'{value,summary,productFigure,missingHistoryCount}')::integer
  <= (value#>>'{value,summary,productFigure,publishedCount}')::integer
  - (value#>>'{value,summary,productFigure,excludedCount}')::integer from bx_facets where name='empty'),
  'verified and missing-history members stay disjoint inside the denominator');
select is((select (value#>>'{value,summary,failedCount}')::integer from bx_facets where name='empty'),2,
  'both current-generation failures are counted for the whole campaign');
insert into bx_facets values('page',private.load_enrichment_member_facets(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1002),array[pg_temp.bx_id(1205),pg_temp.bx_id(1206)]));
select is((select pg_catalog.jsonb_array_length(value#>'{value,details}') from bx_facets where name='page'),2,
  'the requested protected page IDs are hydrated exactly');
select is((select detail->'failure'->>'kind' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,details}') as detail
  where name='page' and detail->>'membershipId'=pg_temp.bx_id(1205)::text),'work',
  'a current-generation failed work item is a factual work failure');
select is((select detail->'failure'->>'reasonCode' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,details}') as detail
  where name='page' and detail->>'membershipId'=pg_temp.bx_id(1206)::text),'provider_timeout',
  'a waiting member whose current attempt failed reports that attempt failure');
select is((select member->'summary'->>'bucket' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,members}') as member
  where name='page' and member->>'membershipId'=pg_temp.bx_id(1205)::text),'failed',
  'the failed bucket matches the failure fact');
select is((select member->>'summary' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,members}') as member
  where name='page' and member->>'membershipId'=pg_temp.bx_id(1204)::text),null,
  'a completed member carries no enrichment bucket');
insert into bx_facets values('foreign',private.load_enrichment_member_facets(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1002),array[pg_temp.bx_id(4201)]));
select is((select pg_catalog.jsonb_array_length(value#>'{value,details}') from bx_facets where name='foreign'),0,
  'a membership from another campaign is never hydrated by this campaign');

-- The composed Members reader ranks the current-generation failure first.
set local role provena_web;
select is((select row_json->>'membershipId' from private.load_campaign_members(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1001),0,50) where row_json->>'status'='pending_enrichment' limit 1),
  pg_temp.bx_id(1205)::text,'a factual current-generation failure ranks ahead of ordinary pending work');
select is((select pg_catalog.count(*)::integer from private.load_campaign_members(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1001),0,50) where row_json is not null),6,
  'the failure refinement neither duplicates nor drops a member');
select is((select summary_json->>'totalMembers' from private.load_campaign_members(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1001),99,50) where summary_json is not null),'6',
  'an out-of-range page still carries whole-Role totals');
select is((select row_json->>'membershipId' from private.load_campaign_members(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1001),0,50) where row_json is not null limit 1),pg_temp.bx_id(1202)::text,
  'blocked members still rank before every pending member');
select is((select row_json->>'otherRoleTitle' from private.load_campaign_members(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1001),0,50) where row_json->>'membershipId'=pg_temp.bx_id(1205)::text),'Bounce fixture 8',
  'a candidate published in another Role at the same Company reports that Role');
select is((select row_json->>'otherRoleTitle' from private.load_campaign_members(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1001),0,50) where row_json->>'membershipId'=pg_temp.bx_id(1206)::text),null,
  'a candidate published at a different Company reports nothing, so no client sees another client''s pipeline');
-- M6 owns the positive exportedAt case in suite 42; this pins the negative one,
-- which M7 must not turn into a fabricated timestamp.
select ok((select pg_catalog.bool_and(row_json->'exportedAt'='null'::jsonb)
  from private.load_campaign_members(pg_temp.bx_id(11),pg_temp.bx_id(1),pg_temp.bx_id(1001),0,50)
  where row_json is not null),'a member with no committed export reports no export timestamp');

-- Retry moves the batch to a new generation. The previous failure becomes
-- history and can no longer report the member as currently failed.
set local role provena_migrator;
insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
  values(pg_temp.bx_id(1006),'campaign_publication_batch',pg_temp.bx_id(1004),'provena/publication.enrich.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'outboxEventId',pg_temp.bx_id(1006),'companyId',pg_temp.bx_id(20),
      'roleId',pg_temp.bx_id(1001),'recordId',pg_temp.bx_id(1004),'candidacyId',null,'causationId',pg_temp.bx_id(1005),
      'correlationId',pg_temp.bx_id(30)),1,'publication.enrich.requested.v1:retry:'||pg_temp.bx_id(1004)::text,pg_temp.bx_id(30));
update app.campaign_publication_batches set enrichment_generation=1,enrichment_request_outbox_id=pg_temp.bx_id(1006),
  enrichment_retry_idempotency_key='bounce-retry-1',enrichment_generation_started_at=now()-interval '10 minutes',
  enrichment_registered_at=now()-interval '10 minutes' where id=pg_temp.bx_id(1004);
insert into app.enrichment_work_items(id,campaign_membership_id,publication_batch_id,person_id,generation,request_outbox_id,state)
  values(pg_temp.bx_id(907),pg_temp.bx_id(1206),pg_temp.bx_id(1004),pg_temp.bx_id(1106),1,pg_temp.bx_id(1006),'queued');
set constraints all immediate;
set constraints all deferred;
set local role provena_web;
insert into bx_facets values('historic',private.load_enrichment_member_facets(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1002),array[pg_temp.bx_id(1205),pg_temp.bx_id(1206)]));
select is((select member->'summary'->>'bucket' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,members}') as member
  where name='historic' and member->>'membershipId'=pg_temp.bx_id(1205)::text),'still_finding',
  'a historic failure at an older generation cannot invent a current failure');
select is((select detail->>'currentWork' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,details}') as detail
  where name='historic' and detail->>'membershipId'=pg_temp.bx_id(1205)::text),null,
  'no work item exists at the current generation for that member');
select is((select detail->'failure' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,details}') as detail
  where name='historic' and detail->>'membershipId'=pg_temp.bx_id(1205)::text),
  '{"kind":"none"}'::jsonb,'absent current-generation work cannot invent a failed attempt');
select is((select member->'summary'->>'bucket' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,members}') as member
  where name='historic' and member->>'membershipId'=pg_temp.bx_id(1206)::text),'still_finding',
  'a requeued member is still finding, not failed, despite its earlier attempt');
select is((select detail->'latestAttempt'->>'errorCode' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,details}') as detail
  where name='historic' and detail->>'membershipId'=pg_temp.bx_id(1206)::text),'provider_timeout',
  'the earlier attempt stays visible as diagnostic history');
select is((select detail->>'currentGenerationAttemptCount' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,details}') as detail
  where name='historic' and detail->>'membershipId'=pg_temp.bx_id(1206)::text),'0',
  'no attempt has been made at the current generation');
select is((select batch->'retryEligibility'->>'reasonCode' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,batches}') as batch
  where name='historic'),'batch_in_progress',
  'pending members without a current-generation failure cannot be retried');
select is((select (value#>>'{value,summary,failedCount}')::integer from bx_facets where name='historic'),0,
  'the whole-campaign failed count follows the current generation');

-- Settings figures read the complete ledger, not a page.
set local role provena_migrator;
insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,attempt_number,
  status,outcome,contact_method_id,identity_match,requested_at,completed_at,idempotency_key,provider_credits_used)
  values(pg_temp.bx_id(940),pg_temp.bx_id(1204),(select candidacy_id from bx_members where membership_id=pg_temp.bx_id(1204)),
    pg_temp.bx_id(1104),pg_temp.bx_id(30),'crust',1,'succeeded','verified_personal',pg_temp.bx_id(814),'matched',
    now()-interval '50 minutes',now()-interval '49 minutes','bounce-attempt-verified',2);
insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,attempt_number,
  status,outcome,identity_match,requested_at,completed_at,idempotency_key)
  values(pg_temp.bx_id(941),pg_temp.bx_id(1204),(select candidacy_id from bx_members where membership_id=pg_temp.bx_id(1204)),
    pg_temp.bx_id(1104),pg_temp.bx_id(30),'crust',2,'succeeded','not_found','uncertain',
    now()-interval '48 minutes',now()-interval '47 minutes','bounce-attempt-uncertain');
set local role provena_web;
create temporary table bx_summary(name text primary key,value jsonb) on commit drop;
insert into bx_summary values('settings',private.load_enrichment_connection_summary(pg_temp.bx_id(11),pg_temp.bx_id(1)));
select is((select value#>>'{figures,outcome}' from bx_summary where name='settings'),'available','Settings reads stored figures');
select is((select (value#>>'{figures,operands,counts,attemptCount}')::integer from bx_summary where name='settings'),2,
  'only Crust attempts carrying work evidence are counted');
select is((select (value#>>'{figures,operands,counts,qualifyingAttemptCount}')::integer from bx_summary where name='settings'),0,
  'provider errors never qualify');
select is((select value#>>'{figures,operands,first100,lockedAt}' from bx_summary where name='settings'),null,
  'no cohort locks before one hundred qualifying attempts');
select is((select (value#>>'{figures,operands,credits,missingCreditCount}')::integer from bx_summary where name='settings'),0,
  'both recorded costs are known');
select is((select value#>>'{health,status}' from bx_summary where name='settings'),'connected',
  'figures and health remain independent reads');
select is((select (value#>>'{figures,operands,counts,noCallFailureCount}')::integer from bx_summary where name='settings'),0,
  'a failure that did call the provider is not a no-call failure');

set local role provena_migrator;
update app.enrichment_attempts set work_item_id=pg_temp.bx_id(904),work_generation=0,claim_token=pg_temp.bx_id(70),
  call_admitted_at=now()-interval '50 minutes',call_permit_id=pg_temp.bx_id(71) where id in(pg_temp.bx_id(940),pg_temp.bx_id(941));
insert into app.enrichment_work_items(id,campaign_membership_id,publication_batch_id,person_id,generation,request_outbox_id,state,resolved_contact_method_id)
  values(pg_temp.bx_id(904),pg_temp.bx_id(1204),pg_temp.bx_id(1004),pg_temp.bx_id(1104),0,pg_temp.bx_id(1005),'completed',pg_temp.bx_id(814));
set constraints all immediate;
set constraints all deferred;
set local role provena_web;
insert into bx_summary values('ledger',private.load_enrichment_connection_summary(pg_temp.bx_id(11),pg_temp.bx_id(1)));
select is((select (value#>>'{figures,operands,counts,attemptCount}')::integer from bx_summary where name='ledger'),4,
  'every Crust attempt is counted once');
select is((select (value#>>'{figures,operands,counts,qualifyingAttemptCount}')::integer from bx_summary where name='ledger'),1,
  'only succeeded identity-matched attempts qualify');
select is((select (value#>>'{figures,operands,counts,uncertainCount}')::integer from bx_summary where name='ledger'),1,
  'an uncertain identity is excluded from the rate, not counted as a miss');
select is((select (value#>>'{figures,operands,counts,errorCount}')::integer from bx_summary where name='ledger'),2,
  'provider errors stay outside the qualifying partition');
select is((select (value#>>'{figures,operands,first100,verifiedCount}')::integer from bx_summary where name='ledger'),1,
  'a still-valid verified personal address counts in the cohort');
select is((select (value#>>'{figures,operands,credits,missingCreditCount}')::integer from bx_summary where name='ledger'),1,
  'an attempt with no recorded cost is reported as missing, never as zero');

-- Ninety-eight further qualifying misses take the ledger to ninety-nine.
set local role provena_migrator;
insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,
  attempt_number,status,outcome,identity_match,requested_at,completed_at,idempotency_key,provider_credits_used,
  work_item_id,work_generation,claim_token,call_admitted_at,call_permit_id,provider_dispatched)
  select pg_temp.bx_id(5000+n),pg_temp.bx_id(1204),(select candidacy_id from bx_members where membership_id=pg_temp.bx_id(1204)),
    pg_temp.bx_id(1104),pg_temp.bx_id(30),'crust',10+n,'succeeded','not_found','none',
    now()-interval '40 minutes'+pg_catalog.make_interval(secs=>n),now()-interval '39 minutes'+pg_catalog.make_interval(secs=>n),
    'bounce-cohort-'||n,1,pg_temp.bx_id(904),0,pg_temp.bx_id(70),now()-interval '40 minutes',pg_temp.bx_id(71),true
  from pg_catalog.generate_series(1,98) as s(n);
set constraints all immediate;
set constraints all deferred;
set local role provena_web;
insert into bx_summary values('cohort99',private.load_enrichment_connection_summary(pg_temp.bx_id(11),pg_temp.bx_id(1)));
select is((select (value#>>'{figures,operands,counts,qualifyingAttemptCount}')::integer from bx_summary where name='cohort99'),99,
  'ninety-nine qualifying attempts are counted');
select is((select value#>>'{figures,operands,first100,lockedAt}' from bx_summary where name='cohort99'),null,
  'one attempt short of one hundred locks no cohort');
select is((select (value#>>'{figures,operands,first100,verifiedCount}')::integer from bx_summary where name='cohort99'),1,
  'the one still-valid verified address is inside the incomplete cohort');

set local role provena_migrator;
insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,
  attempt_number,status,outcome,identity_match,requested_at,completed_at,idempotency_key,provider_credits_used,
  work_item_id,work_generation,claim_token,call_admitted_at,call_permit_id,provider_dispatched)
  values(pg_temp.bx_id(5099),pg_temp.bx_id(1204),(select candidacy_id from bx_members where membership_id=pg_temp.bx_id(1204)),
    pg_temp.bx_id(1104),pg_temp.bx_id(30),'crust',200,'succeeded','not_found','none',
    now()-interval '30 minutes',now()-interval '29 minutes','bounce-cohort-99',1,pg_temp.bx_id(904),0,
    pg_temp.bx_id(70),now()-interval '40 minutes',pg_temp.bx_id(71),true);
set constraints all immediate;
set constraints all deferred;
set local role provena_web;
insert into bx_summary values('cohort100',private.load_enrichment_connection_summary(pg_temp.bx_id(11),pg_temp.bx_id(1)));
select is((select (value#>>'{figures,operands,counts,qualifyingAttemptCount}')::integer from bx_summary where name='cohort100'),100,
  'the hundredth qualifying attempt completes the cohort');
select ok((select value#>>'{figures,operands,first100,lockedAt}' from bx_summary where name='cohort100') is not null,
  'the first cohort locks at exactly one hundred');
select is((select (value#>>'{figures,operands,first100,verifiedCount}')::integer from bx_summary where name='cohort100'),
  (select (value#>>'{figures,operands,latest100,verifiedCount}')::integer from bx_summary where name='cohort100'),
  'at exactly one hundred the two cohorts are the same attempts');

set local role provena_migrator;
insert into app.enrichment_attempts(id,campaign_membership_id,candidacy_id,person_id,provider_connection_id,provider,
  attempt_number,status,outcome,identity_match,requested_at,completed_at,idempotency_key,provider_credits_used,
  work_item_id,work_generation,claim_token,call_admitted_at,call_permit_id,provider_dispatched)
  values(pg_temp.bx_id(5100),pg_temp.bx_id(1204),(select candidacy_id from bx_members where membership_id=pg_temp.bx_id(1204)),
    pg_temp.bx_id(1104),pg_temp.bx_id(30),'crust',201,'succeeded','not_found','none',
    now()-interval '20 minutes',now()-interval '19 minutes','bounce-cohort-100',1,pg_temp.bx_id(904),0,
    pg_temp.bx_id(70),now()-interval '40 minutes',pg_temp.bx_id(71),true);
set constraints all immediate;
set constraints all deferred;
set local role provena_web;
insert into bx_summary values('cohort101',private.load_enrichment_connection_summary(pg_temp.bx_id(11),pg_temp.bx_id(1)));
select is((select (value#>>'{figures,operands,counts,qualifyingAttemptCount}')::integer from bx_summary where name='cohort101'),101,
  'the hundred and first attempt is counted');
select is((select value#>>'{figures,operands,first100,lockedAt}' from bx_summary where name='cohort101'),
  (select value#>>'{figures,operands,first100,lockedAt}' from bx_summary where name='cohort100'),
  'a later attempt never moves the fixed first-cohort lock time');
select is((select (value#>>'{figures,operands,first100,verifiedCount}')::integer from bx_summary where name='cohort101'),1,
  'the oldest verified attempt stays inside the first cohort');
select is((select (value#>>'{figures,operands,latest100,verifiedCount}')::integer from bx_summary where name='cohort101'),0,
  'the rolling cohort has moved past that oldest attempt');

-- SE7-SE10 stay readable when the connection itself is failing.
set local role provena_migrator;
update app.provider_connections set status='degraded',last_error_code='provider_rate_limited',
  last_health_check_at=now() where id=pg_temp.bx_id(30);
set local role provena_web;
insert into bx_summary values('degraded',private.load_enrichment_connection_summary(pg_temp.bx_id(11),pg_temp.bx_id(1)));
select is((select value#>>'{health,status}' from bx_summary where name='degraded'),'degraded','a failing probe is reported');
select is((select value#>>'{figures,outcome}' from bx_summary where name='degraded'),'available',
  'health failure never erases the stored ledger figures');
select is((select (value#>>'{figures,operands,counts,qualifyingAttemptCount}')::integer from bx_summary where name='degraded'),101,
  'the figures under a failing probe are the same complete ledger');

set local role provena_migrator;
update app.contact_methods set verification_status='invalid',invalidated_at=now(),invalid_reason='bounce' where id=pg_temp.bx_id(814);
set local role provena_web;
insert into bx_summary values('bounced',private.load_enrichment_connection_summary(pg_temp.bx_id(11),pg_temp.bx_id(1)));
select is((select (value#>>'{figures,operands,first100,verifiedCount}')::integer from bx_summary where name='bounced'),0,
  'a later bounce lowers the cohort numerator');
select is((select (value#>>'{figures,operands,counts,verifiedPersonalAttemptCount}')::integer from bx_summary where name='bounced'),1,
  'the immutable credit denominator is never adjusted by a bounce');
select is((select (value#>>'{figures,operands,counts,qualifyingAttemptCount}')::integer from bx_summary where name='bounced'),101,
  'a bounce never changes cohort membership');

-- Archiving the Role must withdraw Retry through the lifecycle join, which
-- nothing else in this suite exercises.
set local role provena_migrator;
update app.roles set status='archived',archived_at=now() where id=pg_temp.bx_id(1001);
set local role provena_web;
insert into bx_facets values('archived',private.load_enrichment_member_facets(pg_temp.bx_id(11),pg_temp.bx_id(1),
  pg_temp.bx_id(1002),'{}'::uuid[]));
select is((select value->>'kind' from bx_facets where name='archived'),'available',
  'an archived Role still reads its enrichment history');
select is((select batch->'retryEligibility'->>'kind' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,batches}') as batch
  where name='archived'),'unavailable','an archived Role offers no Retry');
select is((select batch->'retryEligibility'->>'reasonCode' from bx_facets,
  pg_catalog.jsonb_array_elements(value#>'{value,batches}') as batch
  where name='archived'),'not_found','the withdrawn Retry names the inactive scope');
select is((select (value#>>'{value,summary,productFigure,publishedCount}')::integer from bx_facets where name='archived'),6,
  'archiving withdraws Retry without changing the recorded population');

set local role provena_migrator;
select * from finish();
rollback;
